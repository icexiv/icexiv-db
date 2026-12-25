// Instant client-side filtering, sorting & pagination for the NPC catalog (/npcs/).
import { onPageMount } from './page-lifecycle.js';
import { pushAppState, registerIntraPopState, replaceAppState } from './router-history.js';

const npcDataCache = new Map();

function mountNpcCatalog(signal) {
const page = document.querySelector('#npc-catalog-page');
const root = document.querySelector('#npc-catalog');

if (page && root && page.dataset.indexUrl) {
  const indexUrl = new URL(page.dataset.indexUrl, location.href);
  const filtersUrl = new URL(page.dataset.filtersUrl, location.href);
  const detailBase = new URL(page.dataset.detailBase || 'npcs/', location.href);
  const pageSize = Math.max(1, Number(page.dataset.pageSize || 100));

  const FLAG_HAS_LOCATION = 1;

  const TABS = [
    ['all', '全部 NPC', 0],
    ['shop', '商店', 2],
    ['quest', '任务', 4],
    ['tt', '九宫幻卡', 8],
    ['sat', '老主顾', 16],
  ];

  const SORTS = [
    ['id', '编号（默认）'],
    ['name', '名称'],
    ['place', '主要地点'],
  ];

  function readStateFromUrl() {
    const params = new URLSearchParams(location.search);
    const rawTab = params.get('tab');
    const rawSort = params.get('sort');
    const legacyLocated = rawTab === 'located';
    const rawLocated = params.get('located');
    return {
      query: (params.get('q') || '').trim(),
      tab: TABS.some(([k]) => k === rawTab) ? rawTab : 'all',
      located: legacyLocated || rawLocated === '1' || rawLocated === 'true',
      region: params.get('region') || '',
      race: params.get('race') || '',
      sort: SORTS.some(([k]) => k === rawSort) ? rawSort : 'id',
      page: Math.max(1, Number(params.get('page')) || 1),
    };
  }

  const initialLegacyLocated = new URLSearchParams(location.search).get('tab') === 'located';
  let state = readStateFromUrl();

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function roleLabels(flags) {
    const out = [];
    if (flags & 2) out.push('商店');
    if (flags & 4) out.push('任务');
    if (flags & 8) out.push('幻卡');
    if (flags & 16) out.push('老主顾');
    if (flags & 64) out.push('理符');
    return out;
  }

  function buildUrl() {
    const next = new URL(location.href);
    for (const key of ['q', 'tab', 'located', 'region', 'race', 'sort', 'page']) next.searchParams.delete(key);
    if (state.query) next.searchParams.set('q', state.query);
    if (state.tab !== 'all') next.searchParams.set('tab', state.tab);
    if (state.located) next.searchParams.set('located', '1');
    if (state.region) next.searchParams.set('region', state.region);
    if (state.race) next.searchParams.set('race', state.race);
    if (state.sort !== 'id') next.searchParams.set('sort', state.sort);
    if (state.page > 1) next.searchParams.set('page', String(state.page));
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
  let dataPromise = npcDataCache.get(cacheKey);
  if (!dataPromise) {
    dataPromise = Promise.all([
      fetch(indexUrl).then(r => r.json()),
      fetch(filtersUrl).then(r => r.json()),
    ]).catch(err => {
      npcDataCache.delete(cacheKey);
      throw err;
    });
    npcDataCache.set(cacheKey, dataPromise);
  }
  dataPromise.then(([rows, filters]) => {
    if (signal.aborted || !root.isConnected) return;
    const places = filters.places || {};
    const regions = filters.regions || {};
    const races = filters.races || {};
    const collator = new Intl.Collator('zh-CN');

    // Unified App-Shell tabs bar (aligned with 物品图鉴 & 任务图鉴)
    const tabsBar = el('div', null, 'catalog-tabs-bar');
    const viewTabs = el('div', null, 'view-tabs');
    const tabButtons = new Map();

    for (const [key, label] of TABS) {
      const btn = el('button', label, 'npc-tab-btn');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(state.tab === key));
      btn.addEventListener('click', () => {
        if (state.tab === key) return;
        state.tab = key;
        state.page = 1;
        render({ push: true });
      });
      tabButtons.set(key, btn);
      viewTabs.append(btn);
    }

    const actions = el('div', null, 'catalog-tabs-actions');
    const statusCount = el('p', '');
    statusCount.id = 'npc-catalog-status';

    const mobileMq = window.matchMedia('(max-width: 768px)');
    let filtersOpen = !mobileMq.matches || Boolean(state.query || state.region || state.race || state.located);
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

    // Filter controls
    const filterBox = el('div', null, 'filter-box npc-filter-box');
    const filterRow = el('div', null, 'npc-filters');

    const qField = el('label', null, 'npc-filter-field npc-filter-query');
    qField.append(el('span', '名称 / 称号 / ID / 地点'));
    const qInput = document.createElement('input');
    qInput.type = 'search';
    qInput.placeholder = '输入 NPC 名称、称号、编号或地点…';
    qInput.value = state.query;
    qField.append(qInput);

    const regionField = el('label', null, 'npc-filter-field');
    regionField.append(el('span', '大区'));
    const regionSelect = document.createElement('select');
    regionSelect.append(new Option('全部大区', ''));
    for (const [rid, rname] of Object.entries(regions).sort((a, b) => collator.compare(a[1], b[1]))) {
      regionSelect.append(new Option(rname, rid));
    }
    regionSelect.value = state.region;
    regionField.append(regionSelect);

    const raceField = el('label', null, 'npc-filter-field');
    raceField.append(el('span', '种族'));
    const raceSelect = document.createElement('select');
    raceSelect.append(new Option('全部种族', ''));
    for (const [rid, rname] of Object.entries(races).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      raceSelect.append(new Option(rname, rid));
    }
    raceSelect.value = state.race;
    raceField.append(raceSelect);

    const locatedSwitch = el('button', '仅显示有坐标', 'filter-switch npc-located-switch');
    locatedSwitch.type = 'button';
    locatedSwitch.setAttribute('role', 'switch');
    locatedSwitch.setAttribute('aria-checked', String(state.located));
    locatedSwitch.title = '仅显示在地图上有已知坐标的 NPC';
    locatedSwitch.addEventListener('click', () => {
      state.located = !state.located;
      state.page = 1;
      locatedSwitch.setAttribute('aria-checked', String(state.located));
      render({ push: true });
    });

    const resetBtn = el('button', '重置筛选', 'npc-reset-btn is-hidden');
    resetBtn.type = 'button';
    resetBtn.disabled = true;
    resetBtn.tabIndex = -1;
    resetBtn.setAttribute('aria-hidden', 'true');
    resetBtn.addEventListener('click', () => {
      state.query = '';
      state.tab = 'all';
      state.located = false;
      state.region = '';
      state.race = '';
      state.page = 1;
      syncControlValues();
      render({ push: true });
    });

    filterRow.append(qField, regionField, raceField, locatedSwitch, resetBtn);
    filterBox.append(filterRow);

    // Results toolbar (sort + top compact pager)
    const resultsToolbar = el('div', null, 'results-toolbar npc-results-toolbar');
    const sortLabel = el('label', null, 'npc-sort-label');
    sortLabel.append(el('span', '排序'));
    const sortSelect = document.createElement('select');
    sortSelect.setAttribute('aria-label', 'NPC 排序方式');
    for (const [value, label] of SORTS) {
      sortSelect.append(new Option(label, value));
    }
    sortSelect.value = state.sort;
    sortLabel.append(sortSelect);

    const topPager = el('nav', null, 'npc-top-pager');
    topPager.setAttribute('aria-label', 'NPC 顶部分页');
    topPager.hidden = true;
    resultsToolbar.append(sortLabel, topPager);

    function syncControlValues() {
      qInput.value = state.query;
      regionSelect.value = state.region;
      raceSelect.value = state.race;
      locatedSwitch.setAttribute('aria-checked', String(state.located));
      sortSelect.value = state.sort;
    }

    function syncFilterToggle() {
      filterBox.hidden = !filtersOpen;
      filterToggle.setAttribute('aria-expanded', String(filtersOpen));
      filterToggleText.textContent = filtersOpen ? '收起筛选' : '筛选';
      const activeFilters = (state.query ? 1 : 0) + (state.region ? 1 : 0) + (state.race ? 1 : 0) + (state.located ? 1 : 0);
      filterBadge.hidden = activeFilters === 0;
      filterBadge.textContent = activeFilters > 0 ? String(activeFilters) : '';
      const hasAnyFilter = activeFilters > 0 || state.tab !== 'all';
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

    const tableWrap = el('div', null, 'npc-table-wrap');
    const table = document.createElement('table');
    table.className = 'npc-list-table';
    table.innerHTML = '<thead><tr><th scope="col" class="col-id">编号</th><th scope="col" class="col-name">名称</th><th scope="col" class="col-title">称号</th><th scope="col" class="col-roles">功能</th><th scope="col" class="col-place">主要地点</th></tr></thead>';
    const tbody = document.createElement('tbody');
    table.append(tbody);
    tableWrap.append(table);

    const emptyNotice = el('p', '没有找到符合条件的 NPC。', 'catalog-empty-notice');
    emptyNotice.hidden = true;

    const pager = el('nav', null, 'pagination');
    pager.setAttribute('aria-label', 'NPC 目录分页');

    root.replaceChildren(tabsBar, filterBox, resultsToolbar, tableWrap, emptyNotice, pager);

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

    regionSelect.addEventListener('change', () => {
      state.region = regionSelect.value;
      state.page = 1;
      render({ push: true });
    });
    raceSelect.addEventListener('change', () => {
      state.race = raceSelect.value;
      state.page = 1;
      render({ push: true });
    });
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value;
      state.page = 1;
      render({ push: true });
    });

    function goPage(p, scrollTop = false) {
      if (p === state.page) return;
      state.page = p;
      render({ push: true });
      if (scrollTop) window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function buildTopPager(totalPages) {
      topPager.replaceChildren();
      if (totalPages <= 1) {
        topPager.hidden = true;
        return;
      }
      topPager.hidden = false;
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

      const next = el('button', '下一页');
      next.type = 'button';
      next.disabled = state.page >= totalPages;
      next.addEventListener('click', () => goPage(state.page + 1, true));

      pager.append(prev, links, next);
    }

    function render({ push = false, skipUrl = false } = {}) {
      const tabBit = TABS.find(([k]) => k === state.tab)?.[2] || 0;
      const q = state.query.toLowerCase();
      const regionNum = state.region ? Number(state.region) : 0;
      const raceNum = state.race ? Number(state.race) : 0;

      const matched = [];
      for (const row of rows) {
        const [id, name, title, flags, race, placeId, regionId] = row;
        if (tabBit && !(flags & tabBit)) continue;
        if (state.located && !(flags & FLAG_HAS_LOCATION)) continue;
        if (regionNum && regionId !== regionNum) continue;
        if (raceNum && race !== raceNum) continue;
        if (q) {
          const placeName = placeId ? (places[String(placeId)] || '') : '';
          if (
            !name.toLowerCase().includes(q) &&
            !(title || '').toLowerCase().includes(q) &&
            !String(id).includes(q) &&
            !placeName.toLowerCase().includes(q)
          ) {
            continue;
          }
        }
        matched.push(row);
      }

      if (state.sort === 'name') {
        matched.sort((a, b) => collator.compare(a[1], b[1]) || a[0] - b[0]);
      } else if (state.sort === 'place') {
        matched.sort((a, b) => {
          const pa = a[5] ? (places[String(a[5])] || '') : '';
          const pb = b[5] ? (places[String(b[5])] || '') : '';
          if (!pa && pb) return 1;
          if (pa && !pb) return -1;
          return collator.compare(pa, pb) || collator.compare(a[1], b[1]) || a[0] - b[0];
        });
      }

      const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
      if (state.page > totalPages) state.page = totalPages;

      if (!skipUrl) syncUrl(!push);
      locatedSwitch.setAttribute('aria-checked', String(state.located));
      syncFilterToggle();
      for (const [key, btn] of tabButtons) {
        btn.setAttribute('aria-pressed', String(state.tab === key));
      }

      statusCount.innerHTML = matched.length > 0
        ? `共 <strong>${matched.length.toLocaleString('zh-CN')}</strong> 条 · 第 ${state.page} / ${totalPages} 页`
        : '共 <strong>0</strong> 条';

      if (matched.length === 0) {
        tbody.replaceChildren();
        tableWrap.hidden = true;
        emptyNotice.hidden = false;
        buildTopPager(0);
        buildBottomPager(0);
        return;
      }

      tableWrap.hidden = false;
      emptyNotice.hidden = true;
      const offset = (state.page - 1) * pageSize;
      const slice = matched.slice(offset, offset + pageSize);

      const frag = document.createDocumentFragment();
      for (const [id, name, title, flags, , placeId] of slice) {
        const tr = document.createElement('tr');
        const tdId = el('td', String(id), 'col-id');

        const tdName = el('td', null, 'col-name');
        const a = el('a', name, 'npc-name-link');
        a.href = new URL(`${id}.html`, detailBase).href;
        tdName.append(a);

        const mobileMeta = el('span', null, 'npc-mobile-meta');
        if (title) mobileMeta.append(el('span', `《${title}》`, 'npc-mobile-title'));
        mobileMeta.append(el('span', `#${id}`, 'npc-mobile-id'));
        tdName.append(mobileMeta);

        const tdTitle = el('td', title ? `《${title}》` : '', 'col-title');
        const tdRoles = el('td', null, 'col-roles');
        const roles = roleLabels(flags);
        if (roles.length > 0) {
          const roleWrap = el('span', null, 'npc-role-tags');
          for (const tag of roles) {
            roleWrap.append(el('span', tag, 'npc-role-badge'));
          }
          tdRoles.append(roleWrap);
        }
        const tdPlace = el('td', placeId ? (places[String(placeId)] || '') : '', 'col-place');
        tr.append(tdId, tdName, tdTitle, tdRoles, tdPlace);
        frag.append(tr);
      }

      tbody.replaceChildren(frag);
      buildTopPager(totalPages);
      buildBottomPager(totalPages);
    }

    registerIntraPopState('npcs-catalog', () => {
      state = readStateFromUrl();
      if (state.query || state.region || state.race || state.located) filtersOpen = true;
      syncControlValues();
      render({ skipUrl: true });
    }, { signal });

    render({ skipUrl: !initialLegacyLocated });
  }).catch(() => {
    // Keep SSR fallback table intact on network error.
  });
}
}

onPageMount(mountNpcCatalog);
