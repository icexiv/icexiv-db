// Unified Master-Detail Quest Workspace (/quests/index.html).
// Shares one reactive filter model & URL state across:
//   - Atlas mode (full-bleed 2D cartographic fork-join DAG canvas, default on desktop)
//   - Table mode (master-detail sortable/paginated selector with ↑/↓ keyboard nav)
// Both views drive the same right-hand Game-Engine Inspector backed by /api/quests/[id].json.

import { attachAtlasGestures } from './atlas-gestures.js';
import { onPageMount } from './page-lifecycle.js';
import { cleanQuestName, createQuestChip, createQuestIcon, resolveQuestIcon, setQuestSectionBadge } from './quest-ui.js';
import { pushAppState, registerIntraPopState, replaceAppState } from './router-history.js';
import { siteRoot } from './site.js';

const workspaceDataCache = new Map();

const EDGE_AND = 0;
const EDGE_OR = 1;
const EDGE_LOCK = 2;
const EDGE_CROSS = 3;
const EDGE_RELAY = 4;

const DUTY_ROLE_UNLOCK_CLEAR = 0;
const DUTY_ROLE_UNLOCK = 1;
const DUTY_ROLE_REQUIRE = 2;

const DUTY_ROLE_LABELS = {
  unlock_and_clear: '开启并通关',
  unlock: '完成解锁',
  require_clear: '前置通关',
};

const DUTY_TYPE_COLORS = {
  2: '#2563eb',  // 迷宫挑战
  4: '#c2410c',  // 讨伐歼灭战
  5: '#7c3aed',  // 大型任务
  7: '#0f766e',  // 单人任务
  21: '#b45309', // 深层迷宫
  28: '#be123c', // 绝境战
};
function dutyColor(contentType) {
  return DUTY_TYPE_COLORS[contentType] || '#0f766e';
}

