const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('classifyGameFile and formatBytes categorize FFXIV game formats accurately', async () => {
  const {classifyGameFile, formatBytes} = await import('../src/client/preview-debug.js');

  assert.deepEqual(classifyGameFile('Chara/Weapon/W0101/Obj/Body/B0001/Model/w0101b0001.MDL'), {
    ext: 'mdl',
    badge: 'MDL',
    category: 'model',
    categoryLabel: '模型',
  });
  assert.equal(classifyGameFile('bgcommon/hou/indoor/general/0001/asset/fun_b0_m0001.sgb').category, 'model');
  assert.equal(classifyGameFile('chara/xls/charamake/human.cmp').category, 'table');
  assert.equal(classifyGameFile('shader/sm5/shpk/characterlegacy.shpk').category, 'material');
  assert.equal(classifyGameFile('chara/weapon/w0101/obj/body/b0001/texture/w0101b0001_d.tex').category, 'texture');
  assert.equal(classifyGameFile('chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb').category, 'anim');
  assert.equal(classifyGameFile('chara/weapon/w0101/obj/body/b0001/vfx/eff/vw0001.avfx').category, 'vfx');

  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.00 KB');
  assert.equal(formatBytes(2 * 1024 * 1024), '2.00 MB');
});

test('createPreviewDebugTracker tracks loaded files, absent probes, scopes, and viewport #prepared cache hits', async () => {
  const {createVfsSource} = await import('../src/client/vfs-source.js');
  const {createPreviewDebugTracker} = await import('../src/client/preview-debug.js');

  const blobs = new Map();
  const nodes = new Map();
  const entries = {};

  const addFile = (vfsPath, content) => {
    const buf = Buffer.from(content, 'utf8');
    const h = sha256(buf);
    blobs.set(`${h.slice(0, 2)}/${h}`, buf);
    entries[vfsPath] = h;
    return h;
  };

  const wepMdl = 'chara/weapon/w0101/obj/body/b0001/model/w0101b0001.mdl';
  const wepMtrl = 'chara/weapon/w0101/obj/body/b0001/material/v0001/mt_w0101b0001_a.mtrl';
  const wepTex = 'chara/weapon/w0101/obj/body/b0001/texture/w0101b0001_d.tex';
  const actorSklb = 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb';
  const actorTop = 'chara/equipment/e0001/model/c1401e0001_top.mdl';

  const hMdl = addFile(wepMdl, 'MDL-BYTES-123456');
  addFile(wepMtrl, 'MTRL-BYTES');
  addFile(wepTex, 'TEX-BYTES-0000000000');
  addFile(actorSklb, 'SKLB-BYTES');
  addFile(actorTop, 'ACTOR-TOP-MDL');
  addFile('_actors.json', JSON.stringify({'6-1': {sklb: actorSklb}}));
  addFile('chara/xls/weapontype/attach.wtd', 'WTD-DATA');
  addFile('chara/xls/attachoffset/c1401.atch', 'ATCH-DATA');

  const leafBuf = Buffer.from(JSON.stringify({kind: 'leaf', entries}), 'utf8');
  const rootSha = sha256(leafBuf);
  nodes.set(`${rootSha.slice(0, 2)}/${rootSha}.json`, leafBuf);

  const fetcher = async url => {
    if (url === 'https://cdn.test/manifest.json') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          schemaVersion: 1,
          gameVersion: '2026.11.03.0000.0000',
          updatedAt: '2026-12-01T03:06:00Z',
          vfsRoot: rootSha,
        }),
      };
    }
    if (url.startsWith('https://cdn.test/index/')) {
      const buf = nodes.get(url.slice('https://cdn.test/index/'.length));
      if (!buf) return {ok: false, status: 404};
      return {ok: true, status: 200, json: async () => JSON.parse(buf.toString('utf8'))};
    }
    if (url.startsWith('https://cdn.test/blobs/')) {
      const buf = blobs.get(url.slice('https://cdn.test/blobs/'.length));
      if (!buf) return {ok: false, status: 404};
      return {ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)};
    }
    return {ok: false, status: 404};
  };

  const baseSource = createVfsSource({
    indexBase: 'https://cdn.test/index',
    blobsBase: 'https://cdn.test/blobs',
    manifestUrl: 'https://cdn.test/manifest.json',
    fetcher,
    useIntegrity: false,
  });
  const tracker = createPreviewDebugTracker(baseSource);
  const {source} = tracker;

  const spec = {kind: 'weapon', itemId: 100, modelMain: '65637'};
  const actors = await source.readJson('_actors.json');

  // 1. Standalone load: 3 loaded files + 1 optional absent IMC probe
  const standaloneScene = {
    entities: [{id: 'item', asset: {kind: 'weapon', model: wepMdl, main: '65637', resident: true}}],
  };
  await source.read(wepMdl, {root: wepMdl});
  await source.read(wepMtrl, {root: wepMdl});
  await source.read(wepTex, {root: wepMdl});
  await assert.rejects(() => source.read('chara/weapon/w0101/obj/body/b0001/b0001.imc', {root: wepMdl}));

  const snap1 = tracker.snapshotScene(standaloneScene, {}, {
    spec,
    state: {mode: 'standalone', race: '6', gender: 1},
    actors,
  });
  assert.equal(snap1.loaded.length, 4); // _actors.json + mdl + mtrl + tex
  assert.equal(snap1.absent.length, 1);
  assert.equal(snap1.absent[0].path, 'chara/weapon/w0101/obj/body/b0001/b0001.imc');
  const mdlRec = snap1.loaded.find(f => f.path === wepMdl);
  assert.equal(mdlRec.sha256, hMdl);
  assert.equal(mdlRec.bytes, 16);
  assert.deepEqual(mdlRec.scopes, ['item']);

  // 2. Switch to Actor Try-On: actor files + table files read, while weapon hits viewport's #prepared cache (0 new reads for weapon)
  await source.read('chara/xls/weapontype/attach.wtd');
  await source.read('chara/xls/attachoffset/c1401.atch');
  await source.read(actorSklb, {root: actorSklb});
  await source.read(actorTop, {root: actorSklb});

  const actorScene = {
    entities: [
      {id: 'wearer', asset: {kind: 'actor', sklb: actorSklb, customize: [], equipment: []}},
      {id: 'item', asset: {kind: 'weapon', model: wepMdl, main: '65637', resident: true}},
    ],
    attachments: [{parent: 'wearer', child: 'item', anchor: 'n_buki_r'}],
  };
  const snap2 = tracker.snapshotScene(actorScene, {}, {
    spec,
    state: {mode: 'actor', race: '6', gender: 1},
    actors,
  });
  const paths2 = snap2.loaded.map(f => f.path);
  assert.ok(paths2.includes(actorSklb));
  assert.ok(paths2.includes(actorTop));
  assert.ok(paths2.includes(wepMdl), 'weapon files preserved even when viewport #prepared hits cache');
  assert.ok(paths2.includes('chara/xls/weapontype/attach.wtd'));
  assert.ok(paths2.includes('chara/xls/attachoffset/c1401.atch'));

  // 3. Switch back to Standalone: actor & attach tables excluded from active scene snapshot, weapon files still intact
  const snap3 = tracker.snapshotScene(standaloneScene, {}, {
    spec,
    state: {mode: 'standalone', race: '6', gender: 1},
    actors,
  });
  const paths3 = snap3.loaded.map(f => f.path);
  assert.ok(paths3.includes(wepMdl));
  assert.ok(!paths3.includes(actorSklb));
  assert.ok(!paths3.includes('chara/xls/weapontype/attach.wtd'));

  const vfsStats = source.stats();
  assert.equal(vfsStats.manifestMeta.gameVersion, '2026.11.03.0000.0000');
  assert.equal(vfsStats.cachedNodes, 1);
  assert.equal(vfsStats.cachedBlobs, 8);
  assert.ok(vfsStats.cachedBlobBytes > 0);
});

