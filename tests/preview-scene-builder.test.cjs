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

  // Dyed standalone weapon keeps the flattened weapon asset with stainIds
  const wepDyed = await buildPreviewScene(
    {kind: 'weapon', itemId: 10, modelMain: '65537'},
    {mode: 'standalone', race: '6', gender: 1, subIndex: 0, stainIds: [12, 0], colorIdx: null, extraOn: false},
    {actors},
  );
  assert.equal(wepDyed.scene.entities[0].asset.kind, 'weapon');
  assert.deepEqual(wepDyed.scene.entities[0].asset.stainIds, [12, 0]);

  // Head equipment try-on recommends head camera preset and uses wear attachment
  const hat = await buildPreviewScene(
    {kind: 'equipment', itemId: 708, slot: 3, modelMain: '65565'},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [1, 2], colorIdx: null, extraOn: false},
    {actors},
  );
  assert.equal(hat.recommendedPreset, 'head');
  assert.deepEqual(hat.scene.attachments, [{kind: 'wear', parent: 'wearer', child: 'gear'}]);
  assert.deepEqual(hat.scene.entities[1].asset.stainIds, [1, 2]);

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

test('a multi-emote book loads each selected emote from emoteId-keyed _emotes/<id>.json', async () => {
  const {previewChoices, loadEmoteProgram} = await import('../src/client/preview-scene-builder.js');
  const book = {kind: 'emote', itemId: 30111, emotes: [
    {emote: 207, name: '看书', timelines: [[7357, 'emote_sp/sp23']]},
    {emote: 296, name: '认真看书', timelines: [[8164, 'emote_sp/sp71_loop']]},
  ]};
  const choices = previewChoices(book);
  assert.deepEqual(choices.map(c => c.spec.emote), [207, 296]);
  const manifests = {
    '_emotes/207.json': {emote: 207, programs: [{bundle: {entry: 'chara/action/emote_sp/sp23.tmb', timeline: 7357}}]},
    '_emotes/296.json': {emote: 296, programs: [{bundle: {entry: 'chara/action/emote_sp/sp71_loop.tmb', timeline: 8164}}]},
  };
  const source = {
    readJson: async path => {
      if (!manifests[path]) throw new DOMException(path, 'NotFoundError');
      return manifests[path];
    },
  };
  assert.equal((await loadEmoteProgram(source, choices[0].spec)).programs[0].bundle.timeline, 7357);
  assert.equal((await loadEmoteProgram(source, choices[1].spec)).programs[0].bundle.timeline, 8164);
  await assert.rejects(
    loadEmoteProgram(source, {kind: 'emote', emote: 999, timelines: [[1, 'emote/missing']]}),
    {name: 'NotFoundError'},
  );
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
  assert.deepEqual(scene.entities.slice(1).map(e => e.asset.itemId), [2642, 2965, 3747]);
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
  assert.equal(male.recommendedPreset, 'full');

  // Facial expression emote uses head camera preset
  const facial = await buildPreviewScene(
    {kind: 'emote', emote: 69, category: 3, name: '表情：微笑'},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {actors, actionMeta: {...actionMeta, recommendedPreset: 'head'}},
  );
  assert.equal(facial.recommendedPreset, 'head');

  // Weapon-stance emote mounts default sword + shield onto the actor entity
  const {actors: wActors, source: wSource, files: wFiles} = weaponFixtures();
  const buildSwdWtd = () => {
    const entries = [[101, 'sld'], [201, 'swd']];
    const buf = new ArrayBuffer(4 + entries.length * 8);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    view.setUint16(0, 1, true);
    view.setUint16(2, entries.length, true);
    entries.forEach(([start, tag], i) => {
      view.setUint32(4 + i * 8, start, true);
      [...tag].reverse().forEach((ch, k) => { bytes[8 + i * 8 + k] = ch.charCodeAt(0); });
    });
    return bytes;
  };
  const buildSwdAtch = () => {
    const rows = [
      {tag: 'swd', mirrorBit: false, bone: 'n_buki_r'},
      {tag: 'sld', mirrorBit: true, bone: 'n_buki_tate_l'},
    ];
    const start = 36 + 4 * rows.length;
    const strOffs = [];
    let cur = start + 32 * rows.length * 2;
    const encs = rows.map(r => {
      const enc = new TextEncoder().encode(`${r.bone}\0`);
      strOffs.push(cur);
      cur += enc.length;
      return enc;
    });
    const buf = new ArrayBuffer(cur);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    view.setUint16(0, rows.length, true);
    view.setUint16(2, 2, true);
    rows.forEach((r, i) => {
      [...r.tag].reverse().forEach((ch, k) => { bytes[4 + i * 4 + k] = ch.charCodeAt(0); });
      if (r.mirrorBit) view.setUint32(4 + 4 * rows.length, view.getUint32(4 + 4 * rows.length, true) | (1 << i), true);
      const pos = start + 32 * (i * 2);
      view.setUint32(pos, strOffs[i], true);
      view.setFloat32(pos + 4, 1.0, true);
      bytes.set(encs[i], strOffs[i]);
    });
    return bytes;
  };
  wFiles.set('chara/xls/weapontype/attach.wtd', buildSwdWtd());
  wFiles.set('chara/xls/attachoffset/c1401.atch', buildSwdAtch());
  wFiles.set('chara/weapon/w0201/obj/body/b0010/model/w0201b0010.mdl', new Uint8Array([1]));
  wFiles.set('chara/weapon/w0101/obj/body/b0011/model/w0101b0011.mdl', new Uint8Array([1]));
  const stance = await buildPreviewScene(
    {kind: 'emote', emote: 121, name: '准备战斗'},
    {mode: 'actor', race: '6', gender: 1, subIndex: 0, stainIds: [0, 0], colorIdx: null, extraOn: false},
    {
      actors: wActors,
      source: wSource,
      actionMeta: {
        ...actionMeta,
        weapon: {style: 'bt_swd_sld', main: '4295622857', sub: '4295688293', drawn: true},
      },
    },
  );
  assert.deepEqual(stance.scene.entities.map(e => e.id), ['actor', 'weapon:main', 'weapon:off']);
  assert.deepEqual(stance.scene.attachments.map(a => [a.parent, a.child, a.anchor]), [
    ['actor', 'weapon:main', 'n_buki_r'],
    ['actor', 'weapon:off', 'n_buki_tate_l'],
  ]);
});

