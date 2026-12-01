// Unified WebGPU 3D preview viewer shell backed by persistent <icexiv-viewport>,
// unified <icexiv-controls>, and B+Tree VFS.
import {sharedVfsSource} from './vfs-source.js';
import {
  HAIR_PRESETS,
  PAINT_PRESETS,
  SHADE_GROUPS,
  availableGenders,
  buildPreviewScene,
  describeCapabilities,
} from './preview-scene-builder.js';

const PHASES = {
  prepare: '准备场景配置',
  engine: '初始化 WebGPU 引擎',
  'model-files': '下载模型资源',
  'actor-files': '下载角色资源',
  'action-files': '下载动作资源',
  'unpack-model': '装配 3D 模型',
  'unpack-actor': '装配角色模型',
  'unpack-effect': '装配特效与时间轴',
  'first-frame': '编译管线并绘制首帧',
  materials: '加载材质',
  geometry: '读取模型几何',
};

const SHELL_STYLES = `
:host {
  display: block;
  min-width: 0;
  color: var(--ink, #0a0a0a);
  font: inherit;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button, select { font: inherit; color: inherit; }
button:focus-visible, select:focus-visible {
  outline: 2px solid var(--ring, #737373);
  outline-offset: 2px;
}

.shell {
  display: flex;
  flex-direction: column;
  max-width: 72rem;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 12px;
  overflow: hidden;
  background: var(--paper, #ffffff);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .04);
}
.shell:fullscreen {
  max-width: none;
  width: 100vw;
  height: 100vh;
  border: 0;
  border-radius: 0;
}

/* Header */
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 46px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
}
.head-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

/* Segmented controls */
.seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--rail, #f5f5f5);
  border: 1px solid var(--line, #e5e5e5);
}
.seg button {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms, box-shadow 120ms;
}
.seg button:hover:not(:disabled):not([aria-pressed="true"]) {
  color: var(--ink, #0a0a0a);
}
.seg button[aria-pressed="true"] {
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .08);
}
.seg button:disabled {
  opacity: .35;
  cursor: not-allowed;
}
.seg.full {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  width: 100%;
}

/* Header icon/action buttons */
.hbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms, border-color 120ms;
}
.hbtn:hover {
  background: var(--selected, #f5f5f5);
  color: var(--ink, #0a0a0a);
}
.hbtn[aria-pressed="true"] {
  background: var(--selected, #f5f5f5);
  border-color: var(--line, #e5e5e5);
  color: var(--ink, #0a0a0a);
}
.hbtn.icon {
  width: 30px;
  padding: 0;
}
.hbtn svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Main workspace */
.body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 268px;
  min-height: 0;
  flex: 1 1 auto;
  background: #252c31;
}
.body[data-inspector="closed"] {
  grid-template-columns: minmax(0, 1fr);
}
.stage {
  position: relative;
  min-width: 0;
  min-height: clamp(19rem, 48vw, 31rem);
  background: #252c31;
  overflow: hidden;
}
.shell:fullscreen .stage {
  min-height: 0;
  height: 100%;
}
.stage icexiv-viewport {
  width: 100%;
  height: 100%;
  --viewport-height: clamp(19rem, 48vw, 31rem);
}
.shell:fullscreen .stage icexiv-viewport {
  --viewport-height: 100%;
}

/* Floating stage overlays */
.load-pill {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-width: min(24rem, calc(100% - 24px));
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(18, 22, 26, .92);
  border: 1px solid rgba(255, 255, 255, .12);
  color: rgba(255, 255, 255, .94);
  font-size: 12px;
  pointer-events: none;
  box-shadow: 0 4px 14px rgba(0, 0, 0, .28);
  contain: layout style;
}
.load-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.load-text {
  font-weight: 500;
  white-space: nowrap;
}
.load-detail {
  color: rgba(255, 255, 255, .62);
  font: 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.load-bar {
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, .14);
  overflow: hidden;
}
.load-bar-fill {
  height: 100%;
  width: 0%;
  background: #38bdf8;
  border-radius: 999px;
  transition: width 120ms ease-out;
}
.load-bar[data-indeterminate] .load-bar-fill {
  width: 38%;
  animation: slide 1.1s ease-in-out infinite;
  will-change: transform;
}
@keyframes slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(300%); }
}
.spinner {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border: 2px solid rgba(255, 255, 255, .25);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: spin .75s linear infinite;
  will-change: transform;
}
@keyframes spin { to { transform: rotate(360deg); } }

.notice {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 3;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: min(22rem, calc(100% - 24px));
  padding: 7px 10px;
  border-radius: 8px;
  background: rgba(24, 24, 27, .92);
  color: #fde68a;
  font-size: 12px;
  line-height: 1.4;
}
.notice button {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, .7);
  cursor: pointer;
  padding: 0 2px;
  font-size: 14px;
  line-height: 1;
}
.notice button:hover { color: #fff; }

.cam-hud {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(18, 22, 26, .68);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, .1);
}
.cam-hud button {
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, .75);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms;
}
.cam-hud button:hover {
  background: rgba(255, 255, 255, .12);
  color: #ffffff;
}
.cam-hud button[aria-pressed="true"] {
  background: rgba(255, 255, 255, .22);
  color: #ffffff;
}
.cam-hud .cam-reset {
  width: 26px;
  padding: 0;
  font-size: 13px;
}
.cam-divider {
  width: 1px;
  height: 14px;
  margin: 0 2px;
  background: rgba(255, 255, 255, .16);
}

.hint {
  position: absolute;
  right: 12px;
  bottom: 14px;
  z-index: 2;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(18, 22, 26, .45);
  color: rgba(255, 255, 255, .58);
  font-size: 11px;
  pointer-events: none;
  transition: opacity 300ms;
}
.hint[data-faded] { opacity: 0; }

/* Right Inspector */
.inspector {
  display: flex;
  flex-direction: column;
  gap: 0;
  border-left: 1px solid var(--line, #e5e5e5);
  background: var(--rail, #fafafa);
  overflow-y: auto;
  max-height: clamp(19rem, 48vw, 31rem);
  scrollbar-width: thin;
}
.shell:fullscreen .inspector {
  max-height: none;
}
.sec {
  padding: 12px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sec:last-child { border-bottom: 0; }
.sec-title {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
  color: var(--dim, #686868);
}
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.field-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--dim, #686868);
}
.select {
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font-size: 12.5px;
  cursor: pointer;
}
.select:hover { border-color: #c8c8c8; }

/* Dye picker */
.dye-slots {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 6px;
}
.dye-slot {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  font-size: 12px;
  cursor: pointer;
  min-width: 0;
  transition: border-color 120ms, box-shadow 120ms;
}
.dye-slot[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  box-shadow: 0 0 0 1px var(--accent, #171717);
}
.dye-dot {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  flex: 0 0 auto;
  border: 1px solid rgba(0, 0, 0, .18);
  background: repeating-linear-gradient(-45deg, #fff, #fff 3px, #e5e5e5 3px, #e5e5e5 6px);
}
.dye-slot-label {
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dye-clear {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  color: var(--dim, #686868);
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}
.dye-clear:hover { color: var(--ink, #0a0a0a); }

.shade-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}
.shade-tabs button {
  height: 22px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 11px;
  cursor: pointer;
}
.shade-tabs button:hover {
  background: var(--selected, #f0f0f0);
  color: var(--ink, #0a0a0a);
}
.shade-tabs button[aria-pressed="true"] {
  background: var(--paper, #ffffff);
  border-color: var(--line, #e5e5e5);
  color: var(--ink, #0a0a0a);
  font-weight: 600;
}

.swatch-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 5px;
}
.swatch {
  position: relative;
  aspect-ratio: 1;
  width: 100%;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, .16);
  border-radius: 6px;
  cursor: pointer;
  transition: transform 100ms, box-shadow 100ms;
}
.swatch:hover {
  transform: scale(1.08);
  z-index: 1;
}
.swatch[aria-pressed="true"] {
  box-shadow: 0 0 0 2px var(--paper, #ffffff), 0 0 0 3.5px var(--accent, #171717);
  z-index: 2;
}
.swatch.original {
  background: repeating-linear-gradient(-45deg, #fff, #fff 4px, #e2e8f0 4px, #e2e8f0 8px);
}

.preset-swatches {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pill-toggle {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-size: 12px;
  cursor: pointer;
}
.pill-toggle[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
}

/* Footer controls */
.foot {
  background: var(--paper, #ffffff);
}

@media (max-width: 720px) {
  .body {
    grid-template-columns: minmax(0, 1fr);
  }
  .inspector {
    border-left: 0;
    border-top: 1px solid var(--line, #e5e5e5);
    max-height: 18rem;
  }
  .hint { display: none; }
}
`;

