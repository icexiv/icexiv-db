const parts = {3: 'met', 4: 'top', 5: 'glv', 7: 'dwn', 8: 'sho', 9: 'ear', 10: 'nek', 11: 'wrs', 12: 'rir'};
// EquipSlotCategory describes the item, including combined slots. The SDK's
// equipment loader addresses one mesh/IMC part (the same part seeded by db-assets).
const combined = {15: 4, 16: 4, 18: 7, 19: 4, 20: 4, 21: 4, 22: 4, 23: 4};

export function equipmentPiece(spec, stainIds) {
  const facewear = spec.kind === 'facewear';
  const category = facewear ? 3 : spec.slot;
  const slot = combined[category] ?? category;
  if (!Object.hasOwn(parts, slot)) throw Error(`无对应装备模型槽：${category}`);
  return {
    itemId: spec.itemId ?? 0,
    modelMain: facewear ? spec.model : spec.modelMain,
    ...(spec.modelSub ? {modelSub: spec.modelSub} : {}),
    equipSlotCategory: slot,
    stainIds: facewear ? [0, 0] : stainIds,
  };
}

export function equipmentMdlPath(piece, raceId) {
  const slot = piece.equipSlotCategory;
  const id = String(Number(BigInt(piece.modelMain) & 65535n)).padStart(4, '0');
  const accessory = slot >= 9 && slot <= 12;
  const key = (accessory ? 'a' : 'e') + id;
  const race = String(raceId).padStart(4, '0');
  return `chara/${accessory ? 'accessory' : 'equipment'}/${key}/model/c${race}${key}_${parts[slot]}.mdl`;
}