test('NPC preview builds humanoid actor (adult & BodyType 4 child) with 1-based Face conversion and non-humanoid chara', async () => {
  const {describeCapabilities, buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const baseCust = [2, 1, 1, 50, 3, 3, 105, 0, 82, 53, 43, 0, 1, 0, 0, 0, 0, 0, 0, 0, 39, 25, 0, 50, 0, 0];
  const npcCust = [2, 1, 1, 50, 4, 3, 1, 129, 40, 21, 5, 146, 12, 0, 4, 21, 0, 0, 0, 128, 41, 50, 1, 100, 4, 172];
  const actors = {
    '2-1': {
      sklb: 'chara/human/c0601/skeleton/base/b0001/skl_c0601b0001.sklb',
      pap: 'chara/human/c0601/animation/a0001/bt_common/resident/idle.pap',
      customize: baseCust,
      equipment: [],
    },
  };
  const existing = new Set([
    'chara/human/c0601/obj/face/f0003/model/c0601f0003_fac.mdl',
    'chara/equipment/e0005/e0005.imc',
    'chara/equipment/e0005/model/c0601e0005_glv.mdl',
  ]);
  const source = {exists: async p => existing.has(p)};
  const humanoidSpec = {
    kind: 'npc',
    npcKind: 'humanoid',
    npcId: 1000100,
    name: '缪恩',
    customize: npcCust,
    scale: 1,
    bodyType: 1,
    equipment: [
      {slot: 4, label: '身体', modelMain: String(9066 | (1 << 16)), stainIds: [0, 0]},
      {slot: 5, label: '手部', modelMain: String(5 | (117 << 16)), stainIds: [1, 0]},
    ],
  };
  const caps = describeCapabilities(humanoidSpec, {actors});
  assert.equal(caps.actorOnly, true);
  assert.deepEqual(caps.availRaces, []);

  const built = await buildPreviewScene(humanoidSpec, {mode: 'actor', extraOn: true}, {actors, source});
  assert.equal(built.scene.entities[0].asset.kind, 'actor');
  // ENpcBase Face=3 maps to 0-based head=2 (f0003); hair h0001 missing so fell back to baseCust[6]=105!
  assert.equal(built.scene.entities[0].asset.customize[5], 2);
  assert.equal(built.scene.entities[0].asset.customize[6], 105);
  assert.equal(built.scene.entities[0].asset.customize[8], 40);
  // Available equipment (e0005 glv) is worn; unavailable e9066 is skipped with a transparent notice.
  assert.equal(built.scene.entities.length, 2);
  assert.equal(built.scene.entities[1].id, 'gear:5');
  assert.deepEqual(built.scene.attachments, [{kind: 'wear', parent: 'wearer', child: 'gear:5'}]);
  assert.match(built.notice, /发型 h0001/);
  assert.match(built.notice, /身体 e9066/);

  // BodyType=4 child NPC (Alisaie c0604, Face=201 -> f0201 -> head=200, Hair=201)
  const alisaieFiles = new Set([
    'chara/human/c0604/skeleton/base/b0001/skl_c0604b0001.sklb',
    'chara/human/c0104/skeleton/base/b0001/skl_c0104b0001.sklb',
    'chara/human/c0104/animation/a0001/bt_common/resident/idle.pap',
    'chara/human/c0604/obj/face/f0201/model/c0604f0201_fac.mdl',
    'chara/human/c0604/obj/hair/h0201/model/c0604h0201_hir.mdl',
    'chara/equipment/e9059/e9059.imc',
    'chara/equipment/e9059/model/c0604e9059_top.mdl',
  ]);
  const alisaieSpec = {
    kind: 'npc',
    npcKind: 'humanoid',
    npcId: 1007684,
    name: '阿莉塞',
    customize: [2, 1, 4, 255, 3, 201, 201, 1, 0, 146, 0, 0, 0, 0, 0, 146, 0, 0, 0, 0, 0, 50, 1, 50, 0, 0],
    scale: 0.97,
    bodyType: 4,
    equipment: [
      {slot: 4, label: '身体', modelMain: String(9059 | (1 << 16)), stainIds: [0, 0]},
    ],
  };
  const alisaieBuilt = await buildPreviewScene(
    alisaieSpec,
    {mode: 'actor', extraOn: true},
    {actors, source: {exists: async p => alisaieFiles.has(p)}},
  );
  assert.equal(alisaieBuilt.scene.entities[0].asset.sklb, 'chara/human/c0604/skeleton/base/b0001/skl_c0604b0001.sklb');
  assert.equal(alisaieBuilt.scene.entities[0].asset.poseSklb, 'chara/human/c0104/skeleton/base/b0001/skl_c0104b0001.sklb');
  assert.equal(alisaieBuilt.scene.entities[0].asset.pap, 'chara/human/c0104/animation/a0001/bt_common/resident/idle.pap');
  assert.equal(alisaieBuilt.scene.entities[0].asset.record, 0);
  assert.equal(alisaieBuilt.scene.entities[0].asset.customize[2], 4);
  assert.equal(alisaieBuilt.scene.entities[0].asset.customize[3], 50);
  assert.equal(alisaieBuilt.scene.entities[0].asset.customize[5], 200);
  assert.equal(alisaieBuilt.scene.entities[1].id, 'gear:4');
  assert.equal(alisaieBuilt.notice, undefined);

  const charaSpec = {
    kind: 'npc',
    npcKind: 'chara',
    npcId: 1000063,
    name: '邮差莫古力',
    modelChara: [2, 1013, 1, 1],
    scale: 1.2,
  };
  const charaSource = {
    exists: async p => p === 'chara/demihuman/d1013/obj/equipment/e0001/model/d1013e0001_top.mdl',
  };
  const charaBuilt = await buildPreviewScene(charaSpec, {mode: 'standalone'}, {source: charaSource});
  assert.equal(charaBuilt.fullCamera, undefined);
  assert.equal(charaBuilt.scene.entities[0].asset.kind, 'chara');
  assert.equal(charaBuilt.scene.entities[0].asset.isDemihuman, true);
  assert.equal(charaBuilt.scene.entities[0].transform[0], 1.2);
});

function weaponFixtures() {

  const buildWtd = entries => {
    const buf = new ArrayBuffer(4 + entries.length * 8);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    view.setUint16(0, 1, true);
    view.setUint16(2, entries.length, true);
    entries.forEach(([start, tag], i) => {
      view.setUint32(4 + i * 8, start, true);
      [...tag].reverse().forEach((ch, k) => { bytes[8 + i * 8 + k] = ch.charCodeAt(0); });
    });
    return bytes;
  };

  const buildAtch = rows => {
    const stateCount = 6;
    const strings = [];
    const strOffsets = new Map();
    let cursor = 36 + 4 * rows.length + 32 * rows.length * stateCount;
    const intern = str => {
      if (!str) return 0;
      if (strOffsets.has(str)) return strOffsets.get(str);
      const off = cursor;
      strOffsets.set(str, off);
      const enc = new TextEncoder().encode(`${str}\0`);
      strings.push({off, enc});
      cursor += enc.length;
      return off;
    };
    rows.forEach(r => r.states.forEach(s => { if (s?.bone) intern(s.bone); }));
    const buf = new ArrayBuffer(cursor);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    view.setUint16(0, rows.length, true);
    view.setUint16(2, stateCount, true);
    const maskOff = 4 + 4 * rows.length;
    const start = 36 + 4 * rows.length;
    rows.forEach((r, i) => {
      [...r.tag].reverse().forEach((ch, k) => { bytes[4 + i * 4 + k] = ch.charCodeAt(0); });
      if (r.mirrorBit) {
        const wOff = maskOff + ((i >> 5) << 2);
        view.setUint32(wOff, view.getUint32(wOff, true) | (1 << (i & 31)), true);
      }
      r.states.forEach((st, j) => {
        if (!st) return;
        const pos = start + 32 * (i * stateCount + j);
        view.setUint32(pos, intern(st.bone), true);
        view.setFloat32(pos + 4, st.scale, true);
        view.setFloat32(pos + 8, st.pos?.[0] ?? 0, true);
        view.setFloat32(pos + 12, st.pos?.[1] ?? 0, true);
        view.setFloat32(pos + 16, st.pos?.[2] ?? 0, true);
        view.setFloat32(pos + 20, st.rot?.[0] ?? 0, true);
        view.setFloat32(pos + 24, st.rot?.[1] ?? 0, true);
        view.setFloat32(pos + 28, st.rot?.[2] ?? 0, true);
      });
    });
    strings.forEach(({off, enc}) => bytes.set(enc, off));
    return bytes;
  };

  const buildPap = names => {
    const infoOffset = 26;
    const buf = new ArrayBuffer(infoOffset + names.length * 40);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    bytes.set([0x70, 0x61, 0x70, 0x20], 0);
    view.setUint16(8, names.length, true);
    view.setUint32(14, infoOffset, true);
    names.forEach((n, i) => bytes.set(new TextEncoder().encode(n), infoOffset + i * 40));
    return bytes;
  };

  const attachWtd = buildWtd([
    [601, '2bw'], [675, 'qvr'], [1601, 'clg'], [1704, '2bk'], [2201, '2kt'], [2251, 'ksh'],
    [2701, '2ff'], [3001, 'bld'], [3051, 'bll'], [5001, 'saw'], [5061, 'csr'], [5081, 'tbl'],
  ]);
  const motionWtd = buildWtd([
    [601, '2bw'], [675, 'emp'], [1601, 'clw'], [1704, '2bk'], [2201, '2kt'], [2251, 'emp'],
    [2701, '2ff'], [3001, 'bld'], [3051, 'bld'], [5001, 'wod'], [5061, 'emp'], [8041, 'bld'],
  ]);
  const c1401Atch = buildAtch([
    {tag: '2ff', mirrorBit: false, states: [{bone: 'n_throw', scale: 0.85}, {bone: 'j_buki_sebo_l', scale: 0.75}]},
    {tag: '2bw', mirrorBit: false, states: [{bone: 'n_buki_l', scale: 0.85}, {bone: 'j_buki_sebo_r', scale: 0.75}]},
    {tag: 'qvr', mirrorBit: true, states: [{bone: 'j_buki_sebo_r', scale: 0.85}, {bone: 'j_buki_sebo_r', scale: 0.85}]},
    {tag: 'clg', mirrorBit: false, states: [{bone: 'j_te_r', scale: 0.85}, {bone: 'j_te_r', scale: 0.85}]},
    {tag: '2bk', mirrorBit: false, states: [{bone: 'n_buki_l', scale: 1}, {bone: 'j_kosi', scale: 1}]},
    {tag: '2kt', mirrorBit: false, states: [{bone: 'n_buki_r', scale: 0.85}, {bone: 'j_buki_kosi_l', scale: 0.75}]},
    {tag: 'ksh', mirrorBit: true, states: [{bone: 'j_buki_kosi_l', scale: 0.75}, {bone: 'j_buki_kosi_l', scale: 0.75}]},
    {tag: 'bld', mirrorBit: false, states: [{bone: 'n_buki_r', scale: 0.85}, {bone: 'j_buki_sebo_l', scale: 0.75}, null, null, null, {bone: 'n_buki_r', scale: 0.85}]},
    {tag: 'bll', mirrorBit: true, states: [{bone: 'n_buki_l', scale: 0.85}, {bone: 'j_buki_sebo_l', scale: 0.75}, null, null, null, {bone: 'n_buki_r', scale: 0.85}]},
    {tag: 'saw', mirrorBit: false, states: [{bone: 'n_buki_r', scale: 0.85}, {bone: 'j_buki_kosi_l', scale: 0.75}]},
    {tag: 'csr', mirrorBit: false, states: [{bone: 'n_buki_r', scale: 0.82}, {bone: 'j_buki_kosi_l', scale: 0}]},
    {tag: 'tbl', mirrorBit: false, states: [{bone: 'n_root', scale: 0.88}, {bone: 'n_root', scale: 0.88}]},
  ]);

  const files = new Map([
    ['chara/xls/weapontype/attach.wtd', attachWtd],
    ['chara/xls/weapontype/motion.wtd', motionWtd],
    ['chara/xls/attachoffset/c1401.atch', c1401Atch],
    ['chara/human/c0101/skeleton/base/b0001/skl_c0101b0001.sklb', new Uint8Array([1])],
    ['chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb', new Uint8Array([1])],
    ['chara/human/c0101/animation/a0001/bt_2ff_emp/resident/idle.pap', buildPap(['cbbm_id0'])],
    ['chara/human/c1401/animation/a0001/bt_common/resident/idle.pap', buildPap(['cbnm_id0'])],
    ['chara/human/c0101/animation/a0001/bt_2bw_emp/resident/idle.pap', buildPap(['cbbm_id0'])],
    ['chara/human/c0101/animation/a0001/bt_clw_clw/resident/idle.pap', buildPap(['cbbm_id0'])],
    ['chara/human/c0101/animation/a0001/bt_2kt_emp/resident/idle.pap', buildPap(['cbbm_id0'])],
    ['chara/human/c0101/animation/a0001/bt_bld_bld/resident/idle.pap', buildPap(['cbbm_id0'])],
    ['chara/human/c0101/animation/a0001/bt_bld_bld/resident/style1.pap', buildPap(['cbbm_id0_style1'])],
    ['chara/human/c0101/animation/a0001/bt_wod_emp/resident/craft.pap', buildPap(['cblm_id0_m_2lp', 'cblm_id0_s_2lp'])],
    ['chara/human/c0101/animation/a0001/bt_2bk_emp/resident/idle.pap', buildPap(['cbbm_id0'])],
    ['chara/weapon/w1704/skeleton/base/b0001/skl_w1704b0001.sklb', new Uint8Array([1])],
    ['chara/weapon/w1704/animation/a0001/wp_common/resident/weapon.pap', buildPap(['cbnw_id0', 'cbbw_id0'])],
    ['chara/weapon/w2701/skeleton/base/b0001/skl_w2701b0001.sklb', new Uint8Array([1])],
    ['chara/weapon/w2701/animation/a0001/wp_common/resident/weapon.pap', buildPap(['cbnw_id0', 'cbbw_id0', 'cbbw_activ', 'cbbw_deact'])],
    // Legacy bow w0601 has weapon.pap without *id0* records -> must gracefully omit motion
    ['chara/weapon/w0601/skeleton/base/b0001/skl_w0601b0001.sklb', new Uint8Array([1])],
    ['chara/weapon/w0601/animation/a0001/wp_common/resident/weapon.pap', buildPap(['cbbw_bow_1'])],
  ]);

  const source = {
    exists: async p => files.has(p),
    read: async p => {
      if (!files.has(p)) throw new DOMException(p, 'NotFoundError');
      return files.get(p);
    },
  };
  const actors = {'6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb', customize: new Array(26).fill(0), equipment: []}};

  return {actors, source, files};
}

