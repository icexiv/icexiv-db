const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function makeNode(tag, {id = '', onDisconnect} = {}) {
  const node = {
    tag,
    id,
    hidden: false,
    parentNode: null,
    children: [],
    attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    append(child) {
      if (child.parentNode && child.parentNode !== this) {
        const prev = child.parentNode;
        prev.children = prev.children.filter(c => c !== child);
        child._disconnected?.();
      }
      child.parentNode = this;
      this.children.push(child);
    },
    prepend(child) {
      if (child.parentNode && child.parentNode !== this) {
        const prev = child.parentNode;
        prev.children = prev.children.filter(c => c !== child);
        child._disconnected?.();
      }
      child.parentNode = this;
      this.children.unshift(child);
    },
    remove() {
      if (!this.parentNode) return;
      const prev = this.parentNode;
      prev.children = prev.children.filter(c => c !== this);
      this.parentNode = null;
      this._disconnected?.();
    },
    _disconnected: onDisconnect,
  };
  return node;
}

function makeFakeDocAndWin() {
  const docListeners = new Map();
  const winListeners = new Map();
  const parkHost = makeNode('div', {id: 'icexiv-viewport-park'});
  parkHost.hidden = true;
  const body = makeNode('body');
  body.append(parkHost);
  const doc = {
    body,
    getElementById(id) { return id === parkHost.id ? parkHost : null; },
    createElement(tag) { return makeNode(tag); },
    addEventListener(type, fn) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); },
    dispatch(type, ev = {}) { for (const fn of docListeners.get(type) || []) fn(ev); },
  };
  const win = {
    addEventListener(type, fn) { (winListeners.get(type) || winListeners.set(type, []).get(type)).push(fn); },
    dispatch(type, ev = {}) { for (const fn of winListeners.get(type) || []) fn(ev); },
  };
  return {doc, win, parkHost};
}

test('viewport-singleton keeps v0.6.3 viewport alive across park/reuse, resets transient state, and self-heals on deviceLoss', async () => {
  const {createViewportSingletonManager} = await import(
    pathToFileURL(path.join(ROOT, 'src/client/viewport-singleton.js')).href
  );
  const {doc, win, parkHost} = makeFakeDocAndWin();
  let rawDisposeCalls = 0;
  let pauseCalls = 0;
  let resetEnvCalls = 0;

  const manager = createViewportSingletonManager({
    doc,
    win,
    createElement() {
      const vp = makeNode('icexiv-viewport');
      vp.frameOptions = {qualityTier: 'medium', wetness: 0.7, output: 'normals'};
      let customEnv = true;
      vp.pause = () => { pauseCalls++; };
      vp.dispose = () => { rawDisposeCalls++; };
      vp._disconnected = () => { vp.dispose(); }; // simulates v0.6.3 disconnectedCallback() { this.dispose(); }
      vp.getSceneEnvironment = () => ({
        background: {mode: customEnv ? 'solid' : 'studio'},
        lighting: {yaw: customEnv ? 45 : 0, key: 1, ambient: 1},
        probe: {mode: 'procedural'},
      });
      vp.resetSceneEnvironment = async () => { resetEnvCalls++; customEnv = false; };
      return vp;
    },
  });

  // 1) Lazy before first acquire
  assert.equal(manager.getViewport(), null);
  assert.equal(manager.getStats().createCount, 0);

  // 2) First acquire on Page A
  const stageA = makeNode('div', {id: 'stage-a'});
  let releaseACalls = 0;
  const leaseA = await manager.acquire({stageEl: stageA, onRelease: () => { releaseACalls++; }});
  assert.equal(leaseA.reused, false);
  assert.equal(manager.getStats().createCount, 1);
  assert.equal(leaseA.viewport.parentNode, stageA);
  assert.equal(leaseA.viewport.hidden, false);

  // 3) Soft navigation astro:before-swap parks viewport without triggering rawDispose
  doc.dispatch('astro:before-swap');
  assert.equal(releaseACalls, 1);
  assert.equal(pauseCalls, 1);
  assert.equal(rawDisposeCalls, 0);
  assert.equal(leaseA.viewport.parentNode, parkHost);
  assert.equal(leaseA.viewport.hidden, true);
  assert.equal(manager.getStats().parked, true);

  // 4) Second acquire on Page B reuses exact same DOM node, resets transient frameOptions/env, preserves qualityTier
  const stageB = makeNode('div', {id: 'stage-b'});
  const leaseB = await manager.acquire({stageEl: stageB});
  assert.equal(leaseB.reused, true);
  assert.equal(Object.is(leaseA.viewport, leaseB.viewport), true);
  assert.equal(rawDisposeCalls, 0);
  assert.equal(leaseB.viewport.parentNode, stageB);
  assert.equal(leaseB.viewport.hidden, false);
  assert.deepEqual(leaseB.viewport.frameOptions, {qualityTier: 'medium'});
  assert.equal(resetEnvCalls, 1);

  // 5) Device loss marks singleton dirty; next acquire disposes old and creates fresh instance
  manager.markDeviceLost();
  const stageC = makeNode('div', {id: 'stage-c'});
  const leaseC = await manager.acquire({stageEl: stageC});
  assert.equal(rawDisposeCalls, 1);
  assert.equal(leaseC.reused, false);
  assert.equal(Object.is(leaseB.viewport, leaseC.viewport), false);
  assert.equal(manager.getStats().createCount, 2);

  // 6) pagehide (persisted=false) disposes singleton cleanly; persisted=true keeps it alive for bfcache
  win.dispatch('pagehide', {persisted: true});
  assert.equal(rawDisposeCalls, 1);
  assert.notEqual(manager.getViewport(), null);

  win.dispatch('pagehide', {persisted: false});
  assert.equal(rawDisposeCalls, 2);
  assert.equal(manager.getViewport(), null);
});

