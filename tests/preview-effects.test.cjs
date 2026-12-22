import test from 'node:test';
import assert from 'node:assert/strict';
import {setProbe, updateFrame, visorTarget} from '../src/client/preview-effects.js';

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
