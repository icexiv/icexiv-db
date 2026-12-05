const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('describeCapabilities reflects actual item capabilities', async () => {
  const {describeCapabilities} = await import('../src/client/preview-scene-builder.js');
  const actors = {'6-0': {sklb: 'chara/human/c1301/skeleton/base/b0001/skl_c1301b0001.sklb'}, '6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb'}};
  const stains = {'1': {name: '素雪白', color: '#e4dfd0', shade: 2}};

  const furn = describeCapabilities({kind: 'indoor', housingKey: 42}, {actors, stains});
  assert.equal(furn.hasTryOn, false);
  assert.equal(furn.dyeChannels, 0);
  assert.equal(furn.subLabels, null);
  assert.equal(furn.canUseActor, false);

  const wep = describeCapabilities({kind: 'weapon', modelMain: '100', modelSub: '200', dyeCount: 2}, {actors, stains});
  assert.equal(wep.hasTryOn, true);
  assert.equal(wep.tryLabel, '试穿');
  assert.equal(wep.dyeChannels, 2);
  assert.deepEqual(wep.subLabels, ['主件', '副件']);

  const mount = describeCapabilities({kind: 'mount', modelChara: [1, 10, 1, 1]}, {
    actors,
    mountMeta: {seats: [{index: 0, riders: {'6-1': {scale: 1}}}]},
  });
  assert.equal(mount.hasTryOn, true);
  assert.equal(mount.tryLabel, '骑乘');
});

test('buildPreviewScene builds equipment try-on, weapon standalone, and native customize appearance', async () => {
  const {buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const baseActor = {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb', customize: new Array(26).fill(0), equipment: []};
  const actors = {'6-1': baseActor};

  // Undyed standalone weapon preserves resident VFX asset kind
  const wepRaw = await buildPreviewScene(
    {kind: 'weapon', itemId: 10, modelMain: '65537'},
    {mode: 'standalone', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {actors},
  );
  assert.equal(wepRaw.scene.entities[0].asset.kind, 'weapon');
  assert.equal(wepRaw.scene.entities[0].asset.resident, true);

  // Dyed standalone weapon switches to object spec with stainIds
  const wepDyed = await buildPreviewScene(
    {kind: 'weapon', itemId: 10, modelMain: '65537'},
    {mode: 'standalone', race: '6', gender: 1, subIndex: 0, stainIds: [12, 0], colorIdx: null, extraOn: false},
    {actors},
  );
  assert.equal(wepDyed.scene.entities[0].asset.kind, 'object');
  assert.deepEqual(wepDyed.scene.entities[0].asset.spec.stainIds, [12, 0]);

  // Head equipment try-on recommends head camera preset and uses wear attachment
  const hat = await buildPreviewScene(
    {kind: 'equipment', itemId: 708, slot: 3, modelMain: '65565'},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [1, 2], colorIdx: null, extraOn: false},
    {actors},
  );
  assert.equal(hat.recommendedPreset, 'head');
  assert.deepEqual(hat.scene.attachments, [{kind: 'wear', parent: 'wearer', child: 'gear'}]);
  assert.deepEqual(hat.scene.entities[1].asset.piece.stainIds, [1, 2]);

  // Hair customize uses native viewport appearance payload
  const hair = await buildPreviewScene(
    {kind: 'customize', featureKind: 'hair', featureId: 120},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: 90, extraOn: true},
    {actors},
  );
  assert.equal(hair.recommendedPreset, 'head');
  assert.deepEqual(hair.scene.entities[0].asset.appearance, {kind: 'hair', feature: 120, color: 90, highlight: 90});

  // Facepaint customize uses native viewport appearance payload
  const paint = await buildPreviewScene(
    {kind: 'customize', featureKind: 'facepaint', featureId: 33},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: 12, extraOn: true},
    {actors},
  );
  assert.deepEqual(paint.scene.entities[0].asset.appearance, {kind: 'facePaint', feature: 33, color: 12, flip: true});
});