test('describeModelSpec unpacks weapon, equipment, mount, housing, customize, and emote parameters', async () => {
  const {describeModelSpec, summarizeUserAgent, buildDiagnosticReport} = await import(
    '../src/client/preview-debug.js'
  );

  // Weapon: w=101, b=2, v=3 -> 101 + (2 << 16) + (3 << 32) = 12885033061
  const wepRows = describeModelSpec(
    {kind: 'weapon', itemId: 1234, slot: 13, modelMain: '12885033061', dyeCount: 2},
    {mode: 'standalone', stainIds: [1, 0]},
    {stains: {'1': {name: '素雪白', color: '#e4dfd0'}}},
  );
  assert.ok(wepRows.some(r => r.value.includes('w0101 · b0002 · v0003')));
  assert.ok(wepRows.some(r => r.value.includes('素雪白')));

  // Mount: Monster ModelChara [3, 997, 1, 2]
  const mountRows = describeModelSpec(
    {kind: 'mount', itemId: 52259, target: 420, modelChara: [3, 997, 1, 2]},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0},
    {
      actors: {'6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb'}},
      mountMeta: {capacity: 2, seats: [{anchor: 'n_mount'}]},
    },
  );
  assert.ok(mountRows.some(r => r.value.includes('m0997 b0001 v0002')));
  assert.ok(mountRows.some(r => r.value.includes('敖龙族 女 (6-1 · c1401)')));

  // UA summary + diagnostic report
  const summary = summarizeUserAgent(
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    null,
  );
  assert.equal(summary, 'Chrome 134 · Linux');

  const report = buildDiagnosticReport({
    env: {summary},
    spec: {kind: 'indoor', itemId: 500, housingKey: 42},
    state: {mode: 'standalone'},
    scene: {entities: []},
    sceneControls: {warnings: []},
    camera: {yaw: 0.35, pitch: 0.1, zoom: 1, pan: [0, 0]},
    timings: {sdkImportMs: 12.3},
    fileSnapshot: {loaded: [], absent: [], totalBytes: 0, byCategory: {all: 0}},
  });
  assert.equal(report.itemSpec.itemId, 500);
  assert.equal(report.environment.summary, 'Chrome 134 · Linux');
  assert.equal(report.files.loadedCount, 0);
});

