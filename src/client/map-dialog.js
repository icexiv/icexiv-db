import { iconUrl, mapUrl, siteAssets } from './assets.js';
import { siteRoot } from './site.js';

const mapCache = new Map();
let dialogEl = null;
let controller = null;
let swapBound = false;

function bindSwapClose() {
  if (swapBound || typeof document === 'undefined') return;
  swapBound = true;
  document.addEventListener('astro:before-swap', () => {
    if (dialogEl?.open) dialogEl.close();
  });
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function coordToNorm(x, y, sizeFactor) {
  const span = 41 / ((sizeFactor || 100) / 100);
  return {
    u: clamp((x - 1) / span, 0, 1),
    v: clamp((y - 1) / span, 0, 1),
    span,
  };
}

function normToCoord(u, v, sizeFactor) {
  const span = 41 / ((sizeFactor || 100) / 100);
  return {
    x: 1 + clamp(u, 0, 1) * span,
    y: 1 + clamp(v, 0, 1) * span,
  };
}

async function fetchMapMeta(mapId) {
  if (mapCache.has(mapId)) return mapCache.get(mapId);
  const url = new URL(`api/maps/${encodeURIComponent(mapId)}.json`, siteRoot());
  const promise = fetch(url).then(res => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  });
  mapCache.set(mapId, promise);
  try {
    return await promise;
  } catch (err) {
    mapCache.delete(mapId);
    throw err;
  }
}

const MAP_FLAG_ICON_ID = 60561;

function createCrystalSvg(isMain) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', isMain ? '18' : '15');
  svg.setAttribute('height', isMain ? '18' : '15');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'map-aetheryte-icon');
  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', '8,1 13,8 8,15 3,8');
  poly.setAttribute('fill', isMain ? '#2b7de9' : '#38bdf8');
  poly.setAttribute('stroke', '#ffffff');
  poly.setAttribute('stroke-width', '1.4');
  svg.append(poly);
  return svg;
}

function createFlagSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('width', '28');
  svg.setAttribute('height', '28');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'map-flag-icon');
  const flag = document.createElementNS(ns, 'path');
  flag.setAttribute('d', 'M5.5 25.5L12.5 7.5C16.5 9.5 21 9.5 26.5 7.5L22.5 18.5C18 20.2 14 19.8 10.6 18.2L7.8 25.5Z');
  flag.setAttribute('fill', '#c9433d');
  flag.setAttribute('stroke', '#361311');
  flag.setAttribute('stroke-width', '2.1');
  flag.setAttribute('stroke-linejoin', 'round');
  const sheen = document.createElementNS(ns, 'path');
  sheen.setAttribute('d', 'M12.2 10.2C15.8 11.7 19.8 11.7 24.1 10.2');
  sheen.setAttribute('fill', 'none');
  sheen.setAttribute('stroke', '#f5a9a4');
  sheen.setAttribute('stroke-width', '1.4');
  sheen.setAttribute('stroke-linecap', 'round');
  svg.append(flag, sheen);
  return svg;
}

