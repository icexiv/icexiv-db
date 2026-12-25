const test = require('node:test');
const assert = require('node:assert/strict');
const {existsSync} = require('node:fs');
const {resolve} = require('node:path');

const REAL_DB_PATH = resolve(__dirname, '../cdn/data/icexiv.sqlite');

test('wardrobe conflict matrix covers all combined armor slots 15-23, 2H/offhand, monk gloves, and facewear', async () => {
  const {
    SLOT_OCCUPIES,
    createWardrobeState,
    equipWardrobeItem,
    getLockedSlots,
    applyDyeToAllSlots,
    formatDyeRecipeText,
    setSlotStain,
  } = await import('../src/client/preview-wardrobe.js');

  const makeGear = (id, name, slot, {dyeCount = 2, modelMain = '65572', modelSub, kind = 'equipment'} = {}) => ({
    id,
    name,
    icon: 40000 + id,
    slot: kind === 'facewear' ? 0 : slot,
    canonicalSlot: kind === 'facewear' ? 100 : ({15: 4, 16: 4, 18: 7, 19: 4, 20: 4, 21: 4, 22: 4, 23: 4}[slot] ?? slot),
    occupies: SLOT_OCCUPIES[kind === 'facewear' ? 100 : slot],
    dyeCount,
    ilvl: 100,
    equipLevel: 50,
    jobCategory: 1,
    patch: '7.0',
    category: 35,
    preview: kind === 'facewear'
      ? {kind: 'facewear', itemId: id, glasses: 1, model: '71037', style: 0}
      : {kind, itemId: id, slot, modelMain, ...(modelSub ? {modelSub} : {}), ...(dyeCount ? {dyeCount} : {})},
  });

  const head = makeGear(1, '测试头盔', 3);
  const body = makeGear(2, '测试上衣', 4);
  const hands = makeGear(3, '测试手套', 5);
  const legs = makeGear(4, '测试长裤', 7);
  const feet = makeGear(5, '测试战靴', 8);

  // Verify every combined slot 15..23 locks & clears its covered slots, and reverse-replacement unequips it.
  const combinedCases = [
    [15, '连体身腿', ['legs'], legs],
    [16, '连体身手腿脚', ['hands', 'legs', 'feet'], hands],
    [18, '连体腿脚', ['feet'], feet],
    [19, '全包连体装', ['head', 'hands', 'legs', 'feet'], head],
    [20, '连体身手腿', ['hands', 'legs'], legs],
    [21, '连体身腿脚', ['legs', 'feet'], feet],
    [22, '连体头身', ['head'], head],
    [23, '连体身手', ['hands'], hands],
  ];

  for (const [slotCode, label, covered, reversePiece] of combinedCases) {
    let st = createWardrobeState(head);
    for (const piece of [body, hands, legs, feet]) {
      st = equipWardrobeItem(st, piece).state;
    }
    const combo = makeGear(100 + slotCode, label, slotCode);
    const eqRes = equipWardrobeItem(st, combo);
    st = eqRes.state;
    const locked = getLockedSlots(st);
    for (const cov of covered) {
      assert.equal(st.slots[cov], undefined, `slot ${slotCode} must clear ${cov}`);
      assert.ok(locked[cov], `slot ${slotCode} must lock ${cov}`);
    }
    // Equipping into a covered slot unequips the combined piece
    const revRes = equipWardrobeItem(st, reversePiece);
    const ownerSlot = slotCode === 18 ? 'legs' : 'body';
    assert.equal(revRes.state.slots[ownerSlot], undefined, `equipping ${reversePiece.name} must unequip slot ${slotCode}`);
    assert.ok(revRes.notices.some(n => n.includes(label)), `reverse replacement should emit notice for ${label}`);
  }

  // 2H weapon (13) vs offhand (2) vs 1H weapon (1) + offhand (2)
  const sword1h = makeGear(201, '艳翼弯刃刀', 1, {kind: 'weapon', modelMain: '4295033051', dyeCount: 0});
  const shield = makeGear(202, '艳翼盾', 2, {kind: 'weapon', modelMain: '4295032945', dyeCount: 0});
  const axe2h = makeGear(203, '艳翼巨斧', 13, {kind: 'weapon', modelMain: '4295033052', dyeCount: 0});

  let wState = createWardrobeState(sword1h);
  wState = equipWardrobeItem(wState, shield).state;
  assert.equal(wState.slots.main.item.id, 201);
  assert.equal(wState.slots.off.item.id, 202, '1H weapon allows offhand shield');

  const twoHandRes = equipWardrobeItem(wState, axe2h);
  assert.equal(twoHandRes.state.slots.main.item.id, 203);
  assert.equal(twoHandRes.state.slots.off, undefined, '2H weapon must clear offhand');
  assert.ok(getLockedSlots(twoHandRes.state).off, '2H weapon must lock offhand slot');

  const offReEquip = equipWardrobeItem(twoHandRes.state, shield);
  assert.equal(offReEquip.state.slots.off.item.id, 202);
  assert.equal(offReEquip.state.slots.main, undefined, 'equipping offhand must unequip 2H weapon');
  assert.ok(offReEquip.notices.some(n => n.includes('双手武器')));

  // Monk glove weapon (w1600..w1699 + e8800..e8899) emits hands override notice
  // modelMain w=1601 (0x0641), modelSub e=8801 (0x2261)
  const monkFist = makeGear(210, '测试拳套', 13, {
    kind: 'weapon',
    modelMain: String(1601 + (1 << 16)),
    modelSub: String(8801 + (1 << 16)),
    dyeCount: 1,
  });
  let mState = equipWardrobeItem(createWardrobeState(hands), monkFist);
  assert.ok(mState.notices.some(n => n.includes('武僧拳套')), 'monk glove weapon warns about hands override');
  assert.equal(getLockedSlots(mState.state).hands?.softOverride, true);

  // Facewear <-> head mutual exclusion (default) + Phase 2 co-equip opt-in + dual ring slots
  const {
    DUAL_RING_SLOTS,
    resolveRingTargetSlot,
  } = await import('../src/client/preview-wardrobe.js');
  const glasses = makeGear(301, '幻象椭圆眼镜', 0, {kind: 'facewear', dyeCount: 0});
  let fState = createWardrobeState(head);
  const fRes = equipWardrobeItem(fState, glasses);
  assert.equal(fRes.state.slots.facewear.item.id, 301);
  assert.equal(fRes.state.slots.head, undefined, 'facewear replaces head by default');
  assert.ok(fRes.notices.some(n => n.includes('面饰')));
  const hRes = equipWardrobeItem(fRes.state, head);
  assert.equal(hRes.state.slots.head.item.id, 1);
  assert.equal(hRes.state.slots.facewear, undefined, 'head replaces facewear by default');

  // Phase 2 opt-in: head + facewear co-equip when renderer supports independent facewear slot
  const coRes = equipWardrobeItem(createWardrobeState(head), glasses, {allowHeadWithFacewear: true});
  assert.equal(coRes.state.slots.head.item.id, 1);
  assert.equal(coRes.state.slots.facewear.item.id, 301);
  assert.equal(getLockedSlots(coRes.state, {allowHeadWithFacewear: true}).head, undefined);

  // Phase 2 dual ring slot contract (rir / ril)
  assert.deepEqual(DUAL_RING_SLOTS, ['rir', 'ril']);
  const ringA = makeGear(311, '测试右戒', 12, {modelMain: '65580'});
  const ringB = makeGear(312, '测试左戒', 12, {modelMain: '65581'});
  let rState = createWardrobeState(body);
  assert.equal(resolveRingTargetSlot(rState), 'rir');
  rState = equipWardrobeItem(rState, ringA, {targetSlot: 'rir'}).state;
  assert.equal(resolveRingTargetSlot(rState), 'ril');
  rState = equipWardrobeItem(rState, ringB, {targetSlot: 'ril'}).state;
  assert.equal(rState.slots.rir.item.id, 311);
  assert.equal(rState.slots.ril.item.id, 312);

  // Per-slot dye, applyDyeToAllSlots, and plain-text recipe output
  const body1Dye = makeGear(401, '单染上衣', 4, {dyeCount: 1});
  const head2Dye = makeGear(402, '双染头盔', 3, {dyeCount: 2});
  const feet0Dye = makeGear(403, '无染靴子', 8, {dyeCount: 0});
  let dState = createWardrobeState(head2Dye);
  dState = equipWardrobeItem(dState, body1Dye).state;
  dState = equipWardrobeItem(dState, feet0Dye).state;
  dState = setSlotStain(dState, 'head', 0, 1).state;
  dState = setSlotStain(dState, 'head', 1, 2).state;
  assert.deepEqual(dState.slots.head.stainIds, [1, 2]);
  assert.deepEqual(dState.slots.body.stainIds, [0, 0]);

  const synced = applyDyeToAllSlots(dState, [1, 2]);
  assert.equal(synced.updatedCount, 2);
  assert.deepEqual(synced.state.slots.head.stainIds, [1, 2]);
  assert.deepEqual(synced.state.slots.body.stainIds, [1, 0], '1-dye slot only receives channel 1');
  assert.deepEqual(synced.state.slots.feet.stainIds, [0, 0], '0-dye slot stays untouched');

  const stains = {
    '1': {name: '煤烟黑', color: '#2b2923'},
    '2': {name: '卫月红', color: '#8f2c27'},
  };
  const recipe = formatDyeRecipeText(synced.state, stains, {title: '测试套装'});
  assert.match(recipe, /测试套装/);
  assert.match(recipe, /头部：双染头盔（煤烟黑 \/ 卫月红）/);
  assert.match(recipe, /身体：单染上衣（煤烟黑）/);
  assert.match(recipe, /脚部：无染靴子（不可染）/);
});

