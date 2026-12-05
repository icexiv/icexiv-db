import * as mods from '../item-list.js';
import {iconUrl} from '../assets.js';
import {siteRoot} from '../site.js';

const DEFAULT_PAGE_SIZE = 48;

export default class GameRelationPanel extends HTMLElement {
  connectedCallback() {
    if (this._init) return;
    this._init = true;
    const more = this.querySelector('button[data-relation-more]');
    if (!more) return;

    const {direction, kind, id} = this.dataset;
    const list = this.querySelector('[data-relation-list]');
    if (!list || !direction || !kind || !id) return;

    let shown = Number(this.dataset.shown ?? 0);
    const total = Number(this.dataset.total ?? shown);
    const pageSize = Number(this.dataset.pageSize ?? DEFAULT_PAGE_SIZE) || DEFAULT_PAGE_SIZE;
    const assetRoot = siteRoot();
    const itemHref = itemId => new URL(`items/${itemId}.html`, assetRoot).href;
    const questHref = questId => new URL(`quests/${questId}.html`, assetRoot).href;

    const makeIcon = src => {
      const img = mods.element('img', null, 'item-icon');
      img.src = iconUrl(src, assetRoot);
      img.alt = '';
      img.width = img.height = 32;
      img.loading = 'lazy';
      img.decoding = 'async';
      return img;
    };

    const card = (product, detailText, inList) => {
      const link = mods.element('a');
      link.href = itemHref(product.id);
      link.dataset.resultId = String(product.id);
      return (inList ? mods.itemCard : mods.cardElement)({
        id: product.id,
        name: product.name,
        kind: product.kind,
        detail: detailText,
        icon: makeIcon(product.icon),
        link,
      });
    };

    const renderQuestRow = entry => {
      const li = mods.element('li', null, 'relation-row');
      li.append(
        mods.element('span', entry.sectionShort ?? '', 'relation-mark'),
        mods.element('span', `Lv.${entry.level ?? ''}`, 'relation-level'),
      );
      const main = mods.element('div', null, 'relation-main');
      const link = mods.element('a', entry.questName ?? '');
      link.href = questHref(entry.questId);
      main.append(link, mods.element('span', entry.genreName ?? '', 'relation-sub'));

      const meta = mods.element('div', null, 'relation-meta');
      meta.append(mods.element('span', entry.roleLabel ?? '', 'relation-badge'));
      if (entry.qtyLabel) meta.append(mods.element('span', entry.qtyLabel, 'relation-qty'));
      for (const tag of entry.tags ?? []) {
        meta.append(mods.element('span', tag, 'relation-tag'));
      }
      li.append(main, meta);
      return li;
    };

    const renderGenericRow = entry => {
      const li = mods.element('li', null, 'relation-row');
      const main = mods.element('div', null, 'relation-main');
      if (entry.href) {
        const link = mods.element('a', entry.title ?? '');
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

    more.addEventListener('click', async () => {
      if (more.disabled) return;
      more.disabled = true;
      try {
        const apiUrl = new URL(`api/items/${encodeURIComponent(id)}/relations.json`, assetRoot);
        apiUrl.searchParams.set('direction', direction);
        apiUrl.searchParams.set('kind', kind);
        apiUrl.searchParams.set('offset', String(shown));
        apiUrl.searchParams.set('limit', String(pageSize));
        const res = await fetch(apiUrl);
        if (!res.ok) throw Error(`HTTP ${res.status}`);
        const data = await res.json();
        const entries = data.entries ?? [];
        for (const entry of entries) {
          if (direction === 'use' && kind === 'recipe_book') {
            list.append(card(entry.product, `配方 #${entry.recipe} · 每次产量 ${entry.qty}`, true));
          } else if (direction === 'use' && kind === 'recipe') {
            const box = mods.element('div');
            box.append(card(entry.product, '', false));
            for (const {recipe, craft, qty} of entry.recipes ?? []) {
              const link = mods.element('a', `${craft} · 配方 #${recipe}`);
              link.href = `${itemHref(entry.product.id)}#recipe-${recipe}`;
              const line = mods.element('p');
              line.append(link, ` · 消耗 ×${qty}`);
              box.append(line);
            }
            list.append(box);
          } else if (kind === 'quest') {
            list.append(renderQuestRow(entry));
          } else {
            list.append(renderGenericRow(entry));
          }
        }
        shown += entries.length;
        this.dataset.shown = String(shown);
        if (shown >= (data.total ?? total) || !entries.length) {
          more.hidden = true;
        } else {
          more.textContent = `显示更多（${shown}/${data.total ?? total}）`;
        }
      } catch {
        more.textContent = '加载失败，点击重试';
      } finally {
        more.disabled = false;
      }
    });
  }
}
