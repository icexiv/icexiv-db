// Instant client-side filtering & pagination for the NPC catalog (/npcs/).

const page = document.querySelector('#npc-catalog-page');
const root = document.querySelector('#npc-catalog');

if (page && root && page.dataset.indexUrl) {
  const indexUrl = new URL(page.dataset.indexUrl, location.href);
  const filtersUrl = new URL(page.dataset.filtersUrl, location.href);
  const detailBase = new URL(page.dataset.detailBase || 'npcs/', location.href);
  const pageSize = Math.max(1, Number(page.dataset.pageSize || 100));

  const TABS = [
    ['all', '全部 NPC', 0],
    ['located', '有坐标', 1],
    ['shop', '商店', 2],
    ['quest', '任务', 4],
    ['tt', '九宫幻卡', 8],
    ['sat', '老主顾', 16],
  ];

  const params = new URLSearchParams(location.search);
  const state = {
    query: (params.get('q') || '').trim(),
    tab: TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'all',
    region: params.get('region') || '',
    race: params.get('race') || '',
    page: Math.max(1, Number(params.get('page')) || 1),
  };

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
    return out;
  }

  function syncUrl() {
    const next = new URL(location.href);
    for (const key of ['q', 'tab', 'region', 'race', 'page']) next.searchParams.delete(key);
    if (state.query) next.searchParams.set('q', state.query);
    if (state.tab !== 'all') next.searchParams.set('tab', state.tab);
    if (state.region) next.searchParams.set('region', state.region);
    if (state.race) next.searchParams.set('race', state.race);
    if (state.page > 1) next.searchParams.set('page', String(state.page));
    history.replaceState(null, '', next.pathname + next.search);
  }

  Promise.all([
    fetch(indexUrl).then(r => r.json()),
    fetch(filtersUrl).then(r => r.json()),
  ]).then(([rows, filters]) => {
    const places = filters.places || {};
    const regions = filters.regions || {};
    const races = filters.races || {};
    const counts = filters.counts || {};

    // Unified App-Shell tabs bar (1:1 consistent with 物品图鉴 & 任务图鉴)
    const tabsBar = el('div', null, 'catalog-tabs-bar');
    const viewTabs = el('div', null, 'view-tabs');
    const tabButtons = new Map();
    const countMap = {
      all: counts.total ?? rows.length,
      located: counts.located ?? 0,
      shop: counts.shop ?? 0,
      quest: counts.quest ?? 0,
      tt: counts.tripleTriad ?? 0,
      sat: counts.satisfaction ?? 0,
    };

    for (const [key, label] of TABS) {
      const btn = el('button', `${label} (${(countMap[key] || 0).toLocaleString('zh-CN')})`, 'npc-tab-btn');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(state.tab === key));
      btn.addEventListener('click', () => {
        state.tab = key;
        state.page = 1;
        render();
      });
      tabButtons.set(key, btn);
      viewTabs.append(btn);
    }

    const actions = el('div', null, 'catalog-tabs-actions');
    const statusCount = el('p', '');
    statusCount.id = 'npc-catalog-status';

    const mobileMq = window.matchMedia('(max-width: 768px)');
    let filtersOpen = !mobileMq.matches || Boolean(state.query || state.region || state.race);
    const filterToggle = el('button', null, 'catalog-filter-toggle');
    filterToggle.type = 'button';
    const filterIcon = el('span', null, 'catalog-filter-icon');
    filterIcon.setAttribute('aria-hidden', 'true');
    filterIcon.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3.5h12l-4.5 5.2v4.3l-3-1.5V8.7L2 3.5z"/></svg>';
    const filterToggleText = el('span', filtersOpen ? '收起筛选' : '筛选');
    const filterBadge = el('span', '', 'catalog-filter-badge');
    filterBadge.hidden = true;
    const filterChevron = el('span', null, 'catalog-filter-chevron');
    filterChevron.setAttribute('aria-hidden', 'true');
    filterChevron.innerHTML = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>';
    filterToggle.append(filterIcon, filterToggleText, filterBadge, filterChevron);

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
    for (const [rid, rname] of Object.entries(regions).sort((a, b) => a[1].localeCompare(b[1], 'zh-CN'))) {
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

    const resetBtn = el('button', '重置筛选', 'npc-reset-btn');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      state.query = '';
      state.tab = 'all';
      state.region = '';
      state.race = '';
      state.page = 1;
      qInput.value = '';
      regionSelect.value = '';
      raceSelect.value = '';
      render();
    });

    filterRow.append(qField, regionField, raceField, resetBtn);
    filterBox.append(filterRow);

    function syncFilterToggle() {
      filterBox.hidden = !filtersOpen;
      filterToggle.setAttribute('aria-expanded', String(filtersOpen));
      filterToggleText.textContent = filtersOpen ? '收起筛选' : '筛选';
      const activeCount = (state.query ? 1 : 0) + (state.region ? 1 : 0) + (state.race ? 1 : 0);
      filterBadge.hidden = activeCount === 0;
      filterBadge.textContent = activeCount > 0 ? String(activeCount) : '';
    }
    filterToggle.addEventListener('click', () => {
      filtersOpen = !filtersOpen;
      syncFilterToggle();
    });

    const tableWrap = el('div', null, 'table-scroll');
    const table = document.createElement('table');
    table.className = 'npc-list-table';
    table.innerHTML = '<thead><tr><th scope="col">编号</th><th scope="col">名称</th><th scope="col">称号</th><th scope="col">功能</th><th scope="col">主要地点</th></tr></thead>';
    const tbody = document.createElement('tbody');
    table.append(tbody);
    tableWrap.append(table);

    const pager = el('nav', null, 'pagination');
    pager.setAttribute('aria-label', 'NPC 目录分页');

    root.replaceChildren(tabsBar, filterBox, tableWrap, pager);

    qInput.addEventListener('input', () => {
      state.query = qInput.value.trim();
      state.page = 1;
      render();
    });
    regionSelect.addEventListener('change', () => {
      state.region = regionSelect.value;
      state.page = 1;
      render();
    });
    raceSelect.addEventListener('change', () => {
      state.race = raceSelect.value;
      state.page = 1;
      render();
    });

    function buildPager(totalPages) {
      pager.replaceChildren();
      if (totalPages <= 1) return;
      const go = p => {
        state.page = p;
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      if (state.page > 1) {
        const prev = el('button', '上一页');
        prev.type = 'button';
        prev.addEventListener('click', () => go(state.page - 1));
        pager.append(prev);
      }
      const start = Math.max(1, Math.min(state.page - 2, totalPages - 4));
      const pages = new Set([1, totalPages]);
      for (let n = start; n <= Math.min(start + 4, totalPages); n++) pages.add(n);
      const sorted = [...pages].sort((a, b) => a - b);
      for (let i = 0; i < sorted.length; i++) {
        const n = sorted[i];
        if (i > 0) {
          const gap = n - sorted[i - 1];
          if (gap > 2) pager.append(el('span', '…'));
          else if (gap === 2) {
            const mid = el('button', String(n - 1));
            mid.type = 'button';
            mid.addEventListener('click', () => go(n - 1));
            pager.append(mid);
          }
        }
        if (n === state.page) {
          const cur = el('strong', String(n));
          cur.setAttribute('aria-current', 'page');
          pager.append(cur);
        } else {
          const btn = el('button', String(n));
          btn.type = 'button';
          btn.addEventListener('click', () => go(n));
          pager.append(btn);
        }
      }
      if (state.page < totalPages) {
        const next = el('button', '下一页');
        next.type = 'button';
        next.addEventListener('click', () => go(state.page + 1));
        pager.append(next);
      }
    }

    function render() {
      syncUrl();
      syncFilterToggle();
      for (const [key, btn] of tabButtons) {
        btn.setAttribute('aria-pressed', String(state.tab === key));
      }

      const tabBit = TABS.find(([k]) => k === state.tab)?.[2] || 0;
      const q = state.query.toLowerCase();
      const regionNum = state.region ? Number(state.region) : 0;
      const raceNum = state.race ? Number(state.race) : 0;

      const matched = [];
      for (const row of rows) {
        const [id, name, title, flags, race, placeId, regionId] = row;
        if (tabBit && !(flags & tabBit)) continue;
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

      const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
      if (state.page > totalPages) state.page = totalPages;
      const offset = (state.page - 1) * pageSize;
      const slice = matched.slice(offset, offset + pageSize);

      statusCount.innerHTML = matched.length > 0
        ? `共 <strong>${matched.length.toLocaleString('zh-CN')}</strong> 条 · 第 ${state.page} / ${totalPages} 页`
        : '共 <strong>0</strong> 条';

      const frag = document.createDocumentFragment();
      if (slice.length === 0) {
        const tr = document.createElement('tr');
        const td = el('td', '没有找到符合条件的 NPC。', 'muted');
        td.colSpan = 5;
        tr.append(td);
        frag.append(tr);
      } else {
        for (const [id, name, title, flags, , placeId] of slice) {
          const tr = document.createElement('tr');
          const tdId = el('td', String(id), 'numeric');
          const tdName = document.createElement('td');
          const a = el('a', name);
          a.href = new URL(`${id}.html`, detailBase).href;
          tdName.append(a);

          const tdTitle = el('td', title ? `《${title}》` : '', 'muted');
          const tdRoles = document.createElement('td');
          const roleWrap = el('span', null, 'npc-role-tags');
          for (const tag of roleLabels(flags)) {
            roleWrap.append(el('span', tag, 'relation-badge'));
          }
          tdRoles.append(roleWrap);
          const tdPlace = el('td', placeId ? (places[String(placeId)] || '') : '', 'muted');
          tr.append(tdId, tdName, tdTitle, tdRoles, tdPlace);
          frag.append(tr);
        }
      }
      tbody.replaceChildren(frag);
      buildPager(totalPages);
    }

    render();
  }).catch(() => {
    // Keep SSR fallback table intact on network error.
  });
}