test('unified timeline projection preserves entity-anim clips and continuous resident VFX tracks', async t => {
  const sdkTimeline = path.join(ROOT, 'static/model-sdk/icexiv-timeline.js');
  if (!fs.existsSync(sdkTimeline)) {
    t.skip('local static/model-sdk/icexiv-timeline.js not installed');
    return;
  }
  const {projectTimeline, buildTimelineTracks} = await import(pathToFileURL(sdkTimeline).href);
  const data = {
    duration: 2.66,
    loopRange: null,
    hasFiniteDuration: true,
    hasContinuous: true,
    roots: [
      {
        name: '骨骼动画 · idle',
        label: '骨骼动画',
        kind: 'anim',
        range: [0, 2.66],
        contentDuration: 2.66,
        enabled: true,
        toggleable: false,
        clips: [{name: 'idle', duration: 2.66}, {name: 'run', duration: 0.8}],
        activeClip: 'idle',
        meta: {type: 'entity-anim', entity: 'wearer'},
        children: [],
      },
      {
        name: '常驻特效 · 2 组粒子',
        label: '常驻特效',
        kind: 'resident',
        continuous: true,
        range: [0, 2.66],
        contentDuration: 2.66,
        enabled: true,
        toggleable: true,
        replayable: true,
        meta: {type: 'resident', entity: 'item', count: 2},
        children: [],
      },
    ],
  };

  const roots = projectTimeline(data);
  const rows = buildTimelineTracks(roots, new Set());
  assert.equal(rows.length, 2);
  assert.equal(rows[0].node.clips.length, 2);
  assert.equal(rows[0].node.activeClip, 'idle');
  assert.equal(rows[1].node.continuous, true);
  assert.equal(rows[1].node.toggleable, true);
  assert.equal(rows[1].node.replayable, true);
});

test('a multi-emote book only loads the selected target timeline from item-keyed programs', async () => {
  const {previewChoices, loadEmoteProgram} = await import('../src/client/preview-scene-builder.js');
  const book = {kind: 'emote', itemId: 30111, emotes: [
    {emote: 207, name: '看书', timelines: [[7357, 'emote_sp/sp23']]},
    {emote: 296, name: '认真看书', timelines: [[8164, 'emote_sp/sp71_loop']]},
  ]};
  const choices = previewChoices(book);
  assert.deepEqual(choices.map(c => c.spec.emote), [207, 296]);
  const source = {readJson: async path => {
    assert.equal(path, '_actions/30111.json');
    return {bundle: {entry: 'chara/action/emote_sp/sp23.tmb', timeline: 7357}};
  }};
  assert.equal((await loadEmoteProgram(source, choices[0].spec)).bundle.timeline, 7357);
  await assert.rejects(loadEmoteProgram(source, choices[1].spec), {name: 'NotFoundError'});
});

test('an outfit defaults to all members on one actor and also offers each original equipment recipe', async () => {
  const {previewChoices, describeCapabilities, buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const members = [[2642, 3], [2965, 4], [3747, 8]].map(([id, slot]) => ({
    kind: 'equipment', itemId: id, name: String(id), slot, modelMain: '65537',
  }));
  const outfit = {kind: 'outfit', itemId: 45094, members};
  const choices = previewChoices(outfit);
  assert.deepEqual(choices.map(c => c.spec), [outfit, ...members]);
  assert.equal(describeCapabilities(outfit).actorOnly, true);
  const {scene} = await buildPreviewScene(outfit, {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0]}, {
    actors: {'6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb'}},
  });
  assert.deepEqual(scene.entities.slice(1).map(e => e.asset.piece.itemId), [2642, 2965, 3747]);
  assert.deepEqual(scene.attachments, members.map(m => ({kind: 'wear', parent: 'wearer', child: `gear:${m.itemId}`})));
});

