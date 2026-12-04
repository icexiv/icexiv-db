// Single unified 3D preview shell backed by B+Tree VFS + viewport.loadScene.
import {siteRoot} from '../site.js';
import {siteAssets} from '../assets.js';
import {previewChoices} from '../preview-scene-builder.js';
export default class GamePreview extends HTMLElement {
  #revision = 0;
  #close;
  async connectedCallback() {
    const revision = ++this.#revision;
    const rawSpec = this.dataset.spec;
    if (!rawSpec) return;
    let spec;
    try { spec = JSON.parse(rawSpec); } catch { return; }
    const root = siteRoot();
    const assets = siteAssets();
    if (!assets?.index || !assets?.blobs || (!assets?.manifest && !assets?.vfsRoot)) return;

    const heading = document.createElement('h2');
    const body = document.createElement('section');
    body.id = 'item-preview';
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
    };
    heading.textContent = titles[spec.kind] ?? '3D 模型预览';
    this.replaceChildren(heading, body);

    try {
      const {mountPreview} = await import('../preview-viewer.js');
      if (revision !== this.#revision) return;
      const choices = previewChoices(spec);
      const show = choice => {
        this.#close?.();
        body.replaceChildren();
        this.#close = mountPreview(body, choice.spec, assets, root, {canReport: __PREVIEW_REPORT__});
      };
      if (choices.length > 1) {
        const label = document.createElement('label');
        label.className = 'preview-choice';
        label.textContent = spec.kind === 'outfit' ? '试穿装备' : '预览动作';
        const select = document.createElement('select');
        for (const {label: name} of choices) select.add(new Option(name));
        select.onchange = () => show(choices[select.selectedIndex]);
        label.append(select);
        this.insertBefore(label, body);
      }
      show(choices[0]);
    } catch (e) {
      if (revision === this.#revision) body.textContent = `无法加载预览：${e.message}`;
    }
  }
  disconnectedCallback() {
    this.#revision++;
    this.#close?.();
    this.#close = undefined;
  }
}
