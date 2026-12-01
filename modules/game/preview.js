// Single unified 3D preview shell backed by B+Tree VFS + viewport.loadScene.
export default class GamePreview extends HTMLElement {
  #revision = 0;
  #close;
  async connectedCallback() {
    const revision = ++this.#revision;
    const rawSpec = this.getAttribute('notist-spec');
    if (!rawSpec) return;
    let spec;
    try { spec = JSON.parse(rawSpec); } catch { return; }
    const root = new URL(document.querySelector('#item-lookup')?.dataset.assets ?? '../', document.baseURI);
    const {siteAssets} = await import(new URL('assets.js', root));
    if (revision !== this.#revision) return;
    const assets = siteAssets();
    if (!assets?.index || !assets?.blobs || (!assets?.manifest && !assets?.vfsRoot)) return;

    const heading = document.createElement('h2');
    const body = document.createElement('section');
    body.id = 'item-preview';
    const titles = {
      emote: '情感动作预览',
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
      const {mountPreview} = await import(new URL('preview-viewer.js', root));
      if (revision === this.#revision) {
        this.#close = mountPreview(body, spec, assets, root);
      }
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
