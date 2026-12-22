// Instant client-side filtering & sorting for the Emote catalog (/emotes/).
import { iconUrl } from './assets.js';

const page = document.querySelector('#emote-catalog-page');
const root = document.querySelector('#emote-catalog');

if (page && root && page.dataset.indexUrl) {
  const assets = new URL(page.dataset.assetRoot || './', location.href);
  const indexUrl = new URL(page.dataset.indexUrl, location.href);
  const filtersUrl = new URL(page.dataset.filtersUrl, location.href);
  const detailBase = new URL(page.dataset.detailBase || 'emotes/', location.href);

  const SOURCES = [
    ['default', '初始自带', 1],
    ['item', '演技教材', 2],
    ['quest', '任务奖励', 4],
    ['achievement', '成就', 8],
    ['other', '其他', 16],
  ];

  const FEATURES = [
    ['', '全部特性', 0],
    ['loop', '循环 / 持续姿态', 64],
    ['chair', '坐椅可用', 1],
    ['ground', '席地可用', 2],
    ['mounted', '骑乘可用', 4],
    ['weapon', '武器相关', 16 | 32],
    ['water', '水中可用', 128 | 256],
  ];

  const SORTS = [
    ['order', '游戏内顺序（默认）'],
    ['id', '编号'],
    ['name', '名称'],
    ['patch', '版本（新到旧）'],
  ];

  function formatPatch(patch) {
    if (!Number.isFinite(patch) || patch <= 1) return '';
    const major = Math.floor(patch / 100);
    const minor = patch % 100;
    return minor % 10 === 0 ? `${major}.${minor / 10}` : `${major}.${String(minor).padStart(2, '0')}`;
  }

  function readStateFromUrl() {
    const params = new URLSearchParams(location.search);
    const rawCat = params.get('cat') || 'all';
    const rawSrc = params.get('src') || '';
    const rawFeat = params.get('feat') || '';
    const rawSort = params.get('sort') || 'order';
    return {
      query: (params.get('q') || '').trim(),
      cat: ['all', '1', '2', '3'].includes(rawCat) ? rawCat : 'all',
      src: SOURCES.some(([k]) => k === rawSrc) ? rawSrc : '',
      feat: FEATURES.some(([k]) => k === rawFeat) ? rawFeat : '',
      sort: SORTS.some(([k]) => k === rawSort) ? rawSort : 'order',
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
    for (const key of ['q', 'cat', 'src', 'feat', 'sort']) next.searchParams.delete(key);
    if (state.query) next.searchParams.set('q', state.query);
    if (state.cat !== 'all') next.searchParams.set('cat', state.cat);
    if (state.src) next.searchParams.set('src', state.src);
    if (state.feat) next.searchParams.set('feat', state.feat);
    if (state.sort !== 'order') next.searchParams.set('sort', state.sort);
    return next.pathname + next.search;
  }

  function syncUrl(replace = false) {
    const target = buildUrl();
    const current = location.pathname + location.search;
    if (target === current) return;
    if (replace) history.replaceState(null, '', target);
    else history.pushState(null, '', target);
  }

  function sourceLabels(mask) {
    const out = [];
    if (mask & 1) out.push('初始自带');
    if (mask & 2) out.push('演技教材');
    if (mask & 4) out.push('任务奖励');
    if (mask & 8) out.push('成就');
    if (mask & 16) out.push('其他');
    return out;
  }

  Promise.all([
    fetch(indexUrl).then(r => r.json()),
    fetch(filtersUrl).then(r => r.json()),
  ]).then(([rows, filters]) => {
    const categories = filters.categories || { '1': '通常', '2': '特别', '3': '表情' };
    const counts = filters.counts || {};
    const catCounts = counts.categories || {};
    const collator = new Intl.Collator('zh-CN');

    const tabsBar = el('div', null, 'catalog-tabs-bar');
    const viewTabs = el('div', null, 'view-tabs');
    const tabButtons = new Map();

    const tabSpecs = [
      ['all', '全部动作', counts.total ?? rows.length],
      ...Object.entries(categories).map(([cid, label]) => [cid, label, catCounts[cid] ?? 0]),
    ];

    for (const [key, label, count] of tabSpecs) {
      const btn = el('button', label, 'emote-tab-btn');
      btn.type = 'button';
      btn.title = `${label}（${count} 条）`;
      btn.setAttribute('aria-pressed', String(state.cat === key));
      btn.addEventListener('click', () => {
        if (state.cat === key) return;
        state.cat = key;
        render({ push: true });
      });
      tabButtons.set(key, btn);
      viewTabs.append(btn);
    }

    const actions = el('div', null, 'catalog-tabs-actions');
    const statusCount = el('p', '');
    statusCount.id = 'emote-catalog-status';

    const mobileMq = window.matchMedia('(max-width: 768px)');
    let filtersOpen = !mobileMq.matches || Boolean(state.query || state.src || state.feat);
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
    const filterBox = el('div', null, 'filter-box emote-filter-box');
    const filterRow = el('div', null, 'emote-filters');

    const qField = el('label', null, 'emote-filter-field emote-filter-query');
    qField.append(el('span', '名称 / 斜杠指令 / ID'));
    const qInput = document.createElement('input');
    qInput.type = 'search';
    qInput.placeholder = '输入动作名、/指令、简写或编号…';
    qInput.value = state.query;
    qField.append(qInput);

    const srcField = el('label', null, 'emote-filter-field');
    srcField.append(el('span', '获取方式'));
    const srcSelect = document.createElement('select');
    srcSelect.append(new Option('全部来源', ''));
    for (const [key, label] of SOURCES) {
      const cnt = counts[key];
      srcSelect.append(new Option(cnt != null ? `${label} (${cnt})` : label, key));
    }
    srcSelect.value = state.src;
    srcField.append(srcSelect);

    const featField = el('label', null, 'emote-filter-field');
    featField.append(el('span', '动作特性'));
    const featSelect = document.createElement('select');
    for (const [key, label] of FEATURES) {
      featSelect.append(new Option(label, key));
    }
    featSelect.value = state.feat;
    featField.append(featSelect);

    const resetBtn = el('button', '重置筛选', 'emote-reset-btn is-hidden');
    resetBtn.type = 'button';
    resetBtn.disabled = true;
    resetBtn.tabIndex = -1;
    resetBtn.setAttribute('aria-hidden', 'true');
    resetBtn.addEventListener('click', () => {
      state.query = '';
      state.cat = 'all';
      state.src = '';
      state.feat = '';
      syncControlValues();
      render({ push: true });
    });

    filterRow.append(qField, srcField, featField, resetBtn);
    filterBox.append(filterRow);

    // Results toolbar
    const resultsToolbar = el('div', null, 'results-toolbar emote-results-toolbar');
    const sortLabel = el('label', null, 'emote-sort-label');
    sortLabel.append(el('span', '排序'));
    const sortSelect = document.createElement('select');
    sortSelect.setAttribute('aria-label', '情感动作排序方式');
    for (const [value, label] of SORTS) {
      sortSelect.append(new Option(label, value));
    }
    sortSelect.value = state.sort;
    sortLabel.append(sortSelect);
    resultsToolbar.append(sortLabel);

    function syncControlValues() {
      qInput.value = state.query;
      srcSelect.value = state.src;
      featSelect.value = state.feat;
      sortSelect.value = state.sort;
    }

    function syncFilterToggle() {
      filterBox.hidden = !filtersOpen;
      filterToggle.setAttribute('aria-expanded', String(filtersOpen));
      filterToggleText.textContent = filtersOpen ? '收起筛选' : '筛选';
      const activeFilters = (state.query ? 1 : 0) + (state.src ? 1 : 0) + (state.feat ? 1 : 0);
      filterBadge.hidden = activeFilters === 0;
      filterBadge.textContent = activeFilters > 0 ? String(activeFilters) : '';
      const hasAnyFilter = activeFilters > 0 || state.cat !== 'all';
      resetBtn.classList.toggle('is-hidden', !hasAnyFilter);
      resetBtn.disabled = !hasAnyFilter;
      resetBtn.tabIndex = hasAnyFilter ? 0 : -1;
      resetBtn.setAttribute('aria-hidden', String(!hasAnyFilter));
    }

    filterToggle.addEventListener('click', () => {
      filtersOpen = !filtersOpen;
      syncFilterToggle();
    });

    const grid = el('ul', null, 'emote-grid');
    const emptyNotice = el('p', '没有找到符合条件的情感动作。', 'catalog-empty-notice');
    emptyNotice.hidden = true;

    root.replaceChildren(tabsBar, filterBox, resultsToolbar, grid, emptyNotice);

    const commitQuery = () => {
      const nextQuery = qInput.value.trim();
      if (nextQuery === state.query) return;
      state.query = nextQuery;
      render({ push: false });
    };
    qInput.addEventListener('input', event => {
      if (event.isComposing) return;
      commitQuery();
    });
    qInput.addEventListener('compositionend', commitQuery);

    srcSelect.addEventListener('change', () => {
      state.src = srcSelect.value;
      render({ push: true });
    });
    featSelect.addEventListener('change', () => {
      state.feat = featSelect.value;
      render({ push: true });
    });
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value;
      render({ push: true });
    });

    function render({ push = false, skipUrl = false } = {}) {
      const catNum = state.cat !== 'all' ? Number(state.cat) : 0;
      const srcBit = SOURCES.find(([k]) => k === state.src)?.[2] || 0;
      const featMask = FEATURES.find(([k]) => k === state.feat)?.[2] || 0;
      const q = state.query.toLowerCase();
      const bareQ = q.startsWith('/') ? q.slice(1) : q;

      const matched = [];
      for (const row of rows) {
        const [id, name, cat, , cmdZh, cmdZhShort, cmdEn, cmdEnShort, srcMask, flags] = row;
        if (catNum && cat !== catNum) continue;
        if (srcBit && !(srcMask & srcBit)) continue;
        if (featMask && !(flags & featMask)) continue;
        if (q) {
          const hay = [
            name.toLowerCase(),
            String(id),
            (cmdZh || '').toLowerCase(),
            (cmdZhShort || '').toLowerCase(),
            (cmdEn || '').toLowerCase(),
            (cmdEnShort || '').toLowerCase(),
          ];
          const hit = hay.some(v => v && (v.includes(q) || (bareQ && v.includes(bareQ))));
          if (!hit) continue;
        }
        matched.push(row);
      }

      if (state.sort === 'id') {
        matched.sort((a, b) => a[0] - b[0]);
      } else if (state.sort === 'name') {
        matched.sort((a, b) => collator.compare(a[1], b[1]) || a[0] - b[0]);
      } else if (state.sort === 'patch') {
        matched.sort((a, b) => b[10] - a[10] || a[2] - b[2] || a[11] - b[11] || a[0] - b[0]);
      }

      if (!skipUrl) syncUrl(!push);
      syncFilterToggle();
      for (const [key, btn] of tabButtons) {
        btn.setAttribute('aria-pressed', String(state.cat === key));
      }

      statusCount.innerHTML = `共 <strong>${matched.length.toLocaleString('zh-CN')}</strong> 条`;

      if (matched.length === 0) {
        grid.replaceChildren();
        grid.hidden = true;
        emptyNotice.hidden = false;
        return;
      }

      grid.hidden = false;
      emptyNotice.hidden = true;

      const frag = document.createDocumentFragment();
      for (const row of matched) {
        const [id, name, cat, icon, cmdZh, cmdZhShort, cmdEn, cmdEnShort, srcMask, flags, patch] = row;
        const li = document.createElement('li');
        const a = el('a', null, 'emote-card');
        a.href = new URL(`${id}.html`, detailBase).href;

        const img = document.createElement('img');
        img.className = 'emote-card-icon';
        img.src = iconUrl(icon, assets);
        img.width = 40;
        img.height = 40;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.alt = '';

        const body = el('span', null, 'emote-card-body');
        const head = el('span', null, 'emote-card-head');
        head.append(
          el('span', name, 'emote-card-name'),
          el('span', categories[String(cat)] || '', 'emote-card-cat'),
        );

        const cmds = el('span', null, 'emote-card-cmds');
        if (cmdZh) cmds.append(el('span', cmdZhShort ? `${cmdZh} (${cmdZhShort})` : cmdZh));
        if (cmdEn) cmds.append(el('span', cmdEnShort ? `${cmdEn} (${cmdEnShort})` : cmdEn));

        const meta = el('span', null, 'emote-card-meta');
        for (const tag of sourceLabels(srcMask)) {
          meta.append(el('span', tag, 'emote-badge emote-badge-accent'));
        }
        if (flags & 64) meta.append(el('span', '循环', 'emote-badge'));
        const patchLabel = formatPatch(patch);
        if (patchLabel) meta.append(el('span', patchLabel, 'emote-badge'));

        body.append(head, cmds, meta);
        a.append(img, body);
        li.append(a);
        frag.append(li);
      }

      grid.replaceChildren(frag);
    }

    window.addEventListener('popstate', () => {
      state = readStateFromUrl();
      if (state.query || state.src || state.feat) filtersOpen = true;
      syncControlValues();
      render({ skipUrl: true });
    });

    render({ skipUrl: true });
  }).catch(() => {
    // Keep SSR fallback list intact on network error.
  });
}