test('NPC weapons follow stance and keep static parts without weapon.pap', async () => {
  const {buildPreviewScene, weaponMdlPath} = await import('../src/client/preview-scene-builder.js');
  const {actors, source, files} = weaponFixtures();
  const spec = {
    kind: 'npc', npcKind: 'humanoid', customize: [6, 1, 1, 50, 1, ...new Array(21).fill(0)],
    mainHand: {modelMain: '4295034536', stainIds: [3, 0]},
    offHand: {modelMain: '2251'},
  };
  for (const hand of [spec.mainHand, spec.offHand]) files.set(weaponMdlPath(hand.modelMain), new Uint8Array());
  const stowed = await buildPreviewScene(spec, {mode: 'actor'}, {actors, source});
  const [, book, sheath] = stowed.scene.entities;
  assert.equal(stowed.poseContext.activeStance, 'stowed');
  assert.equal(stowed.scene.attachments[0].anchor, 'j_kosi');
  assert.equal(book.motion.clip.record, 'cbnw_id0');
  assert.equal(book.motion.clock, 'scene');
  assert.deepEqual(book.asset.stainIds, [3, 0]);
  assert.equal(sheath.id, 'weapon:off');
  assert.equal(sheath.motion, undefined);
  const drawn = await buildPreviewScene(spec, {mode: 'actor', weaponStance: 'drawn'}, {actors, source});
  assert.equal(drawn.scene.entities[0].asset.record, 'cbbm_id0');
  assert.equal(drawn.scene.attachments[0].anchor, 'n_buki_l');
  assert.equal(drawn.scene.entities[1].motion.clip.record, 'cbbw_id0');
  assert.equal(drawn.scene.entities[1].asset.resident, true);

  const staticOnly = await buildPreviewScene({...spec, mainHand: undefined}, {mode: 'actor'}, {actors, source});
  assert.equal(staticOnly.scene.entities[1].id, 'weapon:off');
  assert.equal(staticOnly.scene.entities[1].motion, undefined);
});

