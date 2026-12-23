// Single unified 3D preview shell backed by B+Tree VFS + viewport.loadScene.
import {siteRoot} from '../site.js';
import {siteAssets} from '../assets.js';
import {previewChoices} from '../preview-scene-builder.js';
export default class GamePreview extends HTMLElement {
  #revision = 0;
  #close;
  #onTryOnItem;
  async connectedCallback() {
    const revision = ++this.#revision;
    const rawSpec = this.dataset.spec;
    if (!rawSpec) return;
    let spec;
    try { spec = JSON.parse(rawSpec); } catch { return; }
    const root = siteRoot();
    const assets = siteAssets();
    if (!assets?.index || !assets?.blobs || (!assets?.manifest && !assets?.vfsRoot)) return;

    const embedded = this.hasAttribute('data-embedded');
    const body = document.createElement('section');
    body.id = 'item-preview';
    if (embedded) {
      this.replaceChildren(body);
    } else {
      const heading = document.createElement('h2');
      heading.id = 'preview';
      heading.className = 'anchored-heading';
      const titles = {
        emote: '情感动作预览',
        outfit: '套装试穿',
        customize: '外观预览',
        mount: '坐骑模型',
        companion: '宠物模型',
        ornament: '时尚配饰模型',
        barding: '陆行鸟装甲',
        indoor: '室内家具模型',
        outdoor: '庭具模型',
        npc: '3D 外观预览',
      };
      const titleText = titles[spec.kind] ?? '3D 模型预览';
      heading.textContent = titleText;
      const anchor = document.createElement('a');
      anchor.href = '#preview';
      anchor.className = 'heading-anchor';
      anchor.setAttribute('aria-label', `复制「${titleText}」链接`);
      anchor.title = '复制链接';
      anchor.innerHTML = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.75 9.25a3.25 3.25 0 0 0 4.6 0l1.9-1.9a3.25 3.25 0 0 0-4.6-4.6l-1.1 1.1"/><path d="M9.25 6.75a3.25 3.25 0 0 0-4.6 0l-1.9 1.9a3.25 3.25 0 0 0 4.6 4.6l1.1-1.1"/></svg>';
      heading.append(anchor);
      this.replaceChildren(heading, body);
    }

    try {
      const {mountPreview} = await import('../preview-viewer.js');
      if (revision !== this.#revision) return;
      // Outfit items natively use the persistent multi-slot wardrobe inside
      // mountPreview instead of destroying and recreating the WebGPU worker.
      const choices = spec.kind === 'outfit' ? [{spec}] : previewChoices(spec);
      const show = choice => {
        this.#close?.();
        body.replaceChildren();
        this.#close = mountPreview(body, choice.spec, assets, root, {canReport: __PREVIEW_REPORT__});
      };
      if (choices.length > 1) {
        const label = document.createElement('label');
        label.className = 'preview-choice';
        label.textContent = '预览动作';
        const select = document.createElement('select');
        for (const {label: name} of choices) select.add(new Option(name));
        select.onchange = () => show(choices[select.selectedIndex]);
        label.append(select);
        this.insertBefore(label, body);
      }
      show(choices[0]);

      if (this.#onTryOnItem) window.removeEventListener('icexiv:try-on-item', this.#onTryOnItem);
      this.#onTryOnItem = event => {
        const detail = event?.detail;
        if (!detail?.itemId) return;
        this.#close?.tryOnItem?.(detail);
      };
      window.addEventListener('icexiv:try-on-item', this.#onTryOnItem);
    } catch (e) {
      if (revision === this.#revision) body.textContent = `无法加载预览：${e.message}`;
    }
  }
  disconnectedCallback() {
    this.#revision++;
    if (this.#onTryOnItem) {
      window.removeEventListener('icexiv:try-on-item', this.#onTryOnItem);
      this.#onTryOnItem = undefined;
    }
    this.#close?.();
    this.#close = undefined;
  }
}