const EXPANSION_PREFIX = ['2.0', '3.0', '4.0', '5.0', '6.0', '7.0'];
const EXPANSION_SHORT = ['重生', '苍穹', '红莲', '暗影', '晓月', '金曦'];

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rgba(hex, alpha) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})`;
}

function lookupMap(rows) {
  return new Map(rows.map(([id, name]) => [String(id), name]));
}

function start(root, signal) {
  const shell = document.querySelector('#qw-shell');
  const canvas = document.querySelector('#qw-canvas');
  const mini = document.querySelector('#qw-minimap');
  const tooltip = document.querySelector('#qw-tooltip');
  const topbar = document.querySelector('#qw-topbar');
  const filterToggleBtn = document.querySelector('#qw-filter-toggle');
  const filterToggleLabel = document.querySelector('#qw-filter-toggle-label');
  const filterPanel = document.querySelector('#qw-filter-panel');
  const filterBadge = document.querySelector('#qw-filter-badge');
  const legendBox = document.querySelector('#qw-legend');
  const legendToggle = document.querySelector('#qw-legend-toggle');
  const modeAtlasBtn = document.querySelector('#qw-mode-atlas');
  const modeTableBtn = document.querySelector('#qw-mode-table');
  const atlasView = document.querySelector('#qw-atlas-view');
  const tableView = document.querySelector('#qw-table-view');
  const searchInput = document.querySelector('#qw-search');
  const searchResults = document.querySelector('#qw-search-results');
  const expChipsWrap = document.querySelector('#qw-exp-chips');
  const catSelect = document.querySelector('#qw-cat');
  const placeSelect = document.querySelector('#qw-place');
  const lvlMinInput = document.querySelector('#qw-lvl-min');
  const lvlMaxInput = document.querySelector('#qw-lvl-max');
  const soloOnlyBtn = document.querySelector('#qw-solo-only');
  const resetBtn = document.querySelector('#qw-reset-filters');
  const layersWrap = document.querySelector('#qw-layers');
  const hitCountEl = document.querySelector('#qw-hit-count');
  const atlasStatus = document.querySelector('#qw-atlas-status');
  const filterStepper = document.querySelector('#qw-filter-stepper');
  const filterMatchLabel = document.querySelector('#qw-filter-match-label');
  const scaleLabel = document.querySelector('#qw-scale');
  const coordLabel = document.querySelector('#qw-coordinates');
  const tableStatus = document.querySelector('#qw-table-status');
  const tableSort = document.querySelector('#qw-sort');
  const tableBody = document.querySelector('#qw-table-body');
  const tableScroll = document.querySelector('#qw-table-scroll');
  const pagerTop = document.querySelector('#qw-table-pager-top');
  const pagerBottom = document.querySelector('#qw-table-pager-bottom');
  const inspector = document.querySelector('#qw-inspector');
  const sheetHandle = document.querySelector('#qwi-sheet-handle');
  const locateBtn = document.querySelector('#qwi-locate-atlas');
  const expandBtn = document.querySelector('#qwi-expand');
  const expandLabel = document.querySelector('#qwi-expand-label');
  const copyLinkBtn = document.querySelector('#qwi-copy-link');
  const liveRegion = document.querySelector('#qw-live');
  if (!shell || !canvas || !mini) return;

  const assetRoot = siteRoot();
  let inspectorExpanded = false;
  let copyLinkTimer = null;

  function setInspectorExpanded(expanded) {
    inspectorExpanded = Boolean(expanded && !inspector.hidden);
    inspector.classList.remove('is-dragging');
    inspector.style.height = '';
    inspector.style.transform = '';
    inspector.classList.toggle('is-expanded', inspectorExpanded);
    if (expandBtn) {
      expandBtn.setAttribute('aria-expanded', String(inspectorExpanded));
      expandBtn.title = inspectorExpanded
        ? (isSheetViewport() ? '收起回半屏' : '缩小回到右侧')
        : '放大展开阅读';
    }
    if (expandLabel) expandLabel.textContent = inspectorExpanded ? '缩小' : '放大';
    if (sheetHandle) sheetHandle.setAttribute('aria-expanded', String(inspectorExpanded));
    updateInspectorLocateButton();
  }

  const ctx = canvas.getContext('2d');
  const miniCtx = mini.getContext('2d');
  const graphUrl = root.dataset.graphUrl;
  const indexUrl = root.dataset.indexUrl;
  const filtersUrl = root.dataset.filtersUrl;
  const detailBase = new URL(root.dataset.detailBase || './', location.href);
  const seriesBase = new URL(root.dataset.seriesBase || './', location.href);
  const apiBase = new URL(root.dataset.apiBase || '/api/quests/', location.href);
  const iconBase = root.dataset.iconBase || '';
  const pageSize = Number(root.dataset.pageSize) || 100;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const collator = new Intl.Collator('zh-CN', { numeric: true });

  // Switch immediately from SSR fallback into full-viewport interactive workspace.
  root.classList.add('is-active');
  shell.hidden = false;

  const isNarrowViewport = () => window.matchMedia('(max-width: 48rem)').matches;
  const isSheetViewport = () => isNarrowViewport();

  function setFilterPanelOpen(open, { resize = true } = {}) {
    if (!filterPanel || !filterToggleBtn) return;
    filterPanel.hidden = !open;
    topbar?.classList.toggle('is-filter-collapsed', !open);
    filterToggleBtn.setAttribute('aria-expanded', String(open));
    if (filterToggleLabel) filterToggleLabel.textContent = open ? '收起筛选' : '筛选';
    if (resize) requestAnimationFrame(() => { if (!signal.aborted) resizeCanvas(); });
  }

  // Collapse filters immediately on narrow mobile viewports unless URL specifies active filters.
  {
    const initParams = new URLSearchParams(location.search);
    const hasUrlFilter = Boolean(
      initParams.get('q') || initParams.get('exp') || initParams.get('cat')
      || initParams.get('place') || initParams.get('lvlMin') || initParams.get('lvlMax'),
    );
    if (isNarrowViewport() && !hasUrlFilter) {
      setFilterPanelOpen(false, { resize: false });
    }
    if (window.matchMedia('(max-width: 58rem)').matches && legendBox && legendToggle) {
      legendBox.classList.add('is-collapsed');
      legendToggle.textContent = '+';
      legendToggle.setAttribute('aria-expanded', 'false');
    }
  }

  let atlas;
  let filtersMeta;
  let columns = [];
  let sections = [];
  let sectionByKey = new Map();
  let versions = [];
  let groups = [];
  let nodes = [];
  let nodeById = new Map();
  let edges = [];
  let duties = [];
  let dutyById = new Map();
  let dutyEdges = [];
  let structPrevById = new Map();
  let structNextById = new Map();
  let allPrevById = new Map();
  let allNextById = new Map();
  let lockById = new Map();
  let detailCache = new Map();
  let detailRequestSeq = 0;

  // Shared reactive state
  const state = {
    mode: 'atlas', // 'atlas' | 'table'
    query: '',
    expansion: '',
    category: '',
    place: '',
    lvlMin: '',
    lvlMax: '',
    soloOnly: false,
    sort: 'story',
    page: 1,
    activeSections: new Set(),
    showSeries: true,
    showCross: true,
    showLabels: true,
    showDuties: true,
    showSolo: true,
    inspectorTab: 'overview',
  };

  let filteredNodes = [];
  let filteredIds = new Set();
  let matchedGroupIndices = new Set();
  let hasNodeFilter = false;
  let matchCursor = -1;
  let searchCandidates = [];
  let searchActiveIdx = -1;
  let searchHoverTimer = 0;

  // Compact active world bounds (updated when structural expansion/section filters change)
  let worldWidth = 1000;
  let worldHeight = 1000;
  let layoutSignature = '';

  // Atlas camera & interaction state
  let viewport = { width: 1, height: 1, dpr: 1 };
  let camera = { x: 1400, y: 700, scale: 0.3 };
  let minScale = 0.03;
  let maxScale = 6.0;
  let hovered = null;
  let selected = null;
  let hoveredDuty = null;
  let selectedDuty = null;
  let hoveredLabelAnchor = null;
  const selectionHistory = [];
  let selectionCursor = -1;
  let historySlotSeq = 0;
  let highlightedNodeIds = new Set();
  let highlightedEdgeSet = new Set();
  let highlightedDutyIds = new Set();
  let highlightedDutyEdgeSet = new Set();
  let clickTargets = [];
  let miniDrag = false;
  let frame = 0;
  let cameraAnimation = 0;
  let resizeObserver = null;
  let miniMapping = null;
  let canvasReady = false;

  signal.addEventListener('abort', () => {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (cameraAnimation) { cancelAnimationFrame(cameraAnimation); cameraAnimation = 0; }
    clearTimeout(searchHoverTimer);
    clearTimeout(copyLinkTimer);
    resizeObserver?.disconnect();
    resizeObserver = null;
    canvas.width = 0;
    canvas.height = 0;
    mini.width = 0;
    mini.height = 0;
  }, { once: true });

  function readInitialUrlState() {
    const params = new URLSearchParams(location.search);
    const explicitMode = params.get('mode');
    if (explicitMode === 'atlas' || explicitMode === 'table') {
      state.mode = explicitMode;
    } else {
      state.mode = isNarrowViewport() ? 'table' : 'atlas';
    }
    state.query = params.get('q') || '';
    state.expansion = params.get('exp') || '';
    state.category = params.get('cat') || '';
    state.place = params.get('place') || '';
    state.lvlMin = params.get('lvlMin') || '';
    state.lvlMax = params.get('lvlMax') || '';
    state.soloOnly = params.get('soloOnly') === '1';
    if (soloOnlyBtn) soloOnlyBtn.setAttribute('aria-pressed', String(state.soloOnly));
    const sort = params.get('sort') || 'story';
    state.sort = ['story', 'level', '-level', 'name', 'id'].includes(sort) ? sort : 'story';
    const page = Number(params.get('page') || 1);
    state.page = Number.isSafeInteger(page) && page > 0 ? page : 1;

    const viewParam = params.get('view') || '';
    if (viewParam) {
      const requested = viewParam.split(',').filter(k => sectionByKey.has(k));
      state.activeSections = requested.length
        ? new Set(requested)
        : new Set(sections.map(s => s.key));
    } else {
      state.activeSections = new Set(sections.map(s => s.key));
    }

    state.showDuties = params.get('duties') !== '0';
    const showDutiesCheckbox = document.querySelector('#qw-show-duties');
    if (showDutiesCheckbox) showDutiesCheckbox.checked = state.showDuties;
    state.showSolo = params.get('solo') !== '0';
    const showSoloCheckbox = document.querySelector('#qw-show-solo');
    if (showSoloCheckbox) showSoloCheckbox.checked = state.showSolo;

    const initialQuest = Number(params.get('quest') || params.get('focus') || 0);
    const initialDuty = Number(params.get('duty') || 0);
    return {
      questId: Number.isSafeInteger(initialQuest) && initialQuest > 0 ? initialQuest : null,
      dutyId: Number.isSafeInteger(initialDuty) && initialDuty > 0 ? initialDuty : null,
    };
  }

  function syncUrl({ push = false, historyState = undefined } = {}) {
    const url = new URL(location.href);
    const set = (k, v) => (v ? url.searchParams.set(k, v) : url.searchParams.delete(k));
    const defaultMode = isNarrowViewport() ? 'table' : 'atlas';
    set('mode', state.mode !== defaultMode ? state.mode : '');
    set('q', state.query.trim());
    set('exp', state.expansion);
    set('cat', state.category);
    set('place', state.place);
    set('lvlMin', state.lvlMin);
    set('lvlMax', state.lvlMax);
    set('soloOnly', state.soloOnly ? '1' : '');
    set('sort', state.sort !== 'story' ? state.sort : '');
    set('page', state.mode === 'table' && state.page > 1 ? String(state.page) : '');
    const allActive = state.activeSections.size === sections.length;
    set('view', allActive ? '' : [...state.activeSections].join(','));
    set('duties', state.showDuties ? '' : '0');
    set('solo', state.showSolo ? '' : '0');
    set('quest', selected ? String(selected.id) : '');
    set('duty', selectedDuty ? String(selectedDuty.id) : '');
    url.searchParams.delete('focus');
    const patch = historyState !== undefined ? historyState : null;
    if (push) pushAppState(patch, url);
    else replaceAppState(patch, url);
  }

  function updateSelectionNavButtons() {
    const backBtn = document.querySelector('#qwi-nav-back');
    const fwdBtn = document.querySelector('#qwi-nav-forward');
    if (!backBtn || !fwdBtn) return;
    const prevEntry = selectionCursor > 0 ? selectionHistory[selectionCursor - 1] : null;
    const nextEntry = selectionCursor >= 0 && selectionCursor < selectionHistory.length - 1
      ? selectionHistory[selectionCursor + 1]
      : null;
    backBtn.disabled = !prevEntry;
    backBtn.title = prevEntry ? `返回：${prevEntry.name}（Alt+← / 浏览器后退）` : '无上一条选择记录';
    fwdBtn.disabled = !nextEntry;
    fwdBtn.title = nextEntry ? `前进：${nextEntry.name}（Alt+→ / 浏览器前进）` : '无下一条选择记录';
  }

  function recordSelectionHistory(kind, id, name, { replace = false } = {}) {
    const cur = selectionHistory[selectionCursor];
    if (cur && cur.kind === kind && cur.id === id) {
      updateSelectionNavButtons();
      syncUrl();
      return;
    }
    if (selectionCursor < selectionHistory.length - 1) {
      selectionHistory.splice(selectionCursor + 1);
    }
    const slot = replace ? (history.state?.qwSlot ?? ++historySlotSeq) : ++historySlotSeq;
    selectionHistory.push({ kind, id, name, slot });
    if (selectionHistory.length > 80) {
      selectionHistory.shift();
    }
    selectionCursor = selectionHistory.length - 1;
    updateSelectionNavButtons();
    syncUrl({
      push: !replace,
      historyState: { qwNavIdx: selectionCursor, qwSlot: slot, qwKind: kind, qwId: id },
    });
  }

  function restoreHistoryEntry(entry, idx) {
    if (!entry) return;
    selectionCursor = idx;
    if (entry.kind === 'duty' && dutyById.has(entry.id)) {
      selectDuty(dutyById.get(entry.id), { focusAtlas: true, sync: false, recordHistory: false });
    } else if (entry.kind === 'quest' && nodeById.has(entry.id)) {
      selectNode(nodeById.get(entry.id), { focusAtlas: true, scrollTable: true, sync: false, recordHistory: false });
    }
    updateSelectionNavButtons();
  }

  function stepSelectionHistory(delta) {
    const targetIdx = selectionCursor + delta;
    if (targetIdx < 0 || targetIdx >= selectionHistory.length) return;
    const cur = selectionHistory[selectionCursor];
    const target = selectionHistory[targetIdx];
    const curSlot = history.state?.qwSlot;
    if (cur && typeof curSlot === 'number' && curSlot === cur.slot && typeof target.slot === 'number') {
      const slotDelta = target.slot - cur.slot;
      if (slotDelta !== 0) {
        history.go(slotDelta);
        return;
      }
    }
    restoreHistoryEntry(target, targetIdx);
    const slot = ++historySlotSeq;
    target.slot = slot;
    syncUrl({
      push: true,
      historyState: { qwNavIdx: targetIdx, qwSlot: slot, qwKind: target.kind, qwId: target.id },
    });
  }

  function unpack(rawGraph, indexRows) {
    const indexById = new Map();
    for (let i = 0; i < indexRows.length; i += 1) {
      const r = indexRows[i];
      // [qid, name, section, category, genre, level, expansion, place, sort, event_icon, gil, exp, item_reward_count, quest_icon]
      indexById.set(Number(r[0]), {
        storyIdx: i,
        gil: Number(r[10] || 0),
        expReward: Number(r[11] || 0),
        itemRewardCount: Number(r[12] || 0),
        questIcon: r[13] || resolveQuestIcon(r[9], 0),
      });
    }

    const sectionRows = rawGraph.sections.map((row, index) => ({
      index, key: row[0], name: row[1], color: row[2], count: row[3],
      x: row[4], y: row[5], width: row[6], height: row[7],
    }));
    sectionByKey = new Map(sectionRows.map(s => [s.key, s]));

    const columnRows = (rawGraph.columns || []).map((row, index) => ({
      index, key: row[0], name: row[1], color: row[2],
      sections: row[3].map(k => sectionByKey.get(k)).filter(Boolean),
      rawX: row[4], x: row[4], width: row[5], count: row[6],
      visible: true, dx: 0,
    }));
    const colBySectionKey = new Map();
    for (const col of columnRows) {
      for (const sec of col.sections) colBySectionKey.set(sec.key, col);
    }

    const versionRows = rawGraph.versions.map((row, index) => ({
      index, id: row[0], name: row[1], count: row[2], visibleCount: row[2], mainCount: row[3],
      rawX: row[4], rawY: row[5], rawWidth: row[6], rawHeight: row[7],
      x: row[4], y: row[5], width: row[6], height: row[7],
      visible: true, dy: 0,
    }));
    const versionById = new Map(versionRows.map(v => [v.id, v]));

    const groupRows = rawGraph.groups.map((row, index) => {
      const section = sectionRows[row[2]];
      const kind = row[10] || row[0].split(':')[0];
      const slug = row[11] != null ? row[11] : (kind === 'series' ? row[0].split(':')[1] : '');
      const expansion = Number(row[9]);
      return {
        index, key: row[0], kind, slug, name: row[1], section, count: row[3],
        rawX: row[4], rawY: row[5], x: row[4], y: row[5], width: row[6], height: row[7],
        hasDag: Boolean(row[8]), expansion,
        col: colBySectionKey.get(section.key) || null,
        versionObj: versionById.get(expansion) || null,
        visible: true, dx: 0, dy: 0, nodeIds: [],
      };
    });

    const lookups = Object.fromEntries(
      Object.entries(rawGraph.lookups).map(([key, rows]) => [key, lookupMap(rows)]),
    );

    const nodeRows = rawGraph.nodes.map((row, index) => {
      const section = sectionRows[row[2]];
      const group = groupRows[row[10]];
      const id = Number(row[0]);
      const extra = indexById.get(id) || { storyIdx: index, gil: 0, expReward: 0, itemRewardCount: 0 };
      return {
        index, id, name: cleanQuestName(row[1]), section,
        categoryId: row[3], genreId: row[4], level: row[5], expansionId: row[6], placeId: row[7],
        seriesIndex: row[8], seriesTotal: row[9], group,
        rawX: row[11], rawY: row[12], x: row[11], y: row[12], visible: true,
        prevJoin: row[13] ?? 1,
        eventIcon: row[14] ?? 0,
        questIcon: row[19] || extra.questIcon || resolveQuestIcon(row[14], 0),
        structIn: row[15] ?? 0,
        structOut: row[16] ?? 0,
        soloBattleCount: Number(row[17] || 0),
        soloBattleLabel: String(row[18] || ''),
        hasSoloBattle: Number(row[17] || 0) > 0,
        storyIdx: extra.storyIdx,
        gil: extra.gil,
        expReward: extra.expReward,
        itemRewardCount: extra.itemRewardCount,
        category: lookups.categories.get(String(row[3])) || '未分类',
        genre: lookups.genres.get(String(row[4])) || '未分类',
        expansion: lookups.expansions.get(String(row[6])) || '未分类',
        place: lookups.places.get(String(row[7])) || '',
        href: new URL(`index.html?quest=${id}`, detailBase).href,
        seriesHref: group.slug ? new URL(`${group.slug}.html`, seriesBase).href : '',
      };
    });
    for (const n of nodeRows) n.group.nodeIds.push(n.id);

    const edgeRows = rawGraph.edges.map((row, index) => {
      const rawWaypoints = [];
      const waypoints = [];
      if (row[3] && row[3].length >= 2) {
        for (let i = 0; i + 1 < row[3].length; i += 2) {
          rawWaypoints.push({ x: row[3][i], y: row[3][i + 1] });
          waypoints.push({ x: row[3][i], y: row[3][i + 1] });
        }
      }
      return { index, from: nodeRows[row[0]], to: nodeRows[row[1]], kind: row[2], rawWaypoints, waypoints, visible: true };
    });

    const dutyRows = (rawGraph.duties || []).map((row, index) => {
      const group = groupRows[row[7]];
      const contentType = Number(row[3] || 0);
      return {
        index,
        id: Number(row[0]),
        name: String(row[1]),
        typeName: String(row[2] || '副本'),
        contentType,
        isSolo: contentType === 7,
        color: dutyColor(contentType),
        levelReq: Number(row[4] || 0),
        ilvlReq: Number(row[5] || 0),
        expansionId: Number(row[6] || 0),
        expansion: lookups.expansions.get(String(row[6])) || '未分类',
        group,
        rawX: Number(row[8]),
        rawY: Number(row[9]),
        x: Number(row[8]),
        y: Number(row[9]),
        image: Number(row[10] || 0),
        memberNames: Array.isArray(row[11]) ? row[11] : [],
        levelSync: Number(row[12] || 0),
        timeLimit: Number(row[13] || 0),
        visible: true,
        labelSide: 'left',
        edges: [],
        unlockClearQuests: [],
        unlockQuests: [],
        requireQuests: [],
        searchText: '',
      };
    });

    const dutyEdgeRows = (rawGraph.dutyEdges || []).map((row, index) => ({
      index,
      quest: nodeRows[row[0]],
      duty: dutyRows[row[1]],
      role: Number(row[2]),
      visible: true,
    })).filter(e => e.quest && e.duty);

    return {
      ...rawGraph,
      columns: columnRows,
      sections: sectionRows,
      versions: versionRows,
      groups: groupRows,
      nodes: nodeRows,
      edges: edgeRows,
      duties: dutyRows,
      dutyEdges: dutyEdgeRows,
    };
  }

  function isDutyEnabled(d) {
    return d?.isSolo ? state.showSolo : state.showDuties;
  }

  function buildIndexes() {
    nodeById = new Map(nodes.map(n => [n.id, n]));
    dutyById = new Map(duties.map(d => [d.id, d]));
    structPrevById = new Map(nodes.map(n => [n.id, []]));
    structNextById = new Map(nodes.map(n => [n.id, []]));
    allPrevById = new Map(nodes.map(n => [n.id, []]));
    allNextById = new Map(nodes.map(n => [n.id, []]));
    lockById = new Map(nodes.map(n => [n.id, []]));

    for (const edge of edges) {
      if (edge.kind === EDGE_LOCK) {
        lockById.get(edge.from.id).push(edge.to);
        lockById.get(edge.to.id).push(edge.from);
        continue;
      }
      allPrevById.get(edge.to.id).push({ node: edge.from, kind: edge.kind, edge });
      allNextById.get(edge.from.id).push({ node: edge.to, kind: edge.kind, edge });
      if (edge.kind === EDGE_AND || edge.kind === EDGE_OR || edge.kind === EDGE_RELAY) {
        structPrevById.get(edge.to.id).push({ node: edge.from, kind: edge.kind, edge });
        structNextById.get(edge.from.id).push({ node: edge.to, kind: edge.kind, edge });
      }
    }

    const byPos = (a, b) => a.node.x - b.node.x || a.node.y - b.node.y || a.node.id - b.node.id;
    for (const list of structPrevById.values()) list.sort(byPos);
    for (const list of structNextById.values()) list.sort(byPos);
    for (const list of allPrevById.values()) list.sort((a, b) => a.kind - b.kind || byPos(a, b));
    for (const list of allNextById.values()) list.sort((a, b) => a.kind - b.kind || byPos(a, b));

    for (const node of nodes) {
      node.searchText = [
        node.name, String(node.id), node.soloBattleLabel,
        node.group.name, node.category, node.genre, node.expansion, node.place,
      ].join(' ').toLowerCase();
      node.structPrev = structPrevById.get(node.id);
      node.structNext = structNextById.get(node.id);
      node.previous = allPrevById.get(node.id);
      node.next = allNextById.get(node.id);
      node.locks = lockById.get(node.id);
      node.isSplit = node.structOut >= 2;
      node.isMerge = node.structIn >= 2;
      node.isOrMerge = node.isMerge && node.prevJoin === 2;
      node.labelSide = 'right';
      node.dutyEdges = [];
    }

    for (const de of dutyEdges) {
      de.quest.dutyEdges.push(de);
      de.duty.edges.push(de);
      if (de.role === DUTY_ROLE_UNLOCK_CLEAR) de.duty.unlockClearQuests.push(de.quest);
      else if (de.role === DUTY_ROLE_UNLOCK) de.duty.unlockQuests.push(de.quest);
      else if (de.role === DUTY_ROLE_REQUIRE) de.duty.requireQuests.push(de.quest);
    }

    // Balance labels left/right on parallel tracks inside the same card/group.
    const byRow = new Map();
    for (const node of nodes) {
      const key = `${node.group.index}:${Math.round(node.y / 6)}`;
      let list = byRow.get(key);
      if (!list) {
        list = [];
        byRow.set(key, list);
      }
      list.push(node);
    }
    for (const rowNodes of byRow.values()) {
      if (rowNodes.length < 2) continue;
      rowNodes.sort((a, b) => a.x - b.x);
      for (let i = 0; i < rowNodes.length; i += 1) {
        const cur = rowNodes[i];
        const prev = rowNodes[i - 1];
        const next = rowNodes[i + 1];
        const closeRight = next && (next.x - cur.x) <= 210;
        const closeLeft = prev && (cur.x - prev.x) <= 210;
        if (closeRight && !closeLeft) cur.labelSide = 'left';
      }
    }

    for (const d of duties) {
      d.searchText = [d.name, String(d.id), d.typeName, d.expansion, ...d.memberNames].join(' ').toLowerCase();
      const anchor = d.unlockClearQuests[0] || d.unlockQuests[0] || d.requireQuests[0] || null;
      d.anchorQuest = anchor;
      d.labelSide = anchor?.labelSide === 'left' ? 'right' : 'left';
    }
  }

  function isSectionActive(sec) {
    return state.activeSections.has(sec.key);
  }

  function recomputeCompactLayout() {
    const expKey = state.expansion;
    const secSig = [...state.activeSections].sort().join(',');
    const sig = `${expKey}|${secSig}`;
    if (sig === layoutSignature) return false;
    layoutSignature = sig;

    const isStructuralFiltered = expKey !== '' || state.activeSections.size !== sections.length;
    const versionHeaderPad = 64;
    const cardGapX = 22;
    const cardGapY = 18;
    const colInnerPad = 14;

    // Group active-section groups by expansion & column
    const groupsByVer = new Map(versions.map(v => [v.id, []]));
    const groupsByVerCol = new Map();
    for (const g of groups) {
      if (!isSectionActive(g.section)) continue;
      if (expKey !== '' && String(g.expansion) !== expKey) continue;
      const bucket = groupsByVer.get(g.expansion);
      if (bucket) bucket.push(g);
      const cellKey = `${g.expansion}:${g.col?.key ?? ''}`;
      let cell = groupsByVerCol.get(cellKey);
      if (!cell) {
        cell = [];
        groupsByVerCol.set(cellKey, cell);
      }
      cell.push(g);
    }

    // Pre-pack shelf layouts for partially-filtered shared columns (e.g. 季节活动 / 其他 / 未分类 in 活动与其他)
    // so hidden sibling sections leave neither vertical top gaps nor horizontal left gaps.
    const packedLocalPos = new Map(); // group -> { lx, ly } relative to (col.x, version.y)
    const packedColMaxW = new Map();  // col.key -> tight width
    const packedCellBottom = new Map(); // `${ver.id}:${col.key}` -> bottom relative to version.y

    for (const col of columns) {
      if (col.rawWidth === undefined) col.rawWidth = col.width;
      const activeSecs = col.sections.filter(isSectionActive);
      col.visible = activeSecs.length > 0;
      col.displayName = (activeSecs.length === 1 && col.sections.length > 1) ? activeSecs[0].name : col.name;
      col.isPartialShared = col.sections.length > 1 && activeSecs.length > 0 && activeSecs.length < col.sections.length;

      if (!col.visible || !col.isPartialShared) {
        col.width = col.rawWidth;
        continue;
      }

      const maxRowInnerW = Math.max(360, col.rawWidth - colInnerPad * 2);
      let colMaxRowW = 0;
      for (const version of versions) {
        const cellKey = `${version.id}:${col.key}`;
        const cellGroups = groupsByVerCol.get(cellKey);
        if (!cellGroups?.length) continue;
        const sorted = [...cellGroups].sort((a, b) => (a.rawY - b.rawY) || (a.rawX - b.rawX));
        let rx = colInnerPad;
        let ry = versionHeaderPad;
        let rowH = 0;
        for (const g of sorted) {
          if (rx > colInnerPad && rx + g.width > colInnerPad + maxRowInnerW) {
            ry += rowH + cardGapY;
            rx = colInnerPad;
            rowH = 0;
          }
          packedLocalPos.set(g, { lx: rx, ly: ry });
          rx += g.width + cardGapX;
          if (g.height > rowH) rowH = g.height;
          const usedW = rx - cardGapX + colInnerPad;
          if (usedW > colMaxRowW) colMaxRowW = usedW;
        }
        packedCellBottom.set(cellKey, ry + rowH);
      }
      packedColMaxW.set(col.key, Math.min(col.rawWidth, Math.max(320, colMaxRowW)));
      col.width = packedColMaxW.get(col.key);
    }

    // 1. Horizontal column compaction: hide inactive columns and pack active ones tightly
    const baseColX = columns[0]?.rawX ?? 32;
    const colGap = 28;
    let cursorX = baseColX;
    let visibleCols = 0;
    for (const col of columns) {
      if (col.visible) {
        col.x = isStructuralFiltered ? cursorX : col.rawX;
        col.dx = col.x - col.rawX;
        cursorX += col.width + colGap;
        visibleCols += 1;
      } else {
        col.x = col.rawX;
        col.dx = 0;
      }
    }
    const contentRight = visibleCols > 0 ? cursorX - colGap : baseColX + 400;
    worldWidth = isStructuralFiltered ? Math.max(contentRight + baseColX, 360) : atlas.meta.worldWidth;

    // 2. Vertical expansion compaction: hide non-matching expansions & tighten band heights
    const baseVerY = versions[0]?.rawY ?? 80;
    const verGap = 24;
    let cursorY = baseVerY;
    const cellTopShiftY = new Map();
    for (const version of versions) {
      const matchExp = expKey === '' || String(version.id) === expKey;
      const vGroups = groupsByVer.get(version.id) || [];
      version.visibleCount = vGroups.reduce((sum, g) => sum + g.count, 0);
      version.visible = matchExp && (vGroups.length > 0 || !isStructuralFiltered);
      if (!version.visible) {
        version.dy = 0;
        continue;
      }

      if (!isStructuralFiltered) {
        version.x = version.rawX;
        version.y = version.rawY;
        version.width = version.rawWidth;
        version.height = version.rawHeight;
        version.dy = 0;
      } else {
        let maxLocalBottom = 0;
        for (const col of columns) {
          if (!col.visible) continue;
          const cellKey = `${version.id}:${col.key}`;
          if (packedCellBottom.has(cellKey)) {
            const b = packedCellBottom.get(cellKey);
            if (b > maxLocalBottom) maxLocalBottom = b;
            continue;
          }
          const cellGroups = groupsByVerCol.get(cellKey);
          if (!cellGroups?.length) continue;
          let minTop = Infinity;
          let maxBot = 0;
          for (const g of cellGroups) {
            const t = g.rawY - version.rawY;
            const b = t + g.height;
            if (t < minTop) minTop = t;
            if (b > maxBot) maxBot = b;
          }
          const shift = Number.isFinite(minTop) ? Math.max(0, minTop - versionHeaderPad) : 0;
          cellTopShiftY.set(cellKey, shift);
          const adjBot = maxBot - shift;
          if (adjBot > maxLocalBottom) maxLocalBottom = adjBot;
        }
        version.x = Math.max(16, baseColX - 10);
        version.width = Math.max(240, worldWidth - version.x * 2);
        version.height = Math.max(120, Math.min(version.rawHeight, maxLocalBottom + 28));
        version.y = cursorY;
        version.dy = version.y - version.rawY;
        cursorY += version.height + verGap;
      }
    }
    worldHeight = isStructuralFiltered ? Math.max(cursorY - verGap + 48, 360) : atlas.meta.worldHeight;

    // 3. Apply block translations to groups, nodes, and edge waypoints
    for (const g of groups) {
      const ver = g.versionObj;
      const col = g.col;
      g.visible = Boolean(isSectionActive(g.section) && ver?.visible && col?.visible);
      const packed = packedLocalPos.get(g);
      if (g.visible && packed && col && ver) {
        g.x = col.x + packed.lx;
        g.y = ver.y + packed.ly;
        g.dx = g.x - g.rawX;
        g.dy = g.y - g.rawY;
      } else {
        const cellKey = `${g.expansion}:${col?.key ?? ''}`;
        const topShift = cellTopShiftY.get(cellKey) || 0;
        g.dx = col ? col.dx : 0;
        g.dy = (ver ? ver.dy : 0) - topShift;
        g.x = g.rawX + g.dx;
        g.y = g.rawY + g.dy;
      }
    }
    for (const n of nodes) {
      n.visible = n.group.visible;
      n.x = n.rawX + n.group.dx;
      n.y = n.rawY + n.group.dy;
    }
    for (const d of duties) {
      d.visible = Boolean(d.group?.visible);
      d.x = d.rawX + (d.group ? d.group.dx : 0);
      d.y = d.rawY + (d.group ? d.group.dy : 0);
    }
    for (const de of dutyEdges) {
      de.visible = Boolean(de.quest.visible && de.duty.visible);
    }
    for (const e of edges) {
      e.visible = e.from.visible && e.to.visible;
      if (e.rawWaypoints.length) {
        const fdx = e.from.group.dx;
        const fdy = e.from.group.dy;
        const tdx = e.to.group.dx;
        const tdy = e.to.group.dy;
        for (let i = 0; i < e.rawWaypoints.length; i += 1) {
          const rw = e.rawWaypoints[i];
          const useTo = e.rawWaypoints.length === 2 && i === 1;
          e.waypoints[i].x = rw.x + (useTo ? tdx : fdx);
          e.waypoints[i].y = rw.y + (useTo ? tdy : fdy);
        }
      }
    }
    return true;
  }

  // ---------- Filter UI Population & Evaluation ----------

  function populateFilterControls() {
    // Unified expansion chip row inside .filter-box (replaces duplicate select + floating dock)
    const expFrag = document.createDocumentFragment();
    const allExpBtn = el('button', '全部', 'qw-exp-chip');
    allExpBtn.type = 'button';
    allExpBtn.dataset.exp = '';
    allExpBtn.addEventListener('click', () => {
      state.expansion = '';
      state.page = 1;
      syncExpChips();
      rebuildCategoryOptions();
      applyFilters({ sync: true, reflowCamera: true });
    });
    expFrag.append(allExpBtn);

    for (const v of versions) {
      const btn = el('button', null, 'qw-exp-chip');
      btn.type = 'button';
      const val = String(v.id);
      const prefix = EXPANSION_PREFIX[v.index] || `v${v.index + 1}`;
      const shortName = EXPANSION_SHORT[v.index] || v.name;
      btn.dataset.exp = val;
      btn.title = `${prefix} ${v.name}（${v.mainCount} 主线 · ${v.count} 任务）`;
      btn.append(el('small', prefix), el('span', shortName));
      btn.addEventListener('click', () => {
        state.expansion = state.expansion === val ? '' : val;
        state.page = 1;
        syncExpChips();
        rebuildCategoryOptions();
        applyFilters({ sync: true, reflowCamera: true });
      });
      expFrag.append(btn);
    }
    expChipsWrap.replaceChildren(expFrag);
    syncExpChips();

    // Places (sorted zh-CN)
    const placeEntries = Object.entries(filtersMeta.places || {})
      .filter(([, name]) => Boolean(name))
      .sort((a, b) => collator.compare(a[1], b[1]));
    placeSelect.replaceChildren(
      ...[['', '不限'], ...placeEntries].map(([val, label]) => {
        const o = el('option', label);
        o.value = val;
        return o;
      }),
    );
    placeSelect.value = state.place;

    // Level bounds
    if (filtersMeta.levels) {
      lvlMinInput.min = String(filtersMeta.levels[0]);
      lvlMinInput.max = String(filtersMeta.levels[1]);
      lvlMaxInput.min = String(filtersMeta.levels[0]);
      lvlMaxInput.max = String(filtersMeta.levels[1]);
    }
    lvlMinInput.value = state.lvlMin;
    lvlMaxInput.value = state.lvlMax;
    searchInput.value = state.query;
    tableSort.value = state.sort;

    // Native underline .view-tabs matching 物品图鉴 (全部任务 | 主线 | 编年史 | ...)
    const frag = document.createDocumentFragment();
    const allBtn = el('button', '全部任务');
    allBtn.type = 'button';
    allBtn.id = 'qw-all-layers';
    allBtn.dataset.section = '__all__';
    allBtn.addEventListener('click', () => {
      state.activeSections = new Set(sections.map(s => s.key));
      syncLayerChips();
      rebuildCategoryOptions();
      state.page = 1;
      applyFilters({ sync: true, reflowCamera: true });
    });
    frag.append(allBtn);

    for (const sec of sections) {
      const btn = el('button', sec.name);
      btn.type = 'button';
      if (sec.key === 'main') btn.id = 'qw-main-only';
      btn.dataset.section = sec.key;
      btn.title = `${sec.name}（${sec.count.toLocaleString('zh-CN')} 条，按住 Ctrl/⌘ 点击可多选）`;
      btn.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) {
          if (state.activeSections.size === sections.length) {
            state.activeSections = new Set([sec.key]);
          } else if (state.activeSections.has(sec.key)) {
            if (state.activeSections.size > 1) state.activeSections.delete(sec.key);
          } else {
            state.activeSections.add(sec.key);
          }
        } else {
          state.activeSections = new Set([sec.key]);
        }
        syncLayerChips();
        rebuildCategoryOptions();
        state.page = 1;
        applyFilters({ sync: true, reflowCamera: true });
      });
      frag.append(btn);
    }
    layersWrap.replaceChildren(frag);
    syncLayerChips();
    rebuildCategoryOptions();
  }

  function syncExpChips() {
    for (const btn of expChipsWrap.querySelectorAll('.qw-exp-chip')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.exp === state.expansion));
    }
  }

  function syncLayerChips() {
    const allActive = state.activeSections.size === sections.length;
    for (const btn of layersWrap.querySelectorAll('button')) {
      const key = btn.dataset.section;
      const active = key === '__all__' ? allActive : (!allActive && state.activeSections.has(key));
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  function rebuildCategoryOptions() {
    const exp = state.expansion !== '' ? Number(state.expansion) : null;
    const catMap = new Map();
    for (const n of nodes) {
      if (!state.activeSections.has(n.section.key)) continue;
      if (exp !== null && n.expansionId !== exp) continue;
      if (!n.categoryId) continue;
      let entry = catMap.get(n.categoryId);
      if (!entry) {
        entry = { id: n.categoryId, name: n.category, genres: new Map() };
        catMap.set(n.categoryId, entry);
      }
      if (n.genreId) entry.genres.set(n.genreId, n.genre);
    }

    const sortedCats = [...catMap.values()].sort((a, b) => collator.compare(a.name, b.name));
    const validValues = new Set(['']);
    const frag = document.createDocumentFragment();
    const emptyOpt = el('option', '不限');
    emptyOpt.value = '';
    frag.append(emptyOpt);

    for (const cat of sortedCats) {
      const sortedGenres = [...cat.genres.entries()]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => {
          if (a.name === '剧情任务' && b.name === '日常任务') return -1;
          if (a.name === '日常任务' && b.name === '剧情任务') return 1;
          return collator.compare(a.name, b.name);
        });

      const catVal = String(cat.id);
      validValues.add(catVal);

      if (sortedGenres.length === 0 || (sortedGenres.length === 1 && sortedGenres[0].name === cat.name)) {
        const o = el('option', cat.name);
        o.value = catVal;
        frag.append(o);
      } else {
        const groupEl = document.createElement('optgroup');
        groupEl.label = cat.name;
        const allCatOpt = el('option', `全部 · ${cat.name}`);
        allCatOpt.value = catVal;
        groupEl.append(allCatOpt);
        for (const g of sortedGenres) {
          const gVal = `g:${g.id}`;
          validValues.add(gVal);
          const gLabel = (g.name === '剧情任务' || g.name === '日常任务')
            ? `${cat.name} · ${g.name === '剧情任务' ? '剧情' : '日常'}`
            : g.name;
          const o = el('option', gLabel);
          o.value = gVal;
          groupEl.append(o);
        }
        frag.append(groupEl);
      }
    }

    catSelect.replaceChildren(frag);
    if (validValues.has(state.category)) {
      catSelect.value = state.category;
    } else {
      state.category = '';
      catSelect.value = '';
    }
  }

  function applyFilters({ sync = true, reflowCamera = false } = {}) {
    const q = state.query.trim().toLowerCase();
    const exp = state.expansion !== '' ? Number(state.expansion) : null;
    const isGenreFilter = state.category.startsWith('g:');
    const cat = (!isGenreFilter && state.category !== '') ? Number(state.category) : null;
    const genre = isGenreFilter ? Number(state.category.slice(2)) : null;
    const place = state.place !== '' ? Number(state.place) : null;
    const lo = state.lvlMin !== '' ? Number(state.lvlMin) : null;
    const hi = state.lvlMax !== '' ? Number(state.lvlMax) : null;

    const layoutChanged = recomputeCompactLayout();

    // Node-level attribute filter (dimming in Atlas; structural exp/section filters compact instead!)
    hasNodeFilter = Boolean(q || cat !== null || genre !== null || place !== null || lo !== null || hi !== null || state.soloOnly);
    const activeControlCount = [q, exp !== null, cat !== null || genre !== null, place !== null, lo !== null || hi !== null, state.soloOnly].filter(Boolean).length;
    if (filterBadge) {
      filterBadge.hidden = activeControlCount === 0;
      filterBadge.textContent = String(activeControlCount);
    }
    const anyFilter = activeControlCount > 0 || state.activeSections.size !== sections.length;
    resetBtn.classList.toggle('is-hidden', !anyFilter);
    resetBtn.disabled = !anyFilter;
    resetBtn.tabIndex = anyFilter ? 0 : -1;
    resetBtn.setAttribute('aria-hidden', String(!anyFilter));

    filteredNodes = [];
    filteredIds = new Set();
    matchedGroupIndices = new Set();
    for (const n of nodes) {
      if (!state.activeSections.has(n.section.key)) continue;
      if (exp !== null && n.expansionId !== exp) continue;
      if (cat !== null && n.categoryId !== cat) continue;
      if (genre !== null && n.genreId !== genre) continue;
      if (place !== null && n.placeId !== place) continue;
      if (lo !== null && n.level < lo) continue;
      if (hi !== null && n.level > hi) continue;
      if (state.soloOnly && !n.hasSoloBattle) continue;
      if (q && !n.searchText.includes(q)) continue;
      filteredNodes.push(n);
      filteredIds.add(n.id);
      matchedGroupIndices.add(n.group.index);
    }

    // Sort filtered list according to active sort order
    filteredNodes.sort((a, b) => {
      if (state.sort === 'level') return a.level - b.level || a.storyIdx - b.storyIdx;
      if (state.sort === '-level') return b.level - a.level || a.storyIdx - b.storyIdx;
      if (state.sort === 'name') return collator.compare(a.name, b.name) || a.id - b.id;
      if (state.sort === 'id') return a.id - b.id;
      return a.storyIdx - b.storyIdx;
    });

    matchCursor = -1;
    hitCountEl.textContent = filteredNodes.length.toLocaleString('zh-CN');

    // Update Atlas filter stepper & status (stepper only for node-level attribute searches/filters)
    if (hasNodeFilter) {
      filterStepper.hidden = false;
      filterMatchLabel.textContent = `命中 ${filteredNodes.length.toLocaleString('zh-CN')} 项`;
      atlasStatus.textContent = `当前图面 ${nodes.filter(n => n.visible).length.toLocaleString('zh-CN')} 条`;
    } else {
      filterStepper.hidden = true;
      atlasStatus.textContent = `${filteredNodes.length.toLocaleString('zh-CN')} / ${nodes.length.toLocaleString('zh-CN')} 个任务可见`;
    }

    // Update quick search dropdown when Atlas is visible
    renderSearchSuggestions(q);

    const showTable = state.mode === 'table' || state.mode === 'split';
    const showAtlas = state.mode === 'atlas' || state.mode === 'split';
    if (showTable) renderTable(false);
    if (showAtlas) {
      if ((reflowCamera || layoutChanged) && canvasReady) {
        frameActiveLayout(true);
      } else {
        scheduleRender();
      }
    }

    if (sync) syncUrl();
  }

  function resultScore(node, text) {
    const name = node.name.toLowerCase();
    const id = String(node.id);
    if (id === text || name === text) return 0;
    if (id.startsWith(text) || name.startsWith(text)) return 1;
    if (name.includes(text)) return 2;
    if (node.group.name.toLowerCase().includes(text)) return 3;
    return 4;
  }

  function syncSearchActiveOption({ previewCamera = false } = {}) {
    const opts = [...searchResults.querySelectorAll('.qw-search-result')];
    let activeBtn = null;
    for (let i = 0; i < opts.length; i += 1) {
      const isActive = i === searchActiveIdx;
      opts[i].classList.toggle('is-active', isActive);
      opts[i].setAttribute('aria-selected', String(isActive));
      if (isActive) activeBtn = opts[i];
    }
    if (activeBtn) {
      activeBtn.scrollIntoView({ block: 'nearest' });
      searchInput.setAttribute('aria-activedescendant', activeBtn.id);
    } else {
      searchInput.removeAttribute('aria-activedescendant');
    }

    const picked = searchCandidates[searchActiveIdx] || null;
    if (state.mode === 'atlas' && picked) {
      if (picked.kind === 'duty') {
        hovered = null;
        hoveredDuty = picked.item;
        updateFocusHighlight();
        if (previewCamera) focusDuty(picked.item, false);
        else scheduleRender();
      } else {
        hoveredDuty = null;
        hovered = picked.item;
        updateFocusHighlight();
        if (previewCamera) focusNode(picked.item, false);
        else scheduleRender();
      }
    }
  }

  function closeSearchSuggestions({ clearPreview = false } = {}) {
    clearTimeout(searchHoverTimer);
    searchResults.hidden = true;
    searchInput.removeAttribute('aria-activedescendant');
    if (clearPreview) {
      let changed = false;
      if (hovered && hovered.id !== selected?.id) {
        hovered = null;
        changed = true;
      }
      if (hoveredDuty && hoveredDuty.id !== selectedDuty?.id) {
        hoveredDuty = null;
        changed = true;
      }
      if (changed) {
        updateFocusHighlight();
        scheduleRender();
      }
    }
  }

  function renderSearchSuggestions(q) {
    clearTimeout(searchHoverTimer);
    searchResults.replaceChildren();
    searchCandidates = [];
    searchActiveIdx = -1;
    if (!q || state.mode === 'table') {
      searchResults.hidden = true;
      searchInput.removeAttribute('aria-activedescendant');
      return;
    }
    const matchedDuties = duties
      .filter(d => d.searchText.includes(q))
      .sort((a, b) => resultScore(a, q) - resultScore(b, q) || (a.isSolo ? 1 : 0) - (b.isSolo ? 1 : 0) || collator.compare(a.name, b.name))
      .slice(0, 4)
      .map(d => ({ kind: 'duty', item: d, score: resultScore(d, q) }));
    const matchedQuests = [...filteredNodes]
      .sort((a, b) => resultScore(a, q) - resultScore(b, q) || collator.compare(a.name, b.name))
      .slice(0, Math.max(4, 8 - matchedDuties.length))
      .map(n => ({ kind: 'quest', item: n, score: resultScore(n, q) }));

    const combined = [...matchedDuties, ...matchedQuests]
      .sort((a, b) => a.score - b.score || (a.kind === 'duty' && !a.item.isSolo ? -1 : b.kind === 'duty' && !b.item.isSolo ? 1 : 0))
      .slice(0, 8);
    if (!combined.length) {
      searchResults.append(el('p', '当前筛选下没有匹配的任务或副本。', 'qw-search-empty'));
      searchResults.hidden = false;
      searchInput.removeAttribute('aria-activedescendant');
      return;
    }
    searchCandidates = combined;
    searchActiveIdx = 0;
    combined.forEach((cand, idx) => {
      const btn = el('button', null, 'qw-search-result');
      btn.type = 'button';
      btn.id = `qw-search-opt-${idx}`;
      btn.tabIndex = -1;
      btn.setAttribute('role', 'option');
      const text = el('span', null, 'qw-search-result-text');
      if (cand.kind === 'duty') {
        const d = cand.item;
        const title = el('strong');
        title.append(
          el('span', d.isSolo ? '单人' : '副本', d.isSolo ? 'qw-search-duty-tag is-solo' : 'qw-search-duty-tag'),
          document.createTextNode(d.name),
        );
        const sub = d.isSolo
          ? `${d.typeName} · ${d.expansion}${d.unlockClearQuests[0] ? ` · ${d.unlockClearQuests[0].name}` : ''}`
          : `${d.typeName} · ${d.expansion} · ${d.edges.length} 条关联任务`;
        text.append(title, el('small', sub));
        btn.append(text, el('span', d.levelReq ? `Lv.${d.levelReq}` : '', 'qw-search-result-level'));
      } else {
        const node = cand.item;
        const icon = createQuestIcon(node.questIcon, { size: 18, showTitle: false, assetRoot });
        const title = el('strong');
        title.append(document.createTextNode(node.name));
        if (node.hasSoloBattle) {
          title.append(el('span', node.soloBattleCount > 1 ? `单人战×${node.soloBattleCount}` : '单人战', 'qw-search-solo-tag'));
        }
        const subParts = [`#${node.id}`, node.section.name, node.group.name];
        if (node.soloBattleLabel) subParts.push(`单人任务：${node.soloBattleLabel}`);
        text.append(title, el('small', subParts.join(' · ')));
        btn.append(icon, text, el('span', `Lv.${node.level}`, 'qw-search-result-level'));
      }
      btn.addEventListener('mousedown', event => event.preventDefault());
      btn.addEventListener('mouseenter', () => {
        searchActiveIdx = idx;
        syncSearchActiveOption({ previewCamera: false });
        clearTimeout(searchHoverTimer);
        searchHoverTimer = setTimeout(() => {
          if (!searchResults.hidden && searchActiveIdx === idx && state.mode === 'atlas') {
            if (cand.kind === 'duty') focusDuty(cand.item, false);
            else focusNode(cand.item, false);
          }
        }, 160);
      });
      btn.addEventListener('click', () => {
        closeSearchSuggestions();
        if (cand.kind === 'duty') selectDuty(cand.item, { focusAtlas: true });
        else selectNode(cand.item, { focusAtlas: true, scrollTable: true });
      });
      searchResults.append(btn);
    });
    searchResults.hidden = false;
    syncSearchActiveOption({ previewCamera: false });
  }

  function resetAllFilters() {
    state.query = '';
    state.expansion = '';
    state.category = '';
    state.place = '';
    state.lvlMin = '';
    state.lvlMax = '';
    state.soloOnly = false;
    state.page = 1;
    state.activeSections = new Set(sections.map(s => s.key));
    searchInput.value = '';
    placeSelect.value = '';
    lvlMinInput.value = '';
    lvlMaxInput.value = '';
    if (soloOnlyBtn) soloOnlyBtn.setAttribute('aria-pressed', 'false');
    syncExpChips();
    syncLayerChips();
    rebuildCategoryOptions();
    applyFilters({ sync: true, reflowCamera: true });
  }

  // ---------- View Mode Switching (Atlas <-> Table) ----------

  function setMode(nextMode, { focusSelected = false, sync = true } = {}) {
    state.mode = nextMode;
    shell.dataset.mode = nextMode;

    const isAtlas = nextMode === 'atlas';
    modeAtlasBtn.classList.toggle('is-active', isAtlas);
    modeAtlasBtn.setAttribute('aria-selected', String(isAtlas));
    modeAtlasBtn.setAttribute('aria-pressed', String(isAtlas));
    modeTableBtn.classList.toggle('is-active', !isAtlas);
    modeTableBtn.setAttribute('aria-selected', String(!isAtlas));
    modeTableBtn.setAttribute('aria-pressed', String(!isAtlas));

    atlasView.hidden = !isAtlas;
    tableView.hidden = isAtlas;
    if (!isAtlas) searchResults.hidden = true;

    updateInspectorLocateButton();

    if (isAtlas) {
      requestAnimationFrame(() => {
        resizeCanvas();
        if (focusSelected && selected) focusNode(selected, false);
        else scheduleRender();
      });
    } else {
      if (selected && filteredIds.has(selected.id)) {
        const idx = filteredNodes.findIndex(n => n.id === selected.id);
        if (idx >= 0) state.page = Math.floor(idx / pageSize) + 1;
      }
      renderTable(Boolean(selected));
    }
    if (sync) syncUrl();
  }

  // ---------- Mode 2: Master-Detail Table Renderer ----------

  function buildPager(container, totalPages) {
    container.replaceChildren();
    if (totalPages <= 1) return;
    const mk = (label, targetPage, disabled = false, current = false) => {
      const btn = el('button', label);
      btn.type = 'button';
      btn.disabled = disabled;
      if (current) btn.classList.add('is-current');
      btn.addEventListener('click', () => {
        state.page = targetPage;
        renderTable(false);
        tableScroll.scrollTop = 0;
        syncUrl();
      });
      return btn;
    };
    container.append(mk('上一页', Math.max(1, state.page - 1), state.page <= 1));
    const pages = new Set([1, totalPages]);
    for (let p = Math.max(1, state.page - 1); p <= Math.min(totalPages, state.page + 1); p += 1) pages.add(p);
    const ordered = [...pages].sort((a, b) => a - b);
    for (let i = 0; i < ordered.length; i += 1) {
      if (i > 0 && ordered[i] - ordered[i - 1] > 1) container.append(el('span', '…'));
      container.append(mk(String(ordered[i]), ordered[i], false, ordered[i] === state.page));
    }
    container.append(mk('下一页', Math.min(totalPages, state.page + 1), state.page >= totalPages));
  }

  function renderTable(scrollToSelected = false) {
    const total = filteredNodes.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    state.page = clamp(state.page, 1, totalPages);
    const startIdx = (state.page - 1) * pageSize;
    const slice = filteredNodes.slice(startIdx, startIdx + pageSize);

    tableStatus.textContent = total
      ? `第 ${state.page} / ${totalPages} 页 · 共 ${total.toLocaleString('zh-CN')} 个任务`
      : '没有符合当前条件的任务';

    buildPager(pagerTop, totalPages);
    buildPager(pagerBottom, totalPages);

    const frag = document.createDocumentFragment();
    if (!slice.length) {
      const tr = el('tr');
      const td = el('td', '没有匹配的任务，试试放宽上方筛选条件。', 'qw-table-empty');
      td.colSpan = 7;
      tr.append(td);
      frag.append(tr);
      tableBody.replaceChildren(frag);
      return;
    }

    let selectedRowEl = null;
    for (const node of slice) {
      const tr = el('tr');
      tr.dataset.questId = String(node.id);
      const isSel = selected?.id === node.id;
      if (isSel) {
        tr.classList.add('is-selected');
        tr.setAttribute('aria-selected', 'true');
        selectedRowEl = tr;
      }

      const tdId = el('td', String(node.id), 'col-id');

      const tdName = el('td', null, 'col-name');
      const titleWrap = el('div', null, 'qw-row-title');
      const icon = createQuestIcon(node.questIcon, { size: 18, assetRoot });
      const link = el('a', node.name, 'qw-row-link');
      link.href = node.href;
      // Normal left-click selects into right Inspector; Ctrl/Cmd/Shift/Middle opens permalink natively!
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
      });
      titleWrap.append(icon, link);
      if (node.hasSoloBattle) {
        titleWrap.append(el(
          'span',
          node.soloBattleCount > 1 ? `单人战×${node.soloBattleCount}` : '单人战',
          'qw-row-topo is-solo',
        ));
      }
      if (node.isSplit) titleWrap.append(el('span', `分叉·${node.structOut}`, 'qw-row-topo is-split'));
      if (node.isMerge) titleWrap.append(el('span', node.isOrMerge ? 'OR汇合' : '汇合', 'qw-row-topo is-merge'));
      tdName.append(titleWrap);

      const tdCat = el('td', null, 'col-cat');
      const catWrap = el('div', null, 'qw-row-cat-wrap');
      const primaryCat = node.group.name || node.category;
      catWrap.append(el('span', primaryCat, 'qw-row-cat'));
      if (node.category && node.category !== '未分类' && !primaryCat.includes(node.category)) {
        catWrap.append(el('small', node.category, 'qw-row-cat-sub'));
      }
      tdCat.append(catWrap);

      const tdLv = el('td', `Lv.${node.level}`, 'col-lv');
      const tdPlace = el('td', null, 'col-place');
      tdPlace.append(el('span', node.place || '—', 'qw-row-place'));

      const rewParts = [];
      if (node.itemRewardCount > 0) rewParts.push(`${node.itemRewardCount} 物品`);
      if (node.gil > 0) rewParts.push(`${node.gil} G`);
      const tdRew = el('td', rewParts.join(' · ') || '—', 'col-rew');

      const tdAct = el('td', null, 'col-act');
      const locateBtn = el('button', '⌖', 'qw-row-locate');
      locateBtn.type = 'button';
      locateBtn.title = '在星图中定位';
      locateBtn.setAttribute('aria-label', `在星图中定位 ${node.name}`);
      locateBtn.addEventListener('click', event => {
        event.stopPropagation();
        selectNode(node, { focusAtlas: true, switchToAtlas: state.mode === 'table', strongFocus: true });
      });
      tdAct.append(locateBtn);

      tr.append(tdId, tdName, tdCat, tdLv, tdPlace, tdRew, tdAct);
      tr.addEventListener('click', event => {
        if (event.target.closest('a') && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
        selectNode(node, { focusAtlas: state.mode === 'split' });
      });
      frag.append(tr);
    }
    tableBody.replaceChildren(frag);

    if (scrollToSelected && selectedRowEl) {
      selectedRowEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function stepTableSelection(delta) {
    if (!filteredNodes.length) return;
    let idx = selected ? filteredNodes.findIndex(n => n.id === selected.id) : -1;
    if (idx < 0) idx = delta > 0 ? 0 : filteredNodes.length - 1;
    else idx = clamp(idx + delta, 0, filteredNodes.length - 1);
    const target = filteredNodes[idx];
    const targetPage = Math.floor(idx / pageSize) + 1;
    if (targetPage !== state.page) state.page = targetPage;
    selectNode(target, { focusAtlas: state.mode === 'split', scrollTable: true });
  }

  // ---------- Shared Game-Engine Right Inspector ----------

  function updateInspectorLocateButton() {
    if (!locateBtn) return;
    const label = inspectorExpanded
      ? '返回剧情图并定位'
      : state.mode === 'table'
        ? '在星图中定位'
        : '定位到剧情图';
    locateBtn.title = label;
    locateBtn.setAttribute('aria-label', label);
  }

  function setInspectorTab(tab) {
    state.inspectorTab = tab;
    const tabs = [
      ['overview', '#qwi-tab-overview', '#qwi-pane-overview'],
      ['steps', '#qwi-tab-steps', '#qwi-pane-steps'],
      ['dialogue', '#qwi-tab-dialogue', '#qwi-pane-dialogue'],
    ];
    for (const [key, btnSel, paneSel] of tabs) {
      const active = tab === key;
      const btn = document.querySelector(btnSel);
      const pane = document.querySelector(paneSel);
      if (btn) {
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      }
      if (pane) pane.hidden = !active;
    }
    const body = document.querySelector('.qw-inspector-body');
    if (body) body.scrollTop = 0;
  }

  function selectNode(node, { focusAtlas = false, strongFocus = false, switchToAtlas = false, scrollTable = false, sync = true, recordHistory = true, replaceHistory = false } = {}) {
    if (!node) return;
    let revealed = false;
    if (!state.activeSections.has(node.section.key)) {
      state.activeSections.add(node.section.key);
      syncLayerChips();
      rebuildCategoryOptions();
      revealed = true;
    }
    if (state.expansion !== '' && String(node.expansionId) !== state.expansion) {
      state.expansion = '';
      syncExpChips();
      revealed = true;
    }
    if (revealed) {
      applyFilters({ sync: false, reflowCamera: false });
    }
    selected = node;
    selectedDuty = null;
    updateFocusHighlight();
    renderInspectorBase(node);
    fetchAndHydrateInspector(node);
    liveRegion.textContent = `已选择任务 ${node.name}，编号 ${node.id}`;

    if (switchToAtlas && state.mode === 'table') {
      setMode('atlas', { focusSelected: true, sync: false });
    } else {
      const showTable = state.mode === 'table' || state.mode === 'split';
      const showAtlas = state.mode === 'atlas' || state.mode === 'split';
      if (showTable) {
        if (scrollTable && filteredIds.has(node.id)) {
          const idx = filteredNodes.findIndex(n => n.id === node.id);
          if (idx >= 0) state.page = Math.floor(idx / pageSize) + 1;
        }
        renderTable(scrollTable);
      }
      if (showAtlas) {
        if (focusAtlas) focusNode(node, strongFocus);
        else ensureVisibleAboveSheet(node.x, node.y);
        scheduleRender();
      }
    }
    if (recordHistory) {
      recordSelectionHistory('quest', node.id, node.name, { replace: replaceHistory || !sync });
    } else {
      updateSelectionNavButtons();
      if (sync) syncUrl();
    }
  }

  function selectDuty(duty, { focusAtlas = false, strongFocus = false, sync = true, recordHistory = true, replaceHistory = false } = {}) {
    if (!duty) return;
    if (duty.isSolo) {
      if (!state.showSolo) {
        state.showSolo = true;
        const cb = document.querySelector('#qw-show-solo');
        if (cb) cb.checked = true;
      }
    } else if (!state.showDuties) {
      state.showDuties = true;
      const cb = document.querySelector('#qw-show-duties');
      if (cb) cb.checked = true;
    }
    let revealed = false;
    if (duty.group && !state.activeSections.has(duty.group.section.key)) {
      state.activeSections.add(duty.group.section.key);
      syncLayerChips();
      rebuildCategoryOptions();
      revealed = true;
    }
    if (state.expansion !== '' && duty.group && String(duty.group.expansion) !== state.expansion) {
      state.expansion = '';
      syncExpChips();
      revealed = true;
    }
    if (revealed) {
      applyFilters({ sync: false, reflowCamera: false });
    }
    selected = null;
    selectedDuty = duty;
    updateFocusHighlight();
    renderDutyInspector(duty);
    liveRegion.textContent = `已选择副本 ${duty.name}`;
    if (state.mode === 'table') {
      setMode('atlas', { focusSelected: false, sync: false });
      focusDuty(duty, strongFocus);
    } else {
      if (focusAtlas) focusDuty(duty, strongFocus);
      else ensureVisibleAboveSheet(duty.x, duty.y);
      scheduleRender();
    }
    if (recordHistory) {
      recordSelectionHistory('duty', duty.id, duty.name, { replace: replaceHistory || !sync });
    } else {
      updateSelectionNavButtons();
      if (sync) syncUrl();
    }
  }

  function renderDutyInspector(duty) {
    inspector.hidden = false;
    document.querySelector('#qwi-series-wrap').hidden = true;
    document.querySelector('#qwi-tabs').hidden = true;
    document.querySelector('#qwi-quest-body').hidden = true;

    const secEl = document.querySelector('#qwi-section');
    secEl.classList.remove('is-quest');
    secEl.classList.add('is-duty');
    delete secEl.dataset.questIcon;
    secEl.replaceChildren(el('span', duty.typeName || '副本', 'quest-section-label'));
    secEl.style.setProperty('--inspector-color', duty.color);
    document.querySelector('#qwi-title').textContent = duty.name;
    const metaParts = duty.isSolo ? [] : [`#${duty.id}`];
    if (duty.levelReq) metaParts.push(`Lv. ${duty.levelReq}`);
    if (duty.levelSync && duty.levelSync !== duty.levelReq) metaParts.push(`同步 Lv. ${duty.levelSync}`);
    if (duty.ilvlReq) metaParts.push(`装等 ${duty.ilvlReq}`);
    if (duty.timeLimit) metaParts.push(`限时 ${duty.timeLimit} 分钟`);
    metaParts.push(duty.expansion);
    document.querySelector('#qwi-meta').textContent = metaParts.join(' · ');

    const badges = document.querySelector('#qwi-badges');
    badges.replaceChildren();
    if (duty.isSolo) {
      badges.append(el('span', duty.memberNames.length > 1 ? `单人任务 · ${duty.memberNames.length} 场` : '单人任务', 'qw-badge is-solo'));
    } else {
      if (duty.unlockClearQuests.length) badges.append(el('span', `开启并通关 · ${duty.unlockClearQuests.length}`, 'qw-badge'));
      if (duty.unlockQuests.length) badges.append(el('span', `完成解锁 · ${duty.unlockQuests.length}`, 'qw-badge'));
      if (duty.requireQuests.length) badges.append(el('span', `前置要求 · ${duty.requireQuests.length}`, 'qw-badge'));
    }

    const dutyBody = document.querySelector('#qwi-duty-body');
    dutyBody.hidden = false;
    dutyBody.replaceChildren();
    dutyBody.scrollTop = 0;

    if (iconBase && duty.image > 0) {
      const bWrap = el('div', null, 'qw-inspector-banner');
      const bImg = document.createElement('img');
      bImg.alt = `${duty.name} 副本插画`;
      bImg.onerror = () => { bWrap.hidden = true; };
      bImg.src = `${iconBase}/${duty.image}.webp`;
      bWrap.append(bImg);
      dutyBody.append(bWrap);
    }

    const facts = el('div', null, 'qw-facts');
    const factRows = [
      ['副本类型', duty.typeName],
      ['资料片', duty.expansion],
      ...(duty.levelReq ? [['参与等级', `Lv. ${duty.levelReq}`]] : []),
      ...(duty.levelSync ? [['等级同步', `Lv. ${duty.levelSync}`]] : []),
      ...(duty.ilvlReq ? [['品级要求', `装等 ${duty.ilvlReq}`]] : []),
      ...(duty.timeLimit ? [['战斗限时', `${duty.timeLimit} 分钟`]] : []),
      ...(duty.group ? [['所属脉络', duty.group.name]] : []),
    ];
    for (const [label, value] of factRows) {
      if (!value) continue;
      const item = el('div', null, 'qw-fact');
      item.append(el('span', label), el('strong', value));
      facts.append(item);
    }
    dutyBody.append(facts);

    if (duty.memberNames.length) {
      const sec = el('section', null, 'qw-detail-section');
      sec.append(el('h3', `包含阶段（${duty.memberNames.length}）`));
      const ul = el('ol', null, 'qw-duty-stages');
      for (const name of duty.memberNames) ul.append(el('li', name));
      sec.append(ul);
      dutyBody.append(sec);
    }

    const addQuestSection = (title, list) => {
      if (!list.length) return;
      const sec = el('section', null, 'qw-detail-section');
      sec.append(el('h3', title));
      const box = el('div', null, 'qw-related-list');
      for (const q of list) {
        box.append(createQuestChip({
          questId: q.id,
          questName: q.name,
          questIcon: q.questIcon,
          tag: `Lv.${q.level}`,
          variant: 'pill',
          asButton: true,
          className: 'qw-related-link',
          onClick: () => selectNode(q, { focusAtlas: true, scrollTable: true }),
          assetRoot,
        }));
      }
      sec.append(box);
      dutyBody.append(sec);
    };

    addQuestSection(duty.isSolo ? '所属任务' : '接取开启并需通关完成的任务', duty.unlockClearQuests);
    addQuestSection('完成即可解锁此副本的任务', duty.unlockQuests);
    addQuestSection('以此副本为前置通关条件的任务', duty.requireQuests);

    updateInspectorLocateButton();
    if (locateBtn) {
      locateBtn.onclick = () => {
        if (inspectorExpanded) setInspectorExpanded(false);
        if (state.mode === 'table') {
          setMode('atlas', { focusSelected: false });
        }
        focusDuty(duty, true);
      };
    }
  }

  function clearSelection({ sync = true } = {}) {
    const hadSelection = Boolean(selected || selectedDuty);
    selected = null;
    selectedDuty = null;
    updateFocusHighlight();
    setInspectorExpanded(false);
    inspector.hidden = true;
    if (state.mode === 'table' || state.mode === 'split') renderTable(false);
    if (state.mode === 'atlas' || state.mode === 'split') scheduleRender();
    if (sync && hadSelection) {
      const slot = ++historySlotSeq;
      syncUrl({ push: true, historyState: { qwNavIdx: -1, qwSlot: slot } });
    }
  }

  function renderInspectorBase(node) {
    inspector.hidden = false;
    document.querySelector('#qwi-tabs').hidden = false;
    const questBody = document.querySelector('#qwi-quest-body');
    questBody.hidden = false;
    questBody.scrollTop = 0;
    document.querySelector('#qwi-duty-body').hidden = true;
    const secEl = document.querySelector('#qwi-section');
    setQuestSectionBadge(secEl, {
      questIcon: node.questIcon,
      label: node.section.name,
      color: node.section.color,
      assetRoot,
    });
    document.querySelector('#qwi-title').textContent = node.name;
    document.querySelector('#qwi-meta').textContent = `#${node.id} · Lv. ${node.level} · ${node.expansion}`;

    const badges = document.querySelector('#qwi-badges');
    badges.replaceChildren();
    if (node.hasSoloBattle) {
      const soloBadgeText = node.soloBattleLabel
        ? `单人任务 · ${node.soloBattleLabel}`
        : node.soloBattleCount > 1
          ? `单人任务 · ${node.soloBattleCount} 场`
          : '单人任务';
      badges.append(el('span', soloBadgeText, 'qw-badge is-solo'));
    }
    if (node.isSplit) badges.append(el('span', `分叉 · ${node.structOut} 条分支`, 'qw-badge is-split'));
    if (node.isMerge) {
      badges.append(el(
        'span',
        node.isOrMerge ? `任选其一汇合 (OR · ${node.structIn})` : `全部完成汇合 (AND · ${node.structIn})`,
        `qw-badge ${node.isOrMerge ? 'is-merge-or' : 'is-merge-and'}`,
      ));
    }
    if (node.locks.length) badges.append(el('span', `互斥分支 (XOR · ${node.locks.length})`, 'qw-badge is-lock'));

    renderInspectorFacts(node, null);

    // Series navigation strip pinned cleanly at top (below title, above tabs)
    const seriesOuter = document.querySelector('#qwi-series-wrap');
    const seriesWrap = document.querySelector('#qwi-series');
    seriesOuter.hidden = false;
    seriesWrap.replaceChildren();
    const hasStructNav = node.structPrev.length > 0 || node.structNext.length > 0;
    const head = el('div', null, 'qw-series-head');
    const headMeta = el('span', null, 'qw-series-head-meta');
    headMeta.append(el('span', `${node.group.count} 个任务`));
    if (node.seriesHref) {
      const inlineLink = el('a', '完整系列 →', 'qw-series-inline-link');
      inlineLink.href = node.seriesHref;
      headMeta.append(inlineLink);
    }
    head.append(el('span', node.group.name), headMeta);
    seriesWrap.append(head);
    if (node.group.hasDag && hasStructNav) {
      const stepper = el('div', null, 'qw-series-stepper');
      const prevNode = node.structPrev[0]?.node || null;
      const nextNode = node.structNext[0]?.node || null;
      const prevBtn = prevNode
        ? createQuestChip({
            questId: prevNode.id,
            questName: prevNode.name,
            questIcon: prevNode.questIcon,
            lead: '←',
            variant: 'pill',
            asButton: true,
            title: `上一环：${prevNode.name}`,
            className: 'qw-series-btn is-prev',
            onClick: () => selectNode(prevNode, { focusAtlas: true, scrollTable: true }),
            assetRoot,
          })
        : createQuestChip({
            questName: '已到脉络起点',
            variant: 'pill',
            asButton: true,
            disabled: true,
            title: '已到脉络起点',
            className: 'qw-series-btn is-prev',
            assetRoot,
          });
      const nextBtn = nextNode
        ? createQuestChip({
            questId: nextNode.id,
            questName: nextNode.name,
            questIcon: nextNode.questIcon,
            suffix: '→',
            variant: 'pill',
            asButton: true,
            title: `下一环：${nextNode.name}`,
            className: 'qw-series-btn is-next',
            onClick: () => selectNode(nextNode, { focusAtlas: true, scrollTable: true }),
            assetRoot,
          })
        : createQuestChip({
            questName: '已到脉络终点',
            variant: 'pill',
            asButton: true,
            disabled: true,
            title: '已到脉络终点',
            className: 'qw-series-btn is-next',
            assetRoot,
          });
      stepper.append(prevBtn, nextBtn);
      seriesWrap.append(stepper);
    }

    // Prev / Next clickable lists (unified QuestChip controls with authentic FFXIV quest icons)
    const renderRelList = (container, list) => {
      container.replaceChildren();
      for (const { node: linked, kind } of list.slice(0, 8)) {
        const tag = kind === EDGE_OR
          ? 'OR'
          : kind === EDGE_RELAY
            ? '衔接'
            : kind === EDGE_CROSS
              ? '跨系列'
              : '';
        container.append(createQuestChip({
          questId: linked.id,
          questName: linked.name,
          questIcon: linked.questIcon,
          tag,
          variant: 'pill',
          asButton: true,
          className: 'qw-related-link',
          onClick: () => selectNode(linked, { focusAtlas: true, scrollTable: true }),
          assetRoot,
        }));
      }
      if (list.length > 8) container.append(el('span', `还有 ${list.length - 8} 个`, 'qw-related-more'));
      if (!list.length) container.append(el('span', '无', 'qw-related-empty'));
    };
    renderRelList(document.querySelector('#qwi-prev'), node.previous);
    renderRelList(document.querySelector('#qwi-next'), node.next);

    // Header crosshair locate action
    updateInspectorLocateButton();
    if (locateBtn) {
      locateBtn.onclick = () => {
        if (inspectorExpanded) setInspectorExpanded(false);
        if (state.mode === 'table') {
          setMode('atlas', { focusSelected: true });
        } else {
          focusNode(node, true);
        }
      };
    }

    // Reset loading states for async fields if not cached yet
    if (!detailCache.has(node.id)) {
      document.querySelector('#qwi-banner-wrap').hidden = true;
      document.querySelector('#qwi-todos-wrap').hidden = true;
      document.querySelector('#qwi-duties-wrap').hidden = true;
      const soloWrap = document.querySelector('#qwi-solo-wrap');
      if (soloWrap) soloWrap.hidden = true;
      document.querySelector('#qwi-turnins-wrap').hidden = true;
      document.querySelector('#qwi-rewards').replaceChildren(el('p', '正在读取目标、奖励与 NPC 详情…', 'qw-loading-note'));
      document.querySelector('#qwi-steps').replaceChildren(el('p', '正在读取任务流程…', 'qw-loading-note'));
      document.querySelector('#qwi-steps-count').textContent = '';
      document.querySelector('#qwi-dialogue').replaceChildren(el('p', '正在读取对话剧本…', 'qw-loading-note'));
      document.querySelector('#qwi-dialogue-count').textContent = '';
    }
  }

  function buildQuestMapPins(detail) {
    const groups = new Map();
    const add = (mapId, key, pin) => {
      if (!groups.has(mapId)) groups.set(mapId, []);
      groups.get(mapId).push({ key, pin });
    };
    const ic = detail?.requirements?.issuerMapCoord;
    if (ic?.mapId) {
      add(ic.mapId, 'issuer', {
        label: detail.issuerName ? `接取 · ${detail.issuerName}` : '接取位置',
        x: ic.x,
        y: ic.y,
        place: ic.place || '',
      });
    }
    (detail?.todos || []).forEach((todo, idx) => {
      const c = todo.coord;
      if (!c?.mapId) return;
      add(c.mapId, `todo-${idx}`, {
        label: todo.text.length > 26 ? `${todo.text.slice(0, 26)}…` : todo.text,
        x: c.x,
        y: c.y,
        place: c.place || '',
        note: todo.qty > 1 ? `目标 ${idx + 1}（×${todo.qty}）` : `目标 ${idx + 1}`,
      });
    });
    return (mapId, key) => {
      const list = groups.get(mapId) || [];
      return {
        pins: list.map(entry => entry.pin),
        activeIndex: Math.max(0, list.findIndex(entry => entry.key === key)),
      };
    };
  }

  function makeMapCoordBtn(coord, text, label, note, pinGroup) {
    const btn = el('button', null, 'map-coord-btn');
    btn.type = 'button';
    btn.setAttribute('data-map-trigger', '');
    btn.dataset.mapId = String(coord.mapId);
    btn.dataset.mapX = String(coord.x);
    btn.dataset.mapY = String(coord.y);
    btn.dataset.mapPlace = coord.place || '';
    btn.dataset.mapLabel = label || '';
    if (note) btn.dataset.mapNote = note;
    if (pinGroup?.pins?.length > 1) {
      btn.dataset.mapPins = JSON.stringify(pinGroup.pins);
      btn.dataset.mapActive = String(pinGroup.activeIndex);
    }
    btn.title = '在地图上查看位置';
    btn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14s4.5-4.2 4.5-7.75a4.5 4.5 0 1 0-9 0C3.5 9.8 8 14 8 14Z"/><circle cx="8" cy="6.25" r="1.5"/></svg>';
    btn.append(el('span', text));
    return btn;
  }

  function renderInspectorFacts(node, detail, pinsFor) {
    const facts = document.querySelector('#qwi-facts');
    facts.replaceChildren();
    const req = detail?.requirements || null;
    const placeDisplay = req?.issuerCoord || detail?.placeName || node.place || '—';
    const issuerCoord = req?.issuerMapCoord || null;
    const beastDisplay = [req?.beastTribe, req?.beastRank].filter(Boolean).join(' · ');
    const rows = [
      [req?.issuerCoord ? '接取位置' : '地点', placeDisplay, issuerCoord, ''],
      ...(detail?.issuerName ? [['起始 NPC', detail.issuerName, null, detail.issuerHref || '']] : []),
      ...(detail?.targetName && detail.targetName !== detail.issuerName ? [['目标 NPC', detail.targetName, null, detail.targetHref || '']] : []),
      ...(req?.jobLabel ? [['要求职业', req.jobLabel]] : []),
      ...(req?.level2 ? [['副职业等级', `Lv. ${req.level2}`]] : []),
      ...(req?.levelRange ? [['等级范围', req.levelRange]] : []),
      ...(beastDisplay ? [['部族声望', beastDisplay]] : []),
      ...(req?.grandCompany ? [['大国防联军', req.grandCompany]] : []),
      ...(req?.satisfaction ? [['老主顾', req.satisfaction]] : []),
      ...(req?.instances?.length ? [['前置副本', req.instances.join(' / ')]] : []),
      ...(req?.mountRequired ? [['前置坐骑', req.mountRequired]] : []),
      ...(req?.houseRequired ? [['房屋要求', '需拥有个人或部队房屋']] : []),
      ...(req?.deliveryQuest ? [['前置邮差', req.deliveryQuest[1], null, '', req.deliveryQuest]] : []),
      ...(req?.bellLabel ? [['时间限制', req.bellLabel]] : []),
      ...(detail?.redoChapter ? [['昔日重现', detail.redoChapter]] : []),
      ...(detail?.festivalName ? [['季节活动', detail.festivalName]] : []),
      ['章节', detail?.categoryName || node.category],
      ['类型', detail?.genreName || node.genre],
      ...(detail ? [['重复周期', req?.repeatLabel || (detail.repeatable ? '可重复' : '不可重复')]] : []),
    ];
    for (const [label, value, mapCoord, href, questLink] of rows) {
      if (!value) continue;
      const item = el('div', null, 'qw-fact');
      const valEl = el('strong');
      if (mapCoord?.mapId && pinsFor) {
        valEl.append(makeMapCoordBtn(
          mapCoord,
          value,
          detail?.issuerName ? `接取 · ${detail.issuerName}` : '接取位置',
          '',
          pinsFor(mapCoord.mapId, 'issuer'),
        ));
      } else if (Array.isArray(questLink) && questLink[0]) {
        const targetNode = nodeById.get(Number(questLink[0]));
        valEl.append(createQuestChip({
          questId: questLink[0],
          questName: questLink[1] || value,
          questIcon: questLink[3] || targetNode?.questIcon || 'side',
          variant: 'tag',
          asButton: Boolean(targetNode),
          onClick: targetNode ? () => selectNode(targetNode, { focusAtlas: true, scrollTable: true }) : undefined,
          assetRoot,
        }));
      } else if (href) {
        const link = el('a', value, 'qw-npc-link');
        link.href = href;
        valEl.append(link);
      } else {
        valEl.textContent = value;
      }
      item.append(el('span', label), valEl);
      facts.append(item);
    }
  }

  function renderRewardItemRow(entry) {
    const row = el('div', null, 'qw-reward-item');
    const img = document.createElement('img');
    img.src = entry.icon;
    img.alt = '';
    img.loading = 'lazy';
    const text = el('div', null, 'qw-reward-item-text');
    const labelText = entry.qtyLabel ? `${entry.name} ${entry.qtyLabel}` : entry.name;
    if (entry.href) {
      row.classList.add('is-linkable');
      const a = el('a', labelText, 'qw-reward-link');
      a.href = entry.href;
      text.append(a);
    } else {
      text.append(el('span', labelText));
    }
    if (entry.tags?.length) text.append(el('small', entry.tags.join(' · ')));
    row.append(img, text);
    return row;
  }

  function renderInspectorDetail(node, detail) {
    const pinsFor = buildQuestMapPins(detail);
    renderInspectorFacts(node, detail, pinsFor);

    // Official quest journal banner image (gracefully hidden if unavailable)
    const bannerWrap = document.querySelector('#qwi-banner-wrap');
    const bannerImg = document.querySelector('#qwi-banner');
    if (detail.bannerUrl) {
      bannerImg.onerror = () => { bannerWrap.hidden = true; };
      bannerImg.alt = `${node.name} 任务插画`;
      bannerImg.src = detail.bannerUrl;
      bannerWrap.hidden = false;
    } else {
      bannerWrap.hidden = true;
      bannerImg.removeAttribute('src');
    }

    // Todos (concise completion checklist + per-step clickable map coordinates)
    const todosWrap = document.querySelector('#qwi-todos-wrap');
    const todosEl = document.querySelector('#qwi-todos');
    todosEl.replaceChildren();
    if (detail.todos?.length) {
      todosWrap.hidden = false;
      detail.todos.forEach((todo, idx) => {
        const li = el('li', null, 'qw-todo-item');
        const main = el('div', null, 'qw-todo-main');
        main.append(el('span', todo.text, 'qw-todo-text'));
        if (todo.coord?.mapId && todo.location) {
          const btn = makeMapCoordBtn(
            todo.coord,
            todo.location,
            todo.text.length > 26 ? `${todo.text.slice(0, 26)}…` : todo.text,
            todo.qty > 1 ? `目标 ${idx + 1}（×${todo.qty}）` : `目标 ${idx + 1}`,
            pinsFor(todo.coord.mapId, `todo-${idx}`),
          );
          btn.classList.add('qw-todo-loc-btn');
          main.append(btn);
        } else if (todo.location) {
          main.append(el('span', todo.location, 'qw-todo-loc'));
        }
        li.append(main);
        if (todo.qty > 1) li.append(el('span', `×${todo.qty}`, 'qw-todo-qty'));
        todosEl.append(li);
      });
    } else {
      todosWrap.hidden = true;
    }

    // Related Duties (clickable chips jumping straight to Duty Inspector & Atlas node)
    const dutiesWrap = document.querySelector('#qwi-duties-wrap');
    const dutiesEl = document.querySelector('#qwi-duties');
    dutiesEl.replaceChildren();
    const dutyList = detail.duties?.length
      ? detail.duties
      : (node.dutyEdges || []).filter(de => !de.duty.isSolo).map(de => ({
          id: de.duty.id,
          name: de.duty.name,
          contentType: de.duty.contentType,
          typeName: de.duty.typeName,
          levelReq: de.duty.levelReq,
          ilvlReq: de.duty.ilvlReq,
          role: de.role === DUTY_ROLE_UNLOCK_CLEAR ? 'unlock_and_clear' : de.role === DUTY_ROLE_UNLOCK ? 'unlock' : 'require_clear',
        }));
    if (dutyList.length) {
      dutiesWrap.hidden = false;
      for (const d of dutyList) {
        const atlasDuty = dutyById.get(d.id) || (node.dutyEdges || []).find(de => de.duty.memberNames.includes(d.name))?.duty || null;
        const btn = el('button', null, 'qw-duty-chip');
        btn.type = 'button';
        btn.style.setProperty('--duty-color', dutyColor(d.contentType));
        const main = el('span', null, 'qw-duty-chip-main');
        main.append(el('strong', d.name));
        const subParts = [d.typeName || '副本'];
        if (d.levelReq) subParts.push(`Lv.${d.levelReq}`);
        if (d.ilvlReq) subParts.push(`装等 ${d.ilvlReq}`);
        main.append(el('small', subParts.join(' · ')));
        btn.append(
          el('span', null, 'qw-duty-diamond'),
          main,
          el('span', DUTY_ROLE_LABELS[d.role] || d.role, 'qw-duty-role-tag'),
        );
        if (atlasDuty) {
          btn.addEventListener('click', () => selectDuty(atlasDuty, { focusAtlas: true }));
        } else {
          btn.disabled = true;
        }
        dutiesEl.append(btn);
      }
    } else {
      dutiesWrap.hidden = true;
    }

    // Built-in Solo Quest Battles (displayed inline in Quest Inspector)
    const soloWrap = document.querySelector('#qwi-solo-wrap');
    const soloEl = document.querySelector('#qwi-solo');
    if (soloWrap && soloEl) {
      soloEl.replaceChildren();
      const soloList = detail.soloBattles?.length ? detail.soloBattles : [];
      if (soloList.length) {
        soloWrap.hidden = false;
        soloList.forEach((b, idx) => {
          const card = el('div', null, 'qw-solo-card');
          card.style.setProperty('--solo-color', node.section.color);
          const icon = el('span', null, 'qw-solo-card-icon');
          icon.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 10.5 10.5 1.5M8 1.5h2.5V4M3 6.5 5.5 9"/><path d="M10.5 10.5 1.5 1.5M4 1.5H1.5V4M9 6.5 6.5 9" opacity=".72"/></svg>';
          const main = el('span', null, 'qw-solo-card-main');
          const baseName = b.name || node.name;
          const displayName = soloList.length > 1 && (!b.name || b.name === node.name)
            ? `${baseName}（第 ${b.scene || (idx + 1)} 场）`
            : baseName;
          main.append(el('strong', displayName));
          const subParts = [];
          if (b.levelReq > 0 && b.levelSync > 0 && b.levelReq !== b.levelSync) {
            subParts.push(`Lv.${b.levelReq}（同步 Lv.${b.levelSync}）`);
          } else if (b.levelSync > 0) {
            subParts.push(`等级同步 Lv.${b.levelSync}`);
          } else if (b.levelReq > 0) {
            subParts.push(`Lv.${b.levelReq}`);
          }
          if (b.timeLimit > 0) subParts.push(`限时 ${b.timeLimit} 分钟`);
          if (subParts.length) main.append(el('small', subParts.join(' · ')));
          card.append(
            icon,
            main,
            el('span', b.kind === 'instance' ? '任务战斗' : '单人剧情战', 'qw-solo-card-tag'),
          );
          soloEl.append(card);
        });
      } else {
        soloWrap.hidden = true;
      }
    }

    // Turn-ins
    const turnInsWrap = document.querySelector('#qwi-turnins-wrap');
    const turnInsEl = document.querySelector('#qwi-turnins');
    turnInsEl.replaceChildren();
    if (detail.turnIns?.length) {
      turnInsWrap.hidden = false;
      for (const entry of detail.turnIns) turnInsEl.append(renderRewardItemRow(entry));
    } else {
      turnInsWrap.hidden = true;
    }

    // Unlocks & Rewards
    const rewardsEl = document.querySelector('#qwi-rewards');
    rewardsEl.replaceChildren();
    const r = detail.rewards;
    const u = detail.unlocks || {};
    const dutyUnlocks = u.dutyUnlocks?.length ? u.dutyUnlocks : (u.instanceUnlock ? [u.instanceUnlock] : []);
    const unlockEntries = [
      ...(u.other ? [['特殊解锁', u.other]] : []),
      ...(u.classJobUnlock ? [['解锁职业', u.classJobUnlock]] : []),
      ...dutyUnlocks.map(name => ['解锁副本', name]),
      ...(u.mountSpeedZones?.length ? [['坐骑提速', u.mountSpeedZones.join('、')]] : []),
      ...((u.shopUnlocks || []).map(name => ['解锁商店', name])),
      ...(u.action ? [['解锁技能', u.action]] : []),
      ...((u.generalActions || []).map(name => ['共通技能', name])),
      ...(u.emote && !u.emoteRef ? [['情感动作', u.emote]] : []),
      ...(u.reputation > 0 ? [['友好度', `+${u.reputation}`]] : []),
    ];
    const groupsList = [
      ['货币与神典石', r.currencies || []],
      ['固定奖励', r.fixed || []],
      ['可选奖励', r.optional || []],
      ['职业奖励', r.classJob || []],
      ['声望分档奖励', r.beastRank || []],
      ['水晶奖励', r.catalyst || []],
    ];
    const hasExp = r.expValue > 0 || r.exp !== '0';
    const hasAny = Boolean(u.emoteRef) || unlockEntries.length > 0 || r.gil !== '0' || hasExp || groupsList.some(([, arr]) => arr.length > 0);
    if (!hasAny) {
      rewardsEl.append(el('p', '无奖励记录。', 'qw-loading-note'));
    } else {
      if (unlockEntries.length || u.emoteRef) {
        const unlockList = el('div', null, 'qw-unlock-list');
        if (u.emoteRef) {
          const chip = el('a', null, 'qw-unlock-chip');
          chip.href = u.emoteRef.href;
          chip.append(el('span', '情感动作'));
          if (u.emoteRef.icon) {
            const img = document.createElement('img');
            img.src = u.emoteRef.icon;
            img.alt = '';
            img.width = 18;
            img.height = 18;
            img.style.objectFit = 'contain';
            chip.append(img);
          }
          chip.append(el('strong', u.emoteRef.name));
          unlockList.append(chip);
        }
        for (const [label, value] of unlockEntries) {
          const chip = el('span', null, 'qw-unlock-chip');
          chip.append(el('span', label), el('strong', value));
          unlockList.append(chip);
        }
        rewardsEl.append(unlockList);
      }
      if (r.gil !== '0' || hasExp) {
        const stats = el('div', null, 'qw-reward-stats');
        if (r.gil !== '0') {
          const s = el('span');
          s.append(el('strong', '金币'), document.createTextNode(`${Number(r.gil).toLocaleString('zh-CN')} G`));
          stats.append(s);
        }
        if (hasExp) {
          const s = el('span');
          if (r.expValue > 0) {
            const expText = r.expMaxValue > r.expValue
              ? `${Number(r.expValue).toLocaleString('zh-CN')} ~ ${Number(r.expMaxValue).toLocaleString('zh-CN')} EXP`
              : `${Number(r.expValue).toLocaleString('zh-CN')} EXP`;
            s.append(el('strong', '经验'), document.createTextNode(expText));
            if (r.exp !== '0') s.append(el('small', `(×${r.exp})`, 'qw-exp-factor'));
          } else {
            s.append(el('strong', '经验系数'), document.createTextNode(`×${r.exp}`));
          }
          stats.append(s);
        }
        rewardsEl.append(stats);
      }
      for (const [label, list] of groupsList) {
        if (!list.length) continue;
        rewardsEl.append(el('p', label, 'qw-reward-group-label'));
        const box = el('div', null, 'qw-reward-list');
        for (const entry of list) box.append(renderRewardItemRow(entry));
        rewardsEl.append(box);
      }
    }

    // Steps tab
    const stepsEl = document.querySelector('#qwi-steps');
    stepsEl.replaceChildren();
    const stepCount = (detail.summary ? 1 : 0) + (detail.steps?.length || 0);
    document.querySelector('#qwi-steps-count').textContent = stepCount ? `(${stepCount})` : '';
    if (!detail.summary && !detail.steps?.length) {
      stepsEl.append(el('p', '暂无任务流程记录。', 'qw-loading-note'));
    } else {
      if (detail.summary) stepsEl.append(el('p', detail.summary, 'qw-steps-summary'));
      if (detail.steps?.length) {
        const ol = el('ol', null, 'qw-steps-list');
        for (const s of detail.steps) ol.append(el('li', s));
        stepsEl.append(ol);
      }
    }

    // Dialogue tab
    const dlgEl = document.querySelector('#qwi-dialogue');
    dlgEl.replaceChildren();
    const lines = detail.dialogues || [];
    document.querySelector('#qwi-dialogue-count').textContent = lines.length ? `(${lines.length})` : '';
    if (!lines.length) {
      dlgEl.append(el('p', '暂无对话剧本记录。', 'qw-loading-note'));
    } else {
      const list = el('div', null, 'qw-dialogue-list');
      for (const [speaker, text] of lines) {
        const kindCls = speaker === '系统' || speaker === '气泡'
          ? ' is-system'
          : (speaker === '选项提示' || speaker === '对话选项' ? ' is-choice' : '');
        const item = el('div', null, `qw-dialogue-line${kindCls}`);
        if (speaker) item.append(el('span', speaker, 'qw-dialogue-speaker'));
        item.append(el('p', text, 'qw-dialogue-text'));
        list.append(item);
      }
      dlgEl.append(list);
    }
  }

  async function fetchAndHydrateInspector(node) {
    const cached = detailCache.get(node.id);
    if (cached) {
      renderInspectorDetail(node, cached);
      return;
    }
    const seq = ++detailRequestSeq;
    try {
      const resp = await fetch(new URL(`${node.id}.json`, apiBase));
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      detailCache.set(node.id, data);
      if (seq === detailRequestSeq && selected?.id === node.id) {
        renderInspectorDetail(node, data);
      }
    } catch (err) {
      console.error(err);
      if (seq === detailRequestSeq && selected?.id === node.id) {
        document.querySelector('#qwi-rewards').replaceChildren(el('p', '详情加载失败，可点击右上角「独立页」查看。', 'qw-loading-note'));
      }
    }
  }

  // ---------- Mode 1: Atlas Canvas Engine ----------

  function updateFocusHighlight() {
    highlightedNodeIds = new Set();
    highlightedEdgeSet = new Set();
    highlightedDutyIds = new Set();
    highlightedDutyEdgeSet = new Set();

    const focusDutyObj = hoveredDuty || (!hovered && selectedDuty);
    if (focusDutyObj) {
      highlightedDutyIds.add(focusDutyObj.id);
      for (const de of focusDutyObj.edges) {
        highlightedDutyEdgeSet.add(de);
        highlightedNodeIds.add(de.quest.id);
      }
      return;
    }

    const focus = hovered || selected;
    if (!focus) return;

    highlightedNodeIds.add(focus.id);
    for (const de of focus.dutyEdges || []) {
      if (!isDutyEnabled(de.duty)) continue;
      highlightedDutyIds.add(de.duty.id);
      highlightedDutyEdgeSet.add(de);
    }
    const walk = (startNode, map, maxSteps) => {
      const queue = [{ node: startNode, depth: 0 }];
      const visited = new Set([startNode.id]);
      while (queue.length) {
        const { node, depth } = queue.shift();
        if (depth >= maxSteps) continue;
        for (const rel of map.get(node.id) || []) {
          if (rel.node.expansionId !== focus.expansionId) continue;
          if (rel.node.section.index !== focus.section.index) continue;
          highlightedEdgeSet.add(rel.edge);
          highlightedNodeIds.add(rel.node.id);
          if (!visited.has(rel.node.id)) {
            visited.add(rel.node.id);
            queue.push({ node: rel.node, depth: depth + 1 });
          }
        }
      }
    };
    const maxHops = focus.section.key === 'main' ? 32 : 48;
    walk(focus, structPrevById, maxHops);
    walk(focus, structNextById, maxHops);
    for (const rel of focus.previous) {
      highlightedEdgeSet.add(rel.edge);
      highlightedNodeIds.add(rel.node.id);
    }
    for (const rel of focus.next) {
      highlightedEdgeSet.add(rel.edge);
      highlightedNodeIds.add(rel.node.id);
    }
  }

  function openCanvasMetrics() {
    const drawerW = (!inspector.hidden && state.mode === 'atlas' && !isSheetViewport() && !inspectorExpanded)
      ? inspector.offsetWidth
      : 0;
    const openW = Math.max(220, viewport.width - drawerW - 32);
    const centerScreenX = drawerW > 0 ? Math.max(120, (viewport.width - drawerW) / 2) : viewport.width / 2;
    const sheetH = (!inspector.hidden && isSheetViewport()) ? inspector.offsetHeight : 0;
    const openH = Math.max(140, viewport.height - sheetH);
    const centerScreenY = sheetH > 0 ? Math.max(44, openH / 2) : viewport.height / 2;
    return { openW, openH, centerScreenX, centerScreenY };
  }

  function resizeCanvas() {
    if (atlasView.hidden) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    viewport = { width: rect.width, height: rect.height, dpr };
    canvas.width = Math.round(viewport.width * dpr);
    canvas.height = Math.round(viewport.height * dpr);
    const miniRect = mini.getBoundingClientRect();
    mini.width = Math.round(Math.max(1, miniRect.width) * dpr);
    mini.height = Math.round(Math.max(1, miniRect.height) * dpr);
    miniCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!canvasReady) {
      canvasReady = true;
      if (selected) focusNode(selected, false);
      else if (state.expansion !== '') {
        const v = versions.find(ver => String(ver.id) === state.expansion);
        if (v) focusVersion(v, false);
        else frameInitialView(false);
      } else {
        frameInitialView(false);
      }
    }
    scheduleRender();
  }

  function worldToScreen(x, y) {
    return {
      x: (x - camera.x) * camera.scale + viewport.width / 2,
      y: (y - camera.y) * camera.scale + viewport.height / 2,
    };
  }

  function screenToWorld(x, y) {
    return {
      x: (x - viewport.width / 2) / camera.scale + camera.x,
      y: (y - viewport.height / 2) / camera.scale + camera.y,
    };
  }

  function visibleWorldRect(padding = 0) {
    const width = viewport.width / camera.scale;
    const height = viewport.height / camera.scale;
    return {
      x: camera.x - width / 2 - padding,
      y: camera.y - height / 2 - padding,
      width: width + padding * 2,
      height: height + padding * 2,
    };
  }

  function inViewport(node, margin = 16) {
    const p = worldToScreen(node.x, node.y);
    return p.x >= -margin && p.y >= -margin && p.x <= viewport.width + margin && p.y <= viewport.height + margin;
  }

  function scheduleRender() {
    if (signal.aborted || frame || atlasView.hidden) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!signal.aborted) renderAtlas();
    });
  }

  function animateCamera(target, duration = 400) {
    cancelAnimationFrame(cameraAnimation);
    if (signal.aborted) return;
    if (reducedMotion || duration <= 0) {
      camera = { ...camera, ...target };
      scheduleRender();
      return;
    }
    const from = { ...camera };
    const started = performance.now();
    const step = now => {
      if (signal.aborted) { cameraAnimation = 0; return; }
      const p = clamp((now - started) / duration, 0, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      camera = {
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
        scale: from.scale + (target.scale - from.scale) * eased,
      };
      scheduleRender();
      if (p < 1) cameraAnimation = requestAnimationFrame(step);
    };
    cameraAnimation = requestAnimationFrame(step);
  }

  function centerWorldInOpenCanvas(worldX, worldY, scale, animate = true) {
    const { centerScreenX, centerScreenY } = openCanvasMetrics();
    const shiftX = (viewport.width / 2 - centerScreenX) / scale;
    const shiftY = (viewport.height / 2 - centerScreenY) / scale;
    const target = { x: worldX + shiftX, y: worldY + shiftY, scale };
    if (animate) animateCamera(target);
    else camera = target;
    scheduleRender();
  }

  function frameActiveLayout(animate = true) {
    if (!atlas) return;
    const fitAllScale = Math.min(
      (viewport.width - 48) / worldWidth,
      (viewport.height - 96) / worldHeight,
    );
    minScale = Math.min(fitAllScale * 0.85, 0.04);
    const { openW } = openCanvasMetrics();
    const visibleVersions = versions.filter(v => v.visible);
    const firstV = visibleVersions[0];
    const scale = clamp((openW - 36) / (worldWidth * 0.98), 0.16, visibleVersions.length === 1 ? 0.72 : 0.62);
    const topY = firstV ? firstV.y : 96;
    const maxVisibleH = viewport.height / scale;
    const startY = visibleVersions.length === 1 && firstV.height < maxVisibleH * 0.88
      ? firstV.y + firstV.height / 2
      : topY + maxVisibleH * 0.42;
    centerWorldInOpenCanvas(worldWidth / 2, startY, scale, animate);
  }

  function frameInitialView(animate = true) {
    frameActiveLayout(animate);
  }

  function fitToView(animate = true) {
    if (!atlas) return;
    const { openW } = openCanvasMetrics();
    const scale = clamp(Math.min(
      (openW - 36) / worldWidth,
      (viewport.height - 104) / worldHeight,
    ), minScale, maxScale);
    centerWorldInOpenCanvas(worldWidth / 2, worldHeight / 2, scale, animate);
  }

  function focusVersion(version, animate = true) {
    if (!version.visible) return;
    const { openW } = openCanvasMetrics();
    const scale = clamp((openW - 36) / Math.min(version.width, 3000), minScale, 0.65);
    const focusX = version.x + version.width / 2;
    const focusY = version.y + Math.min(version.height * 0.44, (viewport.height / scale) * 0.42);
    centerWorldInOpenCanvas(focusX, focusY, scale, animate);
  }

  function focusColumn(col) {
    if (!col.visible) return;
    const { openW } = openCanvasMetrics();
    const scale = clamp((openW - 56) / (col.width * 1.08), minScale, 0.95);
    centerWorldInOpenCanvas(col.x + col.width / 2, camera.y, scale, true);
  }

  function focusRect(rect, padding = 1.25) {
    const { openW } = openCanvasMetrics();
    const scale = clamp(Math.min(
      openW / (Math.max(rect.width, 160) * padding),
      (viewport.height - 110) / (Math.max(rect.height, 140) * padding),
    ), minScale, 1.45);
    centerWorldInOpenCanvas(rect.x + rect.width / 2, rect.y + rect.height / 2, scale, true);
  }

  function focusNode(node, strong = false) {
    const scale = strong ? Math.max(camera.scale, 1.25) : Math.max(camera.scale, 0.95);
    centerWorldInOpenCanvas(node.x, node.y, scale, true);
  }

  function focusDuty(duty, strong = false) {
    const scale = strong ? Math.max(camera.scale, 1.25) : Math.max(camera.scale, 0.95);
    centerWorldInOpenCanvas(duty.x, duty.y, scale, true);
  }

  function ensureVisibleAboveSheet(worldX, worldY) {
    if (!canvasReady || !isSheetViewport() || inspector.hidden || inspectorExpanded || state.mode !== 'atlas') return;
    const sheetH = inspector.offsetHeight || Math.min(viewport.height * 0.58, 480);
    const topSafe = 46;
    const bottomSafe = Math.max(topSafe + 28, viewport.height - sheetH - 34);
    const sy = worldToScreen(worldX, worldY).y;
    if (sy >= topSafe && sy <= bottomSafe) return;
    const targetScreenY = sy > bottomSafe
      ? Math.max(topSafe + 14, (topSafe + bottomSafe) / 2)
      : topSafe + 24;
    const nextY = camera.y + (sy - targetScreenY) / camera.scale;
    animateCamera({ x: camera.x, y: nextY, scale: camera.scale }, 260);
  }

  function focusFilteredMatches() {
    if (!filteredNodes.length) return;
    if (filteredNodes.length === 1) {
      selectNode(filteredNodes[0], { focusAtlas: true });
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of filteredNodes) {
      if (!n.visible) continue;
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }
    if (!Number.isFinite(minX)) return;
    focusRect({ x: minX - 40, y: minY - 40, width: maxX - minX + 80, height: maxY - minY + 80 }, 1.18);
  }

  function stepAtlasMatch(delta) {
    if (!filteredNodes.length) return;
    matchCursor = (matchCursor + delta + filteredNodes.length) % filteredNodes.length;
    selectNode(filteredNodes[matchCursor], { focusAtlas: true });
  }

  function zoomAt(factor, screenX = viewport.width / 2, screenY = viewport.height / 2) {
    const before = screenToWorld(screenX, screenY);
    const scale = clamp(camera.scale * factor, minScale, maxScale);
    camera = {
      x: before.x - (screenX - viewport.width / 2) / scale,
      y: before.y - (screenY - viewport.height / 2) / scale,
      scale,
    };
    scheduleRender();
  }

  function drawPaper() {
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, viewport.width, viewport.height);
    const grid = camera.scale > 0.7 ? 28 : 36;
    const offsetX = ((-camera.x * camera.scale + viewport.width / 2) % grid + grid) % grid;
    const offsetY = ((-camera.y * camera.scale + viewport.height / 2) % grid + grid) % grid;
    ctx.fillStyle = 'rgba(0, 0, 0, .09)';
    for (let x = offsetX; x < viewport.width; x += grid) {
      for (let y = offsetY; y < viewport.height; y += grid) ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
    }
  }

  function drawMatrixBackground() {
    const visibleVersions = versions.filter(v => v.visible);
    if (!visibleVersions.length) return;
    const topY = visibleVersions[0].y;
    const lastV = visibleVersions.at(-1);
    const bottomY = lastV.y + lastV.height;
    const topScreen = Math.max(32, worldToScreen(0, topY).y);
    const bottomScreen = Math.min(viewport.height, worldToScreen(0, bottomY).y);

    for (const col of columns) {
      if (!col.visible) continue;
      const sx = worldToScreen(col.x, 0).x;
      const sw = col.width * camera.scale;
      if (sx > viewport.width || sx + sw < 0) continue;
      ctx.fillStyle = col.key === 'main' ? rgba(col.color, 0.024) : rgba(col.color, 0.008);
      ctx.fillRect(sx, topScreen, sw, Math.max(0, bottomScreen - topScreen));

      ctx.strokeStyle = 'rgba(0, 0, 0, .07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + 0.5, topScreen);
      ctx.lineTo(sx + 0.5, bottomScreen);
      ctx.moveTo(sx + sw - 0.5, topScreen);
      ctx.lineTo(sx + sw - 0.5, bottomScreen);
      ctx.stroke();
    }

    for (const version of visibleVersions) {
      const point = worldToScreen(version.x, version.y);
      const width = version.width * camera.scale;
      const height = version.height * camera.scale;
      if (point.x > viewport.width || point.y > viewport.height || point.x + width < 0 || point.y + height < 0) continue;
      ctx.fillStyle = version.index % 2 ? 'rgba(255, 255, 255, .52)' : 'rgba(245, 245, 246, .35)';
      ctx.fillRect(point.x, point.y, width, height);
      ctx.strokeStyle = '#dcdcdc';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 5]);
      ctx.strokeRect(point.x + 0.5, point.y + 0.5, width - 1, height - 1);
      ctx.setLineDash([]);
    }
  }

  function emphasisGroup() {
    return hovered?.group || selected?.group || null;
  }

  function drawGroups() {
    if (camera.scale < 0.05) return;
    const focus = hovered || selected;
    const emphasis = emphasisGroup();
    for (const group of groups) {
      if (!group.visible) continue;
      const point = worldToScreen(group.x, group.y);
      const width = group.width * camera.scale;
      const height = group.height * camera.scale;
      if (point.x > viewport.width || point.y > viewport.height || point.x + width < 0 || point.y + height < 0) continue;
      const active = emphasis && group.index === emphasis.index;
      const dimmedByFilter = hasNodeFilter && !matchedGroupIndices.has(group.index) && !active;
      const isMain = group.section.key === 'main';
      const r = Math.min(7, width * 0.12, height * 0.12);

      ctx.fillStyle = active
        ? rgba(group.section.color, 0.055)
        : (focus || dimmedByFilter)
          ? 'rgba(255,255,255,.45)'
          : 'rgba(255,255,255,.92)';
      ctx.strokeStyle = active
        ? rgba(group.section.color, 0.65)
        : (focus || dimmedByFilter)
          ? 'rgba(0,0,0,.05)'
          : '#e5e5e5';
      ctx.lineWidth = active ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(point.x + 0.5, point.y + 0.5, Math.max(1, width - 1), Math.max(1, height - 1), r);
      ctx.fill();
      ctx.stroke();

      if ((isMain || group.hasDag) && width > 24 && height > 18) {
        ctx.fillStyle = dimmedByFilter
          ? 'rgba(180,180,180,.28)'
          : rgba(group.section.color, active ? 0.88 : focus ? 0.14 : isMain ? 0.68 : 0.42);
        ctx.fillRect(point.x + 2, point.y + 1, Math.max(1, width - 4), isMain ? 2.5 : 1.8);
      }
    }
  }

  function edgeBoundsVisible(edge) {
    const view = visibleWorldRect(48);
    let minX = Math.min(edge.from.x, edge.to.x);
    let maxX = Math.max(edge.from.x, edge.to.x);
    let minY = Math.min(edge.from.y, edge.to.y);
    let maxY = Math.max(edge.from.y, edge.to.y);
    for (const wp of edge.waypoints) {
      if (wp.x < minX) minX = wp.x;
      if (wp.x > maxX) maxX = wp.x;
      if (wp.y < minY) minY = wp.y;
      if (wp.y > maxY) maxY = wp.y;
    }
    return !(maxX < view.x || minX > view.x + view.width || maxY < view.y || minY > view.y + view.height);
  }

  function traceSmoothSegment(x1, y1, x2, y2) {
    if (Math.abs(x2 - x1) < 0.8) {
      ctx.lineTo(x2, y2);
      return;
    }
    const midY = (y1 + y2) * 0.5;
    ctx.bezierCurveTo(x1, midY, x2, midY, x2, y2);
  }

  function traceMetroEdge(edge) {
    const start = worldToScreen(edge.from.x, edge.from.y);
    const end = worldToScreen(edge.to.x, edge.to.y);
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    if (!edge.waypoints.length) {
      traceSmoothSegment(start.x, start.y, end.x, end.y);
      return { start, end };
    }
    if (edge.kind === EDGE_RELAY && edge.waypoints.length === 2) {
      const p1 = worldToScreen(edge.waypoints[0].x, edge.waypoints[0].y);
      const p2 = worldToScreen(edge.waypoints[1].x, edge.waypoints[1].y);
      const rad = Math.min(10, Math.abs(p1.x - start.x) * 0.45, Math.abs(p1.y - start.y) * 0.7);
      ctx.lineTo(start.x, p1.y - rad);
      ctx.quadraticCurveTo(start.x, p1.y, start.x + Math.sign(p1.x - start.x) * rad, p1.y);
      ctx.lineTo(p1.x - Math.sign(p1.x - start.x) * rad, p1.y);
      ctx.quadraticCurveTo(p1.x, p1.y, p1.x, p1.y - rad);
      ctx.lineTo(p2.x, p2.y + rad);
      ctx.quadraticCurveTo(p2.x, p2.y, p2.x + Math.sign(end.x - p2.x) * rad, p2.y);
      ctx.lineTo(end.x - Math.sign(end.x - p2.x) * rad, p2.y);
      ctx.quadraticCurveTo(end.x, p2.y, end.x, p2.y + rad);
      ctx.lineTo(end.x, end.y);
      return { start, end };
    }
    let prev = start;
    for (const wp of edge.waypoints) {
      const cur = worldToScreen(wp.x, wp.y);
      traceSmoothSegment(prev.x, prev.y, cur.x, cur.y);
      prev = cur;
    }
    traceSmoothSegment(prev.x, prev.y, end.x, end.y);
    return { start, end };
  }

  function drawDownArrow(x, y, color, size = 4) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y + size * 0.5);
    ctx.lineTo(x - size * 0.65, y - size * 0.65);
    ctx.lineTo(x + size * 0.65, y - size * 0.65);
    ctx.closePath();
    ctx.fill();
  }

  function drawCrossAndLockEdges() {
    const focus = hovered || selected;
    for (const edge of edges) {
      if (!edge.visible) continue;
      if (edge.kind !== EDGE_CROSS && edge.kind !== EDGE_LOCK) continue;
      if (edge.kind === EDGE_CROSS && !state.showCross) continue;

      const incident = focus && (edge.from.id === focus.id || edge.to.id === focus.id);
      if (edge.kind === EDGE_CROSS) {
        if (!incident && camera.scale < 0.85) continue;
        if (!incident && focus) continue;
      } else if (!incident && camera.scale < 0.45) {
        continue;
      }
      if (!edgeBoundsVisible(edge)) continue;

      const from = worldToScreen(edge.from.x, edge.from.y);
      const to = worldToScreen(edge.to.x, edge.to.y);

      if (edge.kind === EDGE_LOCK) {
        ctx.strokeStyle = incident ? 'rgba(142, 79, 115, .85)' : 'rgba(142, 79, 115, .36)';
        ctx.lineWidth = incident ? 1.5 : 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        const midX = (from.x + to.x) * 0.5;
        const midY = (from.y + to.y) * 0.5 - Math.min(18, Math.abs(to.x - from.x) * 0.18);
        ctx.moveTo(from.x, from.y);
        ctx.quadraticCurveTo(midX, midY, to.x, to.y);
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }

      ctx.strokeStyle = incident ? 'rgba(179, 122, 36, .85)' : 'rgba(128, 116, 94, .11)';
      ctx.lineWidth = incident ? 1.75 : 0.8;
      ctx.setLineDash(incident ? [5, 3] : [2, 5]);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      const bendX = (from.x + to.x) * 0.5;
      ctx.bezierCurveTo(bendX, from.y, bendX, to.y, to.x, to.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  function drawStructuralEdges() {
    if (!state.showSeries) return;
    const focus = hovered || selected;
    const showArrows = camera.scale > 0.62;

    for (const pass of [0, 1]) {
      if (pass === 1 && !focus) break;
      for (const edge of edges) {
        if (!edge.visible) continue;
        if (edge.kind !== EDGE_AND && edge.kind !== EDGE_OR && edge.kind !== EDGE_RELAY) continue;
        const isHi = focus && highlightedEdgeSet.has(edge);
        if ((pass === 0 && isHi) || (pass === 1 && !isHi)) continue;
        const isRelay = edge.kind === EDGE_RELAY;
        if (isRelay && edge.from.expansionId !== edge.to.expansionId && !isHi) continue;
        if (!edgeBoundsVisible(edge)) continue;

        const color = edge.to.section.color;
        const dimmedByFilter = hasNodeFilter && !filteredIds.has(edge.from.id) && !filteredIds.has(edge.to.id);
        const alpha = isHi
          ? 0.96
          : focus
            ? 0.1
            : dimmedByFilter
              ? 0.18
              : isRelay
                ? 0.42
                : camera.scale < 0.16 ? 0.56 : 0.72;
        const baseW = isRelay ? 1.35 : (edge.from.section.key === 'main' ? 2.1 : 1.6);
        const width = isHi ? baseW + 1.15 : camera.scale < 0.18 ? 1.15 : baseW;

        if (isHi) {
          traceMetroEdge(edge);
          ctx.strokeStyle = 'rgba(255, 255, 255, .94)';
          ctx.lineWidth = width + 2.8;
          ctx.setLineDash([]);
          ctx.stroke();
        }

        const { end } = traceMetroEdge(edge);
        ctx.strokeStyle = dimmedByFilter && !isHi ? `rgba(160, 160, 160, ${alpha})` : rgba(color, alpha);
        ctx.lineWidth = width;
        if (edge.kind === EDGE_OR) ctx.setLineDash([6, 4]);
        else if (isRelay) ctx.setLineDash([4, 4]);
        else ctx.setLineDash([]);
        ctx.stroke();
        ctx.setLineDash([]);

        if ((showArrows && (isHi || (!focus && !dimmedByFilter && camera.scale > 0.9))) || (isRelay && camera.scale > 0.3 && !dimmedByFilter)) {
          drawDownArrow(end.x, end.y - (isHi ? 7.5 : 6.2), rgba(color, isHi ? 0.96 : isRelay ? 0.65 : 0.72), isHi ? 4.4 : 3.5);
        }
      }
    }
  }

  function nodeAlpha(node) {
    let alpha = 1;
    const focus = hovered || selected;
    const dutyFocus = hoveredDuty || (!hovered && selectedDuty);
    if (dutyFocus) {
      if (!highlightedNodeIds.has(node.id)) alpha = Math.min(alpha, 0.18);
    } else if (focus && !highlightedNodeIds.has(node.id) && node.group.index !== focus.group.index) {
      alpha = Math.min(alpha, 0.16);
    }
    if (hasNodeFilter && !filteredIds.has(node.id)) {
      alpha = Math.min(alpha, 0.28);
    }
    return alpha;
  }

  function drawNodes() {
    const focus = hovered || selected || hoveredDuty || selectedDuty;
    const precisionFilter = hasNodeFilter && filteredNodes.length > 0 && filteredNodes.length <= 25;
    const showZoomedOutSoloTick = !state.showLabels || camera.scale < 0.56;
    for (const node of nodes) {
      if (!node.visible || !inViewport(node)) continue;
      const point = worldToScreen(node.x, node.y);
      const alpha = nodeAlpha(node);
      const isSelected = selected?.id === node.id;
      const isHovered = hovered?.id === node.id;
      const isDimmedByFilter = hasNodeFilter && !filteredIds.has(node.id) && !isSelected && !isHovered;
      const isPrecisionHit = precisionFilter && filteredIds.has(node.id);
      const isHi = focus && highlightedNodeIds.has(node.id);
      const isSoloQuest = state.showSolo && node.hasSoloBattle;
      const color = isDimmedByFilter ? '#c4c4c4' : node.section.color;
      const baseR = (camera.scale < 0.22 ? 2.2 : camera.scale < 0.55 ? 3.2 : 4.3)
        + (isSoloQuest && !node.isSplit && !node.isMerge ? 0.35 : 0);
      const r = isSelected ? 6.4 : isHovered ? 5.5 : isPrecisionHit ? Math.max(baseR + 0.8, 4.4) : isHi ? Math.max(baseR + 0.7, 4.2) : baseR;

      ctx.globalAlpha = alpha;

      if (camera.scale < 0.2 && !isSelected && !isHovered && !isHi && !isPrecisionHit && !node.isSplit && !node.isMerge) {
        ctx.fillStyle = color;
        ctx.fillRect(point.x - r, point.y - r, r * 2, r * 2);
      } else if (node.isOrMerge) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.6, r * 0.42);
        ctx.beginPath();
        ctx.arc(point.x, point.y, r + 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.setLineDash([3, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (node.isSplit && !node.isMerge) {
        const d = r + 1.6;
        ctx.fillStyle = color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y - d);
        ctx.lineTo(point.x + d, point.y);
        ctx.lineTo(point.x, point.y + d);
        ctx.lineTo(point.x - d, point.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (node.isMerge) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(point.x, point.y, r + 2.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(point.x, point.y, Math.max(2.1, r * 0.7), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = camera.scale > 0.55 ? 1.2 : 0;
        ctx.beginPath();
        ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
        ctx.fill();
        if (camera.scale > 0.55) ctx.stroke();
      }

      // Option A zoomed-out subtle tick: keeps quest identity intact without overflowing compact cards
      if (isSoloQuest && showZoomedOutSoloTick && !isSelected && !isHovered) {
        const tickStart = point.x + (node.isMerge ? r + 3.6 : r + 1.8);
        const tickLen = camera.scale < 0.22 ? 2.6 : 3.8;
        ctx.strokeStyle = color;
        ctx.lineWidth = camera.scale < 0.22 ? 1.2 : 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tickStart, point.y);
        ctx.lineTo(tickStart + tickLen, point.y);
        ctx.stroke();
      }

      if (isSelected || isHovered || isPrecisionHit) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#171717';
        ctx.lineWidth = isSelected ? 2 : isHovered ? 1.7 : 1.4;
        ctx.beginPath();
        ctx.arc(point.x, point.y, isSelected ? 10 : isHovered ? 8.8 : Math.max(6.4, r + 2.8), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  function drawSoloSwordIcon(x, y, size, color) {
    const s = size / 10;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.15, 1.3 * s);
    ctx.beginPath();
    ctx.moveTo(1.2 * s, 8.8 * s);
    ctx.lineTo(8.8 * s, 1.2 * s);
    ctx.moveTo(6.8 * s, 1.2 * s);
    ctx.lineTo(8.8 * s, 1.2 * s);
    ctx.lineTo(8.8 * s, 3.2 * s);
    ctx.moveTo(2.4 * s, 5.4 * s);
    ctx.lineTo(4.6 * s, 7.6 * s);
    ctx.stroke();
    ctx.globalAlpha *= 0.72;
    ctx.beginPath();
    ctx.moveTo(8.8 * s, 8.8 * s);
    ctx.lineTo(1.2 * s, 1.2 * s);
    ctx.moveTo(3.2 * s, 1.2 * s);
    ctx.lineTo(1.2 * s, 1.2 * s);
    ctx.lineTo(1.2 * s, 3.2 * s);
    ctx.moveTo(7.6 * s, 5.4 * s);
    ctx.lineTo(5.4 * s, 7.6 * s);
    ctx.stroke();
    ctx.restore();
  }

  function truncateText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let output = text;
    while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) output = output.slice(0, -1);
    return `${output}…`;
  }

  function wrapLines(text, maxWidth, maxLines) {
    if (maxLines <= 1 || ctx.measureText(text).width <= maxWidth) {
      const single = truncateText(text, maxWidth);
      return { lines: [single], maxLineWidth: ctx.measureText(single).width };
    }
    const noLineStart = /^[:：，。！？、》）】…]/;
    const lines = [];
    let rest = text;
    while (rest.length && lines.length < maxLines - 1) {
      let end = rest.length;
      while (end > 1 && ctx.measureText(rest.slice(0, end)).width > maxWidth) end -= 1;
      // Avoid stranding Chinese punctuation at the start of the next line
      if (end < rest.length && noLineStart.test(rest[end])) {
        if (ctx.measureText(rest.slice(0, end + 1)).width <= maxWidth + 6) end += 1;
        else if (end > 2) end -= 1;
      }
      // Prefer breaking cleanly right after a colon prefix (e.g. "收集任务：")
      const colonIdx = rest.indexOf('：');
      if (colonIdx > 0 && colonIdx + 1 < end && colonIdx + 1 >= 3) {
        end = colonIdx + 1;
      }
      lines.push(rest.slice(0, end));
      rest = rest.slice(end);
    }
    if (rest.length) {
      lines.push(truncateText(rest, maxWidth));
    }
    let maxLineWidth = 0;
    for (const line of lines) {
      const w = ctx.measureText(line).width;
      if (w > maxLineWidth) maxLineWidth = w;
    }
    return { lines, maxLineWidth };
  }

  function drawGroupLabels() {
    if (!state.showLabels || camera.scale < 0.13) return;
    const emphasis = emphasisGroup();
    ctx.font = '600 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';

    for (const group of groups) {
      if (!group.visible) continue;
      const point = worldToScreen(group.x, group.y);
      const width = group.width * camera.scale;
      const height = group.height * camera.scale;
      if (width < 46 || height < 20 || point.x > viewport.width || point.y > viewport.height
        || point.x + width < 0 || point.y + height < 0) continue;

      const active = emphasis && group.index === emphasis.index;
      const dimmedByFilter = hasNodeFilter && !matchedGroupIndices.has(group.index) && !active;
      const label = truncateText(group.name, Math.max(20, width - 32));
      const labelWidth = Math.min(width - 8, ctx.measureText(label).width + 14);
      const ly = Math.max(point.y + 5, 36);
      if (ly + 18 > point.y + height) continue;

      ctx.fillStyle = active ? rgba(group.section.color, 0.12) : 'rgba(255, 255, 255, .92)';
      ctx.beginPath();
      ctx.roundRect(point.x + 5, ly, labelWidth, 18, 4);
      ctx.fill();
      ctx.fillStyle = dimmedByFilter ? '#b0b0b0' : rgba(group.section.color, active ? 1 : 0.92);
      ctx.fillText(label, point.x + 12, ly + 9.5);

      if (width > labelWidth + 28) {
        ctx.fillStyle = dimmedByFilter ? '#c8c8c8' : '#888888';
        ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(String(group.count), point.x + labelWidth + 9, ly + 9.5);
        ctx.font = '600 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      }
      clickTargets.push({ x: point.x + 5, y: ly, width: labelWidth, height: 20, type: 'group', group });
    }
  }

  function drawAllLabels() {
    if (!state.showLabels) return;
    const precisionFilter = hasNodeFilter && filteredNodes.length > 0 && filteredNodes.length <= 25;
    const anyFocus = Boolean(hovered || selected || hoveredDuty || selectedDuty);
    const minLabelScale = precisionFilter ? 0.28 : 0.56;
    if (camera.scale < minLabelScale && !anyFocus) return;

    // 1. Bucket all visible quest dots AND visible duty diamonds by 24px Y strips
    // so neither quest labels nor duty pills ever paint over neighboring dots/diamonds.
    const dotPad = 7;
    const dotBuckets = new Map();
    const addDot = (id, x, y) => {
      const b = Math.floor(y / 24);
      let list = dotBuckets.get(b);
      if (!list) {
        list = [];
        dotBuckets.set(b, list);
      }
      list.push({ id, x, y });
    };
    for (const node of nodes) {
      if (!node.visible || !inViewport(node, 240)) continue;
      const p = worldToScreen(node.x, node.y);
      addDot(`q:${node.id}`, p.x, p.y);
    }
    if (state.showDuties || state.showSolo) {
      for (const d of duties) {
        if (!d.visible || !isDutyEnabled(d) || !inViewport(d, 240)) continue;
        const p = worldToScreen(d.x, d.y);
        addDot(`d:${d.id}`, p.x, p.y);
      }
    }

    const dotClearance = (selfKey, px, yTop, h, side) => {
      let maxClear = 178;
      const y0 = yTop - dotPad;
      const y1 = yTop + h + dotPad;
      const b0 = Math.floor(y0 / 24);
      const b1 = Math.floor(y1 / 24);
      for (let b = b0; b <= b1; b += 1) {
        const list = dotBuckets.get(b);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const d = list[i];
          if (d.id === selfKey || d.y < y0 || d.y > y1) continue;
          if (side === 'right') {
            if (d.x + dotPad <= px + 9) continue;
            const gap = (d.x - dotPad) - (px + 9);
            if (gap < maxClear) maxClear = gap;
          } else {
            if (d.x - dotPad >= px - 9) continue;
            const gap = (px - 9) - (d.x + dotPad);
            if (gap < maxClear) maxClear = gap;
          }
        }
      }
      return maxClear;
    };

    // 2. Shared 24px-strip label collision buckets for BOTH quest labels and duty pills.
    const buckets = new Map();
    const collides = (x, y, w, h, padX = 0.5, padY = 0.5) => {
      const b0 = Math.floor((y - padY) / 24);
      const b1 = Math.floor((y + h + padY) / 24);
      for (let b = b0; b <= b1; b += 1) {
        const list = buckets.get(b);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const r = list[i];
          if (x - padX < r.x + r.w && x + w + padX > r.x && y - padY < r.y + r.h && y + h + padY > r.y) return true;
        }
      }
      return false;
    };
    const occupy = (x, y, w, h) => {
      const rect = { x, y, w, h };
      const b0 = Math.floor(y / 24);
      const b1 = Math.floor((y + h) / 24);
      for (let b = b0; b <= b1; b += 1) {
        let list = buckets.get(b);
        if (!list) {
          list = [];
          buckets.set(b, list);
        }
        list.push(rect);
      }
    };

    // Helper to render one duty pill if it fits cleanly (or is focused/highlighted).
    const renderDutyPill = (d, force = false) => {
      const p = worldToScreen(d.x, d.y);
      const isSelected = selectedDuty?.id === d.id;
      const isHovered = hoveredDuty?.id === d.id;
      const isHi = highlightedDutyIds.has(d.id);
      const height = clamp(Math.round(14 + camera.scale * 3.5), 16, 19);
      const yTop = p.y - height / 2;
      if (yTop < 34 || yTop + height > viewport.height - 46) return;

      ctx.font = '600 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textBaseline = 'middle';
      const selfKey = `d:${d.id}`;
      const lockedSide = hoveredLabelAnchor?.type === 'duty' && hoveredLabelAnchor.id === d.id
        ? hoveredLabelAnchor.side
        : null;
      const sides = lockedSide
        ? [lockedSide, lockedSide === 'left' ? 'right' : 'left']
        : (d.labelSide === 'left' ? ['left', 'right'] : ['right', 'left']);
      let chosen = null;

      if (force) {
        const text = truncateText(d.name, 160);
        const pillW = ctx.measureText(text).width + 20;
        const side = sides[0];
        const xLeft = side === 'left' ? p.x - 10 - pillW : p.x + 10;
        chosen = { xLeft, pillW, text, side };
      } else {
        for (const side of sides) {
          const clear = dotClearance(selfKey, p.x, yTop, height, side);
          const availTextW = Math.min(156, clear - 22);
          if (availTextW < 42) continue;
          const text = truncateText(d.name, availTextW);
          const pillW = ctx.measureText(text).width + 20;
          const xLeft = side === 'left' ? p.x - 10 - pillW : p.x + 10;
          if (xLeft + pillW < 0 || xLeft > viewport.width) continue;
          if (collides(xLeft, yTop, pillW, height, 3, 2)) continue;
          chosen = { xLeft, pillW, text, side };
          break;
        }
      }
      if (!chosen) return;
      const { xLeft, pillW, text, side } = chosen;
      if (xLeft + pillW < 0 || xLeft > viewport.width) return;
      occupy(xLeft, yTop, pillW, height);

      ctx.fillStyle = isSelected || isHovered ? d.color : '#ffffff';
      ctx.strokeStyle = isSelected || isHovered ? d.color : rgba(d.color, isHi ? 0.85 : 0.55);
      ctx.lineWidth = isSelected || isHovered ? 1.4 : 1;
      ctx.beginPath();
      ctx.roundRect(xLeft, yTop, pillW, height, 4);
      ctx.fill();
      ctx.stroke();

      ctx.save();
      ctx.translate(xLeft + 8, p.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = isSelected || isHovered ? '#ffffff' : d.color;
      ctx.fillRect(-2.6, -2.6, 5.2, 5.2);
      ctx.restore();

      ctx.fillStyle = isSelected || isHovered ? '#ffffff' : '#171717';
      ctx.fillText(text, xLeft + 15, p.y + 0.5);
      clickTargets.push({ x: xLeft, y: yTop, width: pillW, height, type: 'duty', duty: d, via: 'label', side });
    };

    // 3. Draw focused/highlighted duty pills first so active context never gets crowded out.
    if ((state.showDuties || state.showSolo) && duties.length) {
      const dutyCandidates = duties
        .filter(d => d.visible && isDutyEnabled(d) && inViewport(d, 220) && (
          (d.isSolo ? camera.scale >= 0.72 : camera.scale >= 0.56)
          || highlightedDutyIds.has(d.id)
          || d.id === selectedDuty?.id
          || d.id === hoveredDuty?.id
        ))
        .sort((a, b) => {
          const pri = d => (d.id === selectedDuty?.id ? 4 : d.id === hoveredDuty?.id ? 3 : highlightedDutyIds.has(d.id) ? 2 : d.isSolo ? -1 : 0);
          return pri(b) - pri(a) || a.rawY - b.rawY || a.rawX - b.rawX;
        });
      for (const d of dutyCandidates) {
        const isFocusDuty = d.id === selectedDuty?.id || d.id === hoveredDuty?.id;
        const isHi = highlightedDutyIds.has(d.id);
        if (anyFocus && !isFocusDuty && !isHi) continue;
        if (hasNodeFilter && !isFocusDuty && !isHi && !d.edges.some(e => filteredIds.has(e.quest.id))) continue;
        renderDutyPill(d, isFocusDuty);
      }
    }

    // 4. Draw quest labels using the same dotBuckets & shared collision grid.
    if (camera.scale < minLabelScale && !hovered && !selected && !highlightedNodeIds.size) return;
    const focus = hovered || selected || hoveredDuty || selectedDuty;
    const visible = nodes.filter(node => node.visible && inViewport(node, 240)
      && (camera.scale >= minLabelScale || highlightedNodeIds.has(node.id) || node.id === selected?.id || node.id === hovered?.id)
      && (!focus || highlightedNodeIds.has(node.id) || (focus.group && node.group.index === focus.group.index) || (hasNodeFilter && filteredIds.has(node.id)))
      && (!hasNodeFilter || filteredIds.has(node.id) || node.id === selected?.id || node.id === hovered?.id));

    const normalLabelFont = '500 11px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
    const soloLabelFont = '600 11px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.font = normalLabelFont;
    ctx.textBaseline = 'middle';
    const height = clamp(Math.round(13 + camera.scale * 4), 15, 18);
    const denseVertical = 20 * camera.scale < height + 0.5;

    visible.sort((a, b) => {
      const pri = n => (n.id === selected?.id ? 6 : n.id === hovered?.id ? 5
        : (hasNodeFilter && filteredIds.has(n.id)) ? 4
        : (n.isSplit || n.isMerge) ? 3
        : (state.showSolo && n.hasSoloBattle) ? 2.5
        : highlightedNodeIds.has(n.id) ? 2
        : (denseVertical && Math.round(n.rawY / 20) % 2 === 0) ? 1 : 0);
      return pri(b) - pri(a) || a.rawY - b.rawY || a.rawX - b.rawX;
    });

    const lineH = 13.5;
    const belowDotSlot = (node, px, py) => {
      const selfKey = `q:${node.id}`;
      const yTop = py + 9;
      const maxProbeH = lineH * 3 + 12;
      const yBand0 = py - dotPad;
      const yBand1 = yTop + maxProbeH + dotPad;
      const b0 = Math.floor(yBand0 / 24);
      const b1 = Math.floor(yBand1 / 24);
      let distL = 178;
      let distR = 178;
      let distBelow = maxProbeH + 20;
      for (let b = b0; b <= b1; b += 1) {
        const list = dotBuckets.get(b);
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const d = list[i];
          if (d.id === selfKey) continue;
          if (Math.abs(d.y - py) <= 10) {
            if (d.x < px) distL = Math.min(distL, px - d.x - 6);
            else if (d.x > px) distR = Math.min(distR, d.x - px - 6);
          } else if (d.y > py + 2 && d.y <= yBand1) {
            const dx = Math.abs(d.x - px);
            if (dx < Math.min(distL, distR) * 0.65) {
              distBelow = Math.min(distBelow, d.y - dotPad - yTop - 3);
            }
          }
        }
      }
      const slotW = Math.min(178, distL, distR);
      if (slotW < 44) return null;
      const maxLines = distBelow >= lineH * 3 + 7 ? 3 : distBelow >= lineH * 2 + 7 ? 2 : distBelow >= 18 ? 1 : 0;
      if (maxLines < 1) return null;
      return { y: yTop, maxTextW: Math.min(166, slotW - 12), maxLines };
    };

    for (const node of visible) {
      const point = worldToScreen(node.x, node.y);
      const isFocusNode = node.id === selected?.id || node.id === hovered?.id;
      const isPrecisionHit = precisionFilter && filteredIds.has(node.id);
      const isSoloLabel = state.showSolo && node.hasSoloBattle;
      const padLeft = isSoloLabel ? 20 : 6;
      const padRight = 6;
      const padX = padLeft + padRight;
      ctx.font = isSoloLabel ? soloLabelFont : normalLabelFont;
      let y = point.y - height / 2;
      let boxH = height;
      let lines = null;
      let width = 0;
      let centeredBelow = false;

      const lockedBelow = hoveredLabelAnchor?.type === 'quest'
        && hoveredLabelAnchor.id === node.id
        && hoveredLabelAnchor.placement === 'below';

      if (isFocusNode && lockedBelow) {
        const slot = belowDotSlot(node, point.x, point.y) || { y: point.y + 9, maxTextW: 166, maxLines: 3 };
        const wrapped = wrapLines(node.name, Math.max(36, slot.maxTextW - (padX - 12)), slot.maxLines);
        lines = wrapped.lines;
        width = wrapped.maxLineWidth + padX;
        boxH = lines.length === 1 ? height : Math.round(lines.length * lineH + 7);
        y = slot.y;
        centeredBelow = true;
      } else if (isFocusNode) {
        const single = truncateText(node.name, 166);
        lines = [single];
        width = ctx.measureText(single).width + padX;
      } else {
        const clear = dotClearance(`q:${node.id}`, point.x, y, height, node.labelSide);
        const sideTextW = Math.min(166, clear - (padX + 2));
        const fullTextW = ctx.measureText(node.name).width;
        const sideFitsAll = sideTextW >= 40 && fullTextW <= sideTextW;

        if (!sideFitsAll && node.structOut === 0) {
          const slot = belowDotSlot(node, point.x, point.y);
          if (slot && (sideTextW < 40 || slot.maxLines >= 2)) {
            const wrapped = wrapLines(node.name, Math.max(36, slot.maxTextW - (padX - 12)), slot.maxLines);
            lines = wrapped.lines;
            width = wrapped.maxLineWidth + padX;
            boxH = lines.length === 1 ? height : Math.round(lines.length * lineH + 7);
            y = slot.y;
            centeredBelow = true;
          }
        }
        if (!lines) {
          if (sideTextW < 40) continue;
          const single = truncateText(node.name, sideTextW);
          lines = [single];
          width = ctx.measureText(single).width + padX;
        }
      }

      const x = centeredBelow
        ? point.x - width / 2
        : node.labelSide === 'left'
          ? point.x - width - 9
          : point.x + 9;
      if (x + width < 0 || x > viewport.width || y + boxH < 32 || y > viewport.height) continue;
      if (!isFocusNode && collides(x, y, width, boxH)) continue;
      occupy(x, y, width, boxH);

      ctx.fillStyle = isFocusNode ? '#171717' : 'rgba(255, 255, 255, .96)';
      ctx.strokeStyle = (isFocusNode || isPrecisionHit)
        ? '#171717'
        : isSoloLabel
          ? rgba(node.section.color, 0.42)
          : '#e5e5e5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y, width, boxH, 5);
      ctx.fill();
      ctx.stroke();

      if (isSoloLabel) {
        const accentColor = isFocusNode ? '#ffffff' : node.section.color;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, width, boxH, 5);
        ctx.clip();
        ctx.fillStyle = accentColor;
        ctx.fillRect(x, y, 3.2, boxH);
        ctx.restore();
        drawSoloSwordIcon(x + 6.5, y + boxH / 2 - 4.75, 9.5, accentColor);
      }

      ctx.fillStyle = isFocusNode ? '#ffffff' : '#0a0a0a';
      if (lines.length === 1) {
        ctx.fillText(lines[0], x + padLeft, y + boxH / 2 + 0.5);
      } else {
        const startY = y + 3.5 + lineH / 2;
        for (let i = 0; i < lines.length; i += 1) {
          ctx.fillText(lines[i], x + padLeft, startY + i * lineH);
        }
      }
      clickTargets.push({
        x,
        y,
        width,
        height: boxH,
        type: 'quest',
        node,
        via: 'label',
        placement: centeredBelow ? 'below' : node.labelSide,
      });
    }
  }

  function drawVersionLabels() {
    ctx.textBaseline = 'alphabetic';
    for (const version of versions) {
      if (!version.visible) continue;
      const point = worldToScreen(version.x, version.y);
      const vHeight = version.height * camera.scale;
      if (point.y + vHeight < 36 || point.y > viewport.height - 20) continue;

      const badgeX = Math.max(12, point.x + 10);
      const badgeY = point.y >= 34 ? point.y + 8 : Math.min(40, point.y + vHeight - 36);
      if (badgeX > viewport.width - 80 || badgeY < 32) continue;

      const prefix = EXPANSION_PREFIX[version.index] || String(version.index + 1).padStart(2, '0');
      ctx.fillStyle = 'rgba(255, 255, 255, .95)';
      ctx.strokeStyle = '#e5e5e5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, 192, 28, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#171717';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(prefix, badgeX + 10, badgeY + 18);
      ctx.fillStyle = '#0a0a0a';
      ctx.font = '600 12px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.fillText(version.name, badgeX + 36, badgeY + 18);
      ctx.fillStyle = '#686868';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${version.visibleCount}`, badgeX + 158, badgeY + 18);
      clickTargets.push({ x: badgeX, y: badgeY, width: 192, height: 28, type: 'version', version });
    }
  }

  function drawStickyColumnHeaders() {
    const headerH = 32;
    ctx.fillStyle = 'rgba(255, 255, 255, .96)';
    ctx.fillRect(0, 0, viewport.width, headerH);
    ctx.strokeStyle = '#e5e5e5';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, headerH - 0.5);
    ctx.lineTo(viewport.width, headerH - 0.5);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    for (const col of columns) {
      if (!col.visible) continue;
      const sx = worldToScreen(col.x, 0).x;
      const sw = col.width * camera.scale;
      if (sx + sw < 0 || sx > viewport.width) continue;

      const x0 = Math.max(0, sx);
      const x1 = Math.min(viewport.width, sx + sw);
      const visW = x1 - x0;
      if (visW < 30) continue;

      ctx.fillStyle = rgba(col.color, col.key === 'main' ? 0.06 : 0.025);
      ctx.fillRect(x0, 0, visW, headerH - 1);
      ctx.fillStyle = col.color;
      ctx.fillRect(x0, 0, visW, 2);

      ctx.font = '600 11px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      const label = truncateText(col.displayName || col.name, Math.max(20, visW - 18));
      ctx.fillStyle = '#171717';
      ctx.fillText(label, x0 + 9, headerH / 2 + 1);
      clickTargets.push({ x: x0, y: 0, width: visW, height: headerH, type: 'column', column: col });
    }
  }

  function drawMinimap() {
    const rect = mini.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    miniCtx.clearRect(0, 0, width, height);
    miniCtx.fillStyle = '#fafafa';
    miniCtx.fillRect(0, 0, width, height);

    const scale = Math.min((width - 8) / worldWidth, (height - 8) / worldHeight);
    const offsetX = (width - worldWidth * scale) / 2;
    const offsetY = (height - worldHeight * scale) / 2;
    miniMapping = { scale, offsetX, offsetY };

    for (const version of versions) {
      if (!version.visible) continue;
      miniCtx.fillStyle = version.index % 2 ? '#ffffff' : '#f3f3f4';
      miniCtx.strokeStyle = '#e5e5e5';
      miniCtx.lineWidth = 0.6;
      miniCtx.fillRect(offsetX + version.x * scale, offsetY + version.y * scale, version.width * scale, version.height * scale);
      miniCtx.strokeRect(offsetX + version.x * scale, offsetY + version.y * scale, version.width * scale, version.height * scale);
    }

    for (const group of groups) {
      if (!group.visible) continue;
      const dimmed = hasNodeFilter && !matchedGroupIndices.has(group.index);
      miniCtx.fillStyle = dimmed ? 'rgba(180, 180, 180, .24)' : rgba(group.section.color, group.section.key === 'main' ? 0.58 : 0.34);
      miniCtx.fillRect(
        offsetX + group.x * scale,
        offsetY + group.y * scale,
        Math.max(1.2, group.width * scale),
        Math.max(1.2, group.height * scale),
      );
    }

    if (hasNodeFilter && filteredNodes.length <= 400) {
      miniCtx.fillStyle = '#171717';
      for (const n of filteredNodes) {
        if (!n.visible) continue;
        miniCtx.fillRect(offsetX + n.x * scale - 1, offsetY + n.y * scale - 1, 2.2, 2.2);
      }
    }

    const view = visibleWorldRect();
    miniCtx.fillStyle = 'rgba(23, 23, 23, .07)';
    miniCtx.strokeStyle = '#171717';
    miniCtx.lineWidth = 1.25;
    const vx = offsetX + view.x * scale;
    const vy = offsetY + view.y * scale;
    const vw = Math.max(6, view.width * scale);
    const vh = Math.max(6, view.height * scale);
    miniCtx.fillRect(vx, vy, vw, vh);
    miniCtx.strokeRect(vx, vy, vw, vh);
  }

  function drawDutyEdges() {
    if ((!state.showDuties && !state.showSolo) || !dutyEdges.length) return;
    const anyFocus = Boolean(hovered || selected || hoveredDuty || selectedDuty);

    // Two passes: subtle same-group local links first, then crisp highlighted links (including cross-group) on top.
    for (const pass of [0, 1]) {
      if (pass === 1 && !anyFocus) break;
      for (const de of dutyEdges) {
        if (!de.visible || !isDutyEnabled(de.duty)) continue;
        const isHi = highlightedDutyEdgeSet.has(de);
        if ((pass === 0 && isHi) || (pass === 1 && !isHi)) continue;

        const isReq = de.role === DUTY_ROLE_REQUIRE;
        const sameGroup = de.quest.group.index === de.duty.group?.index;
        // Never draw cross-group spiderweb duty arcs in the unfocused state — reveal them cleanly on hover/click!
        if (!sameGroup && !isHi) continue;
        if (!isHi && camera.scale < 0.28) continue;

        const a = worldToScreen(de.quest.x, de.quest.y);
        const b = worldToScreen(de.duty.x, de.duty.y);
        if (Math.max(a.x, b.x) < -40 || Math.min(a.x, b.x) > viewport.width + 40
          || Math.max(a.y, b.y) < -40 || Math.min(a.y, b.y) > viewport.height + 40) continue;

        const fromPt = isReq ? b : a;
        const toPt = isReq ? a : b;
        const dist = Math.hypot(toPt.x - fromPt.x, toPt.y - fromPt.y);
        if (dist < 2) continue;

        const traceCurve = () => {
          ctx.beginPath();
          ctx.moveTo(fromPt.x, fromPt.y);
          if (Math.abs(toPt.x - fromPt.x) < 3) {
            ctx.lineTo(toPt.x, toPt.y);
          } else {
            const midY = (fromPt.y + toPt.y) / 2;
            ctx.bezierCurveTo(fromPt.x, midY, toPt.x, midY, toPt.x, toPt.y);
          }
        };

        if (isHi) {
          traceCurve();
          ctx.strokeStyle = 'rgba(255, 255, 255, .92)';
          ctx.lineWidth = 4.6;
          ctx.setLineDash([]);
          ctx.stroke();
        }

        const alpha = isHi ? 0.94 : anyFocus ? 0.1 : 0.48;
        traceCurve();
        ctx.strokeStyle = rgba(de.duty.color, alpha);
        ctx.lineWidth = isHi ? 2.1 : 1.15;
        if (isReq) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (isHi || (camera.scale > 0.85 && dist > 20)) {
          const angle = Math.atan2(toPt.y - fromPt.y, toPt.x - fromPt.x);
          const tipX = toPt.x - Math.cos(angle) * 7;
          const tipY = toPt.y - Math.sin(angle) * 7;
          const sz = isHi ? 4.6 : 3.2;
          ctx.fillStyle = rgba(de.duty.color, isHi ? 0.96 : 0.65);
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(tipX - Math.cos(angle - 0.5) * sz, tipY - Math.sin(angle - 0.5) * sz);
          ctx.lineTo(tipX - Math.cos(angle + 0.5) * sz, tipY - Math.sin(angle + 0.5) * sz);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  }

  function drawDuties() {
    if ((!state.showDuties && !state.showSolo) || !duties.length) return;
    const anyFocus = Boolean(hovered || selected || hoveredDuty || selectedDuty);
    for (const d of duties) {
      if (!d.visible || !isDutyEnabled(d) || !inViewport(d)) continue;
      const p = worldToScreen(d.x, d.y);
      const isSelected = selectedDuty?.id === d.id;
      const isHovered = hoveredDuty?.id === d.id;
      const isHi = highlightedDutyIds.has(d.id);
      const matchesFilter = !hasNodeFilter || d.edges.some(e => filteredIds.has(e.quest.id));
      let alpha = (isSelected || isHovered || isHi || !anyFocus) ? 1 : 0.22;
      if (hasNodeFilter && !matchesFilter && !isSelected && !isHovered && !isHi) alpha = Math.min(alpha, 0.16);
      const baseR = d.isSolo
        ? (camera.scale < 0.22 ? 2.4 : camera.scale < 0.55 ? 3.5 : 4.5)
        : (camera.scale < 0.22 ? 3.2 : camera.scale < 0.55 ? 4.6 : 5.8);
      const r = isSelected ? (d.isSolo ? 6.6 : 7.6) : isHovered ? (d.isSolo ? 5.8 : 6.8) : isHi ? Math.max(baseR + 1.0, d.isSolo ? 5.0 : 5.8) : baseR;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(Math.PI / 4);

      // Rounded diamond milestone body (solo duties sit one subtle step below multiplayer duties)
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = d.color;
      ctx.lineWidth = isSelected || isHovered ? 2.1 : d.isSolo ? 1.45 : 1.7;
      ctx.beginPath();
      ctx.roundRect(-r, -r, r * 2, r * 2, d.isSolo ? 1.8 : 2.2);
      ctx.fill();
      ctx.stroke();

      const inner = Math.max(d.isSolo ? 1.5 : 2.0, r * 0.52);
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.roundRect(-inner, -inner, inner * 2, inner * 2, d.isSolo ? 0.9 : 1.2);
      ctx.fill();

      if (isSelected || isHovered) {
        ctx.strokeStyle = '#171717';
        ctx.lineWidth = isSelected ? 2 : 1.5;
        const outer = r + 3.0;
        ctx.beginPath();
        ctx.roundRect(-outer, -outer, outer * 2, outer * 2, 2.8);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function renderAtlas() {
    if (!atlas || atlasView.hidden) return;
    ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    clickTargets = [];
    drawPaper();
    drawMatrixBackground();
    drawGroups();
    drawCrossAndLockEdges();
    drawStructuralEdges();
    drawDutyEdges();
    drawNodes();
    drawDuties();
    drawGroupLabels();
    drawAllLabels();
    drawVersionLabels();
    drawStickyColumnHeaders();
    drawMinimap();
    scaleLabel.textContent = `${Math.round(camera.scale * 100)}%`;
    coordLabel.textContent = `X ${Math.round(camera.x)} · Y ${Math.round(camera.y)}`;
    canvas.dataset.cameraX = String(Math.round(camera.x));
    canvas.dataset.cameraY = String(Math.round(camera.y));
    canvas.dataset.cameraScale = camera.scale.toFixed(4);
  }

  function hitDuty(x, y, isTouch = false) {
    if ((!state.showDuties && !state.showSolo) || y < 32) return null;
    let best = null;
    let bestDist = isTouch ? 24 : 12;
    for (const d of duties) {
      if (!d.visible || !isDutyEnabled(d)) continue;
      const p = worldToScreen(d.x, d.y);
      if (p.x < -24 || p.y < 20 || p.x > viewport.width + 24 || p.y > viewport.height + 24) continue;
      const dist = Math.hypot(p.x - x, p.y - y);
      if (dist < bestDist) {
        best = d;
        bestDist = dist;
      }
    }
    return best;
  }

  function showDutyTooltip(duty, x, y) {
    tooltip.replaceChildren();
    const subParts = [duty.typeName];
    if (duty.levelReq) subParts.push(`Lv. ${duty.levelReq}`);
    if (duty.levelSync && duty.levelSync !== duty.levelReq) subParts.push(`同步 Lv. ${duty.levelSync}`);
    if (duty.ilvlReq) subParts.push(`装等 ${duty.ilvlReq}`);
    if (duty.timeLimit) subParts.push(`限时 ${duty.timeLimit} 分钟`);
    tooltip.append(
      el('strong', duty.name),
      el('span', subParts.join(' · ')),
    );
    const parts = [];
    if (duty.isSolo) {
      if (duty.unlockClearQuests[0]) parts.push(`所属任务：${duty.unlockClearQuests[0].name}`);
    } else {
      if (duty.unlockClearQuests.length) parts.push(`开启并通关：${duty.unlockClearQuests.length} 个任务`);
      if (duty.unlockQuests.length) parts.push(`完成解锁：${duty.unlockQuests.length} 个任务`);
      if (duty.requireQuests.length) parts.push(`前置通关：${duty.requireQuests.length} 个任务`);
    }
    if (parts.length) tooltip.append(el('span', parts.join(' · ')));
    tooltip.hidden = false;
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    tooltip.style.left = `${clamp(x + 14, 8, viewport.width - width - 8)}px`;
    tooltip.style.top = `${clamp(y + 14, 38, viewport.height - height - 56)}px`;
  }

  function hitNode(x, y, isTouch = false) {
    if (y < 32) return null;
    let best = null;
    let bestDist = isTouch ? 24 : 12;
    for (const node of nodes) {
      if (!node.visible) continue;
      const p = worldToScreen(node.x, node.y);
      if (p.x < -24 || p.y < 20 || p.x > viewport.width + 24 || p.y > viewport.height + 24) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  }

  function hitTarget(x, y, isTouch = false, predicate = null) {
    for (let i = clickTargets.length - 1; i >= 0; i -= 1) {
      const t = clickTargets[i];
      if (predicate && !predicate(t)) continue;
      if (x >= t.x && y >= t.y && x <= t.x + t.width && y <= t.y + t.height) return t;
    }
    for (let i = clickTargets.length - 1; i >= 0; i -= 1) {
      const t = clickTargets[i];
      if (predicate && !predicate(t)) continue;
      const isLabel = t.type === 'quest' || t.type === 'duty';
      const pad = isTouch ? (isLabel ? 6 : 4) : (isLabel ? 2 : 0);
      if (pad <= 0) continue;
      if (x >= t.x - pad && y >= t.y - pad && x <= t.x + t.width + pad && y <= t.y + t.height + pad) return t;
    }
    return null;
  }

  function resolveCanvasHit(x, y, isTouch = false) {
    const chrome = hitTarget(x, y, isTouch, t => t.type === 'column' || t.type === 'version' || t.type === 'group');
    if (chrome) return chrome;
    const dutyHit = hitDuty(x, y, isTouch);
    if (dutyHit) return { type: 'duty', duty: dutyHit, via: 'dot' };
    const nodeHit = hitNode(x, y, isTouch);
    if (nodeHit) return { type: 'quest', node: nodeHit, via: 'dot' };
    return hitTarget(x, y, isTouch, t => t.type === 'quest' || t.type === 'duty');
  }

  function showTooltip(node, x, y) {
    tooltip.replaceChildren();
    tooltip.append(el('strong', node.name), el('span', `#${node.id} · Lv. ${node.level} · ${node.section.name}`));
    const tags = [];
    if (node.hasSoloBattle) {
      tags.push(
        node.soloBattleLabel
          ? `单人任务：${node.soloBattleLabel}`
          : node.soloBattleCount > 1
            ? `单人任务 ×${node.soloBattleCount}`
            : '单人任务',
      );
    }
    if (node.isSplit) tags.push(`分叉 → ${node.structOut} 条线`);
    if (node.isMerge) tags.push(node.isOrMerge ? `OR 任选汇合 (${node.structIn})` : `AND 全部汇合 (${node.structIn})`);
    if (node.locks.length) tags.push('存在互斥分支');
    tooltip.append(el('span', tags.length ? `${node.group.name} · ${tags.join(' · ')}` : node.group.name));
    tooltip.hidden = false;
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    tooltip.style.left = `${clamp(x + 14, 8, viewport.width - width - 8)}px`;
    tooltip.style.top = `${clamp(y + 14, 38, viewport.height - height - 56)}px`;
  }

  function panFromMinimap(event) {
    if (!miniMapping) return;
    const rect = mini.getBoundingClientRect();
    camera.x = (event.clientX - rect.left - miniMapping.offsetX) / miniMapping.scale;
    camera.y = (event.clientY - rect.top - miniMapping.offsetY) / miniMapping.scale;
    scheduleRender();
  }

  // ---------- Event Binding ----------

  function bindEvents() {
    filterToggleBtn?.addEventListener('click', () => {
      setFilterPanelOpen(filterPanel.hidden);
    });

    legendToggle?.addEventListener('click', () => {
      const collapsed = legendBox.classList.toggle('is-collapsed');
      legendToggle.textContent = collapsed ? '+' : '−';
      legendToggle.setAttribute('aria-expanded', String(!collapsed));
    });

    modeAtlasBtn.addEventListener('click', () => setMode('atlas', { focusSelected: Boolean(selected) }));
    modeTableBtn.addEventListener('click', () => setMode('table'));

    document.querySelector('#qwi-close').addEventListener('click', clearSelection);
    expandBtn?.addEventListener('click', () => setInspectorExpanded(!inspectorExpanded));

    // Mobile bottom-sheet grabber: tap handle to toggle full-screen, swipe up to expand, swipe down to shrink/dismiss
    const bindSheetDragSurface = (surface, { allowTapToggle = false } = {}) => {
      if (!surface) return;
      let drag = null;
      const finishDrag = (event, cancelled) => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const d = drag;
        drag = null;
        try { surface.releasePointerCapture(d.pointerId); } catch {}
        inspector.classList.remove('is-dragging');
        inspector.style.height = '';
        inspector.style.transform = '';
        if (cancelled) return;
        const dy = event.clientY - d.startY;
        const dt = Math.max(1, performance.now() - d.startTime);
        const vy = dy / dt;
        if (!d.moved) {
          if (allowTapToggle) setInspectorExpanded(!d.wasExpanded);
          return;
        }
        if (!d.wasExpanded) {
          if (dy < -42 || vy < -0.45) setInspectorExpanded(true);
          else if (dy > 76 || vy > 0.5) clearSelection();
        } else {
          if (dy > Math.max(180, d.stageHeight * 0.42)) clearSelection();
          else if (dy > 48 || vy > 0.42) setInspectorExpanded(false);
        }
      };
      surface.addEventListener('pointerdown', event => {
        if (!isSheetViewport() || inspector.hidden) return;
        if (event.button && event.button !== 0) return;
        if (event.target.closest('button, a, input, select')) return;
        const stageEl = inspector.parentElement;
        drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startTime: performance.now(),
          startHeight: inspector.offsetHeight,
          stageHeight: stageEl?.clientHeight || window.innerHeight,
          wasExpanded: inspectorExpanded,
          moved: false,
        };
        try { surface.setPointerCapture(event.pointerId); } catch {}
      });
      surface.addEventListener('pointermove', event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const dy = event.clientY - drag.startY;
        const dx = event.clientX - drag.startX;
        if (!drag.moved && Math.abs(dy) < 5 && Math.abs(dx) < 5) return;
        if (!drag.moved && Math.abs(dx) > Math.abs(dy)) {
          drag = null;
          return;
        }
        drag.moved = true;
        inspector.classList.add('is-dragging');
        if (!drag.wasExpanded) {
          if (dy < 0) {
            inspector.style.transform = '';
            inspector.style.height = `${clamp(drag.startHeight - dy, drag.startHeight, drag.stageHeight)}px`;
          } else {
            inspector.style.height = '';
            inspector.style.transform = `translateY(${dy}px)`;
          }
        } else if (dy > 0) {
          inspector.style.transform = `translateY(${dy}px)`;
        }
      });
      surface.addEventListener('pointerup', event => finishDrag(event, false));
      surface.addEventListener('pointercancel', event => finishDrag(event, true));
    };
    bindSheetDragSurface(sheetHandle, { allowTapToggle: true });
    bindSheetDragSurface(document.querySelector('.qw-inspector-head'), { allowTapToggle: false });
    sheetHandle?.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      setInspectorExpanded(!inspectorExpanded);
    });
    copyLinkBtn?.addEventListener('click', () => {
      const url = new URL(location.href);
      if (selected) {
        url.searchParams.set('quest', String(selected.id));
        url.searchParams.delete('duty');
      } else if (selectedDuty) {
        url.searchParams.set('duty', String(selectedDuty.id));
        url.searchParams.delete('quest');
      }
      navigator.clipboard?.writeText(url.href).then(() => {
        copyLinkBtn.textContent = '已复制';
        clearTimeout(copyLinkTimer);
        copyLinkTimer = setTimeout(() => { copyLinkBtn.textContent = '复制链接'; }, 1600);
      }).catch(() => {});
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !inspectorExpanded) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setInspectorExpanded(false);
    }, { signal });
    document.querySelector('#qwi-tab-overview').addEventListener('click', () => setInspectorTab('overview'));
    document.querySelector('#qwi-tab-steps').addEventListener('click', () => setInspectorTab('steps'));
    document.querySelector('#qwi-tab-dialogue').addEventListener('click', () => setInspectorTab('dialogue'));

    // Shared search input
    const onSearchChange = () => {
      state.query = searchInput.value;
      state.page = 1;
      applyFilters({ sync: true });
    };
    searchInput.addEventListener('input', () => {
      if (!searchInput.isComposing) onSearchChange();
    });
    searchInput.addEventListener('compositionend', onSearchChange);
    searchInput.addEventListener('focus', () => {
      if (searchInput.value.trim() && searchCandidates.length && state.mode === 'atlas') {
        searchResults.hidden = false;
      }
    });
    searchResults.addEventListener('mouseleave', () => clearTimeout(searchHoverTimer));
    searchInput.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' && searchCandidates.length) {
        event.preventDefault();
        searchResults.hidden = false;
        searchActiveIdx = (searchActiveIdx + 1 + searchCandidates.length) % searchCandidates.length;
        syncSearchActiveOption({ previewCamera: true });
      } else if (event.key === 'ArrowUp' && searchCandidates.length) {
        event.preventDefault();
        searchResults.hidden = false;
        searchActiveIdx = (searchActiveIdx - 1 + searchCandidates.length) % searchCandidates.length;
        syncSearchActiveOption({ previewCamera: true });
      } else if (event.key === 'Enter' && !searchResults.hidden && searchCandidates.length) {
        event.preventDefault();
        const picked = searchCandidates[Math.max(0, searchActiveIdx)];
        if (picked) {
          closeSearchSuggestions();
          if (picked.kind === 'duty') selectDuty(picked.item, { focusAtlas: true });
          else selectNode(picked.item, { focusAtlas: true, scrollTable: true });
        }
      } else if (event.key === 'Escape') {
        closeSearchSuggestions({ clearPreview: true });
        searchInput.blur();
      }
    });

    // Shared attribute filters
    catSelect.addEventListener('change', () => {
      state.category = catSelect.value;
      state.page = 1;
      applyFilters({ sync: true });
      if (state.mode === 'atlas' && state.category && filteredNodes.length) {
        focusFilteredMatches();
      }
    });
    placeSelect.addEventListener('change', () => {
      state.place = placeSelect.value;
      state.page = 1;
      applyFilters({ sync: true });
    });
    const onLevelChange = () => {
      state.lvlMin = lvlMinInput.value;
      state.lvlMax = lvlMaxInput.value;
      state.page = 1;
      applyFilters({ sync: true });
    };
    lvlMinInput.addEventListener('change', onLevelChange);
    lvlMaxInput.addEventListener('change', onLevelChange);
    soloOnlyBtn?.addEventListener('click', () => {
      state.soloOnly = !state.soloOnly;
      soloOnlyBtn.setAttribute('aria-pressed', String(state.soloOnly));
      if (state.soloOnly && !state.showSolo) {
        state.showSolo = true;
        const cb = document.querySelector('#qw-show-solo');
        if (cb) cb.checked = true;
      }
      state.page = 1;
      applyFilters({ sync: true });
    });
    resetBtn.addEventListener('click', resetAllFilters);

    // Atlas display options
    document.querySelector('#qw-show-series').addEventListener('change', e => {
      state.showSeries = e.target.checked;
      scheduleRender();
    });
    document.querySelector('#qw-show-cross').addEventListener('change', e => {
      state.showCross = e.target.checked;
      scheduleRender();
    });
    document.querySelector('#qw-show-labels').addEventListener('change', e => {
      state.showLabels = e.target.checked;
      scheduleRender();
    });
    document.querySelector('#qw-show-duties')?.addEventListener('change', e => {
      state.showDuties = e.target.checked;
      if (!state.showDuties) {
        if (hoveredDuty && !hoveredDuty.isSolo) hoveredDuty = null;
        if (selectedDuty && !selectedDuty.isSolo) clearSelection();
        else updateFocusHighlight();
      }
      scheduleRender();
      syncUrl();
    });
    document.querySelector('#qw-show-solo')?.addEventListener('change', e => {
      state.showSolo = e.target.checked;
      if (!state.showSolo) {
        if (hoveredDuty?.isSolo) hoveredDuty = null;
        if (selectedDuty?.isSolo) clearSelection();
        else updateFocusHighlight();
      }
      scheduleRender();
      syncUrl();
    });

    // Atlas zoom & filter stepper
    document.querySelector('#qw-zoom-in').addEventListener('click', () => zoomAt(1.3));
    document.querySelector('#qw-zoom-out').addEventListener('click', () => zoomAt(1 / 1.3));
    document.querySelector('#qw-fit').addEventListener('click', () => fitToView(true));
    document.querySelector('#qw-reset-view').addEventListener('click', () => frameInitialView(true));
    document.querySelector('#qw-match-prev').addEventListener('click', () => stepAtlasMatch(-1));
    document.querySelector('#qw-match-next').addEventListener('click', () => stepAtlasMatch(1));
    document.querySelector('#qw-match-fit').addEventListener('click', focusFilteredMatches);

    // Table sort & keyboard navigation
    tableSort.addEventListener('change', () => {
      state.sort = tableSort.value;
      state.page = 1;
      applyFilters({ sync: true });
    });
    tableScroll.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        stepTableSelection(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        stepTableSelection(-1);
      } else if (event.key === 'Escape') {
        clearSelection();
      }
    });

    // Global `/` shortcut to focus search & Alt+←/→ for selection history
    document.addEventListener('keydown', event => {
      const inField = document.activeElement?.tagName === 'INPUT'
        || document.activeElement?.tagName === 'TEXTAREA'
        || document.activeElement?.tagName === 'SELECT';
      if (event.key === '/' && !inField) {
        event.preventDefault();
        searchInput.focus();
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !inField) {
        if (event.key === 'ArrowLeft' && selectionCursor > 0) {
          event.preventDefault();
          stepSelectionHistory(-1);
        } else if (event.key === 'ArrowRight' && selectionCursor >= 0 && selectionCursor < selectionHistory.length - 1) {
          event.preventDefault();
          stepSelectionHistory(1);
        }
      }
    }, { signal });

    document.querySelector('#qwi-nav-back')?.addEventListener('click', () => stepSelectionHistory(-1));
    document.querySelector('#qwi-nav-forward')?.addEventListener('click', () => stepSelectionHistory(1));

    registerIntraPopState('quests-workspace', event => {
      const st = event.state;
      const params = new URLSearchParams(location.search);
      const dutyParam = Number(params.get('duty') || 0);
      const questParam = Number(params.get('quest') || params.get('focus') || 0);

      let resolvedIdx = -1;
      if (typeof st?.qwNavIdx === 'number' && st.qwNavIdx >= 0 && st.qwNavIdx < selectionHistory.length) {
        resolvedIdx = st.qwNavIdx;
      } else if (dutyParam > 0) {
        resolvedIdx = selectionHistory.findLastIndex(e => e.kind === 'duty' && e.id === dutyParam);
      } else if (questParam > 0) {
        resolvedIdx = selectionHistory.findLastIndex(e => e.kind === 'quest' && e.id === questParam);
      }

      if (dutyParam > 0 && dutyById.has(dutyParam)) {
        if (resolvedIdx >= 0) selectionCursor = resolvedIdx;
        selectDuty(dutyById.get(dutyParam), { focusAtlas: true, sync: false, recordHistory: false });
      } else if (questParam > 0 && nodeById.has(questParam)) {
        if (resolvedIdx >= 0) selectionCursor = resolvedIdx;
        selectNode(nodeById.get(questParam), { focusAtlas: true, scrollTable: true, sync: false, recordHistory: false });
      } else {
        clearSelection({ sync: false });
      }
      updateSelectionNavButtons();
    }, { signal });
    document.addEventListener('pointerdown', event => {
      if (!searchInput.parentElement.parentElement.contains(event.target)) {
        closeSearchSuggestions({ clearPreview: true });
      }
    }, { signal });

    // Canvas pointer, multi-touch gesture & wheel interactions
    attachAtlasGestures(canvas, {
      onInteractionStart: () => {
        cancelAnimationFrame(cameraAnimation);
        tooltip.hidden = true;
      },
      onPan: (dx, dy) => {
        camera.x -= dx / camera.scale;
        camera.y -= dy / camera.scale;
        hoveredLabelAnchor = null;
        tooltip.hidden = true;
        scheduleRender();
      },
      onZoomAt: (factor, screenX, screenY) => {
        hoveredLabelAnchor = null;
        tooltip.hidden = true;
        zoomAt(factor, screenX, screenY);
      },
      onHover: (x, y) => {
        const hit = resolveCanvasHit(x, y, false);
        const dutyHit = hit?.type === 'duty' ? hit.duty : null;
        const node = hit?.type === 'quest' ? hit.node : null;
        if (hit?.via === 'label') {
          hoveredLabelAnchor = hit.type === 'quest'
            ? { type: 'quest', id: hit.node.id, placement: hit.placement }
            : { type: 'duty', id: hit.duty.id, side: hit.side };
        } else if (
          (hoveredLabelAnchor?.type === 'quest' && hoveredLabelAnchor.id !== node?.id)
          || (hoveredLabelAnchor?.type === 'duty' && hoveredLabelAnchor.id !== dutyHit?.id)
        ) {
          hoveredLabelAnchor = null;
        }
        canvas.classList.toggle('is-hovering', Boolean(hit));
        if (dutyHit?.id !== hoveredDuty?.id || node?.id !== hovered?.id) {
          hoveredDuty = dutyHit;
          hovered = node;
          updateFocusHighlight();
          scheduleRender();
        }
        if (dutyHit) showDutyTooltip(dutyHit, x, y);
        else if (node) showTooltip(node, x, y);
        else tooltip.hidden = true;
      },
      onTap: (x, y, pointerType) => {
        const isTouch = pointerType === 'touch';
        const hit = resolveCanvasHit(x, y, isTouch);
        if (hit?.type === 'column') focusColumn(hit.column);
        else if (hit?.type === 'version') focusVersion(hit.version);
        else if (hit?.type === 'group') focusRect(hit.group, 1.15);
        else if (hit?.type === 'duty') selectDuty(hit.duty, { focusAtlas: false });
        else if (hit?.type === 'quest') selectNode(hit.node, { focusAtlas: false, scrollTable: true });
        else clearSelection();
      },
      onLeave: () => {
        hovered = null;
        hoveredDuty = null;
        hoveredLabelAnchor = null;
        updateFocusHighlight();
        tooltip.hidden = true;
        canvas.classList.remove('is-hovering');
        scheduleRender();
      },
    });
    canvas.addEventListener('dblclick', event => {
      const rect = canvas.getBoundingClientRect();
      const hit = resolveCanvasHit(event.clientX - rect.left, event.clientY - rect.top, false);
      if (hit?.type === 'duty') selectDuty(hit.duty, { focusAtlas: true });
      else if (hit?.type === 'quest') selectNode(hit.node, { focusAtlas: true });
    });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0014), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
    canvas.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === '+' || event.key === '=') zoomAt(1.25);
      else if (event.key === '-') zoomAt(1 / 1.25);
      else if (event.key === '0') fitToView(true);
      else if (event.key === 'Escape') {
        if (inspectorExpanded) setInspectorExpanded(false);
        else clearSelection();
      }
      else if (event.key === 'ArrowLeft') camera.x -= 120 / camera.scale;
      else if (event.key === 'ArrowRight') camera.x += 120 / camera.scale;
      else if (event.key === 'ArrowUp') camera.y -= 120 / camera.scale;
      else if (event.key === 'ArrowDown') camera.y += 120 / camera.scale;
      else return;
      event.preventDefault();
      scheduleRender();
    });

    mini.addEventListener('pointerdown', event => {
      cancelAnimationFrame(cameraAnimation);
      miniDrag = true;
      mini.setPointerCapture(event.pointerId);
      panFromMinimap(event);
    });
    mini.addEventListener('pointermove', event => {
      if (miniDrag) panFromMinimap(event);
    });
    mini.addEventListener('pointerup', () => { miniDrag = false; });
    mini.addEventListener('pointercancel', () => { miniDrag = false; });

    resizeObserver = new ResizeObserver(() => {
      if (!signal.aborted) resizeCanvas();
    });
    resizeObserver.observe(canvas);
  }

  async function load() {
    try {
      const cacheKey = `${graphUrl}|${indexUrl}|${filtersUrl}`;
      let dataPromise = workspaceDataCache.get(cacheKey);
      if (!dataPromise) {
        dataPromise = Promise.all([graphUrl, indexUrl, filtersUrl].map(async url => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })).catch(err => {
          workspaceDataCache.delete(cacheKey);
          throw err;
        });
        workspaceDataCache.set(cacheKey, dataPromise);
      }
      const [rawGraph, indexRows, filters] = await dataPromise;
      if (signal.aborted || !root.isConnected) return;
      filtersMeta = filters;
      atlas = unpack(rawGraph, indexRows);
      columns = atlas.columns;
      sections = atlas.sections;
      versions = atlas.versions;
      groups = atlas.groups;
      nodes = atlas.nodes;
      edges = atlas.edges;
      duties = atlas.duties || [];
      dutyEdges = atlas.dutyEdges || [];

      buildIndexes();
      const { questId: initialQuestId, dutyId: initialDutyId } = readInitialUrlState();
      populateFilterControls();
      bindEvents();
      applyFilters({ sync: false });

      if (initialDutyId && dutyById.has(initialDutyId)) {
        selectDuty(dutyById.get(initialDutyId), { focusAtlas: false, sync: false, recordHistory: true, replaceHistory: true });
      } else if (initialQuestId && nodeById.has(initialQuestId)) {
        selectNode(nodeById.get(initialQuestId), { focusAtlas: false, sync: false, recordHistory: true, replaceHistory: true });
      }
      setMode(state.mode, { focusSelected: Boolean(selected || selectedDuty), sync: false });
      if (selectedDuty && state.mode === 'atlas') {
        requestAnimationFrame(() => { if (!signal.aborted) focusDuty(selectedDuty, false); });
      }
      root.dataset.ready = 'true';
    } catch (err) {
      if (signal.aborted) return;
      console.error(err);
      const errEl = document.querySelector('#qw-error');
      if (errEl) errEl.hidden = false;
    }
  }

  load();
}

onPageMount(signal => {
  const root = document.querySelector('#quest-workspace');
  if (root) start(root, signal);
});