test('viewport-singleton uses native v0.7.0 keepAlive/park/resume and tolerates minimal mock viewports', async () => {
  const {createViewportSingletonManager, probeViewportCapabilities} = await import(
    pathToFileURL(path.join(ROOT, 'src/client/viewport-singleton.js')).href
  );
  const {doc, win} = makeFakeDocAndWin();
  const log = [];

  const manager = createViewportSingletonManager({
    doc,
    win,
    createElement() {
      const vp = makeNode('icexiv-viewport');
      vp.keepAlive = false;
      vp.pause = () => log.push('pause');
      vp.park = async () => log.push('park');
      vp.resume = async () => log.push('resume');
      vp.dispose = () => log.push(`dispose:keepAlive=${vp.keepAlive}`);
      vp.setEquipmentStain = async () => {};
      vp.setActorEquipmentSlot = async () => {};
      return vp;
    },
  });

  const stageA = makeNode('div');
  const leaseA = await manager.acquire({stageEl: stageA});
  assert.equal(leaseA.viewport.keepAlive, true);
  assert.equal(manager.getStats().nativeKeepAlive, true);
  assert.deepEqual(probeViewportCapabilities(leaseA.viewport), {
    keepAlive: true,
    park: true,
    resume: true,
    setEquipmentStain: true,
    setEquipmentStains: false,
    setActorEquipmentSlot: true,
  });

  leaseA.release();
  const stageB = makeNode('div');
  await manager.acquire({stageEl: stageB});
  manager.destroy();
  assert.deepEqual(log, ['pause', 'park', 'resume', 'dispose:keepAlive=false']);

  // Minimal mock viewport (like tests/browser/site.spec.mjs) without dispose/pause/keepAlive
  const mockManager = createViewportSingletonManager({
    doc,
    win,
    createElement: () => makeNode('icexiv-viewport'),
  });
  const mockLease = await mockManager.acquire({stageEl: makeNode('div')});
  assert.equal(mockLease.reused, false);
  mockLease.release();
  mockManager.destroy();
});