test('NPC and try-on playback prefer wearer over a one-frame weapon clip', async () => {
  const {preferWearerTransport} = await import('../src/client/preview-scene-builder.js');
  for (const id of ['weapon:main', 'item']) {
    const animations = {[id]: {duration: 1 / 30}, wearer: {duration: 6}};
    const controls = {transport: id, animations};
    const viewport = {
      async setTransportEntity(transport) {
        this.sceneControls = {transport, animations, playback: animations[transport]};
      },
    };
    const result = await preferWearerTransport(viewport, controls);
    assert.equal(result.transport, 'wearer');
    assert.equal(result.playback.duration, 6);
    assert.equal(await preferWearerTransport({}, result), result);
  }
});

test('weapon try-on builds drawn/stowed stances, paired weapons, Monk gloves, bows, offhands, and scene props', async () => {
  const {buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const {actors, source} = weaponFixtures();

  // 1. SGE #48190 defaults to drawn battle_idle on n_throw with cbbw_id0 & resident:true
  const sgeDrawn = await buildPreviewScene(
    {kind: 'weapon', itemId: 48190, category: 109, slot: 13, modelMain: '8590592653'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0]},
    {actors, source},
  );
  assert.equal(sgeDrawn.scene.entities[0].asset.record, 'cbbm_id0');
  assert.equal(sgeDrawn.scene.entities[1].asset.resident, true);
  assert.equal(sgeDrawn.scene.entities[1].motion.clip.record, 'cbbw_id0');
  assert.equal(sgeDrawn.scene.entities[1].motion.clock, 'scene');
  assert.equal(sgeDrawn.scene.attachments[0].anchor, 'n_throw');

  // SGE stowed moves to j_buki_sebo_l with cbnw_id0 & resident:false
  const sgeStowed = await buildPreviewScene(
    {kind: 'weapon', itemId: 48190, category: 109, slot: 13, modelMain: '8590592653'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'stowed', poseId: 'idle'},
    {actors, source},
  );
  assert.equal(sgeStowed.scene.entities[0].asset.record, 'cbnm_id0');
  assert.equal(sgeStowed.scene.entities[1].asset.resident, false);
  assert.equal(sgeStowed.scene.entities[1].motion.clip.record, 'cbnw_id0');
  assert.equal(sgeStowed.scene.attachments[0].anchor, 'j_buki_sebo_l');

  // 2. Legacy Bow w0601 + quiver: paired sub mounted, atr_arrow hidden when stowed, no broken motion
  const bowStowed = await buildPreviewScene(
    {kind: 'weapon', itemId: 166, category: 4, slot: 13, modelMain: '601', modelSub: '675'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'stowed'},
    {actors, source},
  );
  assert.equal(bowStowed.scene.entities.length, 3); // wearer + bow + quiver
  assert.deepEqual(bowStowed.scene.entities[1].asset.hiddenAttributes, ['atr_arrow']);
  assert.equal(bowStowed.scene.entities[1].motion, undefined);
  assert.equal(bowStowed.scene.attachments[1].anchor, 'j_buki_sebo_r');

  // 3. Monk glove-type weapon (#39921 w1601 + e8818) wears gear:glv + mounts both hands (j_te_r / j_te_l)
  const monk = await buildPreviewScene(
    {kind: 'weapon', itemId: 39921, category: 1, slot: 13, modelMain: '8590526017', modelSub: '74354'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0]},
    {actors, source},
  );
  assert.deepEqual(monk.scene.entities.map(e => e.id), ['wearer', 'gear:glv', 'item', 'item:sub']);
  assert.equal(monk.scene.entities[1].asset.kind, 'equipment');
  assert.equal(monk.scene.entities[1].asset.equipSlotCategory, 5);
  assert.equal(monk.scene.attachments[0].kind, 'wear');
  assert.equal(monk.scene.attachments[1].anchor, 'j_te_r');
  assert.equal(monk.scene.attachments[2].anchor, 'j_te_l');

  // Monk standalone subIndex=1 renders e8818 equipment glove instead of nonexistent w8818
  const monkSubStandalone = await buildPreviewScene(
    {kind: 'weapon', itemId: 39921, category: 1, slot: 13, modelMain: '8590526017', modelSub: '74354'},
    {mode: 'standalone', race: '6', gender: 1, subIndex: 1, stainIds: [0, 0]},
    {actors, source},
  );
  assert.equal(monkSubStandalone.scene.entities[0].asset.kind, 'equipment');
  assert.equal(monkSubStandalone.scene.entities[0].asset.equipSlotCategory, 5);

  // 4. VPR dual blades: normal drawn = n_buki_r + n_buki_l; style1 = both merged on n_buki_r (state 5)
  const vprDual = await buildPreviewScene(
    {kind: 'weapon', itemId: 41808, category: 110, slot: 13, modelMain: '3001', modelSub: '3051'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'drawn', poseId: 'battle_idle'},
    {actors, source},
  );
  assert.deepEqual(vprDual.scene.attachments.map(a => a.anchor), ['n_buki_r', 'n_buki_l']);

  const vprStyle1 = await buildPreviewScene(
    {kind: 'weapon', itemId: 41808, category: 110, slot: 13, modelMain: '3001', modelSub: '3051'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'drawn', poseId: 'style1'},
    {actors, source},
  );
  assert.equal(vprStyle1.scene.entities[0].asset.record, 'cbbm_id0_style1');
  assert.deepEqual(vprStyle1.scene.attachments.map(a => a.anchor), ['n_buki_r', 'n_buki_r']);

  // 5. Crafter offhand tool (csr, slot=2): visible drawn, hidden stowed without throwing
  const csrDrawn = await buildPreviewScene(
    {kind: 'weapon', itemId: 266, category: 13, slot: 2, modelMain: '5061'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'drawn'},
    {actors, source},
  );
  assert.equal(csrDrawn.scene.entities.length, 2);
  assert.equal(csrDrawn.scene.attachments[0].anchor, 'n_buki_l');

  const csrStowed = await buildPreviewScene(
    {kind: 'weapon', itemId: 266, category: 13, slot: 2, modelMain: '5061'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'stowed'},
    {actors, source},
  );
  assert.equal(csrStowed.scene.entities.length, 1); // wearer only, hidden tool omitted gracefully

  // 6. Crafter main tool + worktable (tbl): worktable omitted in battle_idle, shown in work pose
  const crpIdle = await buildPreviewScene(
    {kind: 'weapon', itemId: 259, category: 12, slot: 1, modelMain: '5001', modelSub: '5081'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'drawn', poseId: 'battle_idle'},
    {actors, source},
  );
  assert.deepEqual(crpIdle.scene.entities.map(e => e.id), ['wearer', 'item']);

  const crpWork = await buildPreviewScene(
    {kind: 'weapon', itemId: 259, category: 12, slot: 1, modelMain: '5001', modelSub: '5081'},
    {mode: 'actor', race: '6', gender: 1, stainIds: [0, 0], weaponStance: 'drawn', poseId: 'work'},
    {actors, source},
  );
  assert.deepEqual(crpWork.scene.entities.map(e => e.id), ['wearer', 'item', 'item:sub']);
  assert.equal(crpWork.scene.entities[0].asset.record, 'cblm_id0_m_2lp');
  assert.equal(crpWork.scene.attachments[1].anchor, 'n_root');
});