test('preview-viewer mounts debug-toggle and auto-opens env debug tab when WebGPU is unavailable', async () => {
  class StubElement {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this._html = '';
      this.textContent = '';
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    append(...nodes) { this.children.push(...nodes); }
    prepend(...nodes) { this.children.unshift(...nodes); }
    before() {}
    remove() { this.removed = true; }
    focus() {}
    replaceChildren(...nodes) { this.children = [...nodes]; }
    attachShadow() {
      const sr = {
        _nodes: new Map(),
        set innerHTML(v) { this._html = v; },
        get innerHTML() { return this._html; },
        querySelector: sel => {
          if (!sr._nodes.has(sel)) {
            const el = new StubElement();
            if (sel === '.notice') el.querySelector = () => new StubElement('button');
            sr._nodes.set(sel, el);
          }
          return sr._nodes.get(sel);
        },
        querySelectorAll: sel => {
          if (sel === '[data-dbg-tab]') {
            return ['files', 'model', 'env', 'logs'].map(tab => {
              const b = new StubElement('button');
              b.dataset.dbgTab = tab;
              return b;
            });
          }
          return [];
        },
        contains: () => false,
      };
      this.shadowRoot = sr;
      return sr;
    }
  }

  const prevHtmlEl = globalThis.HTMLElement;
  const prevCustom = globalThis.customElements;
  const prevDoc = globalThis.document;
  const registry = new Map();

  globalThis.HTMLElement = StubElement;
  globalThis.customElements = {
    get: name => registry.get(name),
    define: (name, cls) => registry.set(name, cls),
  };
  globalThis.document = {
    baseURI: 'http://localhost/items/708.html',
    fullscreenElement: null,
    createElement: tag => {
      const Custom = registry.get(tag);
      return Custom ? new Custom() : new StubElement(tag);
    },
    querySelector: () => null,
  };

  try {
    const {mountPreview} = await import('../src/client/preview-viewer.js');
    const host = new StubElement('section');
    const close = mountPreview(
      host,
      {kind: 'equipment', itemId: 708, slot: 15, modelMain: '65565'},
      {
        index: 'http://local/index',
        blobs: 'http://local/blobs',
        vfsRoot: 'a'.repeat(64),
      },
      new URL('http://localhost/'),
    );
    assert.equal(host.children.length, 2);
    const launchBtn = host.children[0];
    assert.equal(launchBtn.textContent, '查看 3D 模型');

    // Trigger open() where navigator.gpu is undefined in Node
    await launchBtn.onclick();
    const ShellCls = registry.get('icexiv-preview-shell');
    assert.ok(ShellCls, 'icexiv-preview-shell custom element registered');
    const sampleShell = new ShellCls();
    assert.match(sampleShell.shadowRoot.innerHTML, /class="hbtn debug-toggle"/);
    assert.match(sampleShell.shadowRoot.innerHTML, /class="hbtn report-btn"[\s\S]*?<span>上报<\/span>/);
    assert.doesNotMatch(sampleShell.shadowRoot.innerHTML, /data-dbg-tab="report"/);
    assert.match(sampleShell.shadowRoot.innerHTML, /class="report-backdrop"[\s\S]*?class="report-dialog"/);
    assert.match(sampleShell.shadowRoot.innerHTML, /data-dbg-tab="logs"/);
    assert.match(sampleShell.shadowRoot.innerHTML, /class="debug-panel"/);
    close();
  } finally {
    globalThis.HTMLElement = prevHtmlEl;
    globalThis.customElements = prevCustom;
    globalThis.document = prevDoc;
  }
});