test('preview-v07-hooks routes stain updates and single-slot armor swaps through v0.7.0 canonical slot names with safe fallback', async () => {
  const {
    WARDROBE_KEY_TO_SDK_SLOT,
    resolveSdkEquipmentSlot,
    resolveStainTargetEntities,
    buildStainUpdates,
    applyStainUpdate,
    detectSimpleSingleSlotArmorDelta,
    commitWardrobeDelta,
  } = await import(pathToFileURL(path.join(ROOT, 'src/client/preview-v07-hooks.js')).href);

  // Full slot key -> canonical SDK EquipmentSlotName mapping
  const expectedMapping = {
    head: 'met',
    body: 'top',
    hands: 'glv',
    legs: 'dwn',
    feet: 'sho',
    ear: 'ear',
    neck: 'nek',
    wrist: 'wrs',
    ring: 'rir',
    rir: 'rir',
    ril: 'ril',
    facewear: 'facewear',
  };
  for (const [k, sdkSlot] of Object.entries(expectedMapping)) {
    assert.equal(WARDROBE_KEY_TO_SDK_SLOT[k], sdkSlot);
    assert.equal(resolveSdkEquipmentSlot(k), sdkSlot);
    assert.equal(resolveSdkEquipmentSlot(sdkSlot), sdkSlot);
  }
  assert.equal(resolveSdkEquipmentSlot('main'), null);
  assert.equal(resolveSdkEquipmentSlot('off'), null);

  // Target entity mapping (standalone, body, rir, ril, monk glove, paired weapon)
  assert.deepEqual(resolveStainTargetEntities({mode: 'standalone', slotKey: 'body'}), ['item']);
  assert.deepEqual(resolveStainTargetEntities({mode: 'actor', slotKey: 'body', wardrobe: {slots: {}}}), ['gear:body']);
  assert.deepEqual(resolveStainTargetEntities({mode: 'actor', slotKey: 'ril', wardrobe: {slots: {}}}), ['gear:ril']);
  assert.deepEqual(resolveStainTargetEntities({
    mode: 'actor',
    slotKey: 'main',
    wardrobe: {slots: {main: {item: {preview: {kind: 'weapon', modelMain: String(1601 + (1 << 16)), modelSub: String(8801 + (1 << 16))}}}}},
  }), ['gear:glv', 'item', 'item:sub']);

  // buildStainUpdates emits 3-arg actor+slot for worn gear and 2-arg entityId for weapons/standalone
  assert.deepEqual(
    buildStainUpdates({mode: 'actor', slotKey: 'head', wardrobe: {slots: {}}, stainIds: [5, 7]}),
    [{actorId: 'wearer', slot: 'met', entityId: 'gear:head', stainIds: [5, 7]}],
  );
  assert.deepEqual(
    buildStainUpdates({mode: 'actor', slotKey: 'ril', wardrobe: {slots: {}}, stainIds: [9, 0]}),
    [{actorId: 'wearer', slot: 'ril', entityId: 'gear:ril', stainIds: [9, 0]}],
  );
  assert.deepEqual(
    buildStainUpdates({mode: 'standalone', slotKey: 'body', wardrobe: null, stainIds: [1, 2]}),
    [{entityId: 'item', stainIds: [1, 2]}],
  );

  // 1) Fallback when setEquipmentStain is absent
  let fallbackCalls = 0;
  const rFallback = await applyStainUpdate({
    viewport: {},
    updates: [{actorId: 'wearer', slot: 'top', entityId: 'gear:body', stainIds: [12, 0]}],
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rFallback.incremental, false);
  assert.equal(fallbackCalls, 1);

  // 2) v0.7.0 3-arg (actor, slot, stains) & 2-arg (entity, stains) stain update patches scene.entities
  const stainCalls = [];
  const scene = {
    entities: [
      {id: 'wearer', asset: {kind: 'actor'}},
      {id: 'gear:body', asset: {kind: 'equipment', equipSlotCategory: 4, stainIds: [0, 0]}},
      {id: 'item:sub', asset: {kind: 'weapon', stainIds: [0, 0]}},
    ],
    attachments: [{kind: 'wear', parent: 'wearer', child: 'gear:body'}],
  };
  const vp = {
    setEquipmentStain: async (...args) => stainCalls.push(args),
  };
  const rSingle = await applyStainUpdate({
    viewport: vp,
    updates: [
      {actorId: 'wearer', slot: 'top', entityId: 'gear:body', stainIds: [5, 7]},
      {entityId: 'item:sub', stainIds: [3, 4]},
    ],
    scene,
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rSingle.incremental, true);
  assert.deepEqual(stainCalls, [
    ['wearer', 'top', [5, 7]],
    ['item:sub', [3, 4]],
  ]);
  assert.deepEqual(scene.entities[1].asset.stainIds, [5, 7]);
  assert.deepEqual(scene.entities[2].asset.stainIds, [3, 4]);

  // 3) commitWardrobeDelta: single-slot armor swap maps 'head' -> 'met', patches scene, consumes visorSupported
  const makeItem = (id, slot, modelMain) => ({
    id,
    slot,
    preview: {kind: 'equipment', itemId: id, slot, modelMain},
  });
  const prevW = {slots: {head: {item: makeItem(1, 3, '65572'), stainIds: [0, 0]}}};
  const nextW = {slots: {head: {item: makeItem(2, 3, '65573'), stainIds: [10, 0]}}};
  const delta = detectSimpleSingleSlotArmorDelta(prevW, nextW);
  assert.equal(delta?.slotKey, 'head');
  assert.equal(delta?.sdkSlot, 'met');
  assert.equal(delta?.itemChanged, true);

  const slotCalls = [];
  const headEvents = [];
  const vpSlot = {
    setActorEquipmentSlot: async (actor, slot, piece) => {
      slotCalls.push({actor, slot, piece});
      return {entity: actor, slot: 3, visorSupported: true, residents: []};
    },
  };
  const rSlot = await commitWardrobeDelta({
    viewport: vpSlot,
    prevWardrobe: prevW,
    nextWardrobe: nextW,
    mode: 'actor',
    hasRenderedOnce: true,
    scene,
    onHeadChanged: async info => { headEvents.push(info); },
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rSlot.incremental, true);
  assert.equal(rSlot.slotKey, 'head');
  assert.equal(rSlot.sdkSlot, 'met');
  assert.equal(rSlot.visorSupported, true);
  assert.equal(slotCalls.length, 1);
  assert.equal(slotCalls[0].actor, 'wearer');
  assert.equal(slotCalls[0].slot, 'met');
  assert.equal(headEvents.length, 1);
  assert.equal(headEvents[0].visorSupported, true);
  assert.equal(scene.entities.find(e => e.id === 'gear:head')?.asset?.modelMain, '65573');
  assert.ok(scene.attachments.some(a => a.kind === 'wear' && a.child === 'gear:head'));

  // 3b) Hot-equipping independent facewear & left ring (ril) uses canonical SDK slot + slotVariant
  const fwItem = {
    id: 44259,
    slot: 0,
    canonicalSlot: 100,
    preview: {kind: 'facewear', itemId: 44259, glasses: 1, model: '71037', style: 0},
  };
  const withFw = {slots: {...nextW.slots, facewear: {item: fwItem, stainIds: [0, 0]}}};
  const rFw = await commitWardrobeDelta({
    viewport: vpSlot,
    prevWardrobe: nextW,
    nextWardrobe: withFw,
    mode: 'actor',
    hasRenderedOnce: true,
    scene,
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rFw.incremental, true);
  assert.equal(rFw.sdkSlot, 'facewear');
  assert.equal(slotCalls.at(-1).slot, 'facewear');
  assert.equal(slotCalls.at(-1).piece.equipSlotCategory, 100);
  assert.equal(slotCalls.at(-1).piece.slotVariant, 'facewear');
  assert.equal(scene.entities.find(e => e.id === 'gear:facewear')?.asset?.equipSlotCategory, 100);

  const leftRing = makeItem(51186, 12, '196729');
  const withRil = {slots: {...withFw.slots, ril: {item: leftRing, stainIds: [0, 0]}}};
  const rRil = await commitWardrobeDelta({
    viewport: vpSlot,
    prevWardrobe: withFw,
    nextWardrobe: withRil,
    mode: 'actor',
    hasRenderedOnce: true,
    scene,
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rRil.incremental, true);
  assert.equal(rRil.sdkSlot, 'ril');
  assert.equal(slotCalls.at(-1).slot, 'ril');
  assert.equal(slotCalls.at(-1).piece.equipSlotCategory, 24);
  assert.equal(slotCalls.at(-1).piece.slotVariant, 'ril');
  assert.equal(scene.entities.find(e => e.id === 'gear:ril')?.asset?.equipSlotCategory, 24);

  // 3c) Unequipping a slot removes it from scene.entities & attachments
  const rUnequip = await commitWardrobeDelta({
    viewport: vpSlot,
    prevWardrobe: withRil,
    nextWardrobe: withFw,
    mode: 'actor',
    hasRenderedOnce: true,
    scene,
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rUnequip.incremental, true);
  assert.equal(slotCalls.at(-1).slot, 'ril');
  assert.equal(slotCalls.at(-1).piece, null);
  assert.equal(scene.entities.find(e => e.id === 'gear:ril'), undefined);

  // 4) Combined armor (slot 15) must bypass incremental and fall back to full loadScene
  const comboW = {slots: {body: {item: makeItem(99, 15, '65600'), stainIds: [0, 0]}}};
  assert.equal(detectSimpleSingleSlotArmorDelta({slots: {}}, comboW), null);
  const rCombo = await commitWardrobeDelta({
    viewport: vpSlot,
    prevWardrobe: {slots: {}},
    nextWardrobe: comboW,
    mode: 'actor',
    hasRenderedOnce: true,
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rCombo.incremental, false);
  assert.equal(fallbackCalls, 2);

  // 5) Error in setActorEquipmentSlot safely falls back to full loadScene
  const rErr = await commitWardrobeDelta({
    viewport: {setActorEquipmentSlot: async () => { throw new Error('unsupported'); }},
    prevWardrobe: prevW,
    nextWardrobe: nextW,
    mode: 'actor',
    hasRenderedOnce: true,
    fallback: async () => { fallbackCalls++; },
  });
  assert.equal(rErr.incremental, false);
  assert.equal(rErr.fallbackAfterError, true);
  assert.equal(fallbackCalls, 3);
});