let stainsPromise;
function loadStains(root) {
  if (!stainsPromise) {
    const indexAttr = document.querySelector('#item-lookup')?.dataset.index;
    const stainsUrl = indexAttr
      ? new URL('stains.json', new URL(indexAttr, document.baseURI))
      : new URL('stains.json', root);
    stainsPromise = fetch(stainsUrl).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  }
  return stainsPromise;
}

function stainDisplayName(id, info) {
  if (!id || !info) return '原色';
  const raw = String(info.name ?? '').trim();
  if (raw && !/^\d+$/.test(raw)) return raw;
  return `染料 #${id}`;
}

class IcexivPreviewShell extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: 'open'}).innerHTML = `
      <style>${SHELL_STYLES}</style>
      <section class="shell" aria-label="3D 预览视窗">
        <header class="head">
          <div class="head-left">
            <div class="seg mode-seg" role="group" aria-label="预览模式" hidden></div>
            <h3 class="title"></h3>
          </div>
          <div class="head-right">
            <button type="button" class="hbtn inspector-toggle" aria-pressed="true" hidden>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h12"/><circle cx="7" cy="6" r="1.5" fill="currentColor"/><circle cx="13" cy="10" r="1.5" fill="currentColor"/><circle cx="9" cy="14" r="1.5" fill="currentColor"/></svg>
              <span>参数</span>
            </button>
            <button type="button" class="hbtn icon fs-btn" aria-label="全屏" title="全屏">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/></svg>
            </button>
            <button type="button" class="hbtn close-btn" aria-label="关闭预览">关闭 <span aria-hidden="true">×</span></button>
          </div>
        </header>
        <div class="body" data-inspector="closed">
          <div class="stage">
            <div class="load-pill" hidden>
              <div class="load-row"><span class="spinner" aria-hidden="true"></span><span class="load-text"></span></div>
              <span class="load-detail" hidden></span>
              <div class="load-bar" data-indeterminate><div class="load-bar-fill"></div></div>
            </div>
            <div class="notice" role="status" hidden><span class="notice-text"></span><button type="button" aria-label="关闭提示">×</button></div>
            <div class="cam-hud" role="group" aria-label="镜头控制">
              <button type="button" data-preset="full" aria-pressed="true" hidden>全身</button>
              <button type="button" data-preset="upper" aria-pressed="false" hidden>半身</button>
              <button type="button" data-preset="head" aria-pressed="false" hidden>头部</button>
              <span class="cam-divider" hidden></span>
              <button type="button" class="cam-reset" aria-label="复位视角" title="复位视角 (Home)">↺</button>
            </div>
            <span class="hint">左键旋转 · 右键平移 · 滚轮缩放</span>
          </div>
          <aside class="inspector" aria-label="预览参数" hidden></aside>
        </div>
        <div class="foot"></div>
      </section>
    `;
  }
}