function ensureDialog() {
  bindSwapClose();
  if (dialogEl && controller) {
    if (!dialogEl.isConnected) document.body.append(dialogEl);
    return controller;
  }

  const dialog = el('dialog', null, 'map-dialog');
  dialog.setAttribute('aria-label', '位置地图');

  const header = el('header', null, 'map-dialog-head');
  const titleWrap = el('div', null, 'map-dialog-titles');
  const titleEl = el('h2', '', 'map-dialog-title');
  const subEl = el('p', '', 'map-dialog-sub');
  titleWrap.append(titleEl, subEl);

  const actions = el('div', null, 'map-dialog-actions');
  const copyBtn = el('button', '复制坐标', 'map-action-btn');
  copyBtn.type = 'button';
  const closeBtn = el('button', '×', 'map-close-btn');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', '关闭地图');
  actions.append(copyBtn, closeBtn);
  header.append(titleWrap, actions);

  const viewport = el('div', null, 'map-viewport');
  const stage = el('div', null, 'map-stage');
  const gridLayer = el('div', null, 'map-grid-fallback');
  const imgEl = el('img', null, 'map-img');
  imgEl.alt = '';
  imgEl.draggable = false;
  imgEl.decoding = 'async';
  stage.append(gridLayer, imgEl);

  // Unscaled screen-space overlay so Aetherytes, Flag markers, and labels stay razor-sharp at any zoom
  const overlay = el('div', null, 'map-overlay');
  const axesLayer = el('div', null, 'map-layer map-axes');
  const aetheryteLayer = el('div', null, 'map-layer map-aetherytes');
  const pinLayer = el('div', null, 'map-layer map-pins');
  overlay.append(axesLayer, aetheryteLayer, pinLayer);

  const toolbar = el('div', null, 'map-toolbar');
  const zoomInBtn = el('button', '+', 'map-tool-btn');
  zoomInBtn.type = 'button';
  zoomInBtn.title = '放大';
  zoomInBtn.setAttribute('aria-label', '放大地图');
  const zoomOutBtn = el('button', '−', 'map-tool-btn');
  zoomOutBtn.type = 'button';
  zoomOutBtn.title = '缩小';
  zoomOutBtn.setAttribute('aria-label', '缩小地图');
  const centerBtn = el('button', '居中', 'map-tool-btn map-tool-text');
  centerBtn.type = 'button';
  centerBtn.title = '居中定位到当前标记';
  const aethBtn = el('button', '以太之光', 'map-tool-btn map-tool-text');
  aethBtn.type = 'button';
  aethBtn.setAttribute('aria-pressed', 'true');
  toolbar.append(zoomInBtn, zoomOutBtn, centerBtn, aethBtn);

  const cursorBadge = el('div', '', 'map-cursor-coord');
  cursorBadge.hidden = true;
  const statusBadge = el('div', '', 'map-status-note');
  statusBadge.hidden = true;
  viewport.append(stage, overlay, toolbar, cursorBadge, statusBadge);

  const pinBar = el('div', null, 'map-pin-bar');
  pinBar.hidden = true;

  dialog.append(header, viewport, pinBar);
  document.body.append(dialog);

  // Viewport transform state (stage is 1:1 square matching viewport size at scale=1)
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let showAetherytes = true;
  let currentMeta = null;
  let currentPins = [];
  let activePinIndex = 0;
  let copyTimer = null;
  let axisItems = [];
  let markerItems = [];
  let pinItems = [];

  function positionOverlay(w, h) {
    for (const item of axisItems) {
      if (item.axis === 'x') {
        const px = Math.round(tx + item.pos * w * scale);
        item.el.style.transform = `translate3d(${px}px, 0, 0) translateX(-50%)`;
      } else {
        const py = Math.round(ty + item.pos * h * scale);
        item.el.style.transform = `translate3d(0, ${py}px, 0) translateY(-50%)`;
      }
    }
    for (const item of markerItems) {
      const px = Math.round(tx + item.u * w * scale);
      const py = Math.round(ty + item.v * h * scale);
      item.el.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%)`;
    }
    for (const item of pinItems) {
      const px = Math.round(tx + item.u * w * scale);
      const py = Math.round(ty + item.v * h * scale);
      item.el.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%)`;
    }
  }

  function applyTransform() {
    const rect = viewport.getBoundingClientRect();
    const w = rect.width || 480;
    const h = rect.height || 480;
    const sw = w * scale;
    const sh = h * scale;
    const minTx = Math.min(0, w - sw);
    const minTy = Math.min(0, h - sh);
    tx = clamp(tx, minTx, 0);
    ty = clamp(ty, minTy, 0);
    stage.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
    stage.style.setProperty('--map-scale', String(scale));
    positionOverlay(w, h);
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      if (dialog.open) applyTransform();
    }).observe(viewport);
  }

  function centerOnNorm(u, v, nextScale) {
    if (typeof nextScale === 'number') scale = clamp(nextScale, 1, 4);
    const rect = viewport.getBoundingClientRect();
    const w = rect.width || 480;
    const h = rect.height || 480;
    tx = w / 2 - u * w * scale;
    ty = h / 2 - v * h * scale;
    applyTransform();
  }

  function zoomAt(factor, clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const prevScale = scale;
    scale = clamp(scale * factor, 1, 4);
    const ratio = scale / prevScale;
    tx = px - (px - tx) * ratio;
    ty = py - (py - ty) * ratio;
    applyTransform();
  }

  function updateActivePinHeader() {
    const pin = currentPins[activePinIndex];
    const placeName = currentMeta?.placeName || pin?.place || '地图位置';
    const subParts = [];
    if (currentMeta?.subPlaceName && currentMeta.subPlaceName !== placeName) {
      subParts.push(currentMeta.subPlaceName);
    } else if (currentMeta?.regionName && currentMeta.regionName !== placeName) {
      subParts.push(currentMeta.regionName);
    }
    titleEl.textContent = subParts.length ? `${placeName} · ${subParts[0]}` : placeName;
    if (pin) {
      const coordText = `(${Number(pin.x).toFixed(1)}, ${Number(pin.y).toFixed(1)})`;
      const parts = [pin.label, coordText, pin.note].filter(Boolean);
      subEl.textContent = parts.join(' · ');
      copyBtn.hidden = false;
    } else {
      subEl.textContent = '';
      copyBtn.hidden = true;
    }
    for (const btn of pinLayer.querySelectorAll('.map-pin')) {
      btn.classList.toggle('is-active', Number(btn.dataset.pinIndex) === activePinIndex);
    }
    for (const btn of pinBar.querySelectorAll('.map-pin-chip')) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.pinIndex) === activePinIndex));
    }
  }

  function focusPin(idx, nextScale) {
    if (!currentPins[idx]) return;
    activePinIndex = idx;
    updateActivePinHeader();
    const sf = currentMeta?.sizeFactor || 100;
    const { u, v } = coordToNorm(currentPins[idx].x, currentPins[idx].y, sf);
    centerOnNorm(u, v, nextScale);
  }

  function renderGridAxes(sizeFactor) {
    axesLayer.replaceChildren();
    axisItems = [];
    const span = 41 / ((sizeFactor || 100) / 100);
    const step = span <= 22 ? 5 : 10;
    for (let val = step; val < span + 1; val += step) {
      const pos = (val - 1) / span;
      const gx = el('span', String(val), 'map-axis map-axis-x');
      const gy = el('span', String(val), 'map-axis map-axis-y');
      axesLayer.append(gx, gy);
      axisItems.push({ el: gx, axis: 'x', pos }, { el: gy, axis: 'y', pos });
    }
  }

  function renderMarkers() {
    aetheryteLayer.replaceChildren();
    markerItems = [];
    const markers = currentMeta?.markers || [];
    const sf = currentMeta?.sizeFactor || 100;
    const assets = siteAssets();
    const hasIcons = Boolean(assets?.icons);
    const root = siteRoot();

    for (const m of markers) {
      const { u, v } = coordToNorm(m.x, m.y, sf);
      const node = el('div', null, `map-aetheryte is-${m.kind}`);
      node.title = `${m.name} (${Number(m.x).toFixed(1)}, ${Number(m.y).toFixed(1)})`;

      if (hasIcons && m.icon > 0) {
        const icon = el('img', null, 'map-aetheryte-icon');
        icon.src = iconUrl(m.icon, root);
        icon.alt = '';
        icon.width = icon.height = m.kind === 'aetheryte' ? 24 : 20;
        icon.decoding = 'async';
        icon.onerror = () => icon.replaceWith(createCrystalSvg(m.kind === 'aetheryte'));
        node.append(icon);
      } else {
        node.append(createCrystalSvg(m.kind === 'aetheryte'));
      }
      node.append(el('span', m.name, 'map-aetheryte-label'));
      aetheryteLayer.append(node);
      markerItems.push({ el: node, u, v });
    }
    aetheryteLayer.hidden = !showAetherytes || !markers.length;
    aethBtn.hidden = !markers.length;
  }

  function renderPins() {
    pinLayer.replaceChildren();
    pinBar.replaceChildren();
    pinItems = [];
    const sf = currentMeta?.sizeFactor || 100;
    const multi = currentPins.length > 1;
    const assets = siteAssets();
    const hasIcons = Boolean(assets?.icons);
    const root = siteRoot();

    currentPins.forEach((pin, idx) => {
      const { u, v } = coordToNorm(pin.x, pin.y, sf);
      const marker = el('button', null, 'map-pin');
      marker.type = 'button';
      marker.dataset.pinIndex = String(idx);
      marker.setAttribute('aria-label', `${pin.label || '标记'} (${Number(pin.x).toFixed(1)}, ${Number(pin.y).toFixed(1)})`);
      marker.append(el('span', null, 'map-pin-pulse'));

      if (hasIcons) {
        const icon = el('img', null, 'map-flag-icon');
        icon.src = iconUrl(MAP_FLAG_ICON_ID, root);
        icon.alt = '';
        icon.width = icon.height = 28;
        icon.decoding = 'async';
        icon.onerror = () => icon.replaceWith(createFlagSvg());
        marker.append(icon);
      } else {
        marker.append(createFlagSvg());
      }

      if (multi) {
        marker.append(el('span', String(idx + 1), 'map-pin-badge'));
      }
      if (pin.label) {
        marker.append(el('span', pin.label, 'map-pin-tag'));
      }
      marker.addEventListener('click', ev => {
        ev.stopPropagation();
        focusPin(idx, Math.max(scale, 1.6));
      });
      pinLayer.append(marker);
      pinItems.push({ el: marker, u, v });

      if (multi) {
        const chip = el('button', null, 'map-pin-chip');
        chip.type = 'button';
        chip.dataset.pinIndex = String(idx);
        chip.append(
          el('span', String(idx + 1), 'map-pin-num'),
          el('span', pin.label || '点位', 'map-pin-chip-name'),
          el('span', `(${Number(pin.x).toFixed(1)}, ${Number(pin.y).toFixed(1)})`, 'map-pin-chip-coord'),
        );
        chip.addEventListener('click', () => focusPin(idx, Math.max(scale, 1.6)));
        pinBar.append(chip);
      }
    });
    pinBar.hidden = !multi;
  }

  // Pointer drag + pinch-to-zoom gestures
  const pointers = new Map();
  let dragging = false;
  let dragStart = null;
  let pinchStart = null;

  viewport.addEventListener('pointerdown', ev => {
    if (ev.target.closest('button')) return;
    viewport.setPointerCapture(ev.pointerId);
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) {
      dragging = true;
      dragStart = { x: ev.clientX, y: ev.clientY, tx, ty };
      viewport.classList.add('is-dragging');
    } else if (pointers.size === 2) {
      dragging = false;
      const [p1, p2] = [...pointers.values()];
      pinchStart = {
        dist: Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1,
        cx: (p1.x + p2.x) / 2,
        cy: (p1.y + p2.y) / 2,
        scale,
        tx,
        ty,
      };
    }
  });

  viewport.addEventListener('pointermove', ev => {
    const rect = viewport.getBoundingClientRect();
    if (rect.width && rect.height && currentMeta) {
      const u = (ev.clientX - rect.left - tx) / (rect.width * scale);
      const v = (ev.clientY - rect.top - ty) / (rect.height * scale);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
        const { x, y } = normToCoord(u, v, currentMeta.sizeFactor);
        cursorBadge.textContent = `X ${x.toFixed(1)} · Y ${y.toFixed(1)}`;
        cursorBadge.hidden = false;
      } else {
        cursorBadge.hidden = true;
      }
    }
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 2 && pinchStart) {
      const [p1, p2] = [...pointers.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const nextScale = clamp(pinchStart.scale * (dist / pinchStart.dist), 1, 4);
      const px = pinchStart.cx - rect.left;
      const py = pinchStart.cy - rect.top;
      const ratio = nextScale / pinchStart.scale;
      scale = nextScale;
      tx = px - (px - pinchStart.tx) * ratio;
      ty = py - (py - pinchStart.ty) * ratio;
      applyTransform();
    } else if (dragging && dragStart) {
      tx = dragStart.tx + (ev.clientX - dragStart.x);
      ty = dragStart.ty + (ev.clientY - dragStart.y);
      applyTransform();
    }
  });

  const endPointer = ev => {
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) {
      dragging = false;
      dragStart = null;
      viewport.classList.remove('is-dragging');
    }
  };
  viewport.addEventListener('pointerup', endPointer);
  viewport.addEventListener('pointercancel', endPointer);
  viewport.addEventListener('pointerleave', () => { cursorBadge.hidden = true; });

  viewport.addEventListener('wheel', ev => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.2 : 1 / 1.2;
    zoomAt(factor, ev.clientX, ev.clientY);
  }, { passive: false });

  viewport.addEventListener('dblclick', ev => {
    if (ev.target.closest('button')) return;
    zoomAt(scale < 2.2 ? 1.6 : 0.65, ev.clientX, ev.clientY);
  });

  zoomInBtn.addEventListener('click', () => {
    const rect = viewport.getBoundingClientRect();
    zoomAt(1.35, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  zoomOutBtn.addEventListener('click', () => {
    const rect = viewport.getBoundingClientRect();
    zoomAt(1 / 1.35, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  centerBtn.addEventListener('click', () => focusPin(activePinIndex, Math.max(scale, 1.6)));
  aethBtn.addEventListener('click', () => {
    showAetherytes = !showAetherytes;
    aethBtn.setAttribute('aria-pressed', String(showAetherytes));
    aetheryteLayer.hidden = !showAetherytes || !(currentMeta?.markers?.length);
  });

  copyBtn.addEventListener('click', () => {
    const pin = currentPins[activePinIndex];
    if (!pin) return;
    const placeName = currentMeta?.placeName || pin.place || '';
    const text = `${placeName ? `${placeName} ` : ''}(${Number(pin.x).toFixed(1)}, ${Number(pin.y).toFixed(1)})`;
    navigator.clipboard?.writeText(text).then(() => {
      copyBtn.textContent = '已复制';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copyBtn.textContent = '复制坐标'; }, 1600);
    }).catch(() => {});
  });

  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', ev => {
    if (ev.target === dialog) dialog.close();
  });

  dialogEl = dialog;
  controller = {
    async open({ mapId, pins, activeIndex = 0, fallbackPlace = '' }) {
      currentPins = pins;
      activePinIndex = clamp(activeIndex, 0, Math.max(0, pins.length - 1));
      currentMeta = { id: mapId, texId: '', placeName: fallbackPlace, subPlaceName: '', regionName: '', sizeFactor: 100, markers: [] };
      statusBadge.textContent = '加载地图数据…';
      statusBadge.hidden = false;
      imgEl.hidden = true;
      imgEl.removeAttribute('src');
      gridLayer.hidden = false;
      axesLayer.hidden = false;
      updateActivePinHeader();

      if (!dialog.open) dialog.showModal();
      renderGridAxes(100);
      renderPins();
      focusPin(activePinIndex, pins.length > 1 ? 1.3 : 1.8);

      try {
        const meta = await fetchMapMeta(mapId);
        currentMeta = meta;
        statusBadge.hidden = true;
        renderGridAxes(meta.sizeFactor);
        renderMarkers();
        renderPins();
        updateActivePinHeader();
        focusPin(activePinIndex, pins.length > 1 ? 1.3 : 1.8);

        const src = mapUrl(meta.texId, siteRoot());
        if (src) {
          imgEl.onload = () => {
            imgEl.hidden = false;
            gridLayer.hidden = true;
            axesLayer.hidden = true;
          };
          imgEl.onerror = () => {
            imgEl.hidden = true;
            gridLayer.hidden = false;
            axesLayer.hidden = false;
          };
          imgEl.src = src;
        }
      } catch {
        statusBadge.textContent = '底图数据暂不可用，已切换坐标网格视图';
      }
    },
  };
  return controller;
}

export async function openMapDialog(options) {
  if (typeof HTMLDialogElement === 'undefined') return;
  const ctrl = ensureDialog();
  await ctrl.open(options);
}