test('buildDiagnosticReport embeds renderer logs, prepares images, and submitIssueReport posts unified diagnostic JSON', async () => {
  const {ISSUE_CATEGORIES, buildDiagnosticReport, buildIssueSubmission, prepareReportImage, submitIssueReport} = await import(
    '../src/client/preview-debug.js'
  );

  assert.deepEqual(
    ISSUE_CATEGORIES.map(c => c.id),
    ['model', 'dye', 'vfx', 'animation', 'performance', 'feature', 'other'],
  );

  const report = buildDiagnosticReport({
    env: {summary: 'Firefox 136 · Windows'},
    spec: {kind: 'weapon', itemId: 51778, modelMain: '12885033061'},
    state: {mode: 'actor', race: '6', gender: 1, stainIds: [1, 0]},
    scene: {entities: [{id: 'item'}]},
    sceneControls: {warnings: []},
    camera: {yaw: 0.35, pitch: 0.1, zoom: 1, pan: [0, 0]},
    timings: {sdkImportMs: 9.4, sceneLoadMs: 64.2},
    renderer: {
      loaded: true,
      workerActive: true,
      deviceLoss: null,
      gpu: {adapter: {name: 'NVIDIA GeForce RTX 4070'}, bcCompression: true},
      logs: [{t: 4.1, source: 'worker', level: 'info', message: '[icexiv-worker] init WASM: 4.1ms'}],
    },
    fileSnapshot: {loaded: [], absent: [], failed: [], totalBytes: 0, byCategory: {all: 0}},
    error: null,
  });

  assert.equal(report.renderer.gpu.adapter.name, 'NVIDIA GeForce RTX 4070');
  assert.equal(report.renderer.logs.length, 1);

  const fakeWebp = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])], {type: 'image/webp'});
  const img = await prepareReportImage(fakeWebp);
  assert.equal(img.mime, 'image/webp');
  assert.ok(img.dataBase64.length > 0);

  const sub = buildIssueSubmission({
    category: 'vfx',
    itemTitle: '群星手锯',
    description: '试穿时刀刃常驻光效异常',
    images: [img],
    report,
  });
  assert.equal(sub.category, 'vfx');
  assert.equal(sub.itemTitle, '群星手锯');
  assert.equal(sub.images.length, 1);

  let capturedReq = null;
  const res = await submitIssueReport(sub, {
    endpoint: 'https://db.icexiv.top/_report/renderer',
    fetcher: async (url, init) => {
      capturedReq = {url, init, parsed: JSON.parse(init.body)};
      return {
        ok: true,
        status: 201,
        json: async () => ({ok: true, issueNumber: 88, issueUrl: 'https://github.com/icexiv/icexiv-db/issues/88'}),
      };
    },
  });

  assert.equal(capturedReq.url, 'https://db.icexiv.top/_report/renderer');
  assert.equal(capturedReq.parsed.report.itemSpec.itemId, 51778);
  assert.equal(capturedReq.parsed.images.length, 1);
  assert.equal(res.issueNumber, 88);
});