if (!customElements.get('icexiv-preview-shell')) {
  customElements.define('icexiv-preview-shell', IcexivPreviewShell);
}

export function mountPreview(host, spec, assets, root) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preview-launch';
  button.textContent = spec.kind === 'emote' ? '查看动作' : spec.kind === 'customize' ? '预览外观' : '查看 3D 模型';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  host.append(button, status);
  host.hidden = false;

  const sdkRev = '756b2681';
  const viewportUrl = new URL(`./model-sdk/icexiv-viewport.js?v=${sdkRev}`, import.meta.url);
  const controlsUrl = new URL(`./model-sdk/icexiv-controls.js?v=${sdkRev}`, import.meta.url);
  let session;
  let shell;

  function close() {
    if (document.fullscreenElement && shell?.shadowRoot?.contains(document.fullscreenElement)) {
      document.exitFullscreen?.().catch(() => {});
    }
    session?.abort();
    session = undefined;
    shell?.remove();
    shell = undefined;
    button.disabled = false;
    button.hidden = false;
    status.textContent = '';
  }

  async function open() {
    session = new AbortController();
    const {signal} = session;

    const failInitial = err => {
      if (signal.aborted) return;
      if (err?.name === 'NotFoundError') {
        close();
        status.textContent = ' 该物品暂无可用的 3D 资源。';
        return;
      }
      close();
      status.textContent = ` 无法加载预览：${err.message}`;
    };

    button.hidden = true;
    status.textContent = '';

    shell = document.createElement('icexiv-preview-shell');
    const sr = shell.shadowRoot;
    const shellEl = sr.querySelector('.shell');
    const titleEl = sr.querySelector('.title');
    const modeSeg = sr.querySelector('.mode-seg');
    const inspectorToggle = sr.querySelector('.inspector-toggle');
    const fsBtn = sr.querySelector('.fs-btn');
    const closeBtn = sr.querySelector('.close-btn');
    const bodyEl = sr.querySelector('.body');
    const stageEl = sr.querySelector('.stage');
    const loadPill = sr.querySelector('.load-pill');
    const loadText = sr.querySelector('.load-text');
    const loadDetail = sr.querySelector('.load-detail');
    const loadBar = sr.querySelector('.load-bar');
    const loadBarFill = sr.querySelector('.load-bar-fill');
    const noticeEl = sr.querySelector('.notice');
    const noticeText = sr.querySelector('.notice-text');
    const noticeClose = noticeEl.querySelector('button');
    const presetBtns = [...sr.querySelectorAll('.cam-hud [data-preset]')];
    const camDivider = sr.querySelector('.cam-divider');
    const camReset = sr.querySelector('.cam-reset');
    const hintEl = sr.querySelector('.hint');
    const inspectorEl = sr.querySelector('.inspector');
    const footEl = sr.querySelector('.foot');

    titleEl.textContent = document.querySelector('#item-detail h1')?.textContent || '3D 预览';
    status.before(shell);
    closeBtn.onclick = () => { close(); button.focus({preventScroll: true}); };
    closeBtn.focus({preventScroll: true});
    noticeClose.onclick = () => { noticeEl.hidden = true; };
    fsBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      else shellEl.requestFullscreen?.().catch(() => {});
    };

    let loadRaf = 0;
    let pendingLoad = null;
    const applyLoading = ({phase, done, total, detail}) => {
      if (signal.aborted) return;
      loadPill.hidden = !phase;
      if (!phase) return;
      const base = PHASES[phase] ?? phase;
      const count = total > 0 ? ` · ${done}/${total}` : done > 0 ? ` · ${done} 个文件` : '…';
      loadText.textContent = base + count;
      loadDetail.textContent = detail || '';
      loadDetail.hidden = !detail;
      if (total > 0) {
        loadBar.removeAttribute('data-indeterminate');
        const pct = Math.max(4, Math.min(100, Math.round((done / total) * 100)));
        loadBarFill.style.width = `${pct}%`;
      } else {
        loadBar.setAttribute('data-indeterminate', '');
        loadBarFill.style.width = '';
      }
    };
    const setLoading = (phase, done = 0, total = 0, detail = '') => {
      if (signal.aborted) return;
      if (!phase) {
        if (loadRaf) { cancelAnimationFrame(loadRaf); loadRaf = 0; }
        pendingLoad = null;
        applyLoading({phase: null, done: 0, total: 0, detail: ''});
        return;
      }
      const next = {phase, done, total, detail};
      const phaseChanged = pendingLoad?.phase !== phase || loadPill.hidden;
      pendingLoad = next;
      if (phaseChanged) {
        if (loadRaf) { cancelAnimationFrame(loadRaf); loadRaf = 0; }
        applyLoading(next);
        return;
      }
      if (!loadRaf) {
        loadRaf = requestAnimationFrame(() => {
          loadRaf = 0;
          if (pendingLoad) applyLoading(pendingLoad);
        });
      }
    };
    const showNotice = msg => {
      if (signal.aborted) return;
      noticeText.textContent = msg || '';
      noticeEl.hidden = !msg;
    };

    try {
      if (!navigator.gpu) throw Error('浏览器不支持 WebGPU');
      setLoading('engine');

      const tOpen0 = performance.now();
      const source = sharedVfsSource(assets);
      const [sdk] = await Promise.all([import(viewportUrl), import(controlsUrl)]);
      const tSdk = performance.now();
      console.log(`[icexiv-preview] import SDK: ${(tSdk - tOpen0).toFixed(1)}ms`);
      signal.throwIfAborted();

      const vp = document.createElement('icexiv-viewport');
      const transport = document.createElement('icexiv-controls');
      transport.target = vp;
      transport.hidden = true;
      stageEl.prepend(vp);
      footEl.append(transport);

      vp.addEventListener('pointerdown', () => { hintEl.toggleAttribute('data-faded', true); }, {once: true});
      vp.addEventListener('loadprogress', ({detail}) => setLoading(detail.phase, detail.done, detail.total, detail.detail));
      vp.addEventListener('error', ({detail}) => { setLoading(null); showNotice(detail?.message ?? String(detail)); });
      vp.addEventListener('emptied', () => setLoading(null));

      // Fetch item metadata & shared actor/stain tables in parallel
      const tMeta0 = performance.now();
      const maybeActor = ['equipment', 'weapon', 'heldProp', 'facewear', 'mount', 'customize', 'emote'].includes(spec.kind);
      const [actors, mountMeta, actionMeta, stains] = await Promise.all([
        maybeActor ? source.readJson('_actors.json', {signal}).catch(() => ({})) : Promise.resolve({}),
        spec.kind === 'mount' ? source.readJson(`_mounts/${spec.itemId}.json`, {signal}).catch(() => null) : Promise.resolve(null),
        spec.kind === 'emote' ? source.readJson(`_actions/${spec.itemId}.json`, {signal}).catch(() => null) : Promise.resolve(null),
        (spec.dyeCount > 0 && ['equipment', 'weapon'].includes(spec.kind)) ? loadStains(root) : Promise.resolve({}),
      ]);
      console.log(`[icexiv-preview] meta (${spec.kind} #${spec.itemId ?? ''}): ${(performance.now() - tMeta0).toFixed(1)}ms`);
      signal.throwIfAborted();

      if (spec.kind === 'emote' && !actionMeta) {
        throw new DOMException('动作资源尚未收录', 'NotFoundError');
      }

      const caps = describeCapabilities(spec, {actors, mountMeta, stains});
      const state = {
        mode: caps.actorOnly ? 'actor' : 'standalone',
        race: caps.availRaces.some(([id]) => id === '6') ? '6' : (caps.availRaces[0]?.[0] ?? '1'),
        gender: 1,
        subIndex: 0,
        stainIds: [0, 0],
        colorIdx: null,
        extraOn: false,
      };
      const initGenders = availableGenders(state.race, {actors, mountMeta});
      if (!initGenders.includes(state.gender)) state.gender = initGenders[0] ?? 0;

      // UI state (inspector defaults to expanded when available)
      let userCollapsedInspector = false;
      let activeDyeChannel = 0;
      const shadeBuckets = new Map();
      for (const [id, info] of Object.entries(stains)) {
        const s = Number(info.shade ?? 0);
        if (!shadeBuckets.has(s)) shadeBuckets.set(s, []);
        shadeBuckets.get(s).push({id: Number(id), info});
      }
      for (const list of shadeBuckets.values()) list.sort((a, b) => a.id - b.id);
      const availableShades = SHADE_GROUPS.filter(g => shadeBuckets.has(g.shade));
      let activeShade = availableShades[0]?.shade ?? 2;

      let activeReq;
      let hasRenderedOnce = false;
      let currentPreset = 'full';
      let lastSceneControls = null;

      function syncCameraHud() {
        const showPresets = state.mode === 'actor';
        for (const b of presetBtns) {
          b.hidden = !showPresets;
          b.setAttribute('aria-pressed', String(b.dataset.preset === currentPreset));
        }
        camDivider.hidden = !showPresets;
      }

      for (const b of presetBtns) {
        b.onclick = () => {
          currentPreset = b.dataset.preset;
          syncCameraHud();
          vp.setCameraPreset?.(currentPreset);
        };
      }
      camReset.onclick = () => {
        currentPreset = 'full';
        syncCameraHud();
        vp.resetCamera?.();
      };

      // Mode switch (Single vs Try-On / Mount)
      if (caps.hasTryOn) {
        modeSeg.hidden = false;
        modeSeg.innerHTML = `<button type="button" data-mode="standalone" aria-pressed="true">单件</button><button type="button" data-mode="actor" aria-pressed="false">${caps.tryLabel}</button>`;
        const modeBtns = [...modeSeg.querySelectorAll('button')];
        for (const b of modeBtns) {
          b.onclick = () => {
            if (b.dataset.mode === state.mode) return;
            state.mode = b.dataset.mode;
            for (const x of modeBtns) x.setAttribute('aria-pressed', String(x === b));
            syncCameraHud();
            renderInspector();
            commitScene({applyPreset: true});
          };
        }
      }

      function renderInspector() {
        inspectorEl.replaceChildren();
        let sectionCount = 0;

        // Section 1: Item parts / variants
        const variantGroups = Object.entries(lastSceneControls?.variants ?? {}).filter(([, opts]) => opts.length > 1);
        const parts = (lastSceneControls?.parts ?? []).length > 1 ? lastSceneControls.parts : [];
        if (caps.subLabels || variantGroups.length || parts.length) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          sec.innerHTML = `<h4 class="sec-title">模型形态</h4>`;

          if (caps.subLabels) {
            const field = document.createElement('div');
            field.className = 'field';
            if (caps.subLabels.length <= 3) {
              const seg = document.createElement('div');
              seg.className = 'seg full';
              seg.setAttribute('role', 'group');
              caps.subLabels.forEach((lbl, i) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.textContent = lbl;
                btn.setAttribute('aria-pressed', String(state.subIndex === i));
                btn.onclick = () => {
                  if (state.subIndex === i) return;
                  state.subIndex = i;
                  renderInspector();
                  commitScene({applyPreset: false});
                };
                seg.append(btn);
              });
              field.append(seg);
            } else {
              const sel = document.createElement('select');
              sel.className = 'select';
              sel.setAttribute('aria-label', '选择部件');
              caps.subLabels.forEach((lbl, i) => sel.add(new Option(lbl, String(i))));
              sel.value = String(state.subIndex);
              sel.onchange = () => {
                state.subIndex = Number(sel.value);
                commitScene({applyPreset: false});
              };
              field.append(sel);
            }
            sec.append(field);
          }

          if (parts.length) {
            const field = document.createElement('div');
            field.className = 'field';
            const sel = document.createElement('select');
            sel.className = 'select';
            sel.setAttribute('aria-label', '模型部件');
            for (const p of parts) sel.add(new Option(p.label, p.id));
            sel.value = lastSceneControls.selected?.part ?? parts[0].id;
            sel.onchange = () => vp.selectPart(sel.value).catch(e => showNotice(e.message));
            field.append(sel);
            sec.append(field);
          }

          if (variantGroups.length > 1) {
            for (const [entity, opts] of variantGroups) {
              const field = document.createElement('div');
              field.className = 'field';
              const sel = document.createElement('select');
              sel.className = 'select';
              sel.setAttribute('aria-label', entity);
              for (const o of opts) sel.add(new Option(o.label, o.id));
              sel.value = lastSceneControls.selected?.variants?.[entity] ?? opts[0].id;
              sel.onchange = () => vp.selectVariant(entity, sel.value).catch(e => showNotice(e.message));
              field.append(sel);
              sec.append(field);
            }
          }

          inspectorEl.append(sec);
          sectionCount++;
        }

        // Section 2: Visual Dye Swatch Picker
        if (caps.dyeChannels > 0) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          sec.innerHTML = `<h4 class="sec-title">染色</h4>`;

          const slotsEl = document.createElement('div');
          slotsEl.className = 'dye-slots';
          for (let ch = 0; ch < caps.dyeChannels; ch++) {
            const sid = state.stainIds[ch] ?? 0;
            const info = sid ? stains[String(sid)] : null;
            const slotBtn = document.createElement('button');
            slotBtn.type = 'button';
            slotBtn.className = 'dye-slot';
            slotBtn.setAttribute('aria-pressed', String(activeDyeChannel === ch));
            const dot = document.createElement('span');
            dot.className = 'dye-dot';
            if (info?.color) dot.style.background = info.color;
            const lbl = document.createElement('span');
            lbl.className = 'dye-slot-label';
            lbl.textContent = caps.dyeChannels > 1 ? `${ch + 1}: ${stainDisplayName(sid, info)}` : stainDisplayName(sid, info);
            slotBtn.append(dot, lbl);
            if (sid) {
              const clr = document.createElement('span');
              clr.className = 'dye-clear';
              clr.textContent = '×';
              clr.title = '恢复原色';
              clr.onclick = e => {
                e.stopPropagation();
                state.stainIds = [...state.stainIds];
                state.stainIds[ch] = 0;
                renderInspector();
                commitScene({applyPreset: false});
              };
              slotBtn.append(clr);
            }
            slotBtn.onclick = () => {
              activeDyeChannel = ch;
              const cur = state.stainIds[ch];
              if (cur && stains[String(cur)]) activeShade = Number(stains[String(cur)].shade ?? activeShade);
              renderInspector();
            };
            slotsEl.append(slotBtn);
          }
          sec.append(slotsEl);

          const shadeTabs = document.createElement('div');
          shadeTabs.className = 'shade-tabs';
          for (const g of availableShades) {
            const tb = document.createElement('button');
            tb.type = 'button';
            tb.textContent = g.label;
            tb.setAttribute('aria-pressed', String(activeShade === g.shade));
            tb.onclick = () => { activeShade = g.shade; renderInspector(); };
            shadeTabs.append(tb);
          }
          sec.append(shadeTabs);

          const grid = document.createElement('div');
          grid.className = 'swatch-grid';
          const currentStain = state.stainIds[activeDyeChannel] ?? 0;

          const origBtn = document.createElement('button');
          origBtn.type = 'button';
          origBtn.className = 'swatch original';
          origBtn.title = '原色';
          origBtn.setAttribute('aria-label', '原色');
          origBtn.setAttribute('aria-pressed', String(currentStain === 0));
          origBtn.onclick = () => {
            if (state.stainIds[activeDyeChannel] === 0) return;
            state.stainIds = [...state.stainIds];
            state.stainIds[activeDyeChannel] = 0;
            renderInspector();
            commitScene({applyPreset: false});
          };
          grid.append(origBtn);

          for (const {id, info} of (shadeBuckets.get(activeShade) ?? [])) {
            const sw = document.createElement('button');
            sw.type = 'button';
            sw.className = 'swatch';
            sw.style.background = info.color;
            sw.title = `${stainDisplayName(id, info)} (${info.color})`;
            sw.setAttribute('aria-label', stainDisplayName(id, info));
            sw.setAttribute('aria-pressed', String(currentStain === id));
            sw.onclick = () => {
              if (state.stainIds[activeDyeChannel] === id) return;
              state.stainIds = [...state.stainIds];
              state.stainIds[activeDyeChannel] = id;
              renderInspector();
              commitScene({applyPreset: false});
            };
            grid.append(sw);
          }
          sec.append(grid);

          inspectorEl.append(sec);
          sectionCount++;
        }

        // Section 3: Actor / Try-On / Customize
        if (state.mode === 'actor' && caps.availRaces.length) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          sec.innerHTML = `<h4 class="sec-title">${caps.customizeKind ? '角色外观' : spec.kind === 'emote' ? '演示角色' : '试穿角色'}</h4>`;

          const raceField = document.createElement('div');
          raceField.className = 'field';
          raceField.innerHTML = `<span class="field-label">种族</span>`;
          const raceSel = document.createElement('select');
          raceSel.className = 'select';
          raceSel.setAttribute('aria-label', '预览种族');
          for (const [id, label] of caps.availRaces) raceSel.add(new Option(label, id));
          raceSel.value = state.race;
          raceSel.onchange = () => {
            state.race = raceSel.value;
            const opts = availableGenders(state.race, {actors, mountMeta});
            if (!opts.includes(state.gender)) state.gender = opts[0] ?? 0;
            renderInspector();
            commitScene({applyPreset: false});
          };
          raceField.append(raceSel);
          sec.append(raceField);

          const genderField = document.createElement('div');
          genderField.className = 'field';
          genderField.innerHTML = `<span class="field-label">性别</span>`;
          const gSeg = document.createElement('div');
          gSeg.className = 'seg full';
          gSeg.setAttribute('role', 'group');
          const availG = availableGenders(state.race, {actors, mountMeta});
          for (const [val, lbl] of [[0, '男'], [1, '女']]) {
            const gb = document.createElement('button');
            gb.type = 'button';
            gb.textContent = lbl;
            gb.disabled = !availG.includes(val);
            gb.setAttribute('aria-pressed', String(state.gender === val));
            gb.onclick = () => {
              if (gb.disabled || state.gender === val) return;
              state.gender = val;
              renderInspector();
              commitScene({applyPreset: false});
            };
            gSeg.append(gb);
          }
          genderField.append(gSeg);
          sec.append(genderField);

          if (caps.customizeKind) {
            const isPaint = caps.customizeKind === 'facepaint';
            const presets = isPaint ? PAINT_PRESETS : HAIR_PRESETS;
            const colorField = document.createElement('div');
            colorField.className = 'field';
            colorField.innerHTML = `<span class="field-label">${isPaint ? '面妆颜色' : '发色'}</span>`;
            const swGrid = document.createElement('div');
            swGrid.className = 'preset-swatches';
            for (const p of presets) {
              const sb = document.createElement('button');
              sb.type = 'button';
              sb.className = 'swatch';
              sb.style.background = p.color;
              sb.title = p.label;
              sb.setAttribute('aria-label', p.label);
              const activeVal = isPaint ? (state.colorIdx ?? 0) : state.colorIdx;
              sb.setAttribute('aria-pressed', String(activeVal === p.value));
              sb.onclick = () => {
                state.colorIdx = p.value;
                renderInspector();
                commitScene({applyPreset: false});
              };
              swGrid.append(sb);
            }
            colorField.append(swGrid);
            sec.append(colorField);

            const extraRow = document.createElement('div');
            extraRow.className = 'toggle-row';
            const extraLbl = document.createElement('span');
            extraLbl.className = 'field-label';
            extraLbl.textContent = isPaint ? '左右翻转' : '挑染效果';
            const extraBtn = document.createElement('button');
            extraBtn.type = 'button';
            extraBtn.className = 'pill-toggle';
            extraBtn.textContent = state.extraOn ? '已开启' : '未开启';
            extraBtn.setAttribute('aria-pressed', String(state.extraOn));
            extraBtn.onclick = () => {
              state.extraOn = !state.extraOn;
              renderInspector();
              commitScene({applyPreset: false});
            };
            extraRow.append(extraLbl, extraBtn);
            sec.append(extraRow);
          }

          inspectorEl.append(sec);
          sectionCount++;
        }

        const hasSections = sectionCount > 0;
        const openNow = hasSections && !userCollapsedInspector;
        inspectorToggle.hidden = !hasSections;
        inspectorToggle.setAttribute('aria-pressed', String(openNow));
        inspectorEl.hidden = !openNow;
        bodyEl.dataset.inspector = openNow ? 'open' : 'closed';
      }

      inspectorToggle.onclick = () => {
        userCollapsedInspector = !userCollapsedInspector;
        renderInspector();
      };

      vp.addEventListener('scenechange', ({detail}) => {
        lastSceneControls = detail;
        setLoading(null);
        transport.hidden = !detail.timeline && !detail.playback && !detail.resident;
        renderInspector();
      });

      async function commitScene({applyPreset = false} = {}) {
        activeReq?.abort();
        activeReq = new AbortController();
        const sig = AbortSignal.any([signal, activeReq.signal]);
        showNotice('');
        setLoading('prepare');

        try {
          const tCommit0 = performance.now();
          const {scene, recommendedPreset} = await buildPreviewScene(spec, state, {
            actors, mountMeta, actionMeta, source, sdk, signal: sig,
          });
          const tBuild = performance.now();
          console.log(`[icexiv-preview] buildPreviewScene (${spec.kind}/${state.mode}): ${(tBuild - tCommit0).toFixed(1)}ms`);
          sig.throwIfAborted();
          const result = await vp.loadScene(scene, {source, signal: sig});
          sig.throwIfAborted();
          if (applyPreset && recommendedPreset) {
            currentPreset = recommendedPreset;
            syncCameraHud();
            await vp.setCameraPreset?.(recommendedPreset);
          }
          hasRenderedOnce = true;
          setLoading(null);
          console.log(`[icexiv-preview] commitScene total (${spec.kind}/${state.mode}): ${(performance.now() - tCommit0).toFixed(1)}ms`);
          if (result.warnings?.length) showNotice(result.warnings.join('；'));
        } catch (err) {
          if (sig.aborted) return;
          setLoading(null);
          if (!hasRenderedOnce) throw err;
          showNotice(err?.message ?? String(err));
        }
      }

      syncCameraHud();
      renderInspector();
      await commitScene({applyPreset: true});
    } catch (err) {
      failInitial(err);
    } finally {
      if (!signal.aborted) button.disabled = false;
    }
  }

  button.onclick = () => open();
  return close;
}
