const {test} = require('node:test');
const assert = require('node:assert/strict');

test('the SDK piece and VFS path use the same model slot without changing the item category', async () => {
  const {equipmentPiece, equipmentMdlPath, isAccessorySlotCategory} = await import('../src/client/equipment-model.js');
  const robe = Object.freeze({kind: 'equipment', itemId: 708, slot: 15, modelMain: '65565'});
  const piece = equipmentPiece(robe, [2, 0]);
  assert.equal(piece.equipSlotCategory, 4);
  assert.deepEqual(piece.stainIds, [2, 0]);
  assert.equal(equipmentMdlPath(piece, 101), 'chara/equipment/e0029/model/c0101e0029_top.mdl');
  const legs = equipmentPiece({...robe, slot: 18}, [0, 0]);
  assert.equal(legs.equipSlotCategory, 7);
  assert.match(equipmentMdlPath(legs, 201), /c0201e0029_dwn\.mdl$/);

  // Right ring (12 / rir) and independent left ring (24 / ril)
  const rightRing = equipmentPiece({...robe, slot: 12}, [0, 0]);
  assert.equal(rightRing.equipSlotCategory, 12);
  assert.match(equipmentMdlPath(rightRing, 101), /accessory\/a0029\/model\/c0101a0029_rir\.mdl$/);
  const explicitRight = equipmentPiece({...robe, slot: 12}, [1, 0], {slotVariant: 'rir'});
  assert.equal(explicitRight.equipSlotCategory, 12);
  assert.equal(explicitRight.slotVariant, 'rir');
  assert.match(equipmentMdlPath(explicitRight, 101), /accessory\/a0029\/model\/c0101a0029_rir\.mdl$/);
  const leftRing = equipmentPiece({...robe, slot: 12}, [3, 0], {slotVariant: 'ril'});
  assert.equal(leftRing.equipSlotCategory, 24);
  assert.equal(leftRing.slotVariant, 'ril');
  assert.match(equipmentMdlPath(leftRing, 101), /accessory\/a0029\/model\/c0101a0029_ril\.mdl$/);
  assert.match(equipmentMdlPath({equipSlotCategory: 12, slotVariant: 'ril', modelMain: '65565'}, 101), /accessory\/a0029\/model\/c0101a0029_ril\.mdl$/);
  assert.equal(isAccessorySlotCategory(12), true);
  assert.equal(isAccessorySlotCategory(24), true);
  assert.equal(isAccessorySlotCategory(100), false);

  // Independent 7.0 facewear (100 / facewear) uses equipment eXXXX_met.mdl in VFS
  const glasses = equipmentPiece({kind: 'facewear', itemId: 44259, glasses: 1, model: '71037', style: 0}, [5, 6]);
  assert.equal(glasses.equipSlotCategory, 100);
  assert.equal(glasses.slotVariant, 'facewear');
  assert.equal(glasses.modelMain, '71037');
  assert.deepEqual(glasses.stainIds, [0, 0]);
  assert.equal(equipmentMdlPath(glasses, 101), 'chara/equipment/e5501/model/c0101e5501_met.mdl');
});
