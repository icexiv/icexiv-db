// Instant client-side filtering, version grouping & sorting for the Emote catalog (/emotes/).
import { iconUrl } from './assets.js';
import { onPageMount } from './page-lifecycle.js';
import { createQuestIcon, questDetailHref } from './quest-ui.js';
import { pushAppState, registerIntraPopState, replaceAppState } from './router-history.js';

const emoteDataCache = new Map();

function mountEmoteCatalog(signal) {
const page = document.querySelector('#emote-catalog-page');
const root = document.querySelector('#emote-catalog');

if (page && root && page.dataset.indexUrl) {
  const assets = new URL(page.dataset.assetRoot || './', location.href);
  const indexUrl = new URL(page.dataset.indexUrl, location.href);
  const filtersUrl = new URL(page.dataset.filtersUrl, location.href);
  const detailBase = new URL(page.dataset.detailBase || 'emotes/', location.href);
  const itemBase = new URL(page.dataset.itemBase || 'items/', assets);

  function questHref(questId) {
    return questDetailHref(questId, assets);
  }

  const FALLBACK_VERSION = '5.5 以前';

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
    ['chair', '坐椅子上时可用', 1],
    ['ground', '坐在地面时可用', 2],
    ['mounted', '骑乘时可用', 4],
    ['swimming', '在水面时可用', 128],
    ['diving', '在水下时可用', 256],
    ['water', '水中可用（水面 / 水下）', 128 | 256],
    ['weapon', '武器相关', 16 | 32],
  ];

  // Ordered feature icons displayed on catalog cards (matching ui/uld/emote_hr1.tex + loop/weapon).
  const CARD_FLAGS = [
    { bit: 64, icon: 'loop', label: '循环 / 持续姿态', accent: true },
    { bit: 1, icon: 'chair', label: '坐椅子上时可用', accent: false },
    { bit: 2, icon: 'ground', label: '坐在地面时可用', accent: false },
    { bit: 4, icon: 'mounted', label: '骑乘时可用', accent: false },
    { bit: 128, icon: 'swimming', label: '在水面时可用', accent: false },
    { bit: 256, icon: 'diving', label: '在水下时可用', accent: false },
    { bit: 16, icon: 'weapon', label: '亮出武器', accent: false },
    { bit: 32, icon: 'weapon', label: '收回武器', accent: false },
  ];

  const SORTS = [
    ['order', '游戏内顺序（默认）'],
    ['patch', '版本 · 从新到旧'],
    ['patch-asc', '版本 · 从旧到新'],
    ['id', '编号'],
    ['name', '名称'],
  ];

  function formatNativePatch(patch) {
    if (!Number.isFinite(patch) || patch <= 1) return FALLBACK_VERSION;
    const major = Math.floor(patch / 100);
    const minor = patch % 100;
    return minor % 10 === 0 ? `${major}.${minor / 10}` : `${major}.${String(minor).padStart(2, '0')}`;
  }

  function versionLabelOf(row) {
    return row[12] || formatNativePatch(row[10]);
  }

  function versionMajor(label) {
    if (!label || label === FALLBACK_VERSION) return '';
    const m = label.match(/^(\d+)\./);
    return m ? m[1] : '';
  }

  function versionRankFallback(label) {
    if (!label || label === FALLBACK_VERSION) return 0;
    const num = label.match(/^(\d+)\.(\d+)(.*)$/);
    if (num) {
      const major = Number(num[1]);
      const minor = num[2].length === 1 ? Number(num[2]) * 10 : Number(num[2]);
      const precision = num[3].trim() ? 1 : 2;
      return major * 1000 + minor * 10 + precision;
    }
    const exp = label.match(/^(\d+)\.x$/);
    if (exp) return Number(exp[1]) * 1000;
    return 0;
  }

  function readStateFromUrl(validPatches) {
    const params = new URLSearchParams(location.search);
    const rawCat = params.get('cat') || 'all';
    const rawSrc = params.get('src') || '';
    const rawFeat = params.get('feat') || '';
    const rawPatch = params.get('patch') || '';
    const rawSort = params.get('sort') || 'order';
    return {
      query: (params.get('q') || '').trim(),
      cat: ['all', '1', '2', '3'].includes(rawCat) ? rawCat : 'all',
      src: SOURCES.some(([k]) => k === rawSrc) ? rawSrc : '',
      feat: FEATURES.some(([k]) => k === rawFeat) ? rawFeat : '',
      patch: validPatches && !validPatches.has(rawPatch) ? '' : rawPatch,
      byPatch: params.get('versions') === '1',
      sort: SORTS.some(([k]) => k === rawSort) ? rawSort : 'order',
    };
  }

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function fallbackSourceLabel(mask) {
    if (mask & 2) return '演技教材';
    if (mask & 4) return '任务奖励';
    if (mask & 8) return '成就';
    if (mask & 1) return '初始自带';
    return '特殊解锁';
  }

  function achievementIconHref(key) {
    const safe = typeof key === 'string' && /^[A-Za-z0-9_-]+$/.test(key) ? key : 'default';
    return new URL(`achievement-icons/${safe}.png`, assets).href;
  }

  function makeSourceImg(src, size, extraClass) {
    const img = document.createElement('img');
    img.className = extraClass ? `emote-src-img ${extraClass}` : 'emote-src-img';
    img.src = src;
    img.width = size;
    img.height = size;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    return img;
  }

  function makeSourceLink(href, label, title, className, iconNode, questIconKey) {
    const a = el('a', null, className);
    a.href = href;
    a.title = title;
    if (questIconKey) a.dataset.questIcon = questIconKey;
    if (iconNode) a.append(iconNode);
    const arrow = el('span', '↗', 'emote-src-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    a.append(el('span', label, 'emote-src-label'), arrow);
    return a;
  }

  const cacheKey = `${indexUrl.href}|${filtersUrl.href}`;
  let dataPromise = emoteDataCache.get(cacheKey);
  if (!dataPromise) {
    dataPromise = Promise.all([
      fetch(indexUrl).then(r => r.json()),
      fetch(filtersUrl).then(r => r.json()),
    ]).catch(err => {
      emoteDataCache.delete(cacheKey);
      throw err;
    });
    emoteDataCache.set(cacheKey, dataPromise);
  }
  dataPromise.then(([rows, filters]) => {
    if (signal.aborted || !root.isConnected) return;
    const categories = filters.categories || { '1': '通常', '2': '特别', '3': '表情' };
    const counts = filters.counts || {};
    const catCounts = counts.categories || {};
    const collator = new Intl.Collator('zh-CN');

    // Build version ordering map & valid patch filter values from filters.json (with safe fallback)
    const versionOrder = Array.isArray(filters.versionOrder) && filters.versionOrder.length > 0
      ? filters.versionOrder
      : [...new Set(rows.map(versionLabelOf))].sort((a, b) => versionRankFallback(a) - versionRankFallback(b));
    const versionRank = new Map(versionOrder.map((label, idx) => [label, idx]));
    const rankOf = label => versionRank.get(label) ?? versionRankFallback(label);

    const versionEntries = Array.isArray(filters.versions) && filters.versions.length > 0
      ? filters.versions
      : [...versionOrder].reverse().map(label => [label, rows.filter(r => versionLabelOf(r) === label).length]);
    const expansionEntries = Array.isArray(filters.expansions) ? filters.expansions : [];

    const validPatches = new Set(['']);
    for (const [maj] of expansionEntries) validPatches.add(String(maj));
    for (const [ver] of versionEntries) validPatches.add(String(ver));

    let state = readStateFromUrl(validPatches);

    function buildUrl() {
      const next = new URL(location.href);
      for (const key of ['q', 'cat', 'src', 'feat', 'patch', 'versions', 'sort']) {
        next.searchParams.delete(key);
      }
      if (state.query) next.searchParams.set('q', state.query);
      if (state.cat !== 'all') next.searchParams.set('cat', state.cat);
      if (state.src) next.searchParams.set('src', state.src);
      if (state.feat) next.searchParams.set('feat', state.feat);
      if (state.patch) next.searchParams.set('patch', state.patch);
      if (state.byPatch) next.searchParams.set('versions', '1');
      if (state.sort !== 'order') next.searchParams.set('sort', state.sort);
      return next.pathname + next.search;
    }

    function syncUrl(replace = false) {
      const target = buildUrl();
      const current = location.pathname + location.search;
      if (target === current) return;
      if (replace) replaceAppState(null, target);
      else pushAppState(null, target);
    }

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
    let filtersOpen = !mobileMq.matches || Boolean(state.query || state.src || state.feat || state.patch);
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

    // Filter controls (keep 获取方式 as the first <select> for consistency & test stability)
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

    const patchField = el('label', null, 'emote-filter-field');
    patchField.append(el('span', '收录版本'));
    const patchSelect = document.createElement('select');
    patchSelect.setAttribute('aria-label', '按收录版本筛选');
    patchSelect.append(new Option('全部版本', ''));
    const versionsByMajor = new Map();
    const otherVersions = [];
    for (const [ver, cnt] of versionEntries) {
      const maj = versionMajor(ver);
      if (maj) {
        if (!versionsByMajor.has(maj)) versionsByMajor.set(maj, []);
        versionsByMajor.get(maj).push([ver, cnt]);
      } else {
        otherVersions.push([ver, cnt]);
      }
    }
    for (const [maj, expLabel, expCount] of expansionEntries) {
      const group = document.createElement('optgroup');
      group.label = expLabel;
      group.append(new Option(`全部 ${maj}.x (${expCount})`, String(maj)));
      for (const [ver, cnt] of versionsByMajor.get(String(maj)) || []) {
        group.append(new Option(`${ver} (${cnt})`, ver));
      }
      patchSelect.append(group);
    }
    if (otherVersions.length > 0) {
      const group = document.createElement('optgroup');
      group.label = '早期 / 未细分版本';
      for (const [ver, cnt] of otherVersions) {
        group.append(new Option(`${ver} (${cnt})`, ver));
      }
      patchSelect.append(group);
    }
    patchSelect.value = state.patch;
    patchField.append(patchSelect);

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
      state.patch = '';
      syncControlValues();
      render({ push: true });
    });

    filterRow.append(qField, srcField, featField, patchField, resetBtn);
    filterBox.append(filterRow);

    // Results toolbar (aligned with /items/: version-grouping toggle on left, sort select on right)
    const resultsToolbar = el('div', null, 'results-toolbar emote-results-toolbar');
    const groupBtn = el('button', '按照版本分组', 'emote-group-btn');
    groupBtn.type = 'button';
    groupBtn.setAttribute('aria-pressed', String(state.byPatch));
    groupBtn.addEventListener('click', () => {
      state.byPatch = !state.byPatch;
      render({ push: true });
    });

    const sortLabel = el('label', null, 'emote-sort-label');
    sortLabel.append(el('span', '排序'));
    const sortSelect = document.createElement('select');
    sortSelect.setAttribute('aria-label', '情感动作排序方式');
    for (const [value, label] of SORTS) {
      sortSelect.append(new Option(label, value));
    }
    sortSelect.value = state.sort;
    sortLabel.append(sortSelect);
    resultsToolbar.append(groupBtn, sortLabel);

    function syncControlValues() {
      qInput.value = state.query;
      srcSelect.value = state.src;
      featSelect.value = state.feat;
      patchSelect.value = state.patch;
      sortSelect.value = state.sort;
    }

    function syncFilterToggle() {
      filterBox.hidden = !filtersOpen;
      filterToggle.setAttribute('aria-expanded', String(filtersOpen));
      filterToggleText.textContent = filtersOpen ? '收起筛选' : '筛选';
      const activeFilters =
        (state.query ? 1 : 0) +
        (state.src ? 1 : 0) +
        (state.feat ? 1 : 0) +
        (state.patch ? 1 : 0);
      filterBadge.hidden = activeFilters === 0;
      filterBadge.textContent = activeFilters > 0 ? String(activeFilters) : '';
      const hasAnyFilter = activeFilters > 0 || state.cat !== 'all';
      resetBtn.classList.toggle('is-hidden', !hasAnyFilter);
      resetBtn.disabled = !hasAnyFilter;
      resetBtn.tabIndex = hasAnyFilter ? 0 : -1;
      resetBtn.setAttribute('aria-hidden', String(!hasAnyFilter));
      groupBtn.setAttribute('aria-pressed', String(state.byPatch));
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
    patchSelect.addEventListener('change', () => {
      state.patch = patchSelect.value;
      render({ push: true });
    });
    sortSelect.addEventListener('change', () => {
      state.sort = sortSelect.value;
      render({ push: true });
    });

    function buildCard(row) {
      const [id, name, cat, icon, cmdZh, , cmdEn, , srcMask, flags] = row;
      const versionLabel = versionLabelOf(row);
      const srcInfo = row[13] && typeof row[13] === 'object' ? row[13] : null;
      const li = document.createElement('li');
      const card = el('article', null, 'emote-card');
      card.dataset.emoteId = String(id);

      const img = document.createElement('img');
      img.className = 'emote-card-icon';
      img.src = iconUrl(icon, assets);
      img.width = 40;
      img.height = 40;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.alt = '';

      const body = el('div', null, 'emote-card-body');
      const head = el('div', null, 'emote-card-head');
      const titleLink = el('a', name, 'emote-card-link');
      titleLink.href = new URL(`${id}.html`, detailBase).href;
      const catLabel = categories[String(cat)] || '';
      const headMeta = !state.byPatch && versionLabel && versionLabel !== FALLBACK_VERSION
        ? `${versionLabel} · ${catLabel}`
        : catLabel;
      head.append(
        titleLink,
        el('span', headMeta, 'emote-card-cat'),
      );

      const cmds = el('div', null, 'emote-card-cmds');
      if (cmdZh) cmds.append(el('span', cmdZh));
      if (cmdEn) cmds.append(el('span', cmdEn));

      const meta = el('div', null, 'emote-card-meta');
      const tags = el('div', null, 'emote-card-tags');
      if (srcInfo?.i) {
        const [itemId, itemName, itemIcon] = srcInfo.i;
        tags.append(makeSourceLink(
          new URL(`${itemId}.html`, itemBase).href,
          itemName,
          `前往物品：${itemName}`,
          'emote-src-link emote-src-item',
          makeSourceImg(iconUrl(itemIcon || 0, assets), 16, 'emote-src-img-item'),
        ));
        if (srcInfo.q) {
          const [questId, questName, questIcon = 'side'] = srcInfo.q;
          tags.append(makeSourceLink(
            questHref(questId),
            '任务',
            `前往任务：${questName}`,
            'emote-src-link emote-src-quest-sub',
            createQuestIcon(questIcon, { size: 18, imgClass: 'emote-src-img emote-src-img-quest', showTitle: false, omitDataAttr: true, assetRoot: assets }),
            questIcon,
          ));
        }
      } else if (srcInfo?.q) {
        const [questId, questName, questIcon = 'side'] = srcInfo.q;
        tags.append(makeSourceLink(
          questHref(questId),
          questName,
          `前往任务：${questName}`,
          'emote-src-link emote-src-quest',
          createQuestIcon(questIcon, { size: 18, imgClass: 'emote-src-img emote-src-img-quest', showTitle: false, omitDataAttr: true, assetRoot: assets }),
          questIcon,
        ));
      } else if (srcInfo?.a) {
        const [, achName, achDesc, achIcon = 'default'] = srcInfo.a;
        const badge = el('span', null, 'emote-badge emote-badge-accent emote-badge-ach');
        badge.title = achDesc ? `成就「${achName}」：${achDesc}` : `成就「${achName}」`;
        badge.append(
          makeSourceImg(achievementIconHref(achIcon), 16, 'emote-src-img-ach'),
          el('span', achName, 'emote-badge-text'),
        );
        tags.append(badge);
      } else {
        tags.append(el('span', fallbackSourceLabel(srcMask), 'emote-badge emote-badge-static'));
      }
      meta.append(tags);

      const activeFlags = CARD_FLAGS.filter(f => (flags & f.bit) !== 0);
      if (activeFlags.length > 0) {
        const flagBar = el('span', null, 'emote-card-flags');
        flagBar.setAttribute('aria-label', '动作特性');
        for (const f of activeFlags) {
          const iconNode = el('span', null, f.accent ? 'emote-flag-icon is-accent' : 'emote-flag-icon');
          iconNode.dataset.flag = f.icon;
          iconNode.setAttribute('role', 'img');
          iconNode.title = f.label;
          iconNode.setAttribute('aria-label', f.label);
          flagBar.append(iconNode);
        }
        meta.append(flagBar);
      }

      body.append(head, cmds, meta);
      card.append(img, body);
      li.append(card);
      return li;
    }

    function compareWithinGroup(a, b) {
      if (state.sort === 'id') return a[0] - b[0];
      if (state.sort === 'name') return collator.compare(a[1], b[1]) || a[0] - b[0];
      // Default in-game order (category -> sort_order -> id)
      return a[2] - b[2] || a[11] - b[11] || a[0] - b[0];
    }

    function render({ push = false, skipUrl = false } = {}) {
      const catNum = state.cat !== 'all' ? Number(state.cat) : 0;
      const srcBit = SOURCES.find(([k]) => k === state.src)?.[2] || 0;
      const featMask = FEATURES.find(([k]) => k === state.feat)?.[2] || 0;
      const patchFilter = state.patch;
      const patchIsMajor = /^\d+$/.test(patchFilter);
      const q = state.query.toLowerCase();
      const bareQ = q.startsWith('/') ? q.slice(1) : q;

      const matched = [];
      for (const row of rows) {
        const [id, name, cat, , cmdZh, cmdZhShort, cmdEn, cmdEnShort, srcMask, flags] = row;
        if (catNum && cat !== catNum) continue;
        if (srcBit && !(srcMask & srcBit)) continue;
        if (featMask && !(flags & featMask)) continue;
        if (patchFilter) {
          const vLabel = versionLabelOf(row);
          if (patchIsMajor) {
            if (versionMajor(vLabel) !== patchFilter) continue;
          } else if (vLabel !== patchFilter) {
            continue;
          }
        }
        if (q) {
          const srcInfo = row[13] && typeof row[13] === 'object' ? row[13] : null;
          const hay = [
            name.toLowerCase(),
            String(id),
            (cmdZh || '').toLowerCase(),
            (cmdZhShort || '').toLowerCase(),
            (cmdEn || '').toLowerCase(),
            (cmdEnShort || '').toLowerCase(),
            (srcInfo?.i?.[1] || '').toLowerCase(),
            (srcInfo?.q?.[1] || '').toLowerCase(),
            (srcInfo?.a?.[1] || '').toLowerCase(),
          ];
          const hit = hay.some(v => v && (v.includes(q) || (bareQ && v.includes(bareQ))));
          if (!hit) continue;
        }
        matched.push(row);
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

      grid.classList.toggle('is-grouped', state.byPatch);
      const frag = document.createDocumentFragment();
      if (state.byPatch) {
        const dir = state.sort === 'patch-asc' ? 1 : -1;
        const grouped = new Map();
        for (const row of matched) {
          const label = versionLabelOf(row);
          let list = grouped.get(label);
          if (!list) {
            list = [];
            grouped.set(label, list);
          }
          list.push(row);
        }
        const orderedVersions = [...grouped.keys()].sort((a, b) => {
          const ra = rankOf(a);
          const rb = rankOf(b);
          if (ra !== rb) return dir * (ra - rb);
          return collator.compare(a, b);
        });
        for (const versionLabel of orderedVersions) {
          const list = grouped.get(versionLabel);
          list.sort(compareWithinGroup);
          const groupLi = el('li', null, 'result-group');
          const heading = el('div', null, 'result-heading');
          const h2 = el('h2', versionLabel);
          h2.append(el('small', ` · ${list.length} 条`));
          heading.append(h2);
          const cardsUl = el('ul', null, 'emote-grid-cards');
          for (const row of list) {
            cardsUl.append(buildCard(row));
          }
          groupLi.append(heading, cardsUl);
          frag.append(groupLi);
        }
      } else {
        if (state.sort === 'patch') {
          matched.sort((a, b) => rankOf(versionLabelOf(b)) - rankOf(versionLabelOf(a)) || compareWithinGroup(a, b));
        } else if (state.sort === 'patch-asc') {
          matched.sort((a, b) => rankOf(versionLabelOf(a)) - rankOf(versionLabelOf(b)) || compareWithinGroup(a, b));
        } else {
          matched.sort(compareWithinGroup);
        }
        for (const row of matched) {
          frag.append(buildCard(row));
        }
      }

      grid.replaceChildren(frag);
    }

    registerIntraPopState('emotes-catalog', () => {
      state = readStateFromUrl(validPatches);
      if (state.query || state.src || state.feat || state.patch) filtersOpen = true;
      syncControlValues();
      render({ skipUrl: true });
    }, { signal });

    render({ skipUrl: true });
  }).catch(() => {
    // Keep SSR fallback list intact on network error.
  });
}
}

onPageMount(mountEmoteCatalog);
