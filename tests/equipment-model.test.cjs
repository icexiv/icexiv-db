const {test} = require('node:test');
const assert = require('node:assert/strict');

test('the SDK piece and VFS path use the same model slot without changing the item category', async () => {
  const {equipmentPiece, equipmentMdlPath} = await import('../src/client/equipment-model.js');
  const robe = Object.freeze({kind: 'equipment', itemId: 708, slot: 15, modelMain: '65565'});
  const piece = equipmentPiece(robe, [2, 0]);
  assert.equal(piece.equipSlotCategory, 4);
  assert.deepEqual(piece.stainIds, [2, 0]);
  assert.equal(equipmentMdlPath(piece, 101), 'chara/equipment/e0029/model/c0101e0029_top.mdl');
  const legs = equipmentPiece({...robe, slot: 18}, [0, 0]);
  assert.equal(legs.equipSlotCategory, 7);
  assert.match(equipmentMdlPath(legs, 201), /c0201e0029_dwn\.mdl$/);
  assert.match(equipmentMdlPath(equipmentPiece({...robe, slot: 12}, [0, 0]), 101), /accessory\/a0029\/model\/c0101a0029_rir\.mdl$/);
});
