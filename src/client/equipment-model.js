const parts = {
  3: 'met',
  4: 'top',
  5: 'glv',
  7: 'dwn',
  8: 'sho',
  9: 'ear',
  10: 'nek',
  11: 'wrs',
  12: 'rir',
  24: 'ril',
  100: 'met',
};
// EquipSlotCategory describes the item, including combined slots. The SDK's
// equipment loader addresses one mesh/IMC part (the same part seeded by db-assets).
const combined = {15: 4, 16: 4, 18: 7, 19: 4, 20: 4, 21: 4, 22: 4, 23: 4};

export function isAccessorySlotCategory(slot) {
  return (slot >= 9 && slot <= 12) || slot === 24;
}

export function equipmentPiece(spec, stainIds, options = {}) {
  const facewear = spec.kind === 'facewear' || spec.slot === 100 || options.slotVariant === 'facewear';
  if (facewear) {
    return {
      itemId: spec.itemId ?? 0,
      modelMain: spec.model ?? spec.modelMain,
      equipSlotCategory: 100,
      slotVariant: 'facewear',
      stainIds: [0, 0],
    };
  }
  const category = spec.slot;
  let slot = combined[category] ?? category;
  const rawVariant = options.slotVariant ?? spec.slotVariant;
  let slotVariant;
  if (slot === 12 || slot === 24) {
    if (rawVariant === 'ril' || slot === 24) {
      slot = 24;
      slotVariant = 'ril';
    } else if (rawVariant === 'rir') {
      slot = 12;
      slotVariant = 'rir';
    }
  }
  if (!Object.hasOwn(parts, slot)) throw Error(`无对应装备模型槽：${category}`);
  return {
    itemId: spec.itemId ?? 0,
    modelMain: spec.modelMain,
    ...(spec.modelSub ? {modelSub: spec.modelSub} : {}),
    equipSlotCategory: slot,
    ...(slotVariant ? {slotVariant} : {}),
    stainIds,
  };
}

export function equipmentMdlPath(piece, raceId) {
  const rawSlot = piece.equipSlotCategory;
  const slot = piece.slotVariant === 'facewear'
    ? 100
    : piece.slotVariant === 'ril'
      ? 24
      : piece.slotVariant === 'rir'
        ? 12
        : rawSlot;
  const id = String(Number(BigInt(piece.modelMain) & 65535n)).padStart(4, '0');
  const accessory = isAccessorySlotCategory(slot);
  const key = (accessory ? 'a' : 'e') + id;
  const race = String(raceId).padStart(4, '0');
  return `chara/${accessory ? 'accessory' : 'equipment'}/${key}/model/c${race}${key}_${parts[slot]}.mdl`;
}