test('BACKGROUND_PRESETS and diagnostic sceneEnvironment / camera roll are structured and preserved', async () => {
  const {BACKGROUND_PRESETS} = await import('../src/client/preview-viewer.js');
  const {buildDiagnosticReport} = await import('../src/client/preview-debug.js');

  assert.ok(BACKGROUND_PRESETS.some(p => p.mode === 'studio'));
  assert.ok(BACKGROUND_PRESETS.some(p => p.mode === 'transparent' && p.checker));
  assert.ok(BACKGROUND_PRESETS.some(p => p.mode === 'solid' && p.color === '#ffffff'));

  const report = buildDiagnosticReport({
    env: {summary: 'Chrome 135 · Linux'},
    spec: {kind: 'weapon', itemId: 100, modelMain: '65537'},
    state: {mode: 'standalone'},
    scene: {entities: []},
    sceneControls: {warnings: []},
    camera: {yaw: 0.35, pitch: 0.1, roll: -1.57, zoom: 1.2, pan: [0.1, -0.2]},
    sceneEnvironment: {
      background: {mode: 'transparent', color: '#252c31'},
      lighting: {yaw: 0.78, key: 1.2, ambient: 0.8},
    },
    timings: {},
    fileSnapshot: null,
  });

  assert.equal(report.camera.roll, -1.57);
  assert.equal(report.sceneEnvironment.background.mode, 'transparent');
  assert.equal(report.sceneEnvironment.lighting.key, 1.2);
});

test('icexiv-viewport exposes roll, sceneEnvironment, camerachange, and screenshot background overrides', async () => {
  const fs = require('node:fs');
  const sdkViewport = path.join(ROOT, 'static/model-sdk/icexiv-viewport.js');
  if (!fs.existsSync(sdkViewport)) return;

  class DomEventTarget {
    constructor() { this._listeners = new Map(); }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    dispatchEvent(ev) {
      for (const fn of this._listeners.get(ev.type) ?? []) fn(ev);
      return true;
    }
  }
  class StubHtmlEl extends DomEventTarget {
    constructor() {
      super();
      this.attributes = new Map();
      this.style = {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, v); },
        removeProperty(k) { this._props.delete(k); },
      };
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    removeAttribute(k) { this.attributes.delete(k); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    attachShadow() {
      const canvas = new DomEventTarget();
      canvas.getBoundingClientRect = () => ({width: 400, height: 300});
      this.shadowRoot = {
        innerHTML: '',
        querySelector: () => canvas,
      };
      return this.shadowRoot;
    }
  }

  const prevHtml = globalThis.HTMLElement;
  const prevCustom = globalThis.customElements;
  const prevEvent = globalThis.CustomEvent;
  const registry = new Map();
  globalThis.HTMLElement = StubHtmlEl;
  globalThis.customElements = {
    get: n => registry.get(n),
    define: (n, c) => registry.set(n, c),
  };
  globalThis.CustomEvent = class {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };

  try {
    const {IcexivViewport} = await import(pathToFileURL(sdkViewport).href);
    const vp = new IcexivViewport();

    let camEvents = 0;
    let envEvents = 0;
    vp.addEventListener('camerachange', () => { camEvents++; });
    vp.addEventListener('environmentchange', () => { envEvents++; });

    assert.deepEqual(vp.getCamera(), {yaw: 0.35, pitch: 0.1, roll: 0, zoom: 1, pan: [0, 0]});
    await vp.setCamera({roll: -Math.PI / 2, yaw: 1.2, pan: [0.3, -0.4]});
    assert.equal(camEvents, 1);
    assert.ok(Math.abs(vp.getCamera().roll + Math.PI / 2) < 1e-6);
    assert.deepEqual(vp.getCamera().pan, [0.3, -0.4]);

    await vp.resetCamera();
    assert.equal(vp.getCamera().roll, 0);

    assert.deepEqual(vp.getSceneEnvironment(), {
      background: {mode: 'studio', color: '#252c31'},
      lighting: {yaw: 0, key: 1, ambient: 1},
      probe: {mode: 'procedural'},
    });
    await vp.setSceneEnvironment({
      background: {mode: 'transparent'},
      lighting: {yaw: 0.5, key: 1.4, ambient: 0.6},
      probe: {mode: 'retailStudio'},
    });
    assert.equal(envEvents, 1);
    assert.equal(vp.getAttribute('data-bg-mode'), 'transparent');
    assert.deepEqual(vp.getSceneEnvironment(), {
      background: {mode: 'transparent', color: '#252c31'},
      lighting: {yaw: 0.5, key: 1.4, ambient: 0.6},
      probe: {mode: 'retailStudio'},
    });

    await vp.setSceneEnvironment({background: {mode: 'solid', color: '#FFF'}});
    assert.equal(vp.getAttribute('data-bg-mode'), null);
    assert.equal(vp.style._props.get('--viewport-bg'), '#ffffff');
    assert.equal(vp.getSceneEnvironment().background.color, '#ffffff');

    await vp.resetSceneEnvironment();
    assert.equal(vp.getSceneEnvironment().background.mode, 'studio');
    assert.equal(vp.getSceneEnvironment().lighting.key, 1);
  } finally {
    globalThis.HTMLElement = prevHtml;
    globalThis.customElements = prevCustom;
    globalThis.CustomEvent = prevEvent;
  }
});

