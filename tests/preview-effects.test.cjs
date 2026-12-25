import test from 'node:test';
import assert from 'node:assert/strict';
import {createImageControls, setProbe, updateFrame, visorTarget} from '../src/client/preview-effects.js';

test('preview frame changes preserve unrelated quality, output and wetness options', () => {
  const viewport = {frameOptions: {qualityTier: 'auto'}};
  updateFrame(viewport, {wetness: 1});
  updateFrame(viewport, {outputColorMode: 'gameSqrtUnorm', gammaSlider: 50});
  updateFrame(viewport, {aoMode: 'gtao'});
  assert.deepEqual(viewport.frameOptions, {
    qualityTier: 'auto', wetness: 1, outputColorMode: 'gameSqrtUnorm', gammaSlider: 50, aoMode: 'gtao',
  });
});

test('optional studio probe loads only on selection and falls back on a missing texture', async () => {
  const signal = new AbortController().signal;
  const calls = [];
  const viewport = {setSceneEnvironment: env => calls.push(env.probe.mode)};
  const reads = [];
  const source = {async read(path) { reads.push(path); throw new Error('missing'); }};
  await setProbe(viewport, source, 'procedural', signal);
  await setProbe(viewport, source, 'retailStudio', signal);
  await setProbe(viewport, {read: async () => new Uint8Array(10)}, 'retailStudio', signal);
  assert.deepEqual(reads, ['chara/common/texture/offscreen_reflection.tex']);
  assert.deepEqual(calls, ['procedural', 'procedural', 'retailStudio']);
});

test('visor requires an enabled GMP entry in a populated block, including high bitmap bits', async () => {
  const data = new Uint8Array(320 * 8);
  data[0] = 1;
  data[5] = 1;
  data[161 * 8] = 3;
  const source = {read: async () => data};
  const head = set => ({entities: [{id: 'item', asset: {kind: 'equipment', equipSlotCategory: 3, modelMain: String(set)}}]});
  assert.equal(await visorTarget(head(6401), source), 'item');
  assert.equal(await visorTarget(head(6402), source), null);
  assert.equal(await visorTarget(head(161), source), null);
  assert.equal(await visorTarget(head(6401), {read: async () => { throw Error('missing'); }}), null);
  assert.equal(await visorTarget({entities: []}, {}), null);
});

test('createImageControls supports initial low quality tier and tracks user vs automatic quality switches', async () => {
  class StubNode {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.options = [];
      this.attributes = new Map();
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    append(...nodes) { this.children.push(...nodes); }
    add(opt) { this.options.push(opt); }
  }
  const prevDoc = globalThis.document;
  const prevOption = globalThis.Option;
  globalThis.document = {createElement: tag => new StubNode(tag)};
  globalThis.Option = class {
    constructor(text, value) {
      this.textContent = text;
      this.value = String(value);
      this.disabled = false;
    }
  };
  try {
    const viewport = {frameOptions: {qualityTier: 'low'}, msaaSamples: 1, taaEnabled: false};
    const qualityEvents = [];
    const controls = createImageControls({
      viewport,
      source: {},
      signal: new AbortController().signal,
      renderSettings: {
        capabilities: {
          settings: [
            {id: 'msaa', type: 'enum', values: [{value: 1, label: '关闭'}, {value: 4, label: '4x MSAA'}]},
            {id: 'taaEnabled', type: 'boolean'},
          ],
        },
        values: {msaa: 4, taaEnabled: false},
      },
      makeRangeControl: () => ({row: new StubNode('div'), range: {value: '50'}}),
      onError: () => {},
      initialQualityTier: 'low',
      onQualityChange: (tier, meta) => qualityEvents.push({tier, ...meta}),
    });

    assert.equal(controls.quality.value, 'low');
    assert.equal(controls.hasUserChangedQuality(), false);

    // Programmatic auto switch does not mark userChangedQuality
    controls.setQualityTier('low', {userInitiated: false});
    assert.equal(controls.hasUserChangedQuality(), false);
    assert.equal(viewport.frameOptions.qualityTier, 'low');

    // User manual switch to high marks userChangedQuality
    controls.quality.value = 'high';
    await controls.quality.onchange();
    assert.equal(controls.hasUserChangedQuality(), true);
    assert.equal(viewport.frameOptions.qualityTier, 'high');
    assert.deepEqual(qualityEvents.at(-1), {tier: 'high', userInitiated: true});
  } finally {
    globalThis.document = prevDoc;
    globalThis.Option = prevOption;
  }
});
