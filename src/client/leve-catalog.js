// Instant client-side filtering, job icon tabs, reward sorting, sticky grouping & pagination for /leves/.
import { iconUrl } from './assets.js';
import { onPageMount } from './page-lifecycle.js';
import { createQuestRow } from './quest-ui.js';
import { pushAppState, registerIntraPopState, replaceAppState } from './router-history.js';
import {
  CATEGORY_LABELS,
  LEVE_GROUP_MODES,
  LEVE_SORT_FIELDS,
  LEVE_TABS,
  buildJobTabGroups,
  filterLeves,
  formatExpLabel,
  groupAndPaginateLeves,
  nextSortForField,
  parseSort,
  readLeveState,
  writeLeveSearchParams,
} from './leve-catalog-logic.js';

const leveDataCache = new Map();

function mountLeveCatalog(signal) {
const page = document.querySelector('#leve-catalog-page');
const root = document.querySelector('#leve-catalog');

if (page && root && page.dataset.indexUrl) {
  const assetRoot = new URL(page.dataset.assetRoot || './', location.href);
  const indexUrl = new URL(page.dataset.indexUrl, location.href);
  const filtersUrl = new URL(page.dataset.filtersUrl, location.href);
  const detailBase = new URL(page.dataset.detailBase || 'leves/', location.href);
  const pageSize = Math.max(1, Number(page.dataset.pageSize || 50));

  const ALL_JOB_LABELS = {
    all: '全部职业 / 联军',
    craft: '全部制作职业',
    gathering: '全部采集职业',
    company: '全部大国防联军',
  };

  let state = readLeveState(location.search);

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function buildUrl() {
    const next = new URL(location.href);
    writeLeveSearchParams(next.searchParams, state);
    return next.pathname + next.search;
  }

  function syncUrl(replace = false) {
    const target = buildUrl();
    const current = location.pathname + location.search;
    if (target === current) return;
    if (replace) replaceAppState(null, target);
    else pushAppState(null, target);
  }

  function pageWindow(current, total) {
    const start = Math.max(1, Math.min(current - 2, total - 4));
    const pages = new Set([1, total]);
    for (let n = start; n <= Math.min(start + 4, total); n++) pages.add(n);
    return [...pages].sort((a, b) => a - b);
  }

  const cacheKey = `${indexUrl.href}|${filtersUrl.href}`;
  let dataPromise = leveDataCache.get(cacheKey);
  if (!dataPromise) {
    dataPromise = Promise.all([
      fetch(indexUrl).then(r => r.json()),
      fetch(filtersUrl).then(r => r.json()),
    ]).catch(err => {
      leveDataCache.delete(cacheKey);
      throw err;
    });
    leveDataCache.set(cacheKey, dataPromise);
  }
  dataPromise.then(([rows, filters]) => {
    if (signal.aborted || !root.isConnected) return;
    const assignTypes = filters.assignmentTypes || {};
    const expansions = filters.expansions || {};
    const places = filters.places || {};
    const issuedPlaces = filters.issuedPlaces || [];

    // 1. Unified App-Shell sticky tabs bar (pure text, no parenthesized counts)
    const tabsBar = el('div', null, 'catalog-tabs-bar');
    const viewTabs = el('div', null, 'view-tabs');
    const tabButtons = new Map();

    for (const [key, label] of LEVE_TABS) {
      const btn = el('button', label, 'leve-tab-btn');
      btn.type = 'button';
      btn.dataset.tab = key;
      btn.setAttribute('aria-pressed', String(state.tab === key));
      btn.addEventListener('click', () => {
        if (state.tab === key) return;
        state.tab = key;
        state.page = 1;
        rebuildJobTabs();
        render({ push: true });
      });
      tabButtons.set(key, btn);
      viewTabs.append(btn);
    }

    const actions = el('div', null, 'catalog-tabs-actions');
    const statusCount = el('p', '');
    statusCount.id = 'leve-catalog-status';

    const mobileMq = window.matchMedia('(max-width: 768px)');
    let filtersOpen = !mobileMq.matches || Boolean(
      state.query || state.exp !== '' || state.place || state.large || state.repeat,
    );
    const filterToggle = el('button', null, 'catalog-filter-toggle');
    filterToggle.type = 'button';
    filterToggle.title = '收起或展开筛选面板';
    filterToggle.innerHTML = '<svg class="catalog-filter-icon" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2 4h12M4.5 8h7M6.5 12h3"/></svg>';
    const filterToggleText = el('span', filtersOpen ? '收起筛选' : '筛选');
    const filterBadge = el('span', '', 'catalog-filter-badge');
    filterBadge.hidden = true;
    const filterChevron = el('span', null, 'catalog-filter-chevron');
    filterChevron.setAttribute('aria-hidden', 'true');
    filterChevron.innerHTML = '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.25 7 8.75l3.5-3.5"/></svg>';
    filterToggle.append(filterToggleText, filterBadge, filterChevron);

    actions.append(statusCount, filterToggle);
    tabsBar.append(viewTabs, actions);

    // 2. Job / Grand Company icon tab bar (visual parity with crafting recipe tabs)
    const jobBar = el('div', null, 'leve-job-bar');
    const jobTabs = el('div', null, 'leve-job-tabs');
    jobTabs.setAttribute('role', 'group');
    jobTabs.setAttribute('aria-label', '职业与联军筛选');
    const jobActiveLabel = el('span', '', 'leve-job-active');
    jobActiveLabel.setAttribute('aria-live', 'polite');
    jobBar.append(jobTabs, jobActiveLabel);

    let jobButtons = [];

    function syncJobTabStates() {
      jobTabs.classList.toggle('has-selection', Boolean(state.type));
      for (const btn of jobButtons) {
        btn.setAttribute('aria-pressed', String((btn.dataset.type || '') === state.type));
      }
      if (state.type && assignTypes[state.type]) {
        const meta = assignTypes[state.type];
        const catName = CATEGORY_LABELS[meta.category] || '';
        jobActiveLabel.textContent = state.tab === 'all' && catName && meta.name !== catName
          ? `${catName} · ${meta.name}`
          : meta.name;
      } else {
        jobActiveLabel.textContent = ALL_JOB_LABELS[state.tab] || '全部';
      }
    }

    function rebuildJobTabs() {
      const groups = buildJobTabGroups(state.tab, assignTypes);
      const validIds = new Set(groups.flatMap(g => g.items.map(item => item.id)));
      if (state.type && !validIds.has(state.type)) {
        state.type = '';
      }
      if (groups.length === 0) {
        jobBar.hidden = true;
        jobTabs.replaceChildren();
        jobButtons = [];
        jobActiveLabel.textContent = '';
        return;
      }

      jobBar.hidden = false;
      const frag = document.createDocumentFragment();
      jobButtons = [];

      const allBtn = el('button', '全部', 'leve-job-tab leve-job-tab-all');
      allBtn.type = 'button';
      allBtn.dataset.type = '';
      allBtn.title = ALL_JOB_LABELS[state.tab] || '全部';
      allBtn.setAttribute('aria-label', ALL_JOB_LABELS[state.tab] || '全部');
      allBtn.addEventListener('click', () => {
        if (!state.type) return;
        state.type = '';
        state.page = 1;
        render({ push: true });
      });
      frag.append(allBtn);
      jobButtons.push(allBtn);

      for (let gi = 0; gi < groups.length; gi++) {
        if (gi > 0) {
          const sep = el('span', null, 'leve-job-sep');
          sep.setAttribute('aria-hidden', 'true');
          frag.append(sep);
        }
        for (const item of groups[gi].items) {
          const btn = el('button', null, 'leve-job-tab');
          btn.type = 'button';
          btn.dataset.type = item.id;
          btn.dataset.category = item.category;
          btn.title = item.name;
          btn.setAttribute('aria-label', item.name);

          const img = document.createElement('img');
          img.src = iconUrl(item.icon, assetRoot);
          img.alt = '';
          img.width = 24;
          img.height = 24;
          img.decoding = 'async';
          btn.append(img);

          btn.addEventListener('click', () => {
            if (state.type === item.id) return;
            state.type = item.id;
            state.page = 1;
            render({ push: true });
          });

          frag.append(btn);
          jobButtons.push(btn);
        }
      }

      jobTabs.replaceChildren(frag);
      syncJobTabStates();
    }
    rebuildJobTabs();

    // 3. Compact filter bar (non-jumping layout with reserved reset button slot; no redundant job <select>)
    const filterBox = el('div', null, 'filter-box leve-filter-box');
    const filterRow = el('div', null, 'leve-filters');

    const qField = el('label', null, 'leve-filter-field leve-filter-query');
    qField.append(el('span', '名称 / 委托人 / 交纳物品 / ID'));
    const qInput = document.createElement('input');
    qInput.type = 'search';
    qInput.placeholder = '输入理符名、委托人、交纳物品或编号…';
    qInput.value = state.query;
    qField.append(qInput);

    const expField = el('label', null, 'leve-filter-field');
    expField.append(el('span', '资料片'));
    const expSelect = document.createElement('select');
    expSelect.setAttribute('aria-label', '按资料片筛选');
    expSelect.append(new Option('全部资料片', ''));
    for (const expKey of Object.keys(expansions).sort((a, b) => Number(a) - Number(b))) {
      expSelect.append(new Option(formatExpLabel(expKey, expansions), expKey));
    }
    expSelect.value = state.exp;
    expField.append(expSelect);

    const placeField = el('label', null, 'leve-filter-field');
    placeField.append(el('span', '发行据点'));
    const placeSelect = document.createElement('select');
    placeSelect.setAttribute('aria-label', '按发行据点筛选');
    placeField.append(placeSelect);

    const placesByExp = new Map();
    for (const item of issuedPlaces) {
      const ek = String(item.expansion);
      if (!placesByExp.has(ek)) placesByExp.set(ek, []);
      placesByExp.get(ek).push(item);
    }

    function rebuildPlaceOptions() {
      const frag = document.createDocumentFragment();
      frag.append(new Option('全部据点', ''));
      const expKeys = state.exp !== ''
        ? (placesByExp.has(state.exp) ? [state.exp] : [])
        : [...placesByExp.keys()].sort((a, b) => Number(a) - Number(b));
      let validCurrent = false;
      for (const ek of expKeys) {
        const group = document.createElement('optgroup');
        group.label = formatExpLabel(ek, expansions);
        for (const item of placesByExp.get(ek) || []) {
          const val = String(item.id);
          if (val === state.place) validCurrent = true;
          group.append(new Option(item.name, val));
        }
        frag.append(group);
      }
      if (state.place && !validCurrent) state.place = '';
      placeSelect.replaceChildren(frag);
      placeSelect.value = state.place;
    }
    rebuildPlaceOptions();

    const largeSwitch = el('button', '仅大规模理符', 'filter-switch leve-switch');
    largeSwitch.type = 'button';
    largeSwitch.setAttribute('role', 'switch');
    largeSwitch.setAttribute('aria-checked', String(state.large));
    largeSwitch.title = '仅显示消耗 10 点理符受理限额的 3.0 大规模理符';
    largeSwitch.addEventListener('click', () => {
      state.large = !state.large;
      state.page = 1;
      largeSwitch.setAttribute('aria-checked', String(state.large));
      render({ push: true });
    });

    const repeatSwitch = el('button', '仅批发 / 连交', 'filter-switch leve-switch');
    repeatSwitch.type = 'button';
    repeatSwitch.setAttribute('role', 'switch');
    repeatSwitch.setAttribute('aria-checked', String(state.repeat));
    repeatSwitch.title = '仅显示可连续交纳的理符：单张理符可交纳 3 次或 6 次（制作「批发委托」/ 捕鱼「大量采集」）';
    repeatSwitch.addEventListener('click', () => {
      state.repeat = !state.repeat;
      state.page = 1;
      repeatSwitch.setAttribute('aria-checked', String(state.repeat));
      render({ push: true });
    });

    const resetBtn = el('button', '重置筛选', 'leve-reset-btn is-hidden');
    resetBtn.type = 'button';
    resetBtn.disabled = true;
    resetBtn.tabIndex = -1;
    resetBtn.setAttribute('aria-hidden', 'true');
    resetBtn.addEventListener('click', () => {
      state.query = '';
      state.tab = 'all';
      state.type = '';
      state.exp = '';
      state.place = '';
      state.large = false;
      state.repeat = false;
      state.page = 1;
      rebuildJobTabs();
      rebuildPlaceOptions();
      syncControlValues();
      render({ push: true });
    });

    filterRow.append(qField, expField, placeField, largeSwitch, repeatSwitch, resetBtn);
    filterBox.append(filterRow);

    // 4. Results toolbar (Row 1): segmented grouping + segmented sorting
    const resultsToolbar = el('div', null, 'results-toolbar leve-results-toolbar');
    const toolbarControls = el('div', null, 'leve-toolbar-controls');

    const groupControl = el('div', null, 'leve-tool-group');
    groupControl.append(el('span', '分组', 'leve-tool-label'));
    const groupSeg = el('div', null, 'leve-seg-group');
    groupSeg.setAttribute('role', 'group');
    groupSeg.setAttribute('aria-label', '分组方式');
    const groupButtons = new Map();
    for (const [modeKey, modeLabel] of LEVE_GROUP_MODES) {
      const btn = el('button', modeLabel, 'leve-seg-btn');
      btn.type = 'button';
      btn.dataset.group = modeKey;
      btn.setAttribute('aria-pressed', String(state.group === modeKey));
      btn.addEventListener('click', () => {
        if (state.group === modeKey) return;
        state.group = modeKey;
        state.page = 1;
        render({ push: true });
      });
      groupButtons.set(modeKey, btn);
      groupSeg.append(btn);
    }
    groupControl.append(groupSeg);

    const sortControl = el('div', null, 'leve-tool-group');
    sortControl.append(el('span', '排序', 'leve-tool-label'));
    const sortSeg = el('div', null, 'leve-seg-group');
    sortSeg.setAttribute('role', 'group');
    sortSeg.setAttribute('aria-label', '排序方式');
    const sortButtons = new Map();
    for (const spec of LEVE_SORT_FIELDS) {
      const btn = el('button', null, 'leve-seg-btn');
      btn.type = 'button';
      btn.dataset.sortField = spec.key;
      const labelSpan = el('span', spec.label);
      const arrowSpan = el('span', '', 'leve-sort-arrow');
      arrowSpan.setAttribute('aria-hidden', 'true');
      btn.append(labelSpan, arrowSpan);
      btn.addEventListener('click', () => {
        state.sort = nextSortForField(state.sort, spec.key);
        state.page = 1;
        render({ push: true });
      });
      sortButtons.set(spec.key, { btn, arrowSpan, spec });
      sortSeg.append(btn);
    }
    sortControl.append(sortSeg);

    toolbarControls.append(groupControl, sortControl);
    resultsToolbar.append(toolbarControls);

    // 5. Dedicated top pagination row (Row 2): page summary + stable pager buttons
    const topPagerBar = el('div', null, 'leve-pager-bar');
    topPagerBar.hidden = true;
    const topPagerInfo = el('span', '', 'leve-pager-info');
    const topPager = el('nav', null, 'leve-top-pager');
    topPager.setAttribute('aria-label', '理符顶部分页');
    topPagerBar.append(topPagerInfo, topPager);

    function syncToolbarStates() {
      for (const [modeKey, btn] of groupButtons) {
        btn.setAttribute('aria-pressed', String(state.group === modeKey));
      }
      const { field, dir } = parseSort(state.sort);
      for (const [key, { btn, arrowSpan, spec }] of sortButtons) {
        const active = field === key;
        btn.setAttribute('aria-pressed', String(active));
        if (active) {
          const arrow = dir === 'desc' ? '↓' : '↑';
          const dirText = dir === 'desc' ? '降序' : '升序';
          const nextText = dir === 'desc' ? '升序' : '降序';
          btn.dataset.sortDir = dir;
          arrowSpan.textContent = arrow;
          arrowSpan.hidden = false;
          btn.title = `按${spec.label}排序（当前：${dirText}，点击切换${nextText}）`;
          btn.setAttribute('aria-label', `按${spec.label}${dirText}排序`);
        } else {
          delete btn.dataset.sortDir;
          arrowSpan.textContent = '';
          arrowSpan.hidden = true;
          const defText = spec.defaultDir === 'desc' ? '降序' : '升序';
          btn.title = `按${spec.label}${defText}排序`;
          btn.setAttribute('aria-label', `按${spec.label}${defText}排序`);
        }
      }
    }

    function syncControlValues() {
      qInput.value = state.query;
      expSelect.value = state.exp;
      placeSelect.value = state.place;
      largeSwitch.setAttribute('aria-checked', String(state.large));
      repeatSwitch.setAttribute('aria-checked', String(state.repeat));
      syncJobTabStates();
      syncToolbarStates();
    }

    function syncFilterToggle() {
      filterBox.hidden = !filtersOpen;
      filterToggle.setAttribute('aria-expanded', String(filtersOpen));
      filterToggleText.textContent = filtersOpen ? '收起筛选' : '筛选';
      const activeBoxFilters =
        (state.query ? 1 : 0) +
        (state.exp !== '' ? 1 : 0) +
        (state.place ? 1 : 0) +
        (state.large ? 1 : 0) +
        (state.repeat ? 1 : 0);
      filterBadge.hidden = activeBoxFilters === 0;
      filterBadge.textContent = activeBoxFilters > 0 ? String(activeBoxFilters) : '';
      const hasAnyFilter = activeBoxFilters > 0 || state.tab !== 'all' || Boolean(state.type);
      resetBtn.classList.toggle('is-hidden', !hasAnyFilter);
      resetBtn.disabled = !hasAnyFilter;
      resetBtn.tabIndex = hasAnyFilter ? 0 : -1;
      resetBtn.setAttribute('aria-hidden', String(!hasAnyFilter));
    }

    function revealFilterBox() {
      const stickyBottom = tabsBar.getBoundingClientRect().bottom;
      const rect = filterBox.getBoundingClientRect();
      if (rect.top < stickyBottom - 2) {
        const targetTop = Math.max(0, window.scrollY + rect.top - stickyBottom);
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: targetTop, behavior: reduced ? 'auto' : 'smooth' });
      }
    }

    filterToggle.addEventListener('click', () => {
      filtersOpen = !filtersOpen;
      syncFilterToggle();
      if (filtersOpen) revealFilterBox();
    });

    const resultsEl = el('div', null, 'leve-results');
    const emptyNotice = el('p', '没有找到符合条件的理符任务。', 'catalog-empty-notice');
    emptyNotice.hidden = true;
    const pager = el('nav', null, 'pagination');
    pager.setAttribute('aria-label', '理符目录分页');

    root.replaceChildren(tabsBar, jobBar, filterBox, resultsToolbar, topPagerBar, resultsEl, emptyNotice, pager);

    const commitQuery = () => {
      const nextQuery = qInput.value.trim();
      if (nextQuery === state.query) return;
      state.query = nextQuery;
      state.page = 1;
      render({ push: false });
    };
    qInput.addEventListener('input', event => {
      if (event.isComposing) return;
      commitQuery();
    });
    qInput.addEventListener('compositionend', commitQuery);

    expSelect.addEventListener('change', () => {
      state.exp = expSelect.value;
      state.page = 1;
      rebuildPlaceOptions();
      render({ push: true });
    });
    placeSelect.addEventListener('change', () => {
      state.place = placeSelect.value;
      state.page = 1;
      render({ push: true });
    });

    function goPage(p, scrollTop = false) {
      if (p === state.page) return;
      state.page = p;
      render({ push: true });
      if (scrollTop) {
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        resultsToolbar.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
      }
    }

    function buildTopPager(total, totalPages) {
      topPager.replaceChildren();
      if (totalPages <= 1) {
        topPagerBar.hidden = true;
        topPagerInfo.textContent = '';
        return;
      }
      topPagerBar.hidden = false;
      topPagerInfo.textContent = `第 ${state.page} / ${totalPages} 页 · 共 ${total.toLocaleString('zh-CN')} 条`;
      const prev = el('button', '上一页');
      prev.type = 'button';
      prev.disabled = state.page <= 1;
      prev.addEventListener('click', () => goPage(state.page - 1, false));
      topPager.append(prev);

      const sorted = pageWindow(state.page, totalPages);
      for (let i = 0; i < sorted.length; i++) {
        const n = sorted[i];
        if (i > 0) {
          const gap = n - sorted[i - 1];
          if (gap > 2) topPager.append(el('span', '…'));
          else if (gap === 2) {
            const mid = el('button', String(n - 1));
            mid.type = 'button';
            mid.addEventListener('click', () => goPage(n - 1, false));
            topPager.append(mid);
          }
        }
        const btn = el('button', String(n), n === state.page ? 'is-current' : '');
        btn.type = 'button';
        if (n === state.page) btn.setAttribute('aria-current', 'page');
        else btn.addEventListener('click', () => goPage(n, false));
        topPager.append(btn);
      }

      const next = el('button', '下一页');
      next.type = 'button';
      next.disabled = state.page >= totalPages;
      next.addEventListener('click', () => goPage(state.page + 1, false));
      topPager.append(next);
    }

    function buildBottomPager(totalPages) {
      pager.replaceChildren();
      if (totalPages <= 1) {
        pager.hidden = true;
        return;
      }
      pager.hidden = false;
      const prev = el('button', '上一页');
      prev.type = 'button';
      prev.disabled = state.page <= 1;
      prev.addEventListener('click', () => goPage(state.page - 1, true));
      pager.append(prev);

      const links = el('span', null, 'page-links');
      const sorted = pageWindow(state.page, totalPages);
      for (let i = 0; i < sorted.length; i++) {
        const n = sorted[i];
        if (i > 0) {
          const gap = n - sorted[i - 1];
          if (gap > 2) links.append(el('span', '…'));
          else if (gap === 2) {
            const mid = el('button', String(n - 1));
            mid.type = 'button';
            mid.addEventListener('click', () => goPage(n - 1, true));
            links.append(mid);
          }
        }
        if (n === state.page) {
          const cur = el('strong', String(n));
          cur.setAttribute('aria-current', 'page');
          links.append(cur);
        } else {
          const btn = el('button', String(n));
          btn.type = 'button';
          btn.addEventListener('click', () => goPage(n, true));
          links.append(btn);
        }
      }
      pager.append(links);

      const next = el('button', '下一页');
      next.type = 'button';
      next.disabled = state.page >= totalPages;
      next.addEventListener('click', () => goPage(state.page + 1, true));
      pager.append(next);
    }

    function buildLeveRow(row) {
      const [
        id, name, level, cat, assignType, , issuedPlaceId,
        allowanceCost, repeats, expReward, gilReward, , turnInName, turnInQty,
      ] = row;
      const catLabel = CATEGORY_LABELS[cat] || '理符';
      const typeName = assignTypes[String(assignType)]?.name || '';
      const roleLabel = typeName && typeName !== catLabel ? `${catLabel} · ${typeName}` : catLabel;
      const placeName = issuedPlaceId ? (places[String(issuedPlaceId)] || '') : '';
      const tags = [];
      if (turnInName) tags.push(`${turnInName} ×${turnInQty || 1}`);
      if (allowanceCost > 1) tags.push(`限额 ×${allowanceCost}`);
      if (repeats > 0) tags.push(`可连交 ${repeats + 1} 次`);
      if (expReward > 0) tags.push(`${expReward.toLocaleString('zh-CN')} EXP`);
      if (gilReward > 0) tags.push(`${gilReward.toLocaleString('zh-CN')} Gil`);

      return createQuestRow({
        href: new URL(`${id}.html`, detailBase).href,
        questName: name,
        level,
        questIcon: 'leve',
        genreName: placeName,
        roleLabel,
        tags,
      }, { assetRoot });
    }

    function render({ push = false, skipUrl = false } = {}) {
      for (const [key, btn] of tabButtons) {
        btn.setAttribute('aria-pressed', String(state.tab === key));
      }
      syncJobTabStates();
      syncToolbarStates();
      syncFilterToggle();

      const filtered = filterLeves(rows, state);
      const paged = groupAndPaginateLeves(filtered, {
        sort: state.sort,
        group: state.group,
        page: state.page,
        pageSize,
        expansions,
        places,
        issuedPlaces,
      });
      state.page = paged.page;

      const isFiltered = paged.total !== rows.length;
      statusCount.innerHTML = isFiltered
        ? `找到 <strong>${paged.total.toLocaleString('zh-CN')}</strong> / ${rows.length.toLocaleString('zh-CN')} 条`
        : `共 <strong>${rows.length.toLocaleString('zh-CN')}</strong> 条`;

      if (paged.total === 0) {
        resultsEl.replaceChildren();
        resultsEl.classList.remove('is-grouped');
        resultsEl.hidden = true;
        emptyNotice.hidden = false;
      } else {
        resultsEl.hidden = false;
        emptyNotice.hidden = true;
        resultsEl.classList.toggle('is-grouped', paged.grouped);

        const frag = document.createDocumentFragment();
        if (paged.grouped) {
          for (const grp of paged.pageGroups) {
            const section = el('section', null, 'result-group');
            section.dataset.groupKey = grp.key;
            const heading = el('div', null, 'result-heading');
            const h2 = el('h2', grp.title);
            const metaText = grp.subtitle
              ? ` · ${grp.subtitle} · ${grp.totalCount.toLocaleString('zh-CN')} 条`
              : ` · ${grp.totalCount.toLocaleString('zh-CN')} 条`;
            h2.append(el('small', metaText));
            heading.append(h2);

            const ul = el('ul', null, 'relation-rows leve-group-list');
            for (const row of grp.rows) ul.append(buildLeveRow(row));
            section.append(heading, ul);
            frag.append(section);
          }
        } else {
          const ul = el('ul', null, 'relation-rows leve-catalog-list');
          for (const row of paged.slice) ul.append(buildLeveRow(row));
          frag.append(ul);
        }
        resultsEl.replaceChildren(frag);
      }

      buildTopPager(paged.total, paged.totalPages);
      buildBottomPager(paged.totalPages);
      if (!skipUrl) syncUrl(!push);
    }

    registerIntraPopState('leves-catalog', () => {
      state = readLeveState(location.search);
      if (state.query || state.exp !== '' || state.place || state.large || state.repeat) {
        filtersOpen = true;
      }
      rebuildJobTabs();
      rebuildPlaceOptions();
      syncControlValues();
      render({ skipUrl: true });
    }, { signal });

    render({ skipUrl: true });
  }).catch(() => {
    // Keep static SSR fallback visible on network error.
  });
}
}

onPageMount(mountLeveCatalog);