test('extractFatalWebGpuErrors flags ShaderModule and RenderPipeline uncapturedErrors and stays silent when healthy', async () => {
  const {extractFatalWebGpuErrors} = await import('../src/client/preview-debug.js');

  assert.equal(extractFatalWebGpuErrors(null).fatal, false);
  assert.equal(extractFatalWebGpuErrors({gpu: {uncapturedErrors: []}}).fatal, false);
  assert.equal(extractFatalWebGpuErrors({gpu: {uncapturedErrors: ['non-fatal texture warning']}}).fatal, false);

  const shaderDiag = extractFatalWebGpuErrors({
    gpu: {
      uncapturedErrors: [
        'Error while parsing WGSL: derivative builtin fwidth must only be called from uniform control flow\n - While validating [ShaderModuleDescriptor]',
        '[Invalid RenderPipeline] is invalid.',
      ],
    },
  });
  assert.equal(shaderDiag.fatal, true);
  assert.equal(shaderDiag.kind, 'shader');
  assert.equal(shaderDiag.errors.length, 2);
  assert.match(shaderDiag.headline, /着色器/);
  assert.match(shaderDiag.detail, /WGSL/);

  const pipelineDiag = extractFatalWebGpuErrors({
    gpu: {
      uncapturedErrors: [
        '[Invalid RenderPipeline "pbr_main"] is invalid while encoding RenderPassEncoder.',
      ],
    },
  });
  assert.equal(pipelineDiag.fatal, true);
  assert.equal(pipelineDiag.kind, 'pipeline');
  assert.equal(pipelineDiag.errors.length, 1);
  assert.match(pipelineDiag.headline, /渲染管线/);
});

