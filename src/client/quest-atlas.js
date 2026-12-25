// Full-viewport Eorzean Archival Cartography Quest Atlas (schema 3).
// Vertical expansion bands x horizontal series columns, with chronological
// horizontal MSQ series lanes, smooth metro fork-join rails, and floating HUD.
import { attachAtlasGestures } from './atlas-gestures.js';
import { onPageMount } from './page-lifecycle.js';
import { cleanQuestName, createQuestChip, createQuestIcon, resolveQuestIcon, setQuestSectionBadge } from './quest-ui.js';
import { siteRoot } from './site.js';

const atlasDataCache = new Map();

const EDGE_AND = 0;
const EDGE_OR = 1;
const EDGE_LOCK = 2;
const EDGE_CROSS = 3;
const EDGE_RELAY = 4;

const EXPANSION_PREFIX = ['2.0', '3.0', '4.0', '5.0', '6.0', '7.0'];
const EXPANSION_SHORT = ['重生', '苍穹', '红莲', '暗影', '晓月', '金曦'];

function start(root, signal) {
  const canvas = document.querySelector('#atlas-canvas');
  const mini = document.querySelector('#atlas-minimap');
  const tooltip = document.querySelector('#atlas-tooltip');
  const status = document.querySelector('#atlas-status');
  const search = document.querySelector('#atlas-search');
  const results = document.querySelector('#atlas-results');
  const layers = document.querySelector('#atlas-layers');
  const versionNav = document.querySelector('#atlas-version-nav');
  const inspector = document.querySelector('#atlas-inspector');
  const panel = document.querySelector('#atlas-panel');
  const panelToggle = document.querySelector('#atlas-panel-toggle');
  const panelExpand = document.querySelector('#atlas-panel-expand');
  const visibleCount = document.querySelector('#atlas-visible-count');
  const scaleLabel = document.querySelector('#atlas-scale');
  const coordinateLabel = document.querySelector('#atlas-coordinates');
  const liveRegion = document.querySelector('#atlas-live');
  if (!canvas || !mini) return;
  const assetRoot = siteRoot();

  const ctx = canvas.getContext('2d');
  const miniCtx = mini.getContext('2d');
  const detailBase = new URL(root.dataset.detailBase || './', location.href);
  const seriesBase = new URL(root.dataset.seriesBase || './', location.href);
  const graphUrl = root.dataset.graphUrl;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const collator = new Intl.Collator('zh-CN', { numeric: true });

  let atlas;
  let columns = [];
  let sections = [];
  let versions = [];
  let versionButtons = [];
  let groups = [];
  let nodes = [];
  let edges = [];
  let structPrevById = new Map();
  let structNextById = new Map();
  let allPrevById = new Map();
  let allNextById = new Map();
  let lockById = new Map();

  let viewport = { width: 1, height: 1, dpr: 1 };
  let camera = { x: 1400, y: 700, scale: 0.3 };
  let minScale = 0.03;
  let maxScale = 3.6;
  let hovered = null;
  let selected = null;
  let hoveredLabelAnchor = null;
  let highlightedNodeIds = new Set();
  let highlightedEdgeSet = new Set();
  let query = '';
  let matches = new Set();
  let clickTargets = [];
  let miniDrag = false;
  let panelOpen = true;
  let frame = 0;
  let cameraAnimation = 0;
  let resizeObserver = null;
  let miniMapping = null;
  let ready = false;

  signal.addEventListener('abort', () => {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (cameraAnimation) { cancelAnimationFrame(cameraAnimation); cameraAnimation = 0; }
    resizeObserver?.disconnect();
    resizeObserver = null;
    canvas.width = 0;
    canvas.height = 0;
    mini.width = 0;
    mini.height = 0;
  }, { once: true });

  const state = { series: true, crossLinks: true, labels: true };

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function clamp(value, low, high) {
    return Math.max(low, Math.min(high, value));
  }

  function rgba(hex, alpha) {
    const value = Number.parseInt(hex.slice(1), 16);
    return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})`;
  }

  function lookupMap(rows) {
    return new Map(rows.map(([id, name]) => [String(id), name]));
  }

  function unpack(raw) {
    const sectionRows = raw.sections.map((row, index) => ({
      index, key: row[0], name: row[1], color: row[2], count: row[3],
      x: row[4], y: row[5], width: row[6], height: row[7], active: true,
    }));
    const sectionByKey = new Map(sectionRows.map(s => [s.key, s]));
    const columnRows = (raw.columns || []).map((row, index) => ({
      index, key: row[0], name: row[1], color: row[2],
      sections: row[3].map(k => sectionByKey.get(k)).filter(Boolean),
      x: row[4], width: row[5], count: row[6],
    }));
    const groupRows = raw.groups.map((row, index) => {
      const section = sectionRows[row[2]];
      const kind = row[10] || row[0].split(':')[0];
      const slug = row[11] != null ? row[11] : (kind === 'series' ? row[0].split(':')[1] : '');
      return {
        index, key: row[0], kind, slug, name: row[1], section, count: row[3],
        x: row[4], y: row[5], width: row[6], height: row[7],
        hasDag: Boolean(row[8]), expansion: Number(row[9]), nodeIds: [],
      };
    });
    const versionRows = raw.versions.map((row, index) => ({
      index, id: row[0], name: row[1], count: row[2], mainCount: row[3],
      x: row[4], y: row[5], width: row[6], height: row[7],
    }));
    const lookups = Object.fromEntries(Object.entries(raw.lookups).map(([key, rows]) => [key, lookupMap(rows)]));
    const nodeRows = raw.nodes.map((row, index) => {
      const section = sectionRows[row[2]];
      const group = groupRows[row[10]];
      const id = Number(row[0]);
      return {
        index, id, name: cleanQuestName(row[1]), section,
        categoryId: row[3], genreId: row[4], level: row[5], expansionId: row[6], placeId: row[7],
        seriesIndex: row[8], seriesTotal: row[9], group,
        x: row[11], y: row[12],
        prevJoin: row[13] ?? 1,
        eventIcon: row[14] ?? 0,
        questIcon: row[19] || resolveQuestIcon(row[14], 0),
        structIn: row[15] ?? 0,
        structOut: row[16] ?? 0,
        category: lookups.categories.get(String(row[3])) || '未分类',
        genre: lookups.genres.get(String(row[4])) || '未分类',
        expansion: lookups.expansions.get(String(row[6])) || '未分类',
        place: lookups.places.get(String(row[7])) || '',
        href: new URL(`index.html?quest=${id}`, detailBase).href,
        seriesHref: group.slug ? new URL(`${group.slug}.html`, seriesBase).href : '',
      };
    });
    for (const node of nodeRows) node.group.nodeIds.push(node.id);
    const edgeRows = raw.edges.map((row, index) => {
      const waypoints = [];
      if (row[3] && row[3].length >= 2) {
        for (let i = 0; i + 1 < row[3].length; i += 2) {
          waypoints.push({ x: row[3][i], y: row[3][i + 1] });
        }
      }
      return { index, from: nodeRows[row[0]], to: nodeRows[row[1]], kind: row[2], waypoints };
    });
    return {
      ...raw,
      columns: columnRows,
      sections: sectionRows,
      versions: versionRows,
      groups: groupRows,
      nodes: nodeRows,
      edges: edgeRows,
    };
  }

  function buildIndexes() {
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
      node.searchText = [node.name, String(node.id), node.group.name, node.category, node.genre, node.expansion, node.place]
        .join(' ').toLowerCase();
      node.structPrev = structPrevById.get(node.id);
      node.structNext = structNextById.get(node.id);
      node.previous = allPrevById.get(node.id);
      node.next = allNextById.get(node.id);
      node.locks = lockById.get(node.id);
      node.isSplit = node.structOut >= 2;
      node.isMerge = node.structIn >= 2;
      node.isOrMerge = node.isMerge && node.prevJoin === 2;
      node.labelSide = 'right';
    }

    // Smart left/right label placement on parallel tracks inside the same card/group.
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
  }

  function updateFocusHighlight() {
    highlightedNodeIds = new Set();
    highlightedEdgeSet = new Set();
    const focus = hovered || selected;
    if (!focus) return;

    highlightedNodeIds.add(focus.id);
    const walk = (start, map, maxSteps) => {
      const queue = [{ node: start, depth: 0 }];
      const visited = new Set([start.id]);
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

  function buildVersionNav() {
    if (!versionNav) return;
    const fragment = document.createDocumentFragment();
    versionButtons = [];
    for (const version of versions) {
      const button = el('button', null, 'atlas-version-btn');
      button.type = 'button';
      const prefix = EXPANSION_PREFIX[version.index] || `v${version.index + 1}`;
      const shortName = EXPANSION_SHORT[version.index] || version.name;
      button.title = `${prefix} ${version.name}（${version.mainCount} 主线 · ${version.count} 任务）`;
      button.append(el('small', prefix), el('span', shortName));
      button.addEventListener('click', () => focusVersion(version));
      fragment.append(button);
      versionButtons.push({ version, button });
    }
    versionNav.replaceChildren(fragment);
  }

  function syncActiveVersionPill() {
    let activeIdx = 0;
    for (const version of versions) {
      if (camera.y >= version.y - 40) activeIdx = version.index;
    }
    for (const { version, button } of versionButtons) {
      button.classList.toggle('is-active', version.index === activeIdx);
    }
  }

  function buildLayers() {
    const fragment = document.createDocumentFragment();
    for (const section of sections) {
      const label = el('label', null, 'atlas-layer');
      label.style.setProperty('--layer-color', section.color);
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = true;
      input.dataset.section = section.key;
      const dot = el('span', null, 'atlas-layer-dot');
      const name = el('span', section.name, 'atlas-layer-name');
      const count = el('span', section.count.toLocaleString('zh-CN'), 'atlas-layer-count');
      label.append(input, dot, name, count);
      input.addEventListener('change', () => {
        section.active = input.checked;
        updateCounts();
        scheduleRender();
      });
      fragment.append(label);
    }
    layers.replaceChildren(fragment);
  }

  function updateCounts() {
    const count = nodes.reduce((total, node) => total + Number(node.section.active), 0);
    visibleCount.textContent = `${count.toLocaleString('zh-CN')} / ${nodes.length.toLocaleString('zh-CN')}`;
    status.textContent = `${count.toLocaleString('zh-CN')} 个任务可见`;
  }

  function setPanelOpen(open) {
    panelOpen = open;
    panel?.classList.toggle('is-collapsed', !open);
    if (panelExpand) panelExpand.hidden = open;
  }

  function setAllSections(onlyMain = false) {
    for (const section of sections) section.active = !onlyMain || section.key === 'main';
    for (const input of layers.querySelectorAll('input')) {
      input.checked = sections.find(section => section.key === input.dataset.section).active;
    }
    updateCounts();
    if (onlyMain && columns[0]) {
      focusColumn(columns[0]);
    }
    scheduleRender();
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    viewport = { width: Math.max(1, rect.width), height: Math.max(1, rect.height), dpr };
    canvas.width = Math.round(viewport.width * dpr);
    canvas.height = Math.round(viewport.height * dpr);
    const miniRect = mini.getBoundingClientRect();
    mini.width = Math.round(Math.max(1, miniRect.width) * dpr);
    mini.height = Math.round(Math.max(1, miniRect.height) * dpr);
    miniCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!ready) {
      frameInitialView(false);
      ready = true;
    }
    scheduleRender();
  }

  function openCanvasMetrics() {
    const leftOffset = (panelOpen && viewport.width > 768) ? 268 : 16;
    const rightOffset = (!inspector.hidden && viewport.width > 768) ? 356 : 16;
    const openW = Math.max(240, viewport.width - leftOffset - rightOffset);
    const centerScreenX = leftOffset + openW / 2;
    return { leftOffset, rightOffset, openW, centerScreenX };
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
    const point = worldToScreen(node.x, node.y);
    return point.x >= -margin && point.y >= -margin && point.x <= viewport.width + margin && point.y <= viewport.height + margin;
  }

  function scheduleRender() {
    if (signal.aborted || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!signal.aborted) render();
    });
  }

  function animateCamera(target, duration = 420) {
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
      const progress = clamp((now - started) / duration, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      camera = {
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
        scale: from.scale + (target.scale - from.scale) * eased,
      };
      scheduleRender();
      if (progress < 1) cameraAnimation = requestAnimationFrame(step);
    };
    cameraAnimation = requestAnimationFrame(step);
  }

  function centerWorldInOpenCanvas(worldX, worldY, scale, animate = true) {
    const { centerScreenX } = openCanvasMetrics();
    const shiftX = (viewport.width / 2 - centerScreenX) / scale;
    const target = { x: worldX + shiftX, y: worldY, scale };
    if (animate) animateCamera(target);
    else camera = target;
    scheduleRender();
  }

  function frameInitialView(animate = true) {
    if (!atlas) return;
    const fitAllScale = Math.min(
      (viewport.width - 64) / atlas.meta.worldWidth,
      (viewport.height - 96) / atlas.meta.worldHeight,
    );
    minScale = Math.min(fitAllScale * 0.85, 0.04);
    const { openW } = openCanvasMetrics();
    const scale = clamp((openW - 24) / (atlas.meta.worldWidth * 0.98), 0.16, 0.45);
    const startY = (versions[0]?.y ?? 96) + (viewport.height / scale) * 0.42;
    centerWorldInOpenCanvas(atlas.meta.worldWidth / 2, startY, scale, animate);
  }

  function fitToView(animate = true) {
    if (!atlas) return;
    const { openW } = openCanvasMetrics();
    const scale = clamp(Math.min(
      (openW - 40) / atlas.meta.worldWidth,
      (viewport.height - 104) / atlas.meta.worldHeight,
    ), minScale, maxScale);
    centerWorldInOpenCanvas(atlas.meta.worldWidth / 2, atlas.meta.worldHeight / 2, scale, animate);
  }

  function focusVersion(version) {
    const { openW } = openCanvasMetrics();
    const scale = clamp((openW - 32) / Math.min(version.width, 3000), minScale, 0.56);
    const focusX = atlas.meta.mainX + Math.min(version.width * 0.42, (openW / scale) * 0.46);
    const focusY = version.y + Math.min(version.height * 0.44, (viewport.height / scale) * 0.42);
    centerWorldInOpenCanvas(focusX, focusY, scale, true);
  }

  function focusColumn(col) {
    const { openW } = openCanvasMetrics();
    const scale = clamp((openW - 64) / (col.width * 1.08), minScale, 0.95);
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
    ctx.fillStyle = '#f4f0e7';
    ctx.fillRect(0, 0, viewport.width, viewport.height);
    const grid = camera.scale > 0.7 ? 28 : 36;
    const offsetX = ((-camera.x * camera.scale + viewport.width / 2) % grid + grid) % grid;
    const offsetY = ((-camera.y * camera.scale + viewport.height / 2) % grid + grid) % grid;
    ctx.fillStyle = 'rgba(104, 95, 78, .15)';
    for (let x = offsetX; x < viewport.width; x += grid) {
      for (let y = offsetY; y < viewport.height; y += grid) ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
    }
  }

  function drawMatrixBackground() {
    const topY = versions[0]?.y ?? 80;
    const lastV = versions.at(-1);
    const bottomY = lastV ? lastV.y + lastV.height : atlas.meta.worldHeight;
    const topScreen = Math.max(32, worldToScreen(0, topY).y);
    const bottomScreen = Math.min(viewport.height, worldToScreen(0, bottomY).y);

    // Subtle vertical column washes & crisp hairlines.
    for (const col of columns) {
      const colActive = col.sections.some(s => s.active);
      if (!colActive) continue;
      const sx = worldToScreen(col.x, 0).x;
      const sw = col.width * camera.scale;
      if (sx > viewport.width || sx + sw < 0) continue;
      ctx.fillStyle = col.key === 'main' ? rgba(col.color, 0.036) : rgba(col.color, 0.014);
      ctx.fillRect(sx, topScreen, sw, Math.max(0, bottomScreen - topScreen));

      ctx.strokeStyle = 'rgba(138, 128, 108, .22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + 0.5, topScreen);
      ctx.lineTo(sx + 0.5, bottomScreen);
      ctx.moveTo(sx + sw - 0.5, topScreen);
      ctx.lineTo(sx + sw - 0.5, bottomScreen);
      ctx.stroke();
    }

    // Horizontal expansion bands.
    for (const version of versions) {
      const point = worldToScreen(version.x, version.y);
      const width = version.width * camera.scale;
      const height = version.height * camera.scale;
      if (point.x > viewport.width || point.y > viewport.height || point.x + width < 0 || point.y + height < 0) continue;
      ctx.fillStyle = version.index % 2 ? 'rgba(255, 253, 249, .24)' : 'rgba(222, 214, 198, .12)';
      ctx.fillRect(point.x, point.y, width, height);

      // Editorial top rule per expansion band
      ctx.strokeStyle = 'rgba(128, 118, 98, .5)';
      ctx.lineWidth = 1;
      ctx.setLineDash([7, 5]);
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
      if (!group.section.active) continue;
      const point = worldToScreen(group.x, group.y);
      const width = group.width * camera.scale;
      const height = group.height * camera.scale;
      if (point.x > viewport.width || point.y > viewport.height || point.x + width < 0 || point.y + height < 0) continue;

      const active = emphasis && group.index === emphasis.index;
      const isMain = group.section.key === 'main';
      const r = Math.min(7, width * 0.12, height * 0.12);

      ctx.fillStyle = active
        ? rgba(group.section.color, isMain ? 0.095 : 0.08)
        : focus
          ? 'rgba(255,253,248,.22)'
          : isMain
            ? 'rgba(255,253,249,.62)'
            : 'rgba(255,253,248,.48)';
      ctx.strokeStyle = rgba(group.section.color, active ? 0.72 : focus ? 0.1 : isMain ? 0.34 : group.hasDag ? 0.25 : 0.15);
      ctx.lineWidth = active ? 1.6 : 1;

      ctx.beginPath();
      ctx.roundRect(point.x + 0.5, point.y + 0.5, Math.max(1, width - 1), Math.max(1, height - 1), r);
      ctx.fill();
      ctx.stroke();

      // Subtle colored accent bar on top of each series card (MSQ & DAG families)
      if ((isMain || group.hasDag) && width > 24 && height > 18) {
        ctx.fillStyle = rgba(group.section.color, active ? 0.85 : focus ? 0.16 : isMain ? 0.65 : 0.38);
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
    // For horizontal MSQ series relays (bottom of lane i -> vertical gutter -> top of lane i+1),
    // draw crisp rounded orthogonal metro bends so the transfer up the gutter looks intentional!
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
      if (edge.kind !== EDGE_CROSS && edge.kind !== EDGE_LOCK) continue;
      if (!edge.from.section.active || !edge.to.section.active) continue;
      if (edge.kind === EDGE_CROSS && !state.crossLinks) continue;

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
    if (!state.series) return;
    const focus = hovered || selected;
    const showArrows = camera.scale > 0.62;

    for (const pass of [0, 1]) {
      if (pass === 1 && !focus) break;
      for (const edge of edges) {
        if (edge.kind !== EDGE_AND && edge.kind !== EDGE_OR && edge.kind !== EDGE_RELAY) continue;
        if (!edge.from.section.active || !edge.to.section.active) continue;
        const isHi = focus && highlightedEdgeSet.has(edge);
        if ((pass === 0 && isHi) || (pass === 1 && !isHi)) continue;
        if (!edgeBoundsVisible(edge)) continue;

        const isRelay = edge.kind === EDGE_RELAY;
        const isCrossExpRelay = isRelay && edge.from.expansionId !== edge.to.expansionId;
        if (isCrossExpRelay && !isHi) continue;
        const color = edge.to.section.color;
        const alpha = isHi
          ? 0.96
          : focus
            ? 0.1
            : isRelay
              ? 0.42
              : camera.scale < 0.16 ? 0.56 : 0.72;
        const baseW = isRelay ? 1.35 : (edge.from.section.key === 'main' ? 2.1 : 1.6);
        const width = isHi ? baseW + 1.15 : camera.scale < 0.18 ? 1.15 : baseW;

        if (isHi) {
          traceMetroEdge(edge);
          ctx.strokeStyle = 'rgba(244, 240, 231, .94)';
          ctx.lineWidth = width + 2.8;
          ctx.setLineDash([]);
          ctx.stroke();
        }

        const { end } = traceMetroEdge(edge);
        ctx.strokeStyle = rgba(color, alpha);
        ctx.lineWidth = width;
        if (edge.kind === EDGE_OR) ctx.setLineDash([6, 4]);
        else if (isRelay) ctx.setLineDash([4, 4]);
        else ctx.setLineDash([]);
        ctx.stroke();
        ctx.setLineDash([]);

        if ((showArrows && (isHi || (!focus && camera.scale > 0.9))) || (isRelay && camera.scale > 0.3)) {
          const offset = isHi ? 7.5 : 6.2;
          drawDownArrow(end.x, end.y - offset, rgba(color, isHi ? 0.96 : isRelay ? 0.65 : 0.72), isHi ? 4.4 : 3.5);
        }
      }
    }
  }

  function nodeAlpha(node) {
    let alpha = 1;
    const focus = hovered || selected;
    if (focus && !highlightedNodeIds.has(node.id) && node.group.index !== focus.group.index) {
      alpha = Math.min(alpha, 0.16);
    }
    if (query && matches.size && !matches.has(node.id)) {
      alpha = Math.min(alpha, 0.14);
    }
    return alpha;
  }

  function drawNodes() {
    const focus = hovered || selected;
    for (const node of nodes) {
      if (!node.section.active || !inViewport(node)) continue;
      const point = worldToScreen(node.x, node.y);
      const alpha = nodeAlpha(node);
      const isSelected = selected?.id === node.id;
      const isHovered = hovered?.id === node.id;
      const isMatch = matches.has(node.id);
      const isHi = focus && highlightedNodeIds.has(node.id);
      const color = node.section.color;
      const baseR = camera.scale < 0.22 ? 2.2 : camera.scale < 0.55 ? 3.2 : 4.3;
      const r = isSelected ? 6.4 : isHovered ? 5.5 : isHi ? Math.max(baseR + 0.7, 4.2) : baseR;

      ctx.globalAlpha = alpha;

      if (camera.scale < 0.2 && !isSelected && !isHovered && !isHi && !node.isSplit && !node.isMerge) {
        ctx.fillStyle = color;
        ctx.fillRect(point.x - r, point.y - r, r * 2, r * 2);
      } else if (node.isOrMerge) {
        ctx.fillStyle = '#fffdf9';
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
        ctx.strokeStyle = '#f4f0e7';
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
        ctx.fillStyle = '#fffdf9';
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
        ctx.strokeStyle = '#f4f0e7';
        ctx.lineWidth = camera.scale > 0.55 ? 1.2 : 0;
        ctx.beginPath();
        ctx.arc(point.x, point.y, r, 0, Math.PI * 2);
        ctx.fill();
        if (camera.scale > 0.55) ctx.stroke();
      }

      if (isSelected || isHovered || isMatch) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = isSelected || isHovered ? '#1d1a15' : '#b37a24';
        ctx.lineWidth = isSelected ? 2 : 1.5;
        ctx.beginPath();
        ctx.arc(point.x, point.y, isSelected ? 10 : isHovered ? 8.8 : 7.2, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  function truncateText(text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let output = text;
    while (output.length > 1 && ctx.measureText(`${output}…`).width > maxWidth) output = output.slice(0, -1);
    return `${output}…`;
  }

  function drawGroupLabels() {
    if (!state.labels || camera.scale < 0.13) return;
    const emphasis = emphasisGroup();
    ctx.font = '600 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';

    for (const group of groups) {
      if (!group.section.active) continue;
      const point = worldToScreen(group.x, group.y);
      const width = group.width * camera.scale;
      const height = group.height * camera.scale;
      if (width < 46 || height < 20 || point.x > viewport.width || point.y > viewport.height
        || point.x + width < 0 || point.y + height < 0) continue;

      const active = emphasis && group.index === emphasis.index;
      const label = truncateText(group.name, Math.max(20, width - 32));
      const labelWidth = Math.min(width - 8, ctx.measureText(label).width + 14);
      const ly = Math.max(point.y + 5, 36);
      if (ly + 18 > point.y + height) continue;

      ctx.fillStyle = active ? rgba(group.section.color, 0.16) : 'rgba(252, 250, 245, .9)';
      ctx.beginPath();
      ctx.roundRect(point.x + 5, ly, labelWidth, 18, 4);
      ctx.fill();
      ctx.fillStyle = rgba(group.section.color, active ? 1 : 0.92);
      ctx.fillText(label, point.x + 12, ly + 9.5);

      if (width > labelWidth + 28) {
        ctx.fillStyle = 'rgba(116, 108, 94, .68)';
        ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(String(group.count), point.x + labelWidth + 9, ly + 9.5);
        ctx.font = '600 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      }
      clickTargets.push({ x: point.x + 5, y: ly, width: labelWidth, height: 20, type: 'group', group });
    }
  }

  function drawNodeLabels() {
    if (!state.labels || camera.scale < 0.58) return;
    const focus = hovered || selected;
    const occupied = [];
    const visible = nodes.filter(node => node.section.active && inViewport(node, 28)
      && (!focus || highlightedNodeIds.has(node.id) || node.group.index === focus.group.index || matches.has(node.id)));

    visible.sort((a, b) => {
      const pri = n => (n.id === selected?.id ? 5 : n.id === hovered?.id ? 4
        : (n.isSplit || n.isMerge) ? 3 : highlightedNodeIds.has(n.id) ? 2 : matches.has(n.id) ? 1 : 0);
      return pri(b) - pri(a) || a.y - b.y || a.x - b.x;
    });

    ctx.font = '500 11px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textBaseline = 'middle';
    let drawn = 0;
    const limit = focus ? 104 : 68;
    for (const node of visible) {
      if (drawn >= limit) break;
      const point = worldToScreen(node.x, node.y);
      const isFocusNode = node.id === selected?.id || node.id === hovered?.id;
      const text = truncateText(node.name, 166);
      const width = ctx.measureText(text).width + 12;
      const height = 19;
      const y = point.y - height / 2;
      const lockedSide = hoveredLabelAnchor?.id === node.id ? hoveredLabelAnchor.side : null;
      const sideOrder = lockedSide
        ? [lockedSide, lockedSide === 'left' ? 'right' : 'left']
        : (node.labelSide === 'left' ? ['left', 'right'] : ['right', 'left']);
      let chosenX = null;
      let chosenSide = null;
      for (const side of sideOrder) {
        const candX = side === 'left' ? point.x - width - 9 : point.x + 9;
        if (candX < 4 || y < 36 || candX + width > viewport.width - 4 || y + height > viewport.height - 56) continue;
        if (!occupied.some(r => candX < r.x + r.width && candX + width > r.x && y < r.y + r.height && y + height > r.y)) {
          chosenX = candX;
          chosenSide = side;
          break;
        }
      }
      if (chosenX === null) continue;
      occupied.push({ x: chosenX, y, width, height });

      ctx.fillStyle = isFocusNode ? '#2b2720' : 'rgba(255, 253, 248, .94)';
      ctx.strokeStyle = isFocusNode ? '#2b2720' : 'rgba(156, 146, 128, .32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(chosenX, y, width, height, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isFocusNode ? '#fffdf8' : '#26231d';
      ctx.fillText(text, chosenX + 6, y + height / 2 + 0.5);
      clickTargets.push({ x: chosenX, y, width, height, type: 'quest', node, via: 'label', side: chosenSide });
      drawn += 1;
    }
  }

  function drawVersionLabels() {
    ctx.textBaseline = 'alphabetic';
    for (const version of versions) {
      const point = worldToScreen(version.x, version.y);
      const vHeight = version.height * camera.scale;
      if (point.y + vHeight < 36 || point.y > viewport.height - 20) continue;

      const { leftOffset } = openCanvasMetrics();
      const badgeX = Math.max(leftOffset, point.x + 10);
      const badgeY = point.y >= 34 ? point.y + 8 : Math.min(40, point.y + vHeight - 36);
      if (badgeX > viewport.width - 80 || badgeY < 32) continue;

      const prefix = EXPANSION_PREFIX[version.index] || String(version.index + 1).padStart(2, '0');
      ctx.fillStyle = 'rgba(252, 250, 245, .93)';
      ctx.strokeStyle = 'rgba(164, 154, 136, .52)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, 196, 30, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#a63a33';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(prefix, badgeX + 10, badgeY + 19);
      ctx.fillStyle = '#2d2922';
      ctx.font = '600 12px Georgia, "Noto Serif SC", "Songti SC", serif';
      ctx.fillText(version.name, badgeX + 36, badgeY + 19);
      ctx.fillStyle = '#8b8272';
      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(`${version.count}`, badgeX + 162, badgeY + 18.5);
      clickTargets.push({ x: badgeX, y: badgeY, width: 196, height: 30, type: 'version', version });
    }
  }

  function drawStickyColumnHeaders() {
    const headerH = 32;
    ctx.fillStyle = 'rgba(252, 250, 245, .96)';
    ctx.fillRect(0, 0, viewport.width, headerH);
    ctx.strokeStyle = 'rgba(176, 166, 148, .6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, headerH - 0.5);
    ctx.lineTo(viewport.width, headerH - 0.5);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    for (const col of columns) {
      const colActive = col.sections.some(s => s.active);
      if (!colActive) continue;
      const sx = worldToScreen(col.x, 0).x;
      const sw = col.width * camera.scale;
      if (sx + sw < 0 || sx > viewport.width) continue;

      const x0 = Math.max(0, sx);
      const x1 = Math.min(viewport.width, sx + sw);
      const visW = x1 - x0;
      if (visW < 30) continue;

      ctx.fillStyle = rgba(col.color, col.key === 'main' ? 0.1 : 0.048);
      ctx.fillRect(x0, 0, visW, headerH - 1);
      ctx.fillStyle = col.color;
      ctx.fillRect(x0, 0, visW, 2.5);

      ctx.font = '600 11px Inter, "PingFang SC", "Microsoft YaHei", sans-serif';
      const label = truncateText(col.name, Math.max(20, visW - 18));
      ctx.fillStyle = col.color;
      ctx.fillText(label, x0 + 9, headerH / 2 + 1);
      clickTargets.push({ x: x0, y: 0, width: visW, height: headerH, type: 'column', column: col });
    }
  }

  function drawMinimap() {
    const rect = mini.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    miniCtx.clearRect(0, 0, width, height);
    miniCtx.fillStyle = '#f4f0e7';
    miniCtx.fillRect(0, 0, width, height);

    const scale = Math.min((width - 8) / atlas.meta.worldWidth, (height - 8) / atlas.meta.worldHeight);
    const offsetX = (width - atlas.meta.worldWidth * scale) / 2;
    const offsetY = (height - atlas.meta.worldHeight * scale) / 2;
    miniMapping = { scale, offsetX, offsetY };

    for (const version of versions) {
      miniCtx.fillStyle = version.index % 2 ? 'rgba(255, 253, 249, .55)' : 'rgba(218, 209, 192, .3)';
      miniCtx.strokeStyle = 'rgba(138, 128, 108, .4)';
      miniCtx.lineWidth = 0.6;
      miniCtx.fillRect(offsetX + version.x * scale, offsetY + version.y * scale, version.width * scale, version.height * scale);
      miniCtx.strokeRect(offsetX + version.x * scale, offsetY + version.y * scale, version.width * scale, version.height * scale);
    }

    // Draw real series card footprints in the minimap so it reads as an actual constellation!
    for (const group of groups) {
      if (!group.section.active) continue;
      miniCtx.fillStyle = rgba(group.section.color, group.section.key === 'main' ? 0.58 : 0.34);
      miniCtx.fillRect(
        offsetX + group.x * scale,
        offsetY + group.y * scale,
        Math.max(1.2, group.width * scale),
        Math.max(1.2, group.height * scale),
      );
    }

    const view = visibleWorldRect();
    miniCtx.fillStyle = 'rgba(166, 58, 51, .08)';
    miniCtx.strokeStyle = '#24211b';
    miniCtx.lineWidth = 1.25;
    const vx = offsetX + view.x * scale;
    const vy = offsetY + view.y * scale;
    const vw = Math.max(6, view.width * scale);
    const vh = Math.max(6, view.height * scale);
    miniCtx.fillRect(vx, vy, vw, vh);
    miniCtx.strokeRect(vx, vy, vw, vh);
  }

  function render() {
    if (!atlas) return;
    ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);
    clickTargets = [];
    drawPaper();
    drawMatrixBackground();
    drawGroups();
    drawCrossAndLockEdges();
    drawStructuralEdges();
    drawNodes();
    drawGroupLabels();
    drawNodeLabels();
    drawVersionLabels();
    drawStickyColumnHeaders();
    drawMinimap();
    syncActiveVersionPill();
    scaleLabel.textContent = `${Math.round(camera.scale * 100)}%`;
    coordinateLabel.textContent = `X ${Math.round(camera.x)} · Y ${Math.round(camera.y)}`;
    canvas.dataset.cameraX = String(Math.round(camera.x));
    canvas.dataset.cameraY = String(Math.round(camera.y));
    canvas.dataset.cameraScale = camera.scale.toFixed(4);
  }

  function hitNode(x, y, isTouch = false) {
    if (y < 32) return null;
    let best = null;
    let bestDistance = isTouch ? 24 : 12;
    for (const node of nodes) {
      if (!node.section.active) continue;
      const point = worldToScreen(node.x, node.y);
      if (point.x < -24 || point.y < 20 || point.x > viewport.width + 24 || point.y > viewport.height + 24) continue;
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best;
  }

  function hitTarget(x, y, isTouch = false, predicate = null) {
    for (let index = clickTargets.length - 1; index >= 0; index -= 1) {
      const target = clickTargets[index];
      if (predicate && !predicate(target)) continue;
      if (x >= target.x && y >= target.y && x <= target.x + target.width && y <= target.y + target.height) return target;
    }
    for (let index = clickTargets.length - 1; index >= 0; index -= 1) {
      const target = clickTargets[index];
      if (predicate && !predicate(target)) continue;
      const isLabel = target.type === 'quest';
      const pad = isTouch ? (isLabel ? 6 : 4) : (isLabel ? 2 : 0);
      if (pad <= 0) continue;
      if (x >= target.x - pad && y >= target.y - pad && x <= target.x + target.width + pad && y <= target.y + target.height + pad) {
        return target;
      }
    }
    return null;
  }

  function resolveCanvasHit(x, y, isTouch = false) {
    const chrome = hitTarget(x, y, isTouch, t => t.type === 'column' || t.type === 'version' || t.type === 'group');
    if (chrome) return chrome;
    const nodeHit = hitNode(x, y, isTouch);
    if (nodeHit) return { type: 'quest', node: nodeHit, via: 'dot' };
    return hitTarget(x, y, isTouch, t => t.type === 'quest');
  }

  function showTooltip(node, x, y) {
    tooltip.replaceChildren();
    tooltip.append(el('strong', node.name), el('span', `#${node.id} · Lv. ${node.level} · ${node.section.name}`));
    const tags = [];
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

  function ensureSection(section) {
    if (section.active) return;
    section.active = true;
    const input = layers.querySelector(`input[data-section="${section.key}"]`);
    if (input) input.checked = true;
    updateCounts();
  }

  function selectNode(node, focus = false) {
    if (!node) return;
    ensureSection(node.section);
    selected = node;
    updateFocusHighlight();
    renderInspector(node);
    if (focus) focusNode(node);
    liveRegion.textContent = `已选择任务 ${node.name}，编号 ${node.id}`;
    scheduleRender();
  }

  function clearSelection() {
    selected = null;
    updateFocusHighlight();
    inspector.hidden = true;
    scheduleRender();
  }

  function renderInspector(node) {
    inspector.hidden = false;
    const section = document.querySelector('#inspector-section');
    setQuestSectionBadge(section, {
      questIcon: node.questIcon,
      label: node.section.name,
      color: node.section.color,
      assetRoot,
    });
    document.querySelector('#inspector-title').textContent = node.name;
    document.querySelector('#inspector-meta').textContent = `#${node.id} · Lv. ${node.level} · ${node.expansion}`;

    const badges = document.querySelector('#inspector-badges');
    if (badges) {
      badges.replaceChildren();
      if (node.isSplit) badges.append(el('span', `分叉 · ${node.structOut} 条分支`, 'atlas-inspector-badge is-split'));
      if (node.isMerge) {
        badges.append(el(
          'span',
          node.isOrMerge ? `任选其一汇合 (OR · ${node.structIn})` : `全部完成汇合 (AND · ${node.structIn})`,
          `atlas-inspector-badge ${node.isOrMerge ? 'is-merge-or' : 'is-merge-and'}`,
        ));
      }
      if (node.locks.length) badges.append(el('span', `互斥分支 (XOR · ${node.locks.length})`, 'atlas-inspector-badge is-lock'));
    }

    const facts = document.querySelector('#inspector-facts');
    facts.replaceChildren();
    for (const [label, value] of [['地点', node.place || '—'], ['章节', node.category], ['类型', node.genre]]) {
      if (!value) continue;
      const item = el('div', null, 'atlas-inspector-fact');
      item.append(el('span', label), el('strong', value));
      facts.append(item);
    }

    const series = document.querySelector('#inspector-series');
    series.replaceChildren();
    const hasStructNav = node.structPrev.length > 0 || node.structNext.length > 0;
    if (node.group.hasDag && hasStructNav) {
      const head = el('div', null, 'atlas-inspector-series-head');
      head.append(el('span', node.group.name), el('span', `${node.group.count} 个任务`));
      const stepper = el('div', null, 'atlas-series-stepper');
      const primaryPrev = node.structPrev[0]?.node || null;
      const primaryNext = node.structNext[0]?.node || null;
      const previous = primaryPrev
        ? createQuestChip({
            questId: primaryPrev.id,
            questName: primaryPrev.name,
            questIcon: primaryPrev.questIcon,
            lead: '←',
            variant: 'pill',
            asButton: true,
            title: primaryPrev.name,
            onClick: () => selectNode(primaryPrev, true),
            assetRoot,
          })
        : createQuestChip({
            questName: '已到脉络起点',
            variant: 'pill',
            asButton: true,
            disabled: true,
            title: '已到脉络起点',
            assetRoot,
          });
      const next = primaryNext
        ? createQuestChip({
            questId: primaryNext.id,
            questName: primaryNext.name,
            questIcon: primaryNext.questIcon,
            suffix: '→',
            variant: 'pill',
            asButton: true,
            title: primaryNext.name,
            onClick: () => selectNode(primaryNext, true),
            assetRoot,
          })
        : createQuestChip({
            questName: '已到脉络终点',
            variant: 'pill',
            asButton: true,
            disabled: true,
            title: '已到脉络终点',
            assetRoot,
          });
      stepper.append(previous, next);
      series.append(head, stepper);
    } else {
      const head = el('div', null, 'atlas-inspector-series-head');
      head.append(el('span', node.group.name), el('span', `${node.group.count} 个任务`));
      series.append(head, el('p', '本版本地区或类型分组，仅显示真实前置关系。', 'atlas-series-category-note'));
    }

    const renderLinks = (container, list) => {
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
          className: 'atlas-related-link',
          onClick: () => selectNode(linked, true),
          assetRoot,
        }));
      }
      if (list.length > 8) container.append(el('span', `还有 ${list.length - 8} 个`, 'atlas-related-more'));
      if (!list.length) container.append(el('span', '无', 'atlas-related-empty'));
    };
    renderLinks(document.querySelector('#inspector-prev'), node.previous);
    renderLinks(document.querySelector('#inspector-next'), node.next);

    const detail = document.querySelector('#inspector-detail');
    detail.href = node.href;
    const seriesLink = document.querySelector('#inspector-series-link');
    seriesLink.hidden = !node.seriesHref;
    seriesLink.textContent = (node.group.hasDag && hasStructNav) ? '查看完整系列' : '查看分组列表';
    if (node.seriesHref) seriesLink.href = node.seriesHref;
    const focusSeries = document.querySelector('#inspector-focus-series');
    focusSeries.textContent = node.group.hasDag ? '定位到剧情图' : '定位到分组';
    focusSeries.onclick = () => focusRect(node.group, 1.18);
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

  function updateSearch() {
    query = search.value.trim().toLowerCase();
    results.replaceChildren();
    matches = new Set();
    if (!query) {
      results.hidden = true;
      scheduleRender();
      return;
    }
    const found = [];
    for (const node of nodes) {
      if (!node.searchText.includes(query)) continue;
      matches.add(node.id);
      found.push(node);
    }
    found.sort((a, b) => resultScore(a, query) - resultScore(b, query) || collator.compare(a.name, b.name));
    for (const node of found.slice(0, 8)) {
      const button = el('button', null, 'atlas-search-result');
      button.type = 'button';
      button.setAttribute('role', 'option');
      const icon = createQuestIcon(node.questIcon, { size: 18, showTitle: false, assetRoot });
      const text = el('span', null, 'atlas-search-result-text');
      text.append(el('strong', node.name), el('small', `#${node.id} · ${node.section.name} · ${node.group.name}`));
      const level = el('span', `Lv.${node.level}`, 'atlas-search-result-level');
      button.append(icon, text, level);
      button.addEventListener('click', () => {
        search.value = '';
        query = '';
        matches.clear();
        results.hidden = true;
        selectNode(node, true);
      });
      results.append(button);
    }
    if (!found.length) results.append(el('p', '没有匹配的任务。', 'atlas-search-empty'));
    results.hidden = false;
    scheduleRender();
  }

  function panFromMinimap(event) {
    if (!miniMapping) return;
    const rect = mini.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    camera.x = (x - miniMapping.offsetX) / miniMapping.scale;
    camera.y = (y - miniMapping.offsetY) / miniMapping.scale;
    scheduleRender();
  }

  function bindControls() {
    if (window.matchMedia('(max-width: 48rem)').matches) setPanelOpen(false);
    panelToggle?.addEventListener('click', () => setPanelOpen(false));
    panelExpand?.addEventListener('click', () => {
      setPanelOpen(true);
      search.focus();
    });
    document.querySelector('#atlas-reset-view')?.addEventListener('click', () => frameInitialView(true));
    document.querySelector('#atlas-zoom-in').addEventListener('click', () => zoomAt(1.3));
    document.querySelector('#atlas-zoom-out').addEventListener('click', () => zoomAt(1 / 1.3));
    document.querySelector('#atlas-fit').addEventListener('click', () => fitToView());
    document.querySelector('#atlas-all-layers').addEventListener('click', () => setAllSections(false));
    document.querySelector('#atlas-main-only').addEventListener('click', () => setAllSections(true));
    document.querySelector('#atlas-show-series').addEventListener('change', event => {
      state.series = event.target.checked;
      scheduleRender();
    });
    document.querySelector('#atlas-show-cross-links').addEventListener('change', event => {
      state.crossLinks = event.target.checked;
      scheduleRender();
    });
    document.querySelector('#atlas-show-labels').addEventListener('change', event => {
      state.labels = event.target.checked;
      scheduleRender();
    });
    document.querySelector('#atlas-inspector-close').addEventListener('click', clearSelection);

    // Quick `/` keyboard shortcut to focus search
    document.addEventListener('keydown', event => {
      if (event.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        event.preventDefault();
        setPanelOpen(true);
        search.focus();
      }
    }, { signal });

    search.addEventListener('input', updateSearch);
    search.addEventListener('keydown', event => {
      const options = [...results.querySelectorAll('.atlas-search-result')];
      const current = options.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' && options.length) {
        event.preventDefault();
        options[(current + 1 + options.length) % options.length].focus();
      } else if (event.key === 'ArrowUp' && options.length) {
        event.preventDefault();
        options[(current - 1 + options.length) % options.length].focus();
      } else if (event.key === 'Enter' && options.length) {
        event.preventDefault();
        options[Math.max(0, current)].click();
      } else if (event.key === 'Escape') {
        search.value = '';
        updateSearch();
        search.blur();
      }
    });
    document.addEventListener('pointerdown', event => {
      if (!root.contains(event.target)) results.hidden = true;
    }, { signal });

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
        const node = hit?.type === 'quest' ? hit.node : null;
        if (hit?.via === 'label') {
          hoveredLabelAnchor = { id: hit.node.id, side: hit.side };
        } else if (hoveredLabelAnchor && hoveredLabelAnchor.id !== node?.id) {
          hoveredLabelAnchor = null;
        }
        canvas.classList.toggle('is-hovering', Boolean(hit));
        if (node?.id !== hovered?.id) {
          hovered = node;
          updateFocusHighlight();
          scheduleRender();
        }
        if (node) showTooltip(node, x, y);
        else tooltip.hidden = true;
      },
      onTap: (x, y, pointerType) => {
        const isTouch = pointerType === 'touch';
        const hit = resolveCanvasHit(x, y, isTouch);
        if (hit?.type === 'column') focusColumn(hit.column);
        else if (hit?.type === 'version') focusVersion(hit.version);
        else if (hit?.type === 'group') focusRect(hit.group, 1.15);
        else if (hit?.type === 'quest') selectNode(hit.node, false);
        else clearSelection();
      },
      onLeave: () => {
        hovered = null;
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
      if (hit?.type === 'quest') selectNode(hit.node, true);
    });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-event.deltaY * 0.0014), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
    canvas.addEventListener('keydown', event => {
      if (event.key === '+' || event.key === '=') zoomAt(1.25);
      else if (event.key === '-') zoomAt(1 / 1.25);
      else if (event.key === '0') fitToView();
      else if (event.key === 'Escape') clearSelection();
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
      if (!signal.aborted) resize();
    });
    resizeObserver.observe(canvas);
  }

  async function load() {
    try {
      let dataPromise = atlasDataCache.get(graphUrl);
      if (!dataPromise) {
        dataPromise = fetch(graphUrl).then(response => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.json();
        }).catch(err => {
          atlasDataCache.delete(graphUrl);
          throw err;
        });
        atlasDataCache.set(graphUrl, dataPromise);
      }
      const raw = await dataPromise;
      if (signal.aborted || !root.isConnected) return;
      atlas = unpack(raw);
      columns = atlas.columns;
      sections = atlas.sections;
      versions = atlas.versions;
      groups = atlas.groups;
      nodes = atlas.nodes;
      edges = atlas.edges;
      buildIndexes();
      buildVersionNav();
      buildLayers();
      bindControls();
      updateCounts();
      document.querySelector('#atlas-link-count').textContent = atlas.meta.linkCount.toLocaleString('zh-CN');
      document.querySelector('#atlas-series-count').textContent = (atlas.meta.chainCount ?? atlas.meta.seriesCount).toLocaleString('zh-CN');
      document.querySelector('#atlas-version-summary').textContent = `${versions.length} 个版本 · 自上而下`;
      root.dataset.ready = 'true';
      requestAnimationFrame(() => { if (!signal.aborted) resize(); });
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      status.textContent = '任务星图加载失败。';
      const notice = document.querySelector('#atlas-error');
      if (notice) notice.hidden = false;
    }
  }

  load();
}

onPageMount(signal => {
  const root = document.querySelector('#quest-atlas');
  if (root) start(root, signal);
});
