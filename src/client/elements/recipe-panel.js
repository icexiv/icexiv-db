import * as mods from '../item-list.js';
import {iconUrl} from '../assets.js';
import {siteRoot} from '../site.js';

const PAGE_SIZE = 48;

export default class GameRecipePanel extends HTMLElement {
  connectedCallback() {
    if (this._init) return;
    this._init = true;
    const more = this.querySelector('button[data-recipe-more]');
    if (!more) return;

    const {mode, id} = this.dataset;
    const grid = this.querySelector('.item-grid');
    if (!grid || !mode || !id) return;

    let shown = Number(this.dataset.shown ?? 0);
    const total = Number(this.dataset.total ?? shown);
    const assetRoot = siteRoot();
    const itemHref = itemId => new URL(`items/${itemId}.html`, assetRoot).href;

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

    more.addEventListener('click', async () => {
      if (more.disabled) return;
      more.disabled = true;
      try {
        const apiUrl = new URL(`api/items/${encodeURIComponent(id)}/recipes.json`, assetRoot);
        apiUrl.searchParams.set('mode', mode);
        apiUrl.searchParams.set('offset', String(shown));
        apiUrl.searchParams.set('limit', String(PAGE_SIZE));
        const res = await fetch(apiUrl);
        if (!res.ok) throw Error(`HTTP ${res.status}`);
        const data = await res.json();
        const entries = data.entries ?? [];
        for (const entry of entries) {
          if (mode === 'book') {
            grid.append(card(entry.product, `配方 #${entry.recipe} · 每次产量 ${entry.qty}`, true));
            continue;
          }
          const box = mods.element('div');
          box.append(card(entry.product, '', false));
          for (const {recipe, craft, qty} of entry.recipes) {
            const link = mods.element('a', `${craft} · 配方 #${recipe}`);
            link.href = `${itemHref(entry.product.id)}#recipe-${recipe}`;
            const line = mods.element('p');
            line.append(link, ` · 消耗 ×${qty}`);
            box.append(line);
          }
          grid.append(box);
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