test('mount preview auto-attaches resident mount.pap animation when present in VFS', async () => {
  const {buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const existing = new Set(['chara/monster/m0997/animation/a0001/bt_common/resident/mount.pap']);
  const source = {exists: async p => existing.has(p)};
  const actors = {'6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb', customize: new Array(26).fill(0), equipment: []}};
  const mountMeta = {
    capacity: 1,
    seats: [{
      index: 0,
      anchor: 'n_mount',
      offset: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
      riders: {'6-1': {scale: 1, motion: {clip: {pap: 'rider.pap', record: 'cbnm_mt_id0'}, clock: 'parent', followRecords: {cbnm_id0: 'cbnm_mt_id0'}}}},
    }],
  };
  const mountedScene = (base, _meta, occupants) => ({
    entities: [...base.entities, ...occupants.map(o => ({id: o.id, asset: {kind: 'actor', ...o.actor}}))],
    attachments: [{parent: 'item', child: occupants[0].id, anchor: 'n_mount'}],
  });

  const standalone = await buildPreviewScene(
    {kind: 'mount', itemId: 52259, target: 420, modelChara: [3, 997, 1, 1]},
    {mode: 'standalone', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {actors, mountMeta, source, sdk: {mountedScene}},
  );
  assert.deepEqual(standalone.scene.entities[0].asset.animation, {
    pap: 'chara/monster/m0997/animation/a0001/bt_common/resident/mount.pap',
    record: 'auto',
  });

  const riding = await buildPreviewScene(
    {kind: 'mount', itemId: 52259, target: 420, modelChara: [3, 997, 1, 1]},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {actors, mountMeta, source, sdk: {mountedScene}},
  );
  assert.deepEqual(riding.scene.entities[0].asset.animation, {
    pap: 'chara/monster/m0997/animation/a0001/bt_common/resident/mount.pap',
    record: 'auto',
  });
  assert.equal(riding.scene.entities[1].id, 'rider:0');
});

test('companion preview auto-attaches resident monster.pap animation when present in VFS', async () => {
  const {buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const existing = new Set(['chara/monster/m8324/animation/a0001/bt_common/resident/monster.pap']);
  const source = {exists: async p => existing.has(p)};
  const {scene} = await buildPreviewScene(
    {kind: 'companion', itemId: 28624, target: 359, modelChara: [3, 8324, 1, 1]},
    {mode: 'standalone', race: '1', gender: 0, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {source},
  );
  assert.deepEqual(scene.entities[0].asset.animation, {
    pap: 'chara/monster/m8324/animation/a0001/bt_common/resident/monster.pap',
    record: 'auto',
  });
});

test('emote preview resolves per-actor program preview and falls back on -1 index', async () => {
  const {buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const actors = {
    '6-0': {sklb: 'chara/human/c1301/skeleton/base/b0001/skl_c1301b0001.sklb', customize: new Array(26).fill(0), equipment: []},
    '6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb', customize: new Array(26).fill(0), equipment: []},
  };
  const actionMeta = {
    actorPrograms: {'6-0': -1, '6-1': 0},
    bundle: {clips: [{name: 'cbem_sp03_m'}]},
    preview: {units_per_second: 30, bindings: [], enabled_tracks: [['c0101/sp03.pap', 6]]},
    programs: [{
      bundle: {clips: [{name: 'cbem_sp03_f'}]},
      preview: {units_per_second: 30, bindings: [], enabled_tracks: [['c0801/sp03.pap', 6]]},
    }],
  };

  const fem = await buildPreviewScene(
    {kind: 'emote', itemId: 16041},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {actors, actionMeta},
  );
  assert.deepEqual(fem.scene.actions[0].program, actionMeta.programs[0].bundle);
  assert.deepEqual(fem.scene.actions[0].preview, actionMeta.programs[0].preview);

  const male = await buildPreviewScene(
    {kind: 'emote', itemId: 16041},
    {mode: 'actor', race: '6', gender: 0, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {actors, actionMeta},
  );
  assert.deepEqual(male.scene.actions[0].program, actionMeta.bundle);
  assert.deepEqual(male.scene.actions[0].preview, actionMeta.preview);
});