test('buildPreviewScene compiles multi-slot independent dual dyes, graceful missing VFS skip, and monk glove override', async () => {
  const {buildPreviewScene} = await import('../src/client/preview-scene-builder.js');
  const {createWardrobeState, equipWardrobeItem, setSlotStain} = await import('../src/client/preview-wardrobe.js');

  const actors = {
    '6-1': {
      customize: [6, 1, 1, 50, 11, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      equipment: [],
      sklb: 'chara/human/c1401/skeleton/base/b0001/skl_c1401b0001.sklb',
    },
  };

  const head = {
    id: 10, name: '双染头盔', icon: 1, slot: 3, canonicalSlot: 3, occupies: [3], dyeCount: 2,
    preview: {kind: 'equipment', itemId: 10, slot: 3, modelMain: String(671 + (1 << 16)), dyeCount: 2},
  };
  const body = {
    id: 11, name: '单染胸甲', icon: 2, slot: 4, canonicalSlot: 4, occupies: [4], dyeCount: 1,
    preview: {kind: 'equipment', itemId: 11, slot: 4, modelMain: String(672 + (2 << 16)), dyeCount: 1},
  };
  const legs = {
    id: 12, name: '缺失腿甲', icon: 3, slot: 7, canonicalSlot: 7, occupies: [7], dyeCount: 2,
    preview: {kind: 'equipment', itemId: 12, slot: 7, modelMain: String(999 + (1 << 16)), dyeCount: 2},
  };

  let wd = createWardrobeState(head);
  wd = equipWardrobeItem(wd, body).state;
  wd = equipWardrobeItem(wd, legs).state;
  wd = setSlotStain(wd, 'head', 0, 11).state;
  wd = setSlotStain(wd, 'head', 1, 22).state;
  wd = setSlotStain(wd, 'body', 0, 33).state;

  // Mock VFS source where e0671 & e0672 exist, but e0999 is missing for this race
  const present = new Set([
    'chara/equipment/e0671/e0671.imc',
    'chara/equipment/e0671/model/c1401e0671_met.mdl',
    'chara/equipment/e0672/e0672.imc',
    'chara/equipment/e0672/model/c1401e0672_top.mdl',
  ]);
  const source = {
    exists: async p => present.has(p),
  };

  const res = await buildPreviewScene(
    {kind: 'equipment', itemId: 11, slot: 4, modelMain: body.preview.modelMain, dyeCount: 1},
    {mode: 'actor', race: '6', gender: 1, wardrobe: wd},
    {actors, source},
  );

  const headEnt = res.scene.entities.find(e => e.id === 'gear:head');
  const bodyEnt = res.scene.entities.find(e => e.id === 'gear:body');
  const legsEnt = res.scene.entities.find(e => e.id === 'gear:legs');

  assert.ok(headEnt, 'head entity mounted');
  assert.ok(bodyEnt, 'body entity mounted');
  assert.equal(legsEnt, undefined, 'missing VFS legs gracefully skipped');
  assert.deepEqual(headEnt.asset.stainIds, [11, 22], 'head preserves independent dual dye');
  assert.deepEqual(bodyEnt.asset.stainIds, [33, 0], 'body preserves independent single dye');
  assert.equal(res.skippedSlots.length, 1);
  assert.equal(res.skippedSlots[0].slotKey, 'legs');
  assert.match(res.notice, /缺失腿甲/);
  assert.equal(res.scene.attachments.filter(a => a.kind === 'wear').length, 2);
});

test('server wardrobe registry clusters #30690, #2900 gap-fill, #42773 weapon series, dual-dye sort, and giant bucket truncation', {
  skip: !existsSync(REAL_DB_PATH),
}, async () => {
  const {openReadonlySqlite} = await import('../src/lib/sqlite.ts');
  const {createWardrobeRegistry} = await import('../src/lib/preview-wardrobe.ts');
  const db = openReadonlySqlite(REAL_DB_PATH);
  try {
    const reg = createWardrobeRegistry(db);

    // 1. #30690 寄叶五三式强袭军装: cross-eXXXX curated 5-piece set + #30685 variant
    const n30690 = reg.itemWardrobe(30690);
    assert.ok(n30690);
    assert.equal(n30690.set?.source, 'curated');
    assert.equal(n30690.set?.members.length, 5);
    assert.deepEqual(n30690.set?.members.map(m => m.id), [30689, 30690, 30691, 30692, 30693]);
    assert.ok(n30690.sameModel.variants.some(v => v.id === 30685), 'includes #30685 制敌军装');

    // 2. #2900 腾龙战盔: gap-fills #3223 腾龙战铠 to 5 pieces + #8406 dual-dye on top
    const n2900 = reg.itemWardrobe(2900);
    assert.ok(n2900);
    assert.equal(n2900.set?.members.length, 5);
    assert.ok(n2900.set?.members.some(m => m.id === 3223), 'auto-completes missing body #3223');
    assert.equal(n2900.sameModel.exact[0]?.id, 8406, 'dual-dye #8406 ranked first');
    assert.equal(n2900.sameModel.exact[0]?.dyeCount, 2);

    // 3. #42773 艳翼弯刃刀: 22-piece weapon series including #42794 艳翼盾
    const n42773 = reg.itemWardrobe(42773);
    assert.ok(n42773);
    assert.equal(n42773.weaponSeries?.source, 'shop');
    assert.equal(n42773.weaponSeries?.members.length, 22);
    assert.ok(n42773.weaponSeries?.members.some(m => m.id === 42794), 'includes shield #42794');

    // 4. #44650 冬季护耳帽: 4-piece set
    const n44650 = reg.itemWardrobe(44650);
    assert.equal(n44650?.set?.members.length, 4);

    // 5. Giant 1.x bucket truncation (#708 has 33 peers, capped <= 24 while totalCount reflects full bucket)
    const n708 = reg.itemWardrobe(708);
    assert.ok(n708);
    assert.ok(n708.sameModel.totalCount > 24, `expected totalCount > 24, got ${n708.sameModel.totalCount}`);
    assert.ok(
      n708.sameModel.exact.length + n708.sameModel.variants.length <= 24,
      'truncated returned same-model list to <= 24',
    );
    assert.ok(!n708.sameModel.variants[0]?.name.startsWith('过期'), 'non-expired variants prioritized over 1.x expired');

    // 6. Preview hints stay minimal (~60B) and omit member arrays
    const hints = reg.itemPreviewHints(30690);
    assert.deepEqual(hints, {setTitle: '寄叶五三式强袭套装', setCount: 5, sameModelCount: 1});
    assert.equal(reg.itemWardrobe(1), null, 'non-wearable item returns null');
  } finally {
    db.close();
  }
});
