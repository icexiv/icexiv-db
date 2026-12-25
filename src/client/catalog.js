import {element, itemCard} from './item-list.js';
import {iconUrl as resolveIconUrl, portraitUrl as resolvePortraitUrl} from './assets.js';
import {onPageMount} from './page-lifecycle.js';
import {pushAppState, registerIntraPopState, replaceAppState} from './router-history.js';

const catalogDataCache = new Map();
const flagLabels = {tradable:'可交易', craftable:'可合成'};
const filterKeys = ['area', 'category', 'patch', ...Object.keys(flagLabels), 'job', 'slot', 'rarity', 'equipMin', 'equipMax', 'itemMin', 'itemMax', 'buffs'];
const rarityMeta = [
  ['1', '普通'],
  ['2', '精良'],
  ['3', '稀有'],
  ['4', '史诗'],
  ['7', '以太'],
];
const defaultSort = '-release';
const sortModes = {'-release':'版本 · 从新到旧', release:'版本 · 从旧到新', id:'编号 ↑', '-id':'编号 ↓', name:'名称 ↑', '-name':'名称 ↓'};
const effectSortModes = {'buff-desc':'效果 · 降序', 'buff-asc':'效果 · 升序'};
const allSortModes = {...sortModes, ...effectSortModes};
const crafting = '刻木匠 锻铁匠 铸甲匠 雕金匠 制革匠 裁衣匠 炼金术士 烹调师'.split(' ');
const gathering = ['采矿工', '园艺工', '捕鱼人'];
const fashionCategories = new Set([34,35,36,37,38,40,41,42,43]);
// 家具、庭具、桌台、桌上、壁挂、地毯
const furnishingCategories = new Set([57,76,77,78,79,80]);
const emptyFilters = () => Object.fromEntries(filterKeys.map(k => [k, '']));

function readState() {
  const params = new URLSearchParams(location.search);
  const staticPage = location.pathname.match(/\/page\/(\d+)\.html$/)?.[1] || 1;
  const parsed = Number(params.get('page') || staticPage);
  return {
    query: params.get('q') ?? params.get('name') ?? '',
    view: ['gear', 'material', 'consumable', 'furnishing', 'unlock'].includes(params.get('view')) ? params.get('view') : '',
    fashion: params.get('view') === 'gear' && params.get('fashion') === '1',
    sort: Object.hasOwn(allSortModes, params.get('sort')) ? params.get('sort') : defaultSort,
    bySet: params.has('sets') ? params.get('sets') === '1' : params.get('view') === 'gear',
    byPatch: params.get('versions') !== '0',
    hq: params.get('hq') !== '0',
    ...Object.fromEntries(filterKeys.map(k => [k, params.get(k) || ''])),
    area: params.get('view') === 'furnishing' && ['indoor','garden'].includes(params.get('area')) ? params.get('area') : '',
    page: Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1,
  };
}

function pageNumbers(current, total) {
  const start = Math.max(1, Math.min(current - 2, total - 4));
  const visible = new Set([1,total]);
  for (let n = start; n <= total && n < start + 5; n++) visible.add(n);
  const numbers = [];
  let last = 0;
  for (const n of [...visible].sort((a,b) => a-b)) {
    if (n-last === 2) numbers.push(n-1);
    if (n-last > 2) numbers.push(null);
    numbers.push(n);
    last = n;
  }
  return numbers;
}

function itemRow({id, name, kind, icon, link}) {
  const row = element('tr');
  const nameCell = element('td');
  link.textContent = name;
  nameCell.append(icon, document.createTextNode(' '), link);
  row.append(element('td', id, 'numeric'), nameCell, element('td', kind, 'numeric'));
  return row;
}

// Preserve the selected sort order within each group and order groups by their
// first matching item. Group before paginating so a family stays contiguous.
function batches(items, groupPatch, groupSet, sets) {
  const split = (list, key) => {
    const groups = new Map();
    for (const row of list) {
      const k = key(row);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(row);
    }
    return groups;
  };
  const result = [];
  for (const [patch, list] of groupPatch ? split(items, r => r[8] || '未归档') : [[null, items]]) {
    if (!groupSet) { result.push({patch, list}); continue; }
    const families = split(list, r => sets.get(r[0]));
    for (const [family, members] of families) {
      if (family) result.push({patch, family:family[0], list:members});
    }
    if (families.has(undefined)) result.push({patch, family:'未归入套装', list:families.get(undefined)});
  }
  return result;
}

function enablePortraitTips(container, previews, assetRoot, signal) {
  const tip = element('aside', null, 'portrait-tip');
  tip.id = 'portrait-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let anchor, timer;
  function hide() {
    clearTimeout(timer);
    anchor?.removeAttribute('aria-describedby');
    anchor = null;
    tip.hidden = true;
  }
  function show(link) {
    if (!link || link === anchor) return;
    hide();
    anchor = link;
    timer = setTimeout(() => {
      if (signal?.aborted || !link.isConnected) return hide();
      const [image, summary] = previews[link.dataset.portrait];
      tip.replaceChildren(element('strong', '解锁内容'), element('span', summary));
      const src = resolvePortraitUrl(image, assetRoot);
      if (src) {
        const img = element('img');
        img.alt = '';
        img.src = src;
        tip.prepend(img);
      }
      link.setAttribute('aria-describedby', tip.id);
      tip.hidden = false;
      const box = link.getBoundingClientRect();
      const left = Math.min(box.left, innerWidth - tip.offsetWidth - 8);
      const top = box.bottom + tip.offsetHeight <= innerHeight - 8 ? box.bottom : box.top - tip.offsetHeight;
      tip.style.left = `${Math.max(8, left)}px`;
      tip.style.top = `${Math.max(8, top)}px`;
    }, 240);
  }
  container.addEventListener('pointerover', event => {
    if (event.pointerType === 'mouse') show(event.target.closest('[data-portrait]'));
  }, { signal });
  container.addEventListener('pointerout', event => {
    if (anchor && !anchor.contains(event.relatedTarget) && !tip.contains(event.relatedTarget)) hide();
  }, { signal });
  tip.addEventListener('pointerleave', hide, { signal });
  container.addEventListener('focusin', event => {
    if (event.target.matches(':focus-visible')) show(event.target.closest('[data-portrait]'));
  }, { signal });
  container.addEventListener('focusout', hide, { signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); }, { signal });
  window.addEventListener('scroll', hide, { capture: true, signal });
  window.addEventListener('resize', hide, { signal });
  signal?.addEventListener('abort', () => {
    hide();
    tip.remove();
  }, { once: true });
  return hide;
}

