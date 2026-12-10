const test = require('node:test');
const assert = require('node:assert/strict');

test('formatPreviewLoading provides clear bootstrap stage feedback before renderer loadprogress', async () => {
  const {formatPreviewLoading} = await import('../src/client/preview-loading.js');

  const sdk = formatPreviewLoading('sdk');
  assert.deepEqual(sdk, {
    active: true,
    phase: 'sdk',
    text: '加载 3D 渲染组件…',
    detail: '正在导入 WebGPU 渲染 SDK',
    indeterminate: true,
    percent: null,
  });

  const meta = formatPreviewLoading('meta');
  assert.equal(meta.active, true);
  assert.equal(meta.phase, 'meta');
  assert.equal(meta.text, '获取模型信息…');
  assert.equal(meta.detail, '正在读取模型与染色元数据');
  assert.equal(meta.indeterminate, true);

  const engine = formatPreviewLoading('engine', 0, 0, '');
  assert.equal(engine.active, true);
  assert.equal(engine.phase, 'engine');
  assert.equal(engine.text, '初始化 3D 引擎…');
  assert.equal(engine.detail, '正在启动渲染 Worker 与 WASM');
  assert.equal(engine.indeterminate, true);
});

test('formatPreviewLoading seamlessly formats v0.2.2 and v0.2.3 renderer loadprogress events', async () => {
  const {formatPreviewLoading} = await import('../src/client/preview-loading.js');

  // v0.2.2 / v0.2.3 resourceReads kind phases with determinate counts
  const eqStart = formatPreviewLoading('equipment', 0, 12, 'c0101e0001_top.mdl');
  assert.deepEqual(eqStart, {
    active: true,
    phase: 'equipment',
    text: '下载装备资源 · 0/12',
    detail: 'c0101e0001_top.mdl',
    indeterminate: false,
    percent: 4,
  });

  const eqMid = formatPreviewLoading('equipment', 6, 12, 'c0101e0001_top.tex');
  assert.equal(eqMid.text, '下载装备资源 · 6/12');
  assert.equal(eqMid.percent, 50);
  assert.equal(eqMid.indeterminate, false);

  // Legacy model-files phase remains supported
  const legacy = formatPreviewLoading('model-files', 3, 4, 'weapon.mdl');
  assert.equal(legacy.text, '下载模型资源 · 3/4');
  assert.equal(legacy.percent, 75);

  // First-frame phase and clearing state
  const firstFrame = formatPreviewLoading('first-frame');
  assert.equal(firstFrame.text, '编译管线并绘制首帧…');
  assert.equal(firstFrame.detail, '正在编译着色器并渲染首帧');
  assert.equal(firstFrame.indeterminate, true);

  assert.deepEqual(formatPreviewLoading(null), {
    active: false,
    phase: '',
    text: '',
    detail: '',
    indeterminate: true,
    percent: null,
  });
});