test('non-human NPC and ornament previews resolve idle/demihuman/monster/mount/ornament PAPs with SKLB parent & PLT fallbacks and filter w65535', async () => {
  const {buildPreviewScene, describeCapabilities} = await import('../src/client/preview-scene-builder.js');

  const buildPap = names => {
    const infoOffset = 26;
    const buf = new ArrayBuffer(Math.max(32, infoOffset + names.length * 40));
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    bytes.set([0x70, 0x61, 0x70, 0x20], 0);
    view.setUint16(8, names.length, true);
    view.setUint32(14, infoOffset, true);
    names.forEach((n, i) => bytes.set(new TextEncoder().encode(n), infoOffset + i * 40));
    return bytes;
  };

  const buildSklb1300 = (id, kind, parentId, parentKind) => {
    const buf = new ArrayBuffer(48);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);
    bytes.fill(0xff);
    bytes.set([0x62, 0x6c, 0x6b, 0x73, 0x30, 0x30, 0x33, 0x31], 0); // blks0031
    view.setUint16(20, id, true);
    view.setUint16(22, kind, true);
    if (parentId != null) {
      view.setUint16(24, parentId, true);
      view.setUint16(26, parentKind, true);
    }
    return bytes;
  };

  // Minimal PLT redirecting d1087 (kind=2, id=1087) bt_common/resident/idle -> d1087 bt_swd_emp
  const buildPltD1087 = () => {
    const entryCount = 1;
    const skelCount = 1;
    const skelStart = 16 + entryCount * 12;
    const redirStart = skelStart + skelCount * 0xa8;
    const styleOff = redirStart + 4 * 8;
    const styles = new TextEncoder().encode('bt_common\0bt_swd_emp\0');
    const papOff = styleOff + styles.length;
    const paps = new TextEncoder().encode('resident/idle\0');
    const bytes = new Uint8Array(papOff + paps.length);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, entryCount, true);
    view.setUint16(2, skelCount, true);
    view.setUint32(8, styleOff, true);
    view.setUint32(12, papOff, true);
    view.setUint32(16 + 4, 0, true);
    view.setUint32(16 + 8, 0, true);
    view.setUint32(skelStart, ((2 << 16) | 1087) >>> 0, true);
    view.setUint16(skelStart + 4, 1, true);
    view.setUint16(skelStart + 6, 0, true);
    view.setUint32(skelStart + 8, 1, true);
    view.setUint32(redirStart, ((2 << 16) | 1087) >>> 0, true);
    view.setUint16(redirStart + 4, 1, true);
    view.setUint16(redirStart + 6, 10, true); // "bt_swd_emp"
    bytes.set(styles, styleOff);
    bytes.set(paps, papOff);
    return bytes;
  };

  const files = new Map([
    // Demihuman d1013 (邮差莫古力): idle.pap preferred over demihuman.pap
    ['chara/demihuman/d1013/obj/equipment/e0001/model/d1013e0001_top.mdl', new Uint8Array([1])],
    ['chara/demihuman/d1013/animation/a0001/bt_common/resident/idle.pap', buildPap(['cbnm_id0'])],
    ['chara/demihuman/d1013/animation/a0001/bt_common/resident/demihuman.pap', buildPap(['cbnm_trn_l_lp'])],
    // Demihuman d1025: 0-record idle.pap stub skipped -> falls back to demihuman.pap
    ['chara/demihuman/d1025/obj/equipment/e0001/model/d1025e0001_top.mdl', new Uint8Array([1])],
    ['chara/demihuman/d1025/animation/a0001/bt_common/resident/idle.pap', buildPap([])],
    ['chara/demihuman/d1025/animation/a0001/bt_common/resident/demihuman.pap', buildPap(['cbbm_id0'])],
    // Monster m0575: 0-record monster.pap stub skipped -> falls back to mount.pap
    ['chara/monster/m0575/obj/body/b0001/model/m0575b0001.mdl', new Uint8Array([1])],
    ['chara/monster/m0575/animation/a0001/bt_common/resident/monster.pap', buildPap([])],
    ['chara/monster/m0575/animation/a0001/bt_common/resident/mount.pap', buildPap(['cbnm_id0'])],
    // Monster m0494: SKLB parent -> m0405 monster.pap
    ['chara/monster/m0494/obj/body/b0002/model/m0494b0002.mdl', new Uint8Array([1])],
    ['chara/monster/m0494/skeleton/base/b0001/skl_m0494b0001.sklb', buildSklb1300(494, 1, 405, 1)],
    ['chara/monster/m0405/animation/a0001/bt_common/resident/monster.pap', buildPap(['cbnm_id0'])],
    // Demihuman d1087: PLT redirect -> bt_swd_emp/resident/idle.pap
    ['chara/demihuman/d1087/obj/equipment/e0001/model/d1087e0001_top.mdl', new Uint8Array([1])],
    ['chara/demihuman/d1087/skeleton/base/b0001/skl_d1087b0001.sklb', buildSklb1300(1087, 2, null, null)],
    ['chara/xls/animation/paploadtable.plt', buildPltD1087()],
    ['chara/demihuman/d1087/animation/a0001/bt_swd_emp/resident/idle.pap', buildPap(['cbbm_id0'])],
    // Ornament m6007: ornament.pap
    ['chara/monster/m6007/animation/a0001/bt_common/resident/ornament.pap', buildPap(['cblm_id0'])],
  ]);

  const source = {
    exists: async p => files.has(p),
    read: async p => {
      if (!files.has(p)) throw new DOMException(p, 'NotFoundError');
      return files.get(p);
    },
  };

  const moogle = await buildPreviewScene(
    {kind: 'npc', npcKind: 'chara', npcId: 1000063, name: '邮差莫古力', modelChara: [2, 1013, 1, 1]},
    {mode: 'standalone'},
    {source},
  );
  assert.deepEqual(moogle.fullCamera, {pan: [0, 1.5], zoom: 0.6});
  assert.deepEqual(moogle.scene.entities[0].asset.animation, {
    pap: 'chara/demihuman/d1013/animation/a0001/bt_common/resident/idle.pap',
    record: 'auto',
  });

  const d1025 = await buildPreviewScene(
    {kind: 'npc', npcKind: 'chara', npcId: 1011955, name: '泽菲兰', modelChara: [2, 1025, 1, 1]},
    {mode: 'standalone'},
    {source},
  );
  assert.deepEqual(d1025.scene.entities[0].asset.animation, {
    pap: 'chara/demihuman/d1025/animation/a0001/bt_common/resident/demihuman.pap',
    record: 'auto',
  });

  const m0575 = await buildPreviewScene(
    {kind: 'npc', npcKind: 'chara', npcId: 1045543, name: '自動人形', modelChara: [3, 575, 1, 1]},
    {mode: 'standalone'},
    {source},
  );
  assert.deepEqual(m0575.scene.entities[0].asset.animation, {
    pap: 'chara/monster/m0575/animation/a0001/bt_common/resident/mount.pap',
    record: 'auto',
  });

  const namazu = await buildPreviewScene(
    {kind: 'npc', npcKind: 'chara', npcId: 1021491, name: '软弱的鲶鱼精', modelChara: [3, 494, 2, 1]},
    {mode: 'standalone'},
    {source},
  );
  assert.deepEqual(namazu.scene.entities[0].asset.animation, {
    pap: 'chara/monster/m0405/animation/a0001/bt_common/resident/monster.pap',
    record: 'auto',
  });

  const d1087 = await buildPreviewScene(
    {kind: 'npc', npcKind: 'chara', npcId: 1030000, name: '加特勒', modelChara: [2, 1087, 1, 1]},
    {mode: 'standalone'},
    {source},
  );
  assert.deepEqual(d1087.scene.entities[0].asset.animation, {
    pap: 'chara/demihuman/d1087/animation/a0001/bt_swd_emp/resident/idle.pap',
    record: 'auto',
  });

  const ornament = await buildPreviewScene(
    {kind: 'ornament', itemId: 30001, target: 1, modelChara: [3, 6007, 1, 1]},
    {mode: 'standalone', subIndex: 0},
    {source},
  );
  assert.deepEqual(ornament.scene.entities[0].asset.animation, {
    pap: 'chara/monster/m6007/animation/a0001/bt_common/resident/ornament.pap',
    record: 'auto',
  });

  // Humanoid NPC with w65535 sentinel weapon should NOT report missing w65535 or claim hasWeapons
  const baseCust = [2, 1, 1, 50, 3, 3, 105, 0, 82, 53, 43, 0, 1, 0, 0, 0, 0, 0, 0, 0, 39, 25, 0, 50, 0, 0];
  const actors = {
    '2-1': {sklb: 'chara/human/c0601/skeleton/base/b0001/skl_c0601b0001.sklb', customize: baseCust, equipment: []},
  };
  const sentinelNpc = {
    kind: 'npc',
    npcKind: 'humanoid',
    npcId: 1000125,
    name: '哨兵测试 NPC',
    customize: baseCust,
    scale: 1,
    bodyType: 1,
    equipment: [],
    mainHand: {modelMain: String(65535 | (1 << 16)), stainIds: [0, 0]},
  };
  assert.equal(describeCapabilities(sentinelNpc, {actors}).hasWeapons, false);
  const sentinelBuilt = await buildPreviewScene(
    sentinelNpc,
    {mode: 'actor', extraOn: true},
    {
      actors,
      source: {
        exists: async p => p === 'chara/human/c0601/obj/face/f0003/model/c0601f0003_fac.mdl'
          || p === 'chara/human/c0601/obj/hair/h0105/model/c0601h0105_hir.mdl',
      },
    },
  );
  assert.equal(sentinelBuilt.notice, undefined);
});