async function start(root, signal) {
  const pageRoot = document.querySelector('#catalog-page') || root;
  const status = root.querySelector('#catalog-status');
  const table = root.querySelector('table');
  const rows = table?.tBodies[0];
  if (!status || !rows) return;
  const pageSize = Number(pageRoot.dataset.pageSize);
  const staticPagination = root.querySelector('.pagination');
  // Relative asset and detail paths belong to the document that was loaded,
  // even after history.pushState changes a home or deep pagination URL.
  const documentUrl = location.href;

  // The static page works without JavaScript. Build the search controls and
  // dynamic pager only when the index can be loaded, matching the old markup.
  const form = document.createElement('section');
  form.className = 'search-form';
  form.hidden = true;
  status.before(form);
  status.setAttribute('role', 'status');

  const dynamic = document.createElement('nav');
  dynamic.setAttribute('aria-label','物品目录分页');
  dynamic.id = 'pagination';
  dynamic.className = 'pagination';
  dynamic.hidden = true;
  const previous = document.createElement('button');
  previous.id = 'previous';
  previous.type = 'button';
  previous.textContent = '上一页';
  const pageLinks = element('span', null, 'page-links');
  const next = document.createElement('button');
  next.id = 'next';
  next.type = 'button';
  next.textContent = '下一页';
  dynamic.append(previous, pageLinks, next);
  if (staticPagination) staticPagination.after(dynamic);
  else root.append(dynamic);

  status.textContent = '正在加载物品搜索索引…';
  try {
    const indexUrl = pageRoot.dataset.indexUrl;
    let dataPromise = catalogDataCache.get(indexUrl);
    if (!dataPromise) {
      dataPromise = Promise.all(['index.json', 'filters.json'].map(async file => {
        const response = await fetch(indexUrl.replace(/index\.json$/, file));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })).catch(err => {
        catalogDataCache.delete(indexUrl);
        throw err;
      });
      catalogDataCache.set(indexUrl, dataPromise);
    }
    const [index, facets] = await dataPromise;
    if (signal.aborted || !root.isConnected) return;
    const hideTip = Object.keys(facets.portraits || {}).length
      ? enablePortraitTips(root, facets.portraits, new URL(pageRoot.dataset.assetRoot, documentUrl), signal) : null;
    let state = readState();
    let presets = history.state?.gearPresets || {};
    let lastGear = presets.last || 'normal';
    const sets = new Map();
    for (const family of facets.sets || []) for (const id of family[1]) sets.set(id, family);
    const releaseRank = new Map((facets.releaseOrder || []).map((p,i) => [p,i]));
    const collator = new Intl.Collator('zh-CN', {numeric:true});
    function rememberGear() {
      if (state.view !== 'gear') return;
      lastGear = state.fashion ? 'fashion' : 'normal';
      presets = {...presets, last:lastGear, [lastGear]:{...state}};
    }
    function restoreGear(mode) {
      return {...emptyFilters(), query:'', page:1, ...presets[mode], view:'gear', fashion:mode === 'fashion'};
    }
    const categoryOf = id => facets.categories[id] || [`类型 #${id}`, '其他'];
    const unlocks = new Map();
    const unlockKinds = Object.keys(facets.unlocks || {});
    for (const kind of unlockKinds) {
      for (const id of facets.unlocks[kind]) unlocks.set(id, kind);
    }
    const inView = (id, view, area = '') => {
      if (view === 'furnishing') return furnishingCategories.has(id) && (!area || (id === 76) === (area === 'garden'));
      const [, group] = categoryOf(id);
      if (view === 'consumable') return group === '药品与食品';
      return !view || (view === 'gear' ? group.startsWith('装备') : group === '素材');
    };
    const tabs = document.createElement('div');
    tabs.className = 'view-tabs';
    const setGrouping = new Map();
    const buttons = [['', '全部物品'], ['gear', '装备'], ['material', '素材'], ['consumable', '食药'], ['furnishing', '家具/庭具'],
      ...(unlockKinds.length ? [['unlock', '解锁']] : [])].map(([view, title]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = title;
      button.addEventListener('click', () => {
        if (state.view === view) return;
        rememberGear();
        const query = state.query;
        setGrouping.set(state.view, state.bySet);
        const display = {sort:state.sort, bySet:setGrouping.get(view) ?? (view === 'gear'), byPatch:state.byPatch};
        state = view === 'gear' && presets[lastGear] ? restoreGear(lastGear)
          : {query, view, fashion:false, ...emptyFilters(), page:1};
        Object.assign(state,display);
        navigate(state.query, state.page);
      });
      tabs.append(button);
      return [view, button];
    });
    const tabsBar = element('div', null, 'catalog-tabs-bar');
    const tabsActions = element('div', null, 'catalog-tabs-actions');
    tabsBar.append(tabs, tabsActions);
    form.append(tabsBar);
    const filterBox = element('section', null, 'filter-box');
    filterBox.setAttribute('aria-label','筛选条件');
    const filterHeading = element('div', null, 'filter-heading');
    filterHeading.append(element('h2','筛选条件'));
    const filters = element('div', null, 'filters');
    const areaBox = element('div', null, 'gear-band furnishing-band');
    areaBox.setAttribute('role','group');
    areaBox.setAttribute('aria-label','摆设分类');
    const areas = element('div');
    areaBox.append(element('span','分类'), areas);
    const furnishingButtons = [];
    function furnishingButton(parent, label, area, category = '') {
      const button = element('button', label);
      button.type = 'button';
      button.addEventListener('click', () => {
        Object.assign(state, {area, category});
        navigate(state.query, 1);
      });
      parent.append(button);
      furnishingButtons.push({button, area, category});
    }
    furnishingButton(areas, '全部摆设', '');
    for (const [area,label] of [['garden','庭具'], ['indoor','家具']]) {
      const line = element('div', null, 'job-line');
      furnishingButton(line, label, area);
      if (area === 'indoor') {
        const types = element('div');
        for (const id of furnishingCategories) {
          if (id !== 76 && facets.categories[id]) furnishingButton(types, id === 57 ? '一般家具' : categoryOf(id)[0], area, String(id));
        }
        line.append(types);
      }
      areas.append(line);
    }
    filterBox.append(filterHeading, filters);
    form.append(filterBox);
    const unlockCloud = element('div', null, 'gear-band');
    unlockCloud.setAttribute('role','group');
    unlockCloud.setAttribute('aria-label','解锁分类');
    const tags = document.createElement('div');
    unlockCloud.append(element('span','分类'), tags);
    const consumableBox = element('div', null, 'gear-band');
    consumableBox.setAttribute('role','group');
    consumableBox.setAttribute('aria-label','食药分类');
    const consumableTags = document.createElement('div');
    consumableBox.append(element('span','分类'), consumableTags);
    const consumableButtons = [['', '全部'], ['46', '食品'], ['44', '药品']].map(([value, label]) => {
      const button = element('button', label);
      button.type = 'button';
      button.addEventListener('click', () => {
        state.category = value;
        state.buffs = '';
        navigate(state.query, 1);
      });
      consumableTags.append(button);
      return [value, button];
    });
    const buffBox = element('div', null, 'gear-band buff-band');
    buffBox.setAttribute('role','group');
    buffBox.setAttribute('aria-label','效果筛选');
    const buffContent = element('div', null, 'buff-content');
    buffBox.append(element('span','效果'), buffContent);
    const buffChipEls = [];
    const buffRows = [];
    for (const [group, tags] of facets.buffGroups || []) {
      const row = element('div', null, 'buff-group');
      row.append(element('span', group, 'buff-group-label'));
      const chips = element('div', null, 'buff-chips');
      row.append(chips);
      for (const tag of tags) {
        const button = element('button', null, 'buff-chip');
        button.type = 'button';
        const count = element('small', null, 'buff-count');
        const order = element('span', null, 'buff-order');
        button.append(element('span', tag), count, order);
        button.addEventListener('click', () => toggleBuff(tag));
        chips.append(button);
        buffChipEls.push({button, tag, count, order, row});
      }
      buffContent.append(row);
      buffRows.push(row);
    }
    const buffControls = element('div', null, 'buff-controls');
    const buffHint = element('span', '选中顺序即排序优先级', 'buff-hint');
    const hqSwitch = element('button', 'HQ 数值', 'filter-switch');
    hqSwitch.type = 'button';
    hqSwitch.setAttribute('role','switch');
    hqSwitch.title = '按 HQ 效果显示卡片摘要并排序';
    hqSwitch.addEventListener('click', () => {
      state.hq = !state.hq;
      navigate(state.query, state.page);
    });
    buffControls.append(buffHint, hqSwitch);
    buffContent.append(buffControls);
    function toggleBuff(tag) {
      const selected = new Set(state.buffs.split(',').filter(Boolean));
      const adding = !selected.has(tag);
      if (adding) selected.add(tag);
      else selected.delete(tag);
      state.buffs = [...selected].join(',');
      if (!selected.size) {
        if (state.sort === 'buff-asc' || state.sort === 'buff-desc') state.sort = defaultSort;
      } else if (adding && selected.size === 1) {
        const sortable = !tag.startsWith('解除') && !tag.startsWith('经验');
        if (sortable && state.sort === defaultSort) state.sort = 'buff-desc';
      }
      navigate(state.query, 1);
    }
    const fashionSwitch = document.createElement('button');
    fashionSwitch.type = 'button';
    fashionSwitch.className = 'filter-switch fashion-switch';
    fashionSwitch.setAttribute('role','switch');
    fashionSwitch.textContent = '时装';
    fashionSwitch.title = '仅看装备等级 1 的防具和饰品，包含部分新手装备。';
    fashionSwitch.addEventListener('click', () => {
      rememberGear();
      state = {...restoreGear(state.fashion ? 'normal' : 'fashion'), sort:state.sort, bySet:state.bySet, byPatch:state.byPatch};
      navigate(state.query, state.page);
    });
    const gearSection = element('div', null, 'gear-section');
    const panel = document.createElement('details');
    panel.className = 'gear-panel';
    const defaultPanel = true;
    function restoreDisplay() {
      const params = new URLSearchParams(location.search);
      layout = params.get('layout') === 'list' ? 'list' : 'cards';
      panel.open = params.has('panel') ? params.get('panel') === 'open' : defaultPanel;
    }
    function writeDisplay(url) {
      if (layout === 'list') url.searchParams.set('layout', 'list');
      else url.searchParams.delete('layout');
      if (panel.open !== defaultPanel) url.searchParams.set('panel', panel.open ? 'open' : 'closed');
      else url.searchParams.delete('panel');
    }
    function saveDisplay() {
      const url = new URL(location.href);
      writeDisplay(url);
      if (url.href !== location.href) replaceAppState(null, url);
    }
    const summary = document.createElement('summary');
    panel.append(summary, areaBox, consumableBox, buffBox, unlockCloud);
    const nameLabel = element('label','名称或 ID', 'name-field');
    nameLabel.htmlFor = 'catalog-name';
    const nameInput = element('input');
    nameInput.type = 'search';
    nameInput.id = 'catalog-name';
    nameInput.placeholder = '筛选当前结果';
    nameInput.addEventListener('input', event => {
      if (event.isComposing) return;
      navigate(nameInput.value, 1, true);
    });
    nameInput.addEventListener('compositionend', () => {
      navigate(nameInput.value, 1, true);
    });
    nameLabel.append(nameInput);
    filters.append(nameLabel);
    gearSection.append(panel, fashionSwitch);
    filterBox.append(gearSection);
    const grid = document.createElement('ul');
    grid.className = 'item-grid';
    let layout = 'cards';
    restoreDisplay();
    panel.addEventListener('toggle', saveDisplay);

    // Filter collapse toggle inside .catalog-tabs-actions (isomorphic with 任务图鉴 #qw-filter-toggle)
    const isNarrowViewport = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 48rem)').matches
      : (typeof innerWidth === 'number' && innerWidth > 0 && innerWidth <= 768);
    const hasInitialFilter = Boolean(state.query || state.fashion || filterKeys.some(k => state[k]));
    let filterExpanded = !isNarrowViewport || hasInitialFilter;
    const filterToggle = element('button', null, 'catalog-filter-toggle');
    filterToggle.type = 'button';
    filterToggle.title = '收起或展开筛选面板';
    const filterToggleLabel = element('span', filterExpanded ? '收起筛选' : '筛选');
    const filterBadge = element('span', '0', 'catalog-filter-badge');
    filterBadge.hidden = true;
    filterToggle.innerHTML = '<svg class="catalog-filter-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2 4h12M4.5 8h7M6.5 12h3"/></svg>';
    const filterChevron = document.createElement('span');
    filterChevron.className = 'catalog-filter-chevron';
    filterChevron.innerHTML = '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.25 7 8.75l3.5-3.5"/></svg>';
    filterToggle.append(filterToggleLabel, filterBadge, filterChevron);
    const revealFilterBox = () => {
      if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
      if (typeof filterBox.getBoundingClientRect !== 'function' || typeof tabsBar.getBoundingClientRect !== 'function') return;
      const stickyBottom = tabsBar.getBoundingClientRect().bottom;
      const rect = filterBox.getBoundingClientRect();
      if (rect.top < stickyBottom - 2) {
        const targetTop = Math.max(0, window.scrollY + rect.top - stickyBottom);
        const reduced = typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: targetTop, behavior: reduced ? 'auto' : 'smooth' });
      }
    };
    const applyFilterExpanded = expanded => {
      filterExpanded = expanded;
      filterBox.hidden = !filterExpanded;
      filterToggle.setAttribute('aria-expanded', String(filterExpanded));
      filterToggleLabel.textContent = filterExpanded ? '收起筛选' : '筛选';
    };
    applyFilterExpanded(filterExpanded);
    filterToggle.addEventListener('click', () => {
      applyFilterExpanded(!filterExpanded);
      if (filterExpanded) revealFilterBox();
    });

    const toolbar = element('div', null, 'results-toolbar');
    toolbar.tabIndex = -1;
    const switcher = element('div', null, 'layout-switch catalog-layout-switch');
    switcher.setAttribute('role', 'group');
    switcher.setAttribute('aria-label', '结果显示方式');
    const layoutButtons = [
      ['cards', '卡片视图', '卡片', 'M3 3h5v5H3z M12 3h5v5h-5z M3 12h5v5H3z M12 12h5v5h-5z'],
      ['list', '列表视图', '列表', 'M3 4h1m4 0h9 M3 10h1m4 0h9 M3 16h1m4 0h9'],
    ].map(([mode, label, shortLabel, path]) => {
      const button = element('button');
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML = `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg><span>${shortLabel}</span>`;
      button.addEventListener('click', () => {
        if (layout === mode) return;
        layout = mode;
        saveDisplay();
        render();
      });
      switcher.append(button);
      return [mode, button];
    });
    const emptyNotice = element('p', '没有符合条件的物品。可以清除筛选，或换一个关键词。', 'catalog-empty-notice');
    emptyNotice.hidden = true;
    status.before(toolbar);
    status.after(emptyNotice);
    emptyNotice.after(grid);
    tabsActions.append(status, filterToggle, switcher);
    const groupButtons = [['bySet','按照套装分组'],['byPatch','按照版本分组']].map(([key,title]) => {
      const button = element('button',title);
      button.type = 'button';
      button.addEventListener('click', () => {state[key] = !state[key]; navigate(state.query,1);});
      toolbar.append(button);
      return [key,button];
    });
    const sortLabel = element('label','排序 ');
    const sorting = element('select');
    for (const [key,text] of Object.entries(sortModes)) {
      const option = element('option',text);
      option.value = key;
      sorting.append(option);
    }
    sorting.addEventListener('change', () => {state.sort = sorting.value; navigate(state.query,1);});
    sortLabel.append(sorting);
    toolbar.append(sortLabel);
    function band(title) {
      const row = document.createElement('div');
      row.className = 'gear-band';
      row.setAttribute('role','group');
      row.setAttribute('aria-label',title);
      const caption = document.createElement('span');
      caption.textContent = title;
      const body = document.createElement('div');
      row.append(caption, body);
      panel.append(row);
      return {body, row};
    }
    const chipStates = [];
    function chip(parent, key, value, text, extraClass = '') {
      const button = document.createElement('button');
      button.type = 'button';
      if (extraClass) button.className = extraClass;
      if (key === 'rarity' && value) button.setAttribute('data-rarity', value);
      button.textContent = text;
      parent.append(button);
      chipStates.push({button,key,value});
      button.addEventListener('click', () => {
        if (button.disabled) return;
        state[key] = value;
        navigate(state.query, 1);
      });
    }
    chip(tags, 'category', '', '全部解锁');
    for (const kind of unlockKinds) chip(tags, 'category', kind, kind);
    const jobs = band('职业');
    const names = [...new Set(Object.values(facets.jobs).flat())];
    chip(jobs.body, 'job', '', '全部职业');
    const jobGroups = {
      战斗精英:names.filter(n => !crafting.includes(n) && !gathering.includes(n)),
      能工巧匠:names.filter(n => crafting.includes(n)), 大地使者:names.filter(n => gathering.includes(n)),
    };
    for (const [group, members] of Object.entries(jobGroups)) {
      if (!members.length) continue;
      const line = element('div', null, 'job-line');
      const choices = element('div');
      chip(line, 'job', group, group);
      for (const name of members) chip(choices, 'job', name, name);
      line.append(choices);
      jobs.body.append(line);
    }
    const slots = band('部位');
    chip(slots.body, 'slot', '', '全部部位');
    for (const slot of new Set(Object.values(facets.slots).flat())) chip(slots.body, 'slot', slot, slot);
    const rarities = band('稀有度');
    chip(rarities.body, 'rarity', '', '全部稀有度');
    for (const [code, label] of rarityMeta) chip(rarities.body, 'rarity', code, label, 'rarity-chip');
    const ranges = band('范围');
    const hasSlots = Object.keys(facets.slots).length > 0;
    const hasRarity = index.some(row => row[11] != null);
    const fields = {};
    const rangeGroups = {};
    for (const [key, name] of [['equip','装备等级'], ['item','物品品级']]) {
      const group = document.createElement('fieldset');
      const legend = document.createElement('legend');
      legend.textContent = name;
      group.append(legend);
      ranges.body.append(group);
      rangeGroups[key] = group;
    }
    for (const [key, title] of Object.entries({category:'物品类型', patch:'首次收录版本', equipMin:'最低装备等级', equipMax:'最高装备等级', itemMin:'最低物品品级', itemMax:'最高物品品级'})) {
      const wrap = document.createElement('label');
      const numeric = /(?:Min|Max)$/.test(key);
      if (!numeric) wrap.textContent = title;
      const field = document.createElement(numeric ? 'input' : 'select');
      if (numeric) {
        field.type = 'number';
        field.min = '0';
        field.placeholder = key.endsWith('Min') ? '最低' : '最高';
        field.setAttribute('aria-label',title);
      }
      field.name = key;
      wrap.append(field);
      const target = numeric ? rangeGroups[key.slice(0,-3)] : filters;
      if (key.endsWith('Max')) {
        const dash = document.createElement('span');
        dash.textContent = '–';
        dash.setAttribute('aria-hidden','true');
        target.append(dash);
      }
      target.append(wrap);
      fields[key] = {field, wrap};
      field.addEventListener('change', () => {
        if (numeric && !field.validity.valid) return;
        state[key] = field.value;
        navigate(state.query, 1);
      });
    }
    const flagSwitches = Object.entries(flagLabels).map(([key, label]) => {
      const button = element('button', label, 'filter-switch');
      button.type = 'button';
      button.setAttribute('role', 'switch');
      button.addEventListener('click', () => {
        state[key] = state[key] === '1' ? '' : '1';
        navigate(state.query, 1);
      });
      filters.append(button);
      return [key, button];
    });
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '清除筛选';
    reset.addEventListener('click', () => {
      for (const key of filterKeys) state[key] = '';
      navigate('', 1);
    });
    filterHeading.append(reset);
    function options(field, entries, placeholder = '不限') {
      const fragment = document.createDocumentFragment();
      const groups = new Map();
      for (const [value, name, group, disabled] of [['', placeholder], ...entries]) {
        if (group && !groups.has(group)) {
          const section = document.createElement('optgroup');
          section.label = group;
          groups.set(group, section);
          fragment.append(section);
        }
        const option = document.createElement('option');
        option.value = value;
        option.textContent = name;
        if (disabled) option.disabled = true;
        (groups.get(group) || fragment).append(option);
      }
      field.replaceChildren(fragment);
    }
    const categories = [...new Set(index.map(r => r[2]))];
    const hasCrafting = index.some(row => row[10] != null);
    const fashionAvailableSlots = new Set();
    const fashionAvailableRarities = new Set();
    const fashionAvailableJobs = new Set();
    for (const [, , cat, , level, , slot, job, , , , rarity] of index) {
      if (level !== 1 || !fashionCategories.has(cat)) continue;
      for (const s of facets.slots[slot] || []) fashionAvailableSlots.add(s);
      if (rarity != null) fashionAvailableRarities.add(String(rarity));
      for (const j of facets.jobs[job] || []) fashionAvailableJobs.add(j);
    }
    const fashionHasJob = value => jobGroups[value]
      ? jobGroups[value].some(j => fashionAvailableJobs.has(j))
      : fashionAvailableJobs.has(value);
    options(fields.patch.field, [...new Set(index.map(r => r[8]).filter(Boolean))]
      .sort().reverse().map(p => [p,p,/^\d\./.test(p) ? `${p[0]}.x` : '其他记录']));
    let lastView;

    function render() {
      hideTip?.();
      for (const [key, button] of flagSwitches) {
        button.hidden = key === 'craftable' && !hasCrafting;
        if (state[key] !== '1' || button.hidden) state[key] = '';
        button.setAttribute('aria-checked', String(state[key] === '1'));
      }
      const query = state.query.trim().toLocaleLowerCase();
      const gear = state.view === 'gear';
      const allowSets = (gear || !state.view) && sets.size > 0;
      const groupSet = state.bySet && allowSets;
      groupButtons[0][1].hidden = !allowSets;
      for (const [key,button] of groupButtons) button.setAttribute('aria-pressed',String(state[key]));
      if (nameInput.value !== state.query) nameInput.value = state.query;
      const unlock = state.view === 'unlock';
      const furnishing = state.view === 'furnishing';
      const consumable = state.view === 'consumable';
      areaBox.hidden = !furnishing;
      consumableBox.hidden = !consumable;
      buffBox.hidden = !consumable;
      let selectedBuffs = [];
      if (consumable) {
        if (state.category && !inView(Number(state.category), state.view)) state.category = '';
        for (const [value, button] of consumableButtons) {
          button.setAttribute('aria-pressed', String(state.category === value));
        }
        const countFor = tag => {
          const counts = facets.buffCounts?.[tag] || [0, 0];
          if (state.category === '46') return counts[0];
          if (state.category === '44') return counts[1];
          return counts[0] + counts[1];
        };
        selectedBuffs = state.buffs.split(',').filter(tag => tag && countFor(tag) > 0);
        state.buffs = selectedBuffs.join(',');
        const selected = new Set(selectedBuffs);
        const visibleRows = new Set();
        const orderIndex = new Map(selectedBuffs.map((tag, index) => [tag, index + 1]));
        for (const {button, tag, count, order, row} of buffChipEls) {
          const total = countFor(tag);
          const index = orderIndex.get(tag);
          button.hidden = total === 0;
          button.className = 'buff-chip' + (index === 1 ? ' is-primary' : '');
          count.textContent = total.toLocaleString('zh-CN');
          order.textContent = index ? String(index) : '';
          order.hidden = !index;
          button.setAttribute('aria-pressed', String(selected.has(tag)));
          if (total > 0) visibleRows.add(row);
        }
        for (const row of buffRows) row.hidden = !visibleRows.has(row);
      } else {
        state.buffs = '';
      }
      hqSwitch.setAttribute('aria-checked', String(state.hq));
      const sortEntries = [];
      if (consumable && selectedBuffs.length) {
        sortEntries.push(...Object.entries(effectSortModes));
      }
      sortEntries.push(...Object.entries(sortModes));
      if (!sortEntries.some(([value]) => value === state.sort)) state.sort = defaultSort;
      const sortFragment = document.createDocumentFragment();
      for (const [value, text] of sortEntries) {
        const option = element('option', text);
        option.value = value;
        sortFragment.append(option);
      }
      sorting.replaceChildren(sortFragment);
      sorting.value = state.sort;
      if (furnishing) {
        if (state.category && !inView(Number(state.category), state.view, state.area)) state.category = '';
        if (!state.area && state.category) state.area = state.category === '76' ? 'garden' : 'indoor';
        if (state.area === 'garden') state.category = '';
        for (const {button, area, category} of furnishingButtons) {
          button.setAttribute('aria-pressed', String(state.area === area && state.category === category));
        }
      }
      filters.className = unlock || furnishing || consumable ? 'filters filters-no-category' : 'filters';
      unlockCloud.hidden = !unlock;
      const fashion = gear && state.fashion;
      if (fashion) {
        state.equipMin = state.equipMax = '1';
        if (!fashionCategories.has(Number(state.category))) state.category = '';
        if (state.slot && !fashionAvailableSlots.has(state.slot)) state.slot = '';
        if (state.rarity && !fashionAvailableRarities.has(state.rarity)) state.rarity = '';
        if (state.job && !fashionHasJob(state.job)) state.job = '';
      }
      fashionSwitch.hidden = !gear;
      fashionSwitch.setAttribute('aria-checked',String(fashion));
      rangeGroups.item.hidden = !Object.keys(facets.jobs).length;
      gearSection.hidden = !gear && !furnishing && !unlock && !consumable;
      jobs.row.hidden = !gear || !names.length;
      slots.row.hidden = !gear || !hasSlots;
      rarities.row.hidden = !gear || !hasRarity;
      ranges.row.hidden = !gear;
      const cards = layout === 'cards';
      grid.hidden = !cards;
      table.hidden = cards;
      for (const [mode, button] of layoutButtons) button.setAttribute('aria-pressed', String(mode === layout));
      const editable = filterKeys.filter(key => !(fashion && key.startsWith('equip')));
      const active = editable.filter(key => !['area','category','patch'].includes(key) && !(key in flagLabels) && state[key]).length;
      const title = unlock ? '解锁筛选' : furnishing ? '摆设筛选' : consumable ? '食药筛选' : '装备筛选';
      let selection = '';
      if (unlock) selection = state.category;
      if (furnishing && state.area) selection = furnishingButtons.find(
        choice => choice.area === state.area && choice.category === state.category)?.button.textContent;
      if (consumable) {
        const parts = [];
        if (state.category) parts.push(consumableButtons.find(([value]) => value === state.category)?.[1].textContent);
        if (selectedBuffs.length) parts.push(`${selectedBuffs.length} 项效果`);
        selection = parts.filter(Boolean).join(' · ');
      }
      if (gear && active) selection = `已选 ${active} 项条件`;
      summary.textContent = selection ? `${title} · ${selection}` : title;
      for (const {key, value, button} of chipStates) {
        const disabled = fashion && !!value && (
          (key === 'slot' && !fashionAvailableSlots.has(value))
          || (key === 'rarity' && !fashionAvailableRarities.has(value))
          || (key === 'job' && !fashionHasJob(value))
        );
        button.hidden = false;
        button.disabled = disabled;
        button.setAttribute('aria-pressed', String(!disabled && state[key] === value));
      }
      const viewKey = fashion ? 'fashion' : state.view;
      if (!unlock && !furnishing && lastView !== viewKey) {
        options(fields.category.field, categories.filter(id => inView(id, state.view))
          .sort((a,b) => a-b).map(id => [id, ...categoryOf(id), fashion && !fashionCategories.has(id)]));
        lastView = viewKey;
      }
      for (const [view, button] of buttons) button.setAttribute('aria-pressed', String(view === state.view));
      for (const [key, {wrap, field}] of Object.entries(fields)) {
        wrap.hidden = ((unlock || furnishing || consumable) && key === 'category')
          || (key.startsWith('item') && !Object.keys(facets.jobs).length);
        field.value = state[key];
        field.disabled = fashion && key.startsWith('equip');
      }
      const activeCount = (state.query ? 1 : 0) + editable.filter(k => state[k]).length;
      reset.hidden = activeCount === 0;
      filterBadge.hidden = activeCount === 0;
      filterBadge.textContent = String(activeCount);
      const results = index.filter(([id, name, cat, , level, ilvl, slot, job, patch, tradable, craftable, rarity]) =>
        (!state.tradable || tradable === Number(state.tradable)) &&
        (!state.craftable || craftable === Number(state.craftable)) &&
        (!state.patch || state.patch === patch) &&
        (unlock ? unlocks.has(id) && (!state.category || unlocks.get(id) === state.category)
          : inView(cat, state.view, state.area) && (!state.category || String(cat) === state.category))
        && (!fashion || fashionCategories.has(cat))
        && (!gear || ((!state.equipMin || level >= Number(state.equipMin))
          && (!state.equipMax || level <= Number(state.equipMax))
          && (!state.itemMin || ilvl >= Number(state.itemMin))
          && (!state.itemMax || ilvl <= Number(state.itemMax))
          && (!state.slot || facets.slots[slot]?.includes(state.slot))
          && (!state.rarity || String(rarity) === state.rarity)
          && (!state.job || facets.jobs[job]?.some(j => (jobGroups[state.job] || [state.job]).includes(j)))))
        && (!selectedBuffs.length || (state.view === 'consumable'
          && selectedBuffs.every(tag => facets.consumableBuffs?.[id]?.values?.[tag])))
        && (!query || String(id).includes(query) || name.toLocaleLowerCase().includes(query)));
      const effectSort = consumable && selectedBuffs.length && (state.sort === 'buff-asc' || state.sort === 'buff-desc');
      const sort = state.sort.replace('-', ''), direction = state.sort.startsWith('-') ? -1 : 1;
      if (effectSort) {
        const buffDirection = state.sort === 'buff-asc' ? 1 : -1;
        const buffValue = (id, tag) => {
          const record = facets.consumableBuffs?.[id];
          const value = record?.values?.[tag];
          if (!value) return null;
          const hq = state.hq && record.hq;
          const cap = hq ? value[3] : value[1];
          const raw = hq ? value[2] : value[0];
          return cap || raw || 0;
        };
        results.sort((a,b) => {
          for (const tag of selectedBuffs) {
            const x = buffValue(a[0], tag), y = buffValue(b[0], tag);
            if (x === y) continue;
            if (x == null) return 1;
            if (y == null) return -1;
            return buffDirection * (x - y);
          }
          return a[0]-b[0];
        });
      } else if (state.sort !== 'id') results.sort((a,b) => {
        let cmp;
        if (sort === 'release') {
          const x = releaseRank.get(a[8]), y = releaseRank.get(b[8]);
          if ((x == null) !== (y == null)) return x == null ? 1 : -1;
          cmp = (x ?? 0) - (y ?? 0);
        } else cmp = sort === 'name' ? collator.compare(a[1],b[1]) : a[0]-b[0];
        return direction * cmp || a[0]-b[0];
      });
      const pages = Math.max(1, Math.ceil(results.length / pageSize));
      state.page = Math.min(state.page, pages);
      const groupedCards = cards && (state.byPatch || groupSet);
      grid.className = groupedCards ? 'item-grid is-grouped' : 'item-grid';
      const fragment = document.createDocumentFragment();
      let currentTarget = fragment;
      function groupHeading(title, count, level) {
        if (groupedCards && level === 'h2') {
          const groupLi = element('li', null, 'result-group');
          const heading = element('div', null, 'result-heading');
          const head = element('h2', title);
          if (count != null) head.append(element('small', ` · ${count} 件`));
          heading.append(head);
          const cardsUl = element('ul', null, 'item-grid-cards');
          groupLi.append(heading, cardsUl);
          fragment.append(groupLi);
          currentTarget = cardsUl;
          return;
        }
        const row = element(cards ? 'li' : 'tr', null,'result-heading');
        const cell = cards ? row : element('th');
        if (!cards) {cell.colSpan = 3; row.append(cell);}
        const head = element(level,title);
        if (count != null) head.append(element('small',` · ${count} 件`));
        cell.append(head);
        currentTarget.append(row);
      }
      let offset = (state.page-1)*pageSize, remaining = pageSize, previousPatch;
      for (const batch of batches(results,state.byPatch,groupSet,sets)) {
        if (offset >= batch.list.length) {offset -= batch.list.length; continue;}
        if (batch.patch && batch.patch !== previousPatch) groupHeading(batch.patch,null,'h2');
        previousPatch = batch.patch;
        if (batch.family) groupHeading(batch.family,batch.list.length,batch.patch ? 'h3' : 'h2');
        const slice = batch.list.slice(offset,offset+remaining);
        for (const [id, name, category, iconUrl, level, ilvl,,,patch] of slice) {
        const icon = document.createElement('img');
        icon.className = 'item-icon';
        icon.src = resolveIconUrl(iconUrl, new URL(pageRoot.dataset.assetRoot, documentUrl));
        icon.alt = '';
        icon.width = 32;
        icon.height = 32;
        icon.loading = 'lazy';
        icon.decoding = 'async';
        const link = document.createElement('a');
        const target = new URL(`${pageRoot.dataset.detailBase}${id}.html`, documentUrl);
        link.href = target.href;
        if (facets.portraits?.[id]) link.dataset.portrait = id;
        const [categoryLabel, group] = categoryOf(category);
        const kind = unlock ? unlocks.get(id) : categoryLabel;
        const levels = inView(category, 'gear') ? `装备等级 ${level}${ilvl == null ? '' : ` · 品级 ${ilvl}`}` : '';
        const consumable = !unlock && group === '药品与食品';
        const buffLines = consumable
          ? (state.hq ? facets.cardBuffsHq?.[id] : facets.cardBuffs?.[id]) || [] : [];
        const selectedSet = new Set(selectedBuffs);
        const cardBuffs = buffLines.map(([tag, text]) => ({tag, text, selected: selectedSet.has(tag)}));
        const duration = consumable ? facets.cardDurations?.[id] || '' : '';
        const effect = consumable && !cardBuffs.length
          ? (state.hq ? facets.consumablesHq?.[id] : facets.consumables?.[id]) || ''
          : '';
        currentTarget.append((cards ? itemCard : itemRow)({
          id, name, kind, patch, detail: levels || effect, buffs: cardBuffs, duration, icon, link,
        }));
        }
        offset = 0;
        remaining -= slice.length;
        if (!remaining) break;
      }
      (cards ? grid : rows).replaceChildren(fragment);
      status.replaceChildren(
        document.createTextNode('共 '),
        element('strong', results.length.toLocaleString('zh-CN')),
        document.createTextNode(' 件'),
      );
      emptyNotice.hidden = results.length > 0;
      const links = document.createDocumentFragment();
      for (const n of pageNumbers(state.page,pages)) {
        if (n === null) {links.append(element('span','…')); continue;}
        const current = n === state.page;
        const link = element(current ? 'strong' : 'a', String(n));
        link.setAttribute('aria-label', `第 ${n} 页`);
        if (current) link.setAttribute('aria-current','page');
        else {
          link.href = catalogUrl(n).href;
          link.addEventListener('click', event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            turnPage(n);
          });
        }
        links.append(link);
      }
      pageLinks.replaceChildren(links);
      previous.disabled = state.page === 1;
      next.disabled = state.page === pages;
    }

    function catalogUrl(page) {
      const url = new URL(pageRoot.dataset.catalogUrl, documentUrl);
      url.search = '';
      if (state.query) url.searchParams.set('q', state.query);
      if (state.fashion) url.searchParams.set('fashion','1');
      if (state.sort !== defaultSort) url.searchParams.set('sort',state.sort);
      if (state.bySet !== (state.view === 'gear')) url.searchParams.set('sets',state.bySet ? '1' : '0');
      if (!state.byPatch) url.searchParams.set('versions','0');
      if (!state.hq) url.searchParams.set('hq','0');
      for (const key of ['view', ...filterKeys]) if (state[key]) url.searchParams.set(key, state[key]);
      if (page > 1) url.searchParams.set('page', page);
      writeDisplay(url);
      return url;
    }

    function navigate(query, page, replace = false) {
      state = { ...state, query, page };
      render();
      const url = catalogUrl(state.page);
      rememberGear();
      if (replace) replaceAppState({gearPresets:presets}, url);
      else pushAppState({gearPresets:presets}, url);
    }

    function turnPage(n) {
      navigate(state.query, n);
      toolbar.focus({preventScroll:true});
      toolbar.scrollIntoView({block:'start'});
    }
    previous.addEventListener('click', () => turnPage(state.page - 1));
    next.addEventListener('click', () => turnPage(state.page + 1));
    registerIntraPopState('items-catalog', () => {
      presets = history.state?.gearPresets || {};
      lastGear = presets.last || 'normal';
      state = readState();
      restoreDisplay();
      render();
    }, { signal });

    function activate() {
      if (staticPagination) staticPagination.hidden = true;
      dynamic.hidden = false;
    }

    form.hidden = false;
    activate();
    render();
  } catch (error) {
    if (!signal.aborted) {
      status.textContent = `搜索索引加载失败（${error.message}）。仍可使用下方静态目录和翻页链接。`;
    }
  }
}

onPageMount(signal => {
  const root = document.querySelector('#catalog');
  if (root) start(root, signal);
});
