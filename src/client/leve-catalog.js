// Instant client-side filtering, sorting & pagination for the Leve catalog (/leves/).
import { createQuestRow } from './quest-ui.js';

const page = document.querySelector('#leve-catalog-page');
const root = document.querySelector('#leve-catalog');

if (page && root && page.dataset.indexUrl) {
  const assetRoot = new URL(page.dataset.assetRoot || './', location.href);
  const indexUrl = new URL(page.dataset.indexUrl, location.href);
  const filtersUrl = new URL(page.dataset.filtersUrl, location.href);
  const detailBase = new URL(page.dataset.detailBase || 'leves/', location.href);
  const pageSize = Math.max(1, Number(page.dataset.pageSize || 50));

  const TABS = [
    ['all', '全部'],
    ['craft', '制作'],
    ['gathering', '采集'],
    ['battle', '战斗'],
    ['company', '军队'],
  ];

  const CATEGORY_LABELS = {
    craft: '制作',
    gathering: '采集',
    battle: '战斗',
    company: '军队',
  };

  const EXP_PREFIX = {
    '0': '2.0',
    '1': '3.0',
    '2': '4.0',
    '3': '5.0',
    '4': '6.0',
    '5': '7.0',
  };

  const SORTS = [
    ['level-asc', '等级升序（默认）'],
    ['level-desc', '等级降序'],
    ['exp-desc', '基础经验降序'],
    ['gil-desc', '基础金币降序'],
  ];

  function readStateFromUrl() {
    const params = new URLSearchParams(location.search);
    const rawTab = params.get('tab');
    const rawSort = params.get('sort');
    return {
      query: (params.get('q') || '').trim(),
      tab: TABS.some(([k]) => k === rawTab) ? rawTab : 'all',
      type: params.get('type') || '',
      exp: params.get('exp') || '',
      place: params.get('place') || '',
      large: params.get('large') === '1' || params.get('large') === 'true',
      repeat: params.get('repeat') === '1' || params.get('repeat') === 'true',
      sort: SORTS.some(([k]) => k === rawSort) ? rawSort : 'level-asc',
      page: Math.max(1, Number(params.get('page')) || 1),
    };
  }

  let state = readStateFromUrl();

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function buildUrl() {
    const next = new URL(location.href);
    for (const key of ['q', 'tab', 'type', 'exp', 'place', 'large', 'repeat', 'sort', 'page']) {
      next.searchParams.delete(key);
    }
    if (state.query) next.searchParams.set('q', state.query);
    if (state.tab !== 'all') next.searchParams.set('tab', state.tab);
    if (state.type) next.searchParams.set('type', state.type);
    if (state.exp) next.searchParams.set('exp', state.exp);
    if (state.place) next.searchParams.set('place', state.place);
    if (state.large) next.searchParams.set('large', '1');
    if (state.repeat) next.searchParams.set('repeat', '1');
    if (state.sort !== 'level-asc') next.searchParams.set('sort', state.sort);
    if (state.page > 1) next.searchParams.set('page', String(state.page));
    return next.pathname + next.search;
  }

  function syncUrl(replace = false) {
    const target = buildUrl();
    const current = location.pathname + location.search;
    if (target === current) return;
    if (replace) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
  }

  function pageWindow(current, total) {
    const start = Math.max(1, Math.min(current - 2, total - 4));
    const pages = new Set([1, total]);
    for (let n = start; n <= Math.min(start + 4, total); n++) pages.add(n);
    return [...pages].sort((a, b) => a - b);
  }

  function formatExpLabel(expKey, expansions) {
    const prefix = EXP_PREFIX[expKey] || '';
    const name = expansions[expKey] || '';
    return prefix && name ? `${prefix} ${name}` : (name || prefix || expKey);
  }

  Promise.all([
    fetch(indexUrl).then(r => r.json()),
    fetch(filtersUrl).then(r => r.json()),
  ]).then(([rows, filters]) => {
    const assignTypes = filters.assignmentTypes || {};
    const expansions = filters.expansions || {};
    const places = filters.places || {};
    const issuedPlaces = filters.issuedPlaces || [];

    // Unified App-Shell sticky tabs bar (pure text, no parenthesized counts)
    const tabsBar = el('div', null, 'catalog-tabs-bar');
    const viewTabs = el('div', null, 'view-tabs');
    const tabButtons = new Map();

    for (const [key, label] of TABS) {
      const btn = el('button', label, 'leve-tab-btn');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(state.tab === key));
      btn.addEventListener('click', () => {
        if (state.tab === key) return;
        state.tab = key;
        state.page = 1;
        rebuildTypeOptions();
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
      state.query || state.type || state.exp || state.place || state.large || state.repeat,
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

    // Filter controls (non-jumping layout with reserved reset button slot)
    const filterBox = el('div', null, 'filter-box leve-filter-box');
    const filterRow = el('div', null, 'leve-filters');

    const qField = el('label', null, 'leve-filter-field leve-filter-query');
    qField.append(el('span', '名称 / 委托人 / 交纳物品 / ID'));
    const qInput = document.createElement('input');
    qInput.type = 'search';
    qInput.placeholder = '输入理符名、委托人、交纳物品或编号…';
    qInput.value = state.query;
    qField.append(qInput);

    const typeField = el('label', null, 'leve-filter-field');
    typeField.append(el('span', '职业 / 类别'));
    const typeSelect = document.createElement('select');
    typeField.append(typeSelect);

    function rebuildTypeOptions() {
      typeSelect.replaceChildren(new Option('全部类别', ''));
      const entries = Object.entries(assignTypes)
        .filter(([, meta]) => state.tab === 'all' || meta.category === state.tab)
        .sort((a, b) => Number(a[0]) - Number(b[0]));
      let validCurrent = false;
      for (const [tid, meta] of entries) {
        if (tid === state.type) validCurrent = true;
        typeSelect.append(new Option(meta.name, tid));
      }
      if (state.type && !validCurrent) state.type = '';
      typeSelect.value = state.type;
    }
    rebuildTypeOptions();

    const expField = el('label', null, 'leve-filter-field');
    expField.append(el('span', '资料片'));
    const expSelect = document.createElement('select');
    expSelect.append(new Option('全部资料片', ''));
    for (const expKey of Object.keys(expansions).sort((a, b) => Number(a) - Number(b))) {
      expSelect.append(new Option(formatExpLabel(expKey, expansions), expKey));
    }
    expSelect.value = state.exp;
    expField.append(expSelect);

    const placeField = el('label', null, 'leve-filter-field');
    placeField.append(el('span', '发行据点'));
    const placeSelect = document.createElement('select');
    placeSelect.append(new Option('全部据点', ''));
    const placesByExp = new Map();
    for (const item of issuedPlaces) {
      const ek = String(item.expansion);
      if (!placesByExp.has(ek)) placesByExp.set(ek, []);
      placesByExp.get(ek).push(item);
    }
    for (const ek of [...placesByExp.keys()].sort((a, b) => Number(a) - Number(b))) {
      const group = document.createElement('optgroup');
      group.label = formatExpLabel(ek, expansions);
      for (const item of placesByExp.get(ek)) {
        group.append(new Option(item.name, String(item.id)));
      }
      placeSelect.append(group);
    }
    placeSelect.value = state.place;
    placeField.append(placeSelect);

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

    const repeatSwitch = el('button', '仅可连交', 'filter-switch leve-switch');
    repeatSwitch.type = 'button';
    repeatSwitch.setAttribute('role', 'switch');
    repeatSwitch.setAttribute('aria-checked', String(state.repeat));
    repeatSwitch.title = '仅显示支持连续交纳（最多 3 次 / 6 次）的理符';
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
      rebuildTypeOptions();
      syncControlValues();
      render({ push: true });
    });

    filterRow.append(qField, typeField, expField, placeField, largeSwitch, repeatSwitch, resetBtn);
    filterBox.append(filterRow);

    // Results toolbar (sort + top compact pager)
    const resultsToolbar = el('div', null, 'results-toolbar leve-results-toolbar');
    const sortLabel = el('label', null, 'leve-sort-label');
    sortLabel.append(el('span', '排序'));
    const sortSelect = document.createElement('select');
    sortSelect.setAttribute('aria-label', '理符排序方式');
    for (const [value, label] of SORTS) {
      sortSelect.append(new Option(label, value));
    }
    sortSelect.value = state.sort;
    sortLabel.append(sortSelect);

    const topPager = el('nav', null, 'leve-top-pager');
    topPager.setAttribute('aria-label', '理符顶部分页');
    topPager.hidden = true;
    resultsToolbar.append(sortLabel, topPager);

    function syncControlValues() {
      qInput.value = state.query;
      typeSelect.value = state.type;
      expSelect.value = state.exp;
      placeSelect.value = state.place;
      largeSwitch.setAttribute('aria-checked', String(state.large));
      repeatSwitch.setAttribute('aria-checked', String(state.repeat));
      sortSelect.value = state.sort;
    }

    function syncFilterToggle() {
      filterBox.hidden = !filtersOpen;
      filterToggle.setAttribute('aria-expanded', String(filtersOpen));
      filterToggleText.textContent = filtersOpen ? '收起筛选' : '筛选';
      const activeFilters =
        (state.query ? 1 : 0) +
        (state.type ? 1 : 0) +
        (state.exp ? 1 : 0) +
        (state.place ? 1 : 0) +
        (state.large ? 1 : 0) +
        (state.repeat ? 1 : 0);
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

    const listEl = el('ul', null, 'relation-rows leve-catalog-list');
    const emptyNotice = el('p', '没有找到符合条件的理符任务。', 'catalog-empty-notice');
    emptyNotice.hidden = true;
    const pager = el('nav', null, 'pagination');
    pager.setAttribute('aria-label', '理符目录分页');

    root.replaceChildren(tabsBar, filterBox, resultsToolbar, listEl, emptyNotice, pager);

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

    typeSelect.addEventListener('change', () => {
      state.type = typeSelect.value;
      state.page = 1;
      render({ push: true });
    });
    expSelect.addEventListener('change', () => {
      state.exp = expSelect.value;
      state.page = 1;
      render({ push: true });
    });
    placeSelect.addEventListener('change', () => {
      state.place = placeSelect.value;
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

    function render({ push = false, skipUrl = false } = {}) {
      for (const [key, btn] of tabButtons) {
        btn.setAttribute('aria-pressed', String(state.tab === key));
      }
      syncFilterToggle();

      const q = state.query.toLowerCase();
      const typeFilter = state.type ? Number(state.type) : 0;
      const expFilter = state.exp !== '' ? Number(state.exp) : -1;
      const placeFilter = state.place ? Number(state.place) : 0;

      const filtered = [];
      for (const row of rows) {
        const [
          id, name, , cat, assignType, exp, issuedPlaceId,
          allowanceCost, repeats, , , clientName, turnInName,
        ] = row;
        if (state.tab !== 'all' && cat !== state.tab) continue;
        if (typeFilter && assignType !== typeFilter) continue;
        if (expFilter >= 0 && exp !== expFilter) continue;
        if (placeFilter && issuedPlaceId !== placeFilter) continue;
        if (state.large && allowanceCost <= 1) continue;
        if (state.repeat && repeats <= 0) continue;
        if (q) {
          const hit =
            String(id).includes(q) ||
            (name && name.toLowerCase().includes(q)) ||
            (clientName && clientName.toLowerCase().includes(q)) ||
            (turnInName && turnInName.toLowerCase().includes(q));
          if (!hit) continue;
        }
        filtered.push(row);
      }

      if (state.sort === 'level-desc') {
        filtered.sort((a, b) => b[2] - a[2] || a[0] - b[0]);
      } else if (state.sort === 'exp-desc') {
        filtered.sort((a, b) => b[9] - a[9] || b[2] - a[2] || a[0] - b[0]);
      } else if (state.sort === 'gil-desc') {
        filtered.sort((a, b) => b[10] - a[10] || b[2] - a[2] || a[0] - b[0]);
      } else {
        filtered.sort((a, b) => a[2] - b[2] || a[0] - b[0]);
      }

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      if (state.page > totalPages) state.page = totalPages;

      const isFiltered = total !== rows.length;
      statusCount.innerHTML = isFiltered
        ? `找到 <strong>${total.toLocaleString('zh-CN')}</strong> / ${rows.length.toLocaleString('zh-CN')} 条`
        : `共 <strong>${rows.length.toLocaleString('zh-CN')}</strong> 条`;

      const start = (state.page - 1) * pageSize;
      const slice = filtered.slice(start, start + pageSize);

      const frag = document.createDocumentFragment();
      for (const row of slice) {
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
        if (repeats > 0) tags.push(`连交 ×${repeats + 1}`);
        if (expReward > 0) tags.push(`${expReward.toLocaleString('zh-CN')} EXP`);
        if (gilReward > 0) tags.push(`${gilReward.toLocaleString('zh-CN')} Gil`);

        frag.append(createQuestRow({
          href: new URL(`${id}.html`, detailBase).href,
          questName: name,
          level,
          questIcon: 'leve',
          genreName: placeName,
          roleLabel,
          tags,
        }, { assetRoot }));
      }
      listEl.replaceChildren(frag);
      listEl.hidden = slice.length === 0;
      emptyNotice.hidden = slice.length > 0;

      buildTopPager(totalPages);
      buildBottomPager(totalPages);
      if (!skipUrl) syncUrl(!push);
    }

    window.addEventListener('popstate', () => {
      state = readStateFromUrl();
      rebuildTypeOptions();
      syncControlValues();
      render({ skipUrl: true });
    });

    render({ skipUrl: true });
  }).catch(() => {
    // Keep static SSR fallback visible on network error.
  });
}
