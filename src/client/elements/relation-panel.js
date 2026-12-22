import * as mods from '../item-list.js';
import {iconUrl} from '../assets.js';
import {createQuestChip, createQuestRow} from '../quest-ui.js';
import {siteRoot} from '../site.js';

const DEFAULT_PAGE_SIZE = 10;

function buildPageWindow(current, totalPages) {
  if (totalPages <= 5) return Array.from({length: totalPages}, (_, i) => i + 1);
  const out = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) out.push('ellipsis');
  for (let p = start; p <= end; p++) out.push(p);
  if (end < totalPages - 1) out.push('ellipsis');
  out.push(totalPages);
  return out;
}

export default class GameRelationPanel extends HTMLElement {
  connectedCallback() {
    if (this._init) return;
    this._init = true;
    const pager = this.querySelector('[data-relation-pager]');
    if (!pager) return;

    const {direction, kind, id} = this.dataset;
    const list = this.querySelector('[data-relation-list]');
    if (!list || !direction || !kind || !id) return;

    const total = Number(this.dataset.total ?? 0);
    const pageSize = Number(this.dataset.pageSize ?? DEFAULT_PAGE_SIZE) || DEFAULT_PAGE_SIZE;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    let currentPage = Math.max(1, Number(this.dataset.page ?? 1));
    let loading = false;
    const pageCache = new Map([[1, [...list.children]]]);
    const assetRoot = siteRoot();
    const itemHref = itemId => new URL(`items/${itemId}.html`, assetRoot).href;
    const npcHref = npcId => new URL(`npcs/${npcId}.html`, assetRoot).href;

    const makeIcon = (src, size = 32, cls = 'item-icon') => {
      const img = mods.element('img', null, cls);
      img.src = iconUrl(src, assetRoot);
      img.alt = '';
      img.width = img.height = size;
      img.loading = 'lazy';
      img.decoding = 'async';
      return img;
    };

    const renderShopAtom = (atom, iconSize = 20, linkClass = 'shop-item-link') => {
      const span = mods.element('span', null, 'shop-atom');
      if (atom.item) {
        const link = mods.element('a', null, linkClass);
        link.href = itemHref(atom.item.id);
        link.append(makeIcon(atom.item.icon, iconSize, 'shop-item-icon'), mods.element('span', atom.item.name ?? ''));
        span.append(link);
      } else {
        span.append(mods.element('span', atom.currencyLabel ?? '货币', 'shop-currency-name'));
      }
      if (atom.hq) span.append(mods.element('span', 'HQ', 'relation-tag'));
      if (atom.qtyLabel) span.append(mods.element('span', atom.qtyLabel, 'relation-qty'));
      if (atom.collectabilityLabel) span.append(mods.element('span', atom.collectabilityLabel, 'relation-tag'));
      return span;
    };

    const renderReqTag = req => {
      if (req.questId) {
        return createQuestChip({
          questId: req.questId,
          questName: req.questName || String(req.label || '').replace(/^前置任务：/, ''),
          questIcon: req.questIcon || 'side',
          prefix: '前置任务：',
          variant: 'tag',
          assetRoot,
        });
      }
      return mods.element('span', req.label, 'relation-tag');
    };

    const makeMapCoordBtn = (npc, text, allNpcs = []) => {
      const btn = mods.element('button', null, 'map-coord-btn shop-npc-loc');
      btn.type = 'button';
      btn.setAttribute('data-map-trigger', '');
      btn.dataset.mapId = String(npc.mapId);
      btn.dataset.mapX = String(npc.mapX);
      btn.dataset.mapY = String(npc.mapY);
      btn.dataset.mapPlace = npc.place ?? '';
      btn.dataset.mapLabel = npc.name ?? '';
      if (npc.tabName && npc.tabName !== npc.name) btn.dataset.mapNote = npc.tabName;
      const sameMap = allNpcs.filter(n => n.mapId === npc.mapId && typeof n.mapX === 'number' && typeof n.mapY === 'number');
      if (sameMap.length > 1) {
        btn.dataset.mapPins = JSON.stringify(sameMap.map(n => ({
          label: n.name ?? '',
          x: n.mapX,
          y: n.mapY,
          place: n.place ?? '',
          note: n.tabName && n.tabName !== n.name ? n.tabName : '',
        })));
        btn.dataset.mapActive = String(Math.max(0, sameMap.indexOf(npc)));
      }
      btn.title = '在地图上查看位置';
      btn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14s4.5-4.2 4.5-7.75a4.5 4.5 0 1 0-9 0C3.5 9.8 8 14 8 14Z"/><circle cx="8" cy="6.25" r="1.5"/></svg>';
      btn.append(mods.element('span', text));
      return btn;
    };

    const renderNpcItem = (npc, allNpcs = []) => {
      const li = mods.element('li', null, 'shop-npc');
      const head = mods.element('div', null, 'shop-npc-head');
      if (npc.actorType === 'npc' && npc.actorId > 0) {
        const a = mods.element('a', npc.name ?? '', 'shop-npc-name shop-npc-link');
        a.href = npcHref(npc.actorId);
        head.append(a);
      } else {
        head.append(mods.element('span', npc.name ?? '', 'shop-npc-name'));
      }
      if (npc.tabName && npc.tabName !== npc.name) {
        head.append(mods.element('span', npc.tabName, 'shop-npc-tab'));
      }
      li.append(head);

      const loc = [npc.place, npc.coord].filter(Boolean).join(' ');
      if (loc || npc.unlockQuest) {
        const meta = mods.element('div', null, 'shop-npc-meta');
        if (loc) {
          if (npc.mapId && typeof npc.mapX === 'number' && typeof npc.mapY === 'number') {
            meta.append(makeMapCoordBtn(npc, loc, allNpcs));
          } else {
            meta.append(mods.element('span', loc, 'shop-npc-loc'));
          }
        }
        if (npc.unlockQuest) {
          meta.append(createQuestChip({
            questId: npc.unlockQuest.id,
            questName: npc.unlockQuest.name,
            questIcon: npc.unlockQuest.questIcon || 'side',
            prefix: '解锁：',
            variant: 'tag',
            assetRoot,
          }));
        }
        li.append(meta);
      }
      return li;
    };

    const renderShopSourceRow = entry => {
      const li = mods.element('li', null, 'shop-offer');
      const head = mods.element('div', null, 'shop-offer-head');
      const expr = mods.element('div', null, 'shop-trade-expr');
      const costBox = mods.element('div', null, 'shop-atoms');
      if (entry.free) {
        costBox.append(mods.element('span', '免费领取', 'shop-free-badge'));
      } else {
        (entry.costs ?? []).forEach((cost, idx) => {
          if (idx > 0) costBox.append(mods.element('span', '+', 'shop-plus'));
          costBox.append(renderShopAtom(cost, 20));
        });
      }
      expr.append(costBox);

      const receives = entry.receives ?? [];
      const showReceives = receives.length > 1 || receives.some(r => r.qty > 1 || String(r.qtyLabel ?? '').includes('~') || r.hq);
      if (showReceives) {
        const arrow = mods.element('span', '→', 'shop-arrow');
        arrow.setAttribute('aria-hidden', 'true');
        const recvBox = mods.element('div', null, 'shop-atoms');
        receives.forEach((rec, idx) => {
          if (idx > 0) recvBox.append(mods.element('span', '+', 'shop-plus'));
          recvBox.append(renderShopAtom(rec, 20));
        });
        expr.append(arrow, recvBox);
      }

      const meta = mods.element('div', null, 'relation-meta');
      if (kind === 'shop_exchange') meta.append(mods.element('span', entry.kindLabel ?? '', 'relation-badge'));
      for (const req of entry.requirements ?? []) meta.append(renderReqTag(req));
      head.append(expr, meta);
      li.append(head);

      const npcs = entry.npcs ?? [];
      if (npcs.length) {
        const wrap = mods.element('div', null, 'shop-npcs');
        const ul = mods.element('ul', null, 'shop-npc-list');
        for (const npc of npcs.slice(0, 3)) ul.append(renderNpcItem(npc, npcs));
        wrap.append(ul);
        if (npcs.length > 3) {
          const rest = npcs.slice(3);
          const details = mods.element('details', null, 'shop-npc-more');
          details.append(mods.element('summary', `展开其余 ${rest.length} 个出售点（共 ${npcs.length} 个）`));
          const restUl = mods.element('ul', null, 'shop-npc-list');
          for (const npc of rest) restUl.append(renderNpcItem(npc, npcs));
          details.append(restUl);
          wrap.append(details);
        }
        li.append(wrap);
      } else if (entry.shopName) {
        const wrap = mods.element('div', null, 'shop-npcs');
        wrap.append(mods.element('span', entry.shopName, 'shop-npc-name'));
        li.append(wrap);
      }
      return li;
    };

    const renderShopUseRow = entry => {
      const li = mods.element('li', null, 'relation-row shop-use-row');
      const main = mods.element('div', null, 'relation-main shop-use-main');
      if (entry.product) {
        const prod = mods.element('span', null, 'shop-atom');
        const link = mods.element('a', null, 'shop-item-link shop-item-link-lg');
        link.href = itemHref(entry.product.id);
        link.append(makeIcon(entry.product.icon, 24, 'shop-item-icon'), mods.element('span', entry.product.name ?? ''));
        prod.append(link);
        if (entry.productHq) prod.append(mods.element('span', 'HQ', 'relation-tag'));
        if (entry.productQtyLabel && entry.productQtyLabel !== '×1') {
          prod.append(mods.element('span', entry.productQtyLabel, 'relation-qty'));
        }
        main.append(prod);
      } else {
        main.append(mods.element('span', entry.kindLabel ?? 'NPC 鉴定', 'shop-lottery-title'));
      }
      for (const rec of entry.extraReceives ?? []) {
        if (!rec.item) continue;
        const extra = mods.element('span', null, 'shop-atom');
        extra.append(mods.element('span', '+', 'shop-plus'));
        const link = mods.element('a', null, 'shop-item-link');
        link.href = itemHref(rec.item.id);
        link.append(makeIcon(rec.item.icon, 20, 'shop-item-icon'), mods.element('span', rec.item.name ?? ''));
        extra.append(link);
        if (rec.qtyLabel) extra.append(mods.element('span', rec.qtyLabel, 'relation-qty'));
        main.append(extra);
      }
      const npcs = entry.npcs ?? [];
      const firstNpc = npcs[0];
      const firstLoc = firstNpc ? [firstNpc.place, firstNpc.coord].filter(Boolean).join(' ') : '';
      if (firstNpc && firstLoc && firstNpc.mapId && typeof firstNpc.mapX === 'number' && typeof firstNpc.mapY === 'number') {
        const npcWrap = mods.element('span', null, 'shop-use-npc');
        if (firstNpc.actorType === 'npc' && firstNpc.actorId > 0) {
          const a = mods.element('a', firstNpc.name ?? '', 'shop-npc-link');
          a.href = npcHref(firstNpc.actorId);
          npcWrap.append(a);
        } else {
          npcWrap.append(mods.element('span', firstNpc.name ?? ''));
        }
        npcWrap.append(
          makeMapCoordBtn(firstNpc, npcs.length === 1 ? firstLoc : (firstNpc.place || firstLoc), npcs),
        );
        if (npcs.length > 1) npcWrap.append(mods.element('span', `等 ${npcs.length} 处`));
        main.append(npcWrap);
      } else if (entry.npcSummary) {
        main.append(mods.element('span', entry.npcSummary, 'relation-sub'));
      }

      const meta = mods.element('div', null, 'relation-meta');
      const costBox = mods.element('div', null, 'shop-atoms');
      (entry.costs ?? []).forEach((cost, idx) => {
        if (idx > 0) costBox.append(mods.element('span', '+', 'shop-plus'));
        costBox.append(renderShopAtom(cost, 18));
      });
      meta.append(costBox);
      if (kind === 'shop_exchange' && entry.product) {
        meta.append(mods.element('span', entry.kindLabel ?? '', 'relation-badge'));
      }
      for (const req of entry.requirements ?? []) meta.append(renderReqTag(req));
      li.append(main, meta);
      return li;
    };

    const renderRecipeBookRow = entry => {
      const li = mods.element('li', null, 'recipe-use-row relation-row-linkable');
      const main = mods.element('div', null, 'recipe-use-main');
      const link = mods.element('a', null, 'shop-item-link relation-row-link');
      link.href = itemHref(entry.product.id);
      link.append(makeIcon(entry.product.icon, 24, 'shop-item-icon'), mods.element('span', entry.product.name ?? ''));
      main.append(link);
      if (entry.product.kind) main.append(mods.element('span', entry.product.kind, 'relation-sub'));

      const meta = mods.element('div', null, 'recipe-use-meta');
      const pill = mods.element('a', null, 'recipe-use-pill');
      pill.href = `${itemHref(entry.product.id)}#recipe-${entry.recipe}`;
      pill.append(mods.element('span', `配方 #${entry.recipe}`));
      if (entry.qty > 1) pill.append(mods.element('span', `×${entry.qty}`, 'relation-qty'));
      meta.append(pill);
      li.append(main, meta);
      return li;
    };

    const renderRecipeUseRow = entry => {
      const box = mods.element('div', null, 'recipe-use-row relation-row-linkable');
      const main = mods.element('div', null, 'recipe-use-main');
      const link = mods.element('a', null, 'shop-item-link relation-row-link');
      link.href = itemHref(entry.product.id);
      link.append(makeIcon(entry.product.icon, 24, 'shop-item-icon'), mods.element('span', entry.product.name ?? ''));
      main.append(link);
      if (entry.product.kind) main.append(mods.element('span', entry.product.kind, 'relation-sub'));

      const meta = mods.element('div', null, 'recipe-use-meta');
      for (const {recipe, craft, qty} of entry.recipes ?? []) {
        const pill = mods.element('a', null, 'recipe-use-pill');
        pill.href = `${itemHref(entry.product.id)}#recipe-${recipe}`;
        pill.title = `配方 #${recipe}`;
        pill.append(mods.element('span', craft), mods.element('span', `×${qty}`, 'relation-qty'));
        meta.append(pill);
      }
      box.append(main, meta);
      return box;
    };

    const renderQuestRow = entry => createQuestRow(entry, { assetRoot });

    const renderGenericRow = entry => {
      const li = mods.element('li', null, entry.href ? 'relation-row relation-row-linkable' : 'relation-row');
      const main = mods.element('div', null, 'relation-main');
      if (entry.href) {
        const link = mods.element('a', entry.title ?? '', 'relation-row-link');
        link.href = new URL(entry.href, assetRoot).href;
        main.append(link);
      } else {
        main.append(mods.element('span', entry.title ?? ''));
      }
      const meta = mods.element('div', null, 'relation-meta');
      if (entry.qty) meta.append(mods.element('span', `×${entry.qty}`, 'relation-qty'));
      if (entry.hq) meta.append(mods.element('span', 'HQ', 'relation-tag'));
      for (const tag of entry.tags ?? []) {
        meta.append(mods.element('span', tag, 'relation-tag'));
      }
      li.append(main, meta);
      return li;
    };

    const renderAchievementRow = entry => {
      const li = mods.element('li', null, 'relation-row achievement-row');
      const main = mods.element('div', null, 'relation-main achievement-main');
      const head = mods.element('div', null, 'achievement-head');
      head.append(mods.element('span', entry.name ?? '', 'achievement-name'));
      if (entry.categoryLabel) head.append(mods.element('span', entry.categoryLabel, 'relation-sub'));
      main.append(head);
      if (entry.description) main.append(mods.element('p', entry.description, 'achievement-desc'));

      const meta = mods.element('div', null, 'relation-meta');
      if (entry.points > 0) meta.append(mods.element('span', `${entry.points} 成就点`, 'relation-badge'));
      if (entry.titleName) meta.append(mods.element('span', `称号：${entry.titleName}`, 'relation-tag'));
      li.append(main, meta);
      return li;
    };

    const renderTripleTriadRow = entry => {
      const hasPrimaryLink = Boolean(entry.item || entry.npc || entry.href);
      const li = mods.element('li', null, hasPrimaryLink ? 'relation-row tt-source-row relation-row-linkable' : 'relation-row tt-source-row');
      const main = mods.element('div', null, 'relation-main tt-source-main');
      if (entry.item) {
        main.append(renderShopAtom({item: entry.item, qtyLabel: ''}, 20, 'shop-item-link relation-row-link'));
      } else if (entry.npc) {
        const wrap = mods.element('span', null, 'tt-npc-wrap');
        const link = mods.element('a', entry.npc.name ?? '', 'shop-npc-link relation-row-link');
        link.href = npcHref(entry.npc.id);
        wrap.append(link);
        const loc = [entry.npc.place, entry.npc.coord].filter(Boolean).join(' ');
        if (loc) {
          if (entry.npc.mapId && typeof entry.npc.mapX === 'number' && typeof entry.npc.mapY === 'number') {
            wrap.append(makeMapCoordBtn(entry.npc, loc));
          } else {
            wrap.append(mods.element('span', loc, 'shop-npc-loc'));
          }
        }
        main.append(wrap);
      } else if (entry.href) {
        const link = mods.element('a', entry.title ?? '', 'relation-row-link');
        link.href = new URL(entry.href, assetRoot).href;
        main.append(link);
      } else {
        main.append(mods.element('span', entry.title ?? '', 'tt-source-title'));
      }
      if (entry.sub) main.append(mods.element('span', entry.sub, 'relation-sub'));

      const meta = mods.element('div', null, 'relation-meta');
      meta.append(mods.element('span', entry.roleLabel ?? '', 'relation-badge'));
      for (const tag of entry.tags ?? []) {
        meta.append(mods.element('span', tag, 'relation-tag'));
      }
      if (entry.unlockQuest) {
        meta.append(createQuestChip({
          questId: entry.unlockQuest.id,
          questName: entry.unlockQuest.name,
          questIcon: entry.unlockQuest.questIcon || 'side',
          prefix: '解锁：',
          variant: 'tag',
          assetRoot,
        }));
      }
      li.append(main, meta);
      return li;
    };

    const renderMirageSourceRow = entry => {
      const li = mods.element('li', null, 'recipe-mat-item');
      const link = mods.element('a', null, 'recipe-mat-link');
      link.href = itemHref(entry.item.id);
      link.append(makeIcon(entry.item.icon, 24, 'shop-item-icon'), mods.element('span', entry.item.name ?? '', 'recipe-mat-name'));
      if (entry.item.kind) link.append(mods.element('span', entry.item.kind, 'relation-sub'));
      li.append(link);
      return li;
    };

    const renderMirageUseRow = entry => {
      const li = mods.element('li', null, 'relation-row relation-row-linkable');
      const main = mods.element('div', null, 'relation-main');
      main.append(renderShopAtom({item: entry.outfit, qtyLabel: ''}, 24, 'shop-item-link shop-item-link-lg relation-row-link'));
      const meta = mods.element('div', null, 'relation-meta');
      meta.append(mods.element('span', '幻化柜打包', 'relation-badge'));
      if (entry.partCount > 0) meta.append(mods.element('span', `共 ${entry.partCount} 件部件`, 'relation-tag'));
      li.append(main, meta);
      return li;
    };

    const makeGenericMapBtn = ({mapId, x, y, text, place, label, note, pins, activeIndex, cls = 'gather-coord'}) => {
      const btn = mods.element('button', null, `map-coord-btn ${cls}`);
      btn.type = 'button';
      btn.setAttribute('data-map-trigger', '');
      btn.dataset.mapId = String(mapId);
      btn.dataset.mapX = String(x);
      btn.dataset.mapY = String(y);
      btn.dataset.mapPlace = place ?? '';
      btn.dataset.mapLabel = label ?? '';
      if (note) btn.dataset.mapNote = note;
      if (Array.isArray(pins) && pins.length > 1) {
        btn.dataset.mapPins = JSON.stringify(pins);
        btn.dataset.mapActive = String(activeIndex ?? 0);
      }
      btn.title = '在地图上查看位置';
      btn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14s4.5-4.2 4.5-7.75a4.5 4.5 0 1 0-9 0C3.5 9.8 8 14 8 14Z"/><circle cx="8" cy="6.25" r="1.5"/></svg>';
      btn.append(mods.element('span', text));
      return btn;
    };

    const renderGatheringRow = entry => {
      const li = mods.element('li', null, 'relation-row gather-row');
      if (entry.levelLabel) li.append(mods.element('span', entry.levelLabel, 'relation-level'));
      const main = mods.element('div', null, 'relation-main gather-main');
      main.append(mods.element('span', entry.zoneName ?? '', 'gather-zone'));
      const nodes = entry.nodes ?? [];
      if (nodes.length) {
        const nodesWrap = mods.element('span', null, 'gather-nodes');
        for (const node of nodes) {
          const text = node.place && node.place !== entry.zoneName
            ? [node.place, node.coord].filter(Boolean).join(' ')
            : (node.coord || node.place);
          if (!text) continue;
          if (node.mapId && typeof node.mapX === 'number' && typeof node.mapY === 'number') {
            const sameMap = nodes.filter(n => n.mapId === node.mapId && typeof n.mapX === 'number' && typeof n.mapY === 'number');
            const pins = sameMap.length > 1
              ? sameMap.map(n => ({
                  label: n.place || entry.typeLabel || '',
                  x: n.mapX,
                  y: n.mapY,
                  place: n.place || entry.zoneName || '',
                  note: n.level > 0 ? `${entry.typeLabel} · Lv.${n.level}` : (entry.typeLabel || ''),
                }))
              : undefined;
            nodesWrap.append(makeGenericMapBtn({
              mapId: node.mapId,
              x: node.mapX,
              y: node.mapY,
              text,
              place: node.place || entry.zoneName,
              label: `${entry.zoneName} · ${entry.typeLabel}`,
              note: entry.timedLabel || entry.levelLabel || '',
              pins,
              activeIndex: Math.max(0, sameMap.indexOf(node)),
            }));
          } else {
            nodesWrap.append(mods.element('span', text, 'shop-npc-loc'));
          }
        }
        main.append(nodesWrap);
      }

      const meta = mods.element('div', null, 'relation-meta');
      meta.append(mods.element('span', entry.typeLabel ?? '', 'relation-badge'));
      if (entry.timedLabel) {
        const cls = entry.timedKind === 'ephemeral' ? 'relation-badge relation-timed is-ephemeral' : 'relation-badge relation-timed';
        meta.append(mods.element('span', entry.timedLabel, cls));
      }
      if (entry.hidden) meta.append(mods.element('span', '隐藏', 'relation-tag'));
      if (entry.perceptionReq) meta.append(mods.element('span', `需鉴别力 ${entry.perceptionReq}`, 'relation-tag'));
      if (entry.folklore) {
        const wrap = mods.element('span', null, 'gather-folklore');
        wrap.append(mods.element('span', '传承录', 'relation-sub'), renderShopAtom({item: entry.folklore, qtyLabel: ''}, 16));
        meta.append(wrap);
      }
      if (entry.reqQuest) {
        meta.append(createQuestChip({
          questId: entry.reqQuest.id,
          questName: entry.reqQuest.name,
          questIcon: entry.reqQuest.questIcon || 'side',
          prefix: '前置任务：',
          variant: 'tag',
          assetRoot,
        }));
      }
      li.append(main, meta);
      return li;
    };

    const renderFishingRow = (entry, allEntries = []) => {
      const li = mods.element('li', null, 'relation-row fish-row');
      if (entry.levelLabel) li.append(mods.element('span', entry.levelLabel, 'relation-level'));
      const main = mods.element('div', null, 'relation-main fish-main');
      main.append(mods.element('span', entry.spotName ?? '', 'fish-spot-name'));
      if (entry.zoneName) main.append(mods.element('span', entry.zoneName, 'relation-sub'));
      if (entry.coord) {
        if (entry.mapId && typeof entry.mapX === 'number' && typeof entry.mapY === 'number') {
          const sameMap = allEntries.filter(s => s.mapId === entry.mapId && typeof s.mapX === 'number' && typeof s.mapY === 'number');
          const pins = sameMap.length > 1
            ? sameMap.map(s => ({
                label: s.spotName ?? '',
                x: s.mapX,
                y: s.mapY,
                place: s.zoneName || s.spotName || '',
                note: [s.kindLabel, s.levelLabel].filter(Boolean).join(' · '),
              }))
            : undefined;
          main.append(makeGenericMapBtn({
            mapId: entry.mapId,
            x: entry.mapX,
            y: entry.mapY,
            text: entry.coord,
            place: entry.zoneName || entry.spotName,
            label: entry.spotName,
            note: [entry.kindLabel, entry.levelLabel].filter(Boolean).join(' · '),
            pins,
            activeIndex: Math.max(0, sameMap.indexOf(entry)),
          }));
        } else {
          main.append(mods.element('span', entry.coord, 'shop-npc-loc'));
        }
      }

      const meta = mods.element('div', null, 'relation-meta');
      meta.append(mods.element('span', entry.kindLabel ?? '', 'relation-badge'));
      if (entry.categoryLabel) meta.append(mods.element('span', entry.categoryLabel, 'relation-tag'));
      if (entry.isShadow) meta.append(mods.element('span', '鱼影', 'relation-tag'));
      if (entry.oceanStars) meta.append(mods.element('span', '★'.repeat(entry.oceanStars), 'relation-tag'));
      if (entry.timeRestr) meta.append(mods.element('span', '限时', 'relation-badge relation-timed'));
      if (entry.weatherRestr === 1) meta.append(mods.element('span', '天气限制', 'relation-badge relation-weather'));
      if (entry.weatherRestr === 2) meta.append(mods.element('span', '天气/时段限制', 'relation-badge relation-weather'));
      if (entry.hidden) meta.append(mods.element('span', '隐藏', 'relation-tag'));
      if (entry.folklore) {
        const wrap = mods.element('span', null, 'gather-folklore');
        wrap.append(mods.element('span', '传承录', 'relation-sub'), renderShopAtom({item: entry.folklore, qtyLabel: ''}, 16));
        meta.append(wrap);
      }
      li.append(main, meta);
      return li;
    };

    const renderRetainerRow = entry => {
      const li = mods.element('li', null, 'retainer-row');
      const head = mods.element('div', null, 'retainer-head');
      const title = mods.element('div', null, 'retainer-title');
      title.append(
        mods.element('span', `Lv.${entry.level}`, 'relation-level'),
        mods.element('span', entry.jobLabel ?? '', 'retainer-job'),
      );
      const meta = mods.element('div', null, 'relation-meta');
      if (entry.ventureCost > 0) meta.append(mods.element('span', `探险币 ×${entry.ventureCost}`, 'relation-badge'));
      if (entry.durationLabel) meta.append(mods.element('span', entry.durationLabel, 'relation-tag'));
      if (entry.reqLabel) meta.append(mods.element('span', entry.reqLabel, 'relation-tag'));
      head.append(title, meta);

      const wrap = mods.element('div', null, 'retainer-tiers-wrap');
      wrap.append(mods.element('span', entry.statLabel ? `产出（按${entry.statLabel}）` : '产出分档', 'retainer-tiers-label'));
      const ol = mods.element('ol', null, 'retainer-tiers');
      for (const tier of entry.tiers ?? []) {
        const item = mods.element('li', null, 'retainer-tier');
        item.append(
          mods.element('span', tier.threshold ?? '', 'retainer-tier-cond'),
          mods.element('strong', `×${tier.qty}`, 'retainer-tier-qty'),
        );
        ol.append(item);
      }
      wrap.append(ol);
      li.append(head, wrap);
      return li;
    };

    const renderCompanyCraftUseRow = entry => {
      const box = mods.element('div', null, 'recipe-use-row relation-row-linkable');
      const main = mods.element('div', null, 'recipe-use-main');
      const link = mods.element('a', null, 'shop-item-link relation-row-link');
      link.href = itemHref(entry.product.id);
      link.append(makeIcon(entry.product.icon, 24, 'shop-item-icon'), mods.element('span', entry.product.name ?? ''));
      main.append(link);
      if (entry.craftType) main.append(mods.element('span', entry.craftType, 'relation-sub'));

      const meta = mods.element('div', null, 'recipe-use-meta');
      const pill = mods.element('span', null, 'recipe-use-pill');
      const label = entry.role === 'draft'
        ? (entry.draftName ? `设计图 · ${entry.draftName}` : '设计图解锁')
        : '部队合建';
      pill.append(mods.element('span', label), mods.element('span', `×${entry.qty}`, 'relation-qty'));
      meta.append(pill);
      box.append(main, meta);
      return box;
    };

    const renderLeveRow = entry => {
      const li = mods.element('li', null, 'relation-row leve-row');
      li.append(mods.element('span', `Lv.${entry.level}`, 'relation-level'));
      const main = mods.element('div', null, 'relation-main');
      main.append(mods.element('span', entry.name ?? '', 'leve-name'));
      if (entry.placeLabel) main.append(mods.element('span', entry.placeLabel, 'relation-sub'));

      const meta = mods.element('div', null, 'relation-meta');
      const typeLabel = entry.typeName && entry.typeName !== entry.categoryLabel
        ? `${entry.categoryLabel} · ${entry.typeName}`
        : (entry.categoryLabel ?? '理符');
      meta.append(mods.element('span', typeLabel, 'relation-badge'));
      if (entry.qty > 0) meta.append(mods.element('span', `×${entry.qty}`, 'relation-qty'));
      if (entry.hq) meta.append(mods.element('span', 'HQ', 'relation-tag'));
      if (entry.probLabel) meta.append(mods.element('span', `概率 ${entry.probLabel}`, 'relation-tag'));
      if (entry.repeats > 0) meta.append(mods.element('span', `可连交 ${entry.repeats + 1} 次`, 'relation-tag'));
      if (entry.allowanceCost > 1) meta.append(mods.element('span', `受理限额 ×${entry.allowanceCost}`, 'relation-tag'));
      li.append(main, meta);
      return li;
    };

    const renderEntry = (entry, allEntries = []) => {
      if (direction === 'use' && kind === 'recipe_book') return renderRecipeBookRow(entry);
      if (direction === 'use' && kind === 'recipe') return renderRecipeUseRow(entry);
      if (kind === 'shop_gil' || kind === 'shop_exchange') {
        return direction === 'source' ? renderShopSourceRow(entry) : renderShopUseRow(entry);
      }
      if (kind === 'quest') return renderQuestRow(entry);
      if (direction === 'source' && kind === 'achievement') return renderAchievementRow(entry);
      if (direction === 'source' && kind === 'triple_triad') return renderTripleTriadRow(entry);
      if (kind === 'mirage_outfit') {
        return direction === 'source' ? renderMirageSourceRow(entry) : renderMirageUseRow(entry);
      }
      if (direction === 'source' && kind === 'gathering') return renderGatheringRow(entry);
      if (direction === 'source' && kind === 'fishing') return renderFishingRow(entry, allEntries);
      if (direction === 'source' && kind === 'retainer') return renderRetainerRow(entry);
      if (direction === 'use' && kind === 'company_craft') return renderCompanyCraftUseRow(entry);
      if (kind === 'leve') return renderLeveRow(entry);
      return renderGenericRow(entry);
    };

    const statusEl = pager.querySelector('[data-page-status]');
    const prevBtn = pager.querySelector('[data-page-prev]');
    const nextBtn = pager.querySelector('[data-page-next]');
    const numsWrap = pager.querySelector('[data-page-nums]');

    const updatePagerUi = (page, totalCount) => {
      const pages = Math.max(1, Math.ceil(totalCount / pageSize));
      this.dataset.page = String(page);
      if (statusEl) statusEl.textContent = `第 ${page} / ${pages} 页 · 共 ${totalCount.toLocaleString('zh-CN')} 项`;
      if (prevBtn) prevBtn.disabled = loading || page <= 1;
      if (nextBtn) nextBtn.disabled = loading || page >= pages;
      if (numsWrap) {
        numsWrap.replaceChildren(...buildPageWindow(page, pages).map(item => {
          if (item === 'ellipsis') {
            const span = mods.element('span', '…', 'relation-page-ellipsis');
            span.setAttribute('aria-hidden', 'true');
            return span;
          }
          const btn = mods.element('button', String(item), 'relation-page-num');
          btn.type = 'button';
          btn.dataset.page = String(item);
          if (item === page) btn.setAttribute('aria-current', 'page');
          if (loading) btn.disabled = true;
          return btn;
        }));
      }
    };

    const goToPage = async targetPage => {
      const next = Math.max(1, Math.min(totalPages, targetPage));
      if (loading || next === currentPage) return;

      if (pageCache.has(next)) {
        currentPage = next;
        list.replaceChildren(...pageCache.get(next));
        updatePagerUi(currentPage, total);
        return;
      }

      loading = true;
      list.classList.add('is-loading');
      updatePagerUi(currentPage, total);
      try {
        const apiUrl = new URL(`api/items/${encodeURIComponent(id)}/relations.json`, assetRoot);
        apiUrl.searchParams.set('direction', direction);
        apiUrl.searchParams.set('kind', kind);
        apiUrl.searchParams.set('offset', String((next - 1) * pageSize));
        apiUrl.searchParams.set('limit', String(pageSize));
        const res = await fetch(apiUrl);
        if (!res.ok) throw Error(`HTTP ${res.status}`);
        const data = await res.json();
        const entries = data.entries ?? [];
        const nodes = entries.map(entry => renderEntry(entry, entries));
        pageCache.set(next, nodes);
        currentPage = next;
        list.replaceChildren(...nodes);
        loading = false;
        list.classList.remove('is-loading');
        updatePagerUi(currentPage, data.total ?? total);
      } catch {
        loading = false;
        list.classList.remove('is-loading');
        updatePagerUi(currentPage, total);
        if (statusEl) statusEl.textContent = '加载失败，请重试';
      }
    };

    pager.addEventListener('click', ev => {
      const btn = ev.target instanceof Element ? ev.target.closest('button') : null;
      if (!btn || btn.disabled) return;
      if (btn.hasAttribute('data-page-prev')) {
        goToPage(currentPage - 1);
      } else if (btn.hasAttribute('data-page-next')) {
        goToPage(currentPage + 1);
      } else if (btn.dataset.page) {
        goToPage(Number(btn.dataset.page));
      }
    });
  }
}