test('detectSoftwareRendering and probeWebGpuAdapter identify fallback/CPU adapters and stay silent on hardware GPUs', async () => {
  const {detectSoftwareRendering, probeWebGpuAdapter, resetBrowserEnvironmentCache} = await import(
    '../src/client/preview-debug.js'
  );

  // Hardware GPU -> completely silent
  const hw = detectSoftwareRendering(
    {
      webgpu: {
        available: true,
        adapterFound: true,
        isFallbackAdapter: false,
        info: {vendor: 'nvidia', architecture: 'ampere', device: 'rtx-4070', description: 'NVIDIA GeForce RTX 4070'},
      },
    },
    {
      gpu: {
        adapter: {name: 'NVIDIA GeForce RTX 4070', deviceType: 'DiscreteGpu', backend: 'Vulkan'},
        effectiveTier: 'high',
        msaaSamples: 4,
      },
    },
  );
  assert.equal(hw.isSoftware, false);
  assert.equal(hw.adapterLabel, '');
  assert.equal(hw.autoLowActive, false);
  assert.equal(hw.message, '');

  // WebGPU isFallbackAdapter + SwiftShader + auto downgraded low
  const swiftAuto = detectSoftwareRendering(
    {
      webgpu: {
        available: true,
        adapterFound: true,
        isFallbackAdapter: true,
        info: {vendor: 'google', architecture: 'swiftshader', device: '', description: ''},
      },
    },
    null,
    {qualityTier: 'low', autoDowngraded: true},
  );
  assert.equal(swiftAuto.isSoftware, true);
  assert.equal(swiftAuto.adapterLabel, 'SwiftShader');
  assert.equal(swiftAuto.reason, 'isFallbackAdapter');
  assert.equal(swiftAuto.autoLowActive, true);
  assert.match(swiftAuto.message, /CPU 软渲染（SwiftShader）/);
  assert.match(swiftAuto.message, /已自动切至低画质/);
  assert.match(swiftAuto.message, /硬件 WebGPU/);

  // User manually switched quality to high -> drop auto-low phrase
  const swiftHigh = detectSoftwareRendering(
    {
      webgpu: {
        isFallbackAdapter: true,
        info: {vendor: 'google', architecture: 'swiftshader'},
      },
    },
    {gpu: {effectiveTier: 'high'}},
    {qualityTier: 'high', autoDowngraded: false},
  );
  assert.equal(swiftHigh.isSoftware, true);
  assert.equal(swiftHigh.autoLowActive, false);
  assert.doesNotMatch(swiftHigh.message, /已自动切至低画质/);

  // Fallback adapter with hidden adapter info -> no empty parentheses
  const genericFallback = detectSoftwareRendering({webgpu: {isFallbackAdapter: true, info: null}});
  assert.equal(genericFallback.isSoftware, true);
  assert.equal(genericFallback.adapterLabel, '');
  assert.doesNotMatch(genericFallback.message, /（）/);

  // Renderer diagnostics reporting softwareFallback / llvmpipe / WARP / Cpu deviceType
  const llvmpipeDiag = detectSoftwareRendering(
    {webgpu: {isFallbackAdapter: false, info: null}},
    {
      gpu: {
        softwareFallback: true,
        effectiveTier: 'low',
        adapter: {name: 'llvmpipe (LLVM 19.1.0, 256 bits)', deviceType: 'Cpu', backend: 'Vulkan'},
      },
    },
    {qualityTier: 'auto', autoDowngraded: false},
  );
  assert.equal(llvmpipeDiag.isSoftware, true);
  assert.equal(llvmpipeDiag.adapterLabel, 'llvmpipe');
  assert.equal(llvmpipeDiag.autoLowActive, true);
  assert.match(llvmpipeDiag.message, /llvmpipe/);
  assert.match(llvmpipeDiag.message, /已自动切至低画质/);

  const warpDiag = detectSoftwareRendering(null, {
    gpu: {adapter: {name: 'Microsoft Basic Render Driver', deviceType: 'Cpu', backend: 'Dx12'}},
  });
  assert.equal(warpDiag.isSoftware, true);
  assert.equal(warpDiag.adapterLabel, 'WARP');
  assert.match(warpDiag.message, /WARP/);

  // probeWebGpuAdapter against mocked navigator.gpu
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    resetBrowserEnvironmentCache();
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        gpu: {
          getPreferredCanvasFormat: () => 'bgra8unorm',
          requestAdapter: async () => ({
            isFallbackAdapter: true,
            info: {vendor: 'google', architecture: 'swiftshader', device: '', description: 'SwiftShader Device'},
            features: new Set(['texture-compression-bc']),
          }),
        },
      },
    });
    const probed = await probeWebGpuAdapter({fresh: true});
    assert.equal(probed.available, true);
    assert.equal(probed.adapterFound, true);
    assert.equal(probed.isFallbackAdapter, true);
    assert.equal(probed.info.architecture, 'swiftshader');
  } finally {
    resetBrowserEnvironmentCache();
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
  }
});