test('combat optics are opt-in and visor state follows the compiled wearer', async () => {
  const {buildPreviewScene, previewHelmet} = await import('../src/client/preview-scene-builder.js');
  const spec = {kind: 'equipment', slot: 3, modelMain: '65572'};
  const raw = await buildPreviewScene(spec, {mode: 'standalone'});
  assert.equal(raw.scene.entities[0].optics, undefined);
  assert.deepEqual(previewHelmet(raw.scene), {entity: 'item', setId: 36});

  const actors = {'6-1': {sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb'}};
  const state = {mode: 'actor', race: '6', gender: 1, visorEnabled: true, combatStatus: 'hitFlash'};
  const {scene} = await buildPreviewScene(spec, state, {actors});
  assert.deepEqual(previewHelmet(scene), {entity: 'wearer', setId: 36});
  assert.deepEqual(scene.entities[0].optics, {
    visorEnabled: true, combatStatus: {kind: 'hitFlash', strength: 1, color: [1, 1, 1]},
  });
  for (const combatStatus of ['frozen', 'petrified', 'stealth', 'metallize']) {
    const body = await buildPreviewScene({...spec, slot: 4}, {mode: 'standalone', combatStatus});
    assert.equal(previewHelmet(body.scene), null);
    assert.deepEqual(body.scene.entities[0].optics, {combatStatus: {kind: combatStatus, strength: 1}});
  }
});
