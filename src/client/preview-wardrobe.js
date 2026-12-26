// Pure wardrobe state machine, slot conflict rules, and dye recipe helpers.
import {isMonkGloveSub} from './game-tables.js';

export const SLOT_KEYS = [
  'main', 'off', 'head', 'body', 'hands', 'legs', 'feet',
  'ear', 'neck', 'wrist', 'rir', 'ril', 'facewear',
];

export const ARMOR_SLOTS = ['head', 'body', 'hands', 'legs', 'feet'];
// Dual-ring support (right/left ring) + independent 7.0 facewear -> 3x2 accessory grid (6 slots).
export const DUAL_RING_SLOTS = ['rir', 'ril'];
export const ACCESSORY_SLOTS = ['ear', 'neck', 'wrist', ...DUAL_RING_SLOTS, 'facewear'];
export const PRIMARY_GRID_ROW1 = ['main', 'head', 'body', 'hands'];
export const PRIMARY_GRID_ROW2 = ['off', 'legs', 'feet'];

export const SLOT_LABELS = {
  main: '主手',
  off: '副手',
  head: '头部',
  body: '身体',
  hands: '手部',
  legs: '腿部',
  feet: '脚部',
  ear: '耳部',
  neck: '颈部',
  wrist: '腕部',
  ring: '戒指',
  rir: '右戒',
  ril: '左戒',
  facewear: '面饰',
};

export const SLOT_SHORT_LABELS = {
  main: '主手',
  off: '副手',
  head: '头',
  body: '身',
  hands: '手',
  legs: '腿',
  feet: '脚',
  ear: '耳',
  neck: '颈',
  wrist: '腕',
  ring: '指',
  rir: '右戒',
  ril: '左戒',
  facewear: '面饰',
};

export const NUMERIC_TO_SLOT_KEY = {
  1: 'main',
  2: 'off',
  3: 'head',
  4: 'body',
  5: 'hands',
  7: 'legs',
  8: 'feet',
  9: 'ear',
  10: 'neck',
  11: 'wrist',
  12: 'rir',
  13: 'main',
  15: 'body',
  16: 'body',
  18: 'legs',
  19: 'body',
  20: 'body',
  21: 'body',
  22: 'body',
  23: 'body',
  24: 'ril',
  100: 'facewear',
};

// Complete conflict matrix covering weapons (1H/2H/offhand) and all 94 combined
// armor pieces (equip_slot 15..23). Independent 7.0 facewear (100) coexists with
// headgear (3) by default; legacy mutual exclusion remains opt-in via allowHeadWithFacewear: false.
export const SLOT_OCCUPIES = {
  1: ['main'],
  2: ['off'],
  3: ['head'],
  4: ['body'],
  5: ['hands'],
  7: ['legs'],
  8: ['feet'],
  9: ['ear'],
  10: ['neck'],
  11: ['wrist'],
  12: ['rir'],
  13: ['main', 'off'],
  15: ['body', 'legs'],
  16: ['body', 'hands', 'legs', 'feet'],
  18: ['legs', 'feet'],
  19: ['head', 'body', 'hands', 'legs', 'feet'],
  20: ['body', 'hands', 'legs'],
  21: ['body', 'legs', 'feet'],
  22: ['head', 'body'],
  23: ['body', 'hands'],
  24: ['ril'],
  100: ['facewear'],
};

const COMBINED_SLOTS = new Set([15, 16, 18, 19, 20, 21, 22, 23]);

export function isWearableKind(kind) {
  return kind === 'equipment' || kind === 'weapon' || kind === 'facewear' || kind === 'outfit';
}

export function rawSlotForItem(item) {
  const preview = item?.preview ?? item;
  if (preview?.kind === 'facewear' || item?.canonicalSlot === 100) return 100;
  return Number(item?.slot ?? preview?.slot ?? 0);
}

export function slotKeyForItem(item) {
  const raw = rawSlotForItem(item);
  return NUMERIC_TO_SLOT_KEY[raw] ?? null;
}

export function normalizeSlotKey(slotKey) {
  return slotKey === 'ring' ? 'rir' : slotKey;
}

export function normalizeWardrobeState(wardrobe) {
  if (!wardrobe || typeof wardrobe !== 'object') return wardrobe;
  const rawSlots = wardrobe.slots ?? {};
  const hasLegacyRing = Object.hasOwn(rawSlots, 'ring');
  const activeIsLegacy = wardrobe.activeSlot === 'ring';
  if (!hasLegacyRing && !activeIsLegacy) return wardrobe;
  const nextSlots = {...rawSlots};
  if (hasLegacyRing) {
    if (!nextSlots.rir && nextSlots.ring) nextSlots.rir = nextSlots.ring;
    delete nextSlots.ring;
  }
  return {
    ...wardrobe,
    activeSlot: activeIsLegacy ? 'rir' : wardrobe.activeSlot,
    slots: nextSlots,
  };
}

export function occupiesSlotKeys(item, { allowHeadWithFacewear = true } = {}) {
  const raw = rawSlotForItem(item);
  const keys = SLOT_OCCUPIES[raw]
    ? [...SLOT_OCCUPIES[raw]]
    : (NUMERIC_TO_SLOT_KEY[raw] ? [NUMERIC_TO_SLOT_KEY[raw]] : []);
  if (allowHeadWithFacewear) return keys;
  if (raw === 100) return ['facewear', 'head'];
  if (keys.includes('head') && !keys.includes('facewear')) return [...keys, 'facewear'];
  return keys;
}

export function resolveRingTargetSlot(wardrobe, preferredSlot = null) {
  const normalized = normalizeWardrobeState(wardrobe);
  const pref = normalizeSlotKey(preferredSlot);
  if (pref === 'rir' || pref === 'ril') {
    return pref;
  }
  if (!normalized?.slots?.rir) return 'rir';
  if (!normalized?.slots?.ril) return 'ril';
  const active = normalizeSlotKey(normalized?.activeSlot);
  if (active === 'rir' || active === 'ril') return active;
  return 'rir';
}

export function isCombinedArmorItem(item) {
  return COMBINED_SLOTS.has(rawSlotForItem(item));
}

export function isTwoHandedWeaponItem(item) {
  const preview = item?.preview ?? item;
  return preview?.kind === 'weapon' && rawSlotForItem(item) === 13;
}

export function isMonkGloveWeaponItem(item) {
  const preview = item?.preview ?? item;
  return preview?.kind === 'weapon' && Boolean(preview.modelMain && preview.modelSub)
    && isMonkGloveSub(preview.modelMain, preview.modelSub);
}

export function clampStains(stainIds, dyeCount = 0) {
  const ch = Math.max(0, Math.min(2, Number(dyeCount ?? 0)));
  const s0 = ch >= 1 ? (Number(stainIds?.[0]) || 0) : 0;
  const s1 = ch >= 2 ? (Number(stainIds?.[1]) || 0) : 0;
  return [s0, s1];
}

export function normalizeSpecToWearable(spec, fallbackName = '') {
  if (!spec) return null;
  if (spec.preview && typeof spec.id === 'number') {
    return {
      ...spec,
      dyeCount: Number(spec.dyeCount ?? spec.preview?.dyeCount ?? 0),
    };
  }
  const kind = spec.kind;
  if (kind !== 'equipment' && kind !== 'weapon' && kind !== 'facewear') return null;
  const slot = kind === 'facewear' ? 0 : Number(spec.slot ?? 0);
  const canonicalSlot = kind === 'facewear'
    ? 100
    : ({15: 4, 16: 4, 18: 7, 19: 4, 20: 4, 21: 4, 22: 4, 23: 4}[slot] ?? slot);
  const dyeCount = Number(spec.dyeCount ?? 0);
  const occupiesNum = kind === 'facewear'
    ? [100]
    : ({
        1: [1], 2: [2], 3: [3], 4: [4], 5: [5], 7: [7], 8: [8],
        9: [9], 10: [10], 11: [11], 12: [12], 13: [1, 2],
        15: [4, 7], 16: [4, 5, 7, 8], 18: [7, 8], 19: [3, 4, 5, 7, 8],
        20: [4, 5, 7], 21: [4, 7, 8], 22: [3, 4], 23: [4, 5], 24: [24], 100: [100],
      }[slot] ?? [slot]);
  return {
    id: Number(spec.itemId ?? 0),
    name: String(spec.name || fallbackName || `物品 #${spec.itemId ?? ''}`),
    icon: Number(spec.icon ?? 0),
    slot,
    canonicalSlot,
    occupies: occupiesNum,
    dyeCount,
    ilvl: null,
    equipLevel: 1,
    jobCategory: spec.jobCategory ?? null,
    patch: '',
    category: Number(spec.category ?? 0),
    preview: {...spec},
  };
}

export function createWardrobeState(initialItem = null, options = {}) {
  const base = {
    activeSlot: 'body',
    slots: {},
    visorEnabled: Boolean(options.visorEnabled ?? false),
    weaponStance: options.weaponStance ?? 'drawn',
    poseId: options.poseId ?? 'idle',
  };
  if (!initialItem) return base;
  const normalized = normalizeSpecToWearable(initialItem);
  if (!normalized) return base;
  const key = slotKeyForItem(normalized);
  if (!key) return base;
  const stainIds = clampStains(options.stainIds ?? [0, 0], normalized.dyeCount);
  return {
    ...base,
    activeSlot: key,
    weaponStance: normalized.preview?.kind === 'weapon' ? 'drawn' : base.weaponStance,
    poseId: normalized.preview?.kind === 'weapon' ? 'battle_idle' : base.poseId,
    slots: {
      [key]: {item: normalized, stainIds},
    },
  };
}

export function getLockedSlots(wardrobe, { allowHeadWithFacewear = true } = {}) {
  const normalized = normalizeWardrobeState(wardrobe);
  const locked = {};
  const slots = normalized?.slots ?? {};
  for (const [ownerKey, equipped] of Object.entries(slots)) {
    if (!equipped?.item) continue;
    const item = equipped.item;
    const occ = occupiesSlotKeys(item, { allowHeadWithFacewear });
    for (const targetKey of occ) {
      if (targetKey === ownerKey) continue;
      if (ownerKey === 'head' && targetKey === 'facewear') {
        locked[targetKey] = {
          bySlot: ownerKey,
          byItemName: item.name,
          reason: `面饰暂与头部装备「${item.name}」互斥`,
        };
      } else if (ownerKey === 'facewear' && targetKey === 'head') {
        locked[targetKey] = {
          bySlot: ownerKey,
          byItemName: item.name,
          reason: `头部暂与面饰「${item.name}」互斥`,
        };
      } else if (isTwoHandedWeaponItem(item) && targetKey === 'off') {
        locked[targetKey] = {
          bySlot: ownerKey,
          byItemName: item.name,
          reason: `双手武器「${item.name}」占用副手`,
        };
      } else if (isCombinedArmorItem(item)) {
        locked[targetKey] = {
          bySlot: ownerKey,
          byItemName: item.name,
          reason: `被${SLOT_LABELS[ownerKey]}连体装「${item.name}」占用`,
        };
      }
    }
    if (ownerKey === 'main' && isMonkGloveWeaponItem(item)) {
      locked.hands = {
        bySlot: 'main',
        byItemName: item.name,
        reason: `武僧拳套「${item.name}」副件将覆盖手部装备显示`,
        softOverride: true,
      };
    }
  }
  return locked;
}

export function equipWardrobeItem(wardrobe, rawItem, options = {}) {
  const normalizedWardrobe = normalizeWardrobeState(wardrobe);
  const item = normalizeSpecToWearable(rawItem);
  if (!item) return {state: normalizedWardrobe, notices: []};
  const allowHeadWithFacewear = options.allowHeadWithFacewear ?? true;
  const inferredKey = slotKeyForItem(item);
  const requestedSlot = normalizeSlotKey(options.targetSlot);
  const isRingItem = inferredKey === 'rir' || inferredKey === 'ril';
  const targetKey = isRingItem
    ? ((requestedSlot === 'rir' || requestedSlot === 'ril')
      ? requestedSlot
      : (inferredKey === 'ril' ? 'ril' : resolveRingTargetSlot(normalizedWardrobe)))
    : inferredKey;
  if (!targetKey) return {state: normalizedWardrobe, notices: []};

  const notices = [];
  const nextSlots = {...(normalizedWardrobe?.slots ?? {})};
  const newOccupies = new Set(occupiesSlotKeys(item, { allowHeadWithFacewear }));
  if (targetKey === 'rir' || targetKey === 'ril') {
    newOccupies.delete('ring');
    newOccupies.delete('rir');
    newOccupies.delete('ril');
    newOccupies.add(targetKey);
  }

  // Detect and clear conflicting slots (combined armor, 2H/offhand, legacy facewear/head)
  for (const [existingKey, existing] of Object.entries(nextSlots)) {
    if (existingKey === targetKey || !existing?.item) continue;
    const existingOccupies = occupiesSlotKeys(existing.item, { allowHeadWithFacewear });
    if (existingKey === 'rir' || existingKey === 'ril') {
      // Right and left rings never conflict with each other.
      if (targetKey === 'rir' || targetKey === 'ril') continue;
    }
    const conflict = newOccupies.has(existingKey) || existingOccupies.includes(targetKey);
    if (!conflict) continue;

    delete nextSlots[existingKey];
    if (existingKey === 'facewear' || targetKey === 'facewear') {
      notices.push(`面饰暂与头部装备互斥，已替换「${existing.item.name}」`);
    } else if (isTwoHandedWeaponItem(existing.item) && targetKey === 'off') {
      notices.push(`装备副手已卸下双手武器「${existing.item.name}」`);
    } else if (isTwoHandedWeaponItem(item) && existingKey === 'off') {
      notices.push(`装备双手武器已卸下副手「${existing.item.name}」`);
    } else if (isCombinedArmorItem(existing.item)) {
      notices.push(`已卸下连体装备「${existing.item.name}」`);
    } else if (isCombinedArmorItem(item)) {
      notices.push(`连体装备已替换${SLOT_LABELS[existingKey]}「${existing.item.name}」`);
    }
  }

  // Monk glove sub-part occupies hands visually
  if (targetKey === 'main' && isMonkGloveWeaponItem(item) && nextSlots.hands?.item) {
    notices.push(`武僧拳套副件将覆盖手部装备「${nextSlots.hands.item.name}」显示`);
  } else if (targetKey === 'hands' && nextSlots.main?.item && isMonkGloveWeaponItem(nextSlots.main.item)) {
    notices.push(`当前武僧拳套「${nextSlots.main.item.name}」副件将覆盖手部装备显示`);
  }

  const prevSameSlot = normalizedWardrobe?.slots?.[targetKey];
  const baseStain = options.stainIds
    ?? (options.preserveStain && prevSameSlot ? prevSameSlot.stainIds : [0, 0]);
  nextSlots[targetKey] = {
    item,
    stainIds: clampStains(baseStain, item.dyeCount),
  };

  const nextState = {
    ...normalizedWardrobe,
    activeSlot: targetKey,
    slots: nextSlots,
  };
  if (item.preview?.kind === 'weapon' && !normalizedWardrobe?.slots?.main && !normalizedWardrobe?.slots?.off) {
    nextState.weaponStance = 'drawn';
    nextState.poseId = 'battle_idle';
  }
  return {state: nextState, notices};
}

export function equipWardrobeSet(wardrobe, members, {anchorItem = null, preserveStains = false} = {}) {
  if (!Array.isArray(members) || members.length === 0) return {state: wardrobe, notices: []};
  const anchorId = anchorItem?.id ?? anchorItem?.itemId ?? null;
  const oldSlots = wardrobe?.slots ?? {};
  // Keep weapons if equipping an armor set, unless the set itself includes weapons.
  const nextSlots = {};
  const setHasWeapon = members.some(m => {
    const k = slotKeyForItem(m);
    return k === 'main' || k === 'off';
  });
  if (!setHasWeapon) {
    if (oldSlots.main) nextSlots.main = oldSlots.main;
    if (oldSlots.off) nextSlots.off = oldSlots.off;
  }

  let working = {
    ...wardrobe,
    slots: nextSlots,
  };
  const allNotices = [];

  // Equip non-anchor members first so anchorItem always wins if a curated set
  // contains two items for the same slot (e.g. Streetwear jacket/top).
  const ordered = [
    ...members.filter(m => (m.id ?? m.itemId) !== anchorId),
    ...members.filter(m => (m.id ?? m.itemId) === anchorId),
  ];

  const occupiedBySet = new Set();
  for (const raw of ordered) {
    const item = normalizeSpecToWearable(raw);
    if (!item) continue;
    const baseKey = slotKeyForItem(item);
    if (!baseKey) continue;
    const isAnchor = anchorId !== null && item.id === anchorId;
    const key = baseKey === 'rir'
      ? (!occupiedBySet.has('rir') ? 'rir' : (!occupiedBySet.has('ril') ? 'ril' : 'rir'))
      : baseKey;
    if (!isAnchor && occupiedBySet.has(key)) continue;
    occupiedBySet.add(key);
    const prev = oldSlots[key];
    const stainIds = preserveStains && prev ? prev.stainIds : [0, 0];
    const res = equipWardrobeItem(working, item, {stainIds, targetSlot: key});
    working = res.state;
  }

  const focusKey = (anchorItem && slotKeyForItem(anchorItem))
    || (working.slots.body ? 'body' : Object.keys(working.slots)[0])
    || wardrobe.activeSlot;

  return {
    state: {
      ...working,
      activeSlot: focusKey,
    },
    notices: allNotices,
  };
}

export function unequipWardrobeSlot(wardrobe, slotKey) {
  const normalized = normalizeWardrobeState(wardrobe);
  const key = normalizeSlotKey(slotKey);
  if (!normalized?.slots?.[key]) return {state: normalized, notices: []};
  const nextSlots = {...normalized.slots};
  delete nextSlots[key];
  return {
    state: {
      ...normalized,
      slots: nextSlots,
    },
    notices: [],
  };
}

export function clearWardrobe(wardrobe, keepItem = null) {
  if (!keepItem) {
    return {
      state: {
        ...wardrobe,
        slots: {},
      },
      notices: [],
    };
  }
  const normalized = normalizeSpecToWearable(keepItem);
  const key = normalized ? slotKeyForItem(normalized) : null;
  if (!normalized || !key) {
    return {state: {...wardrobe, slots: {}}, notices: []};
  }
  const prev = wardrobe?.slots?.[key];
  const stainIds = prev?.item?.id === normalized.id
    ? clampStains(prev.stainIds, normalized.dyeCount)
    : [0, 0];
  return {
    state: {
      ...wardrobe,
      activeSlot: key,
      slots: {[key]: {item: normalized, stainIds}},
    },
    notices: [],
  };
}

export function setSlotStain(wardrobe, slotKey, channel, stainId) {
  const normalized = normalizeWardrobeState(wardrobe);
  const key = normalizeSlotKey(slotKey);
  const equipped = normalized?.slots?.[key];
  if (!equipped?.item) return {state: normalized};
  const ch = Number(channel);
  if (ch !== 0 && ch !== 1) return {state: normalized};
  if (ch >= equipped.item.dyeCount) return {state: normalized};
  const nextStains = [...(equipped.stainIds ?? [0, 0])];
  nextStains[ch] = Number(stainId) || 0;
  return {
    state: {
      ...normalized,
      slots: {
        ...normalized.slots,
        [key]: {
          ...equipped,
          stainIds: clampStains(nextStains, equipped.item.dyeCount),
        },
      },
    },
  };
}

export function applyDyeToAllSlots(wardrobe, stainIds) {
  const s0 = Number(stainIds?.[0]) || 0;
  const s1 = Number(stainIds?.[1]) || 0;
  const nextSlots = {};
  let updatedCount = 0;
  for (const [key, equipped] of Object.entries(wardrobe?.slots ?? {})) {
    if (!equipped?.item) continue;
    const dyeCount = Number(equipped.item.dyeCount ?? 0);
    if (dyeCount <= 0) {
      nextSlots[key] = equipped;
      continue;
    }
    const nextStain = [
      s0,
      dyeCount >= 2 ? s1 : 0,
    ];
    nextSlots[key] = {...equipped, stainIds: nextStain};
    updatedCount++;
  }
  return {
    state: {
      ...wardrobe,
      slots: nextSlots,
    },
    updatedCount,
  };
}

export function stainLabel(id, stains = {}) {
  const n = Number(id) || 0;
  if (!n) return '原色';
  const info = stains[String(n)];
  const raw = String(info?.name ?? '').trim();
  if (raw && !/^\d+$/.test(raw)) return raw;
  return `染料 #${n}`;
}

export function formatDyeRecipeText(wardrobe, stains = {}, {title = ''} = {}) {
  const lines = [];
  if (title) lines.push(`【穿搭与染剂配方 · ${title}】`);
  else lines.push('【穿搭与染剂配方】');
  let count = 0;
  for (const key of SLOT_KEYS) {
    const equipped = wardrobe?.slots?.[key];
    if (!equipped?.item) continue;
    count++;
    const {item, stainIds = [0, 0]} = equipped;
    const dyeCount = Number(item.dyeCount ?? 0);
    let dyePart = '不可染';
    if (dyeCount === 1) {
      dyePart = stainLabel(stainIds[0], stains);
    } else if (dyeCount >= 2) {
      dyePart = `${stainLabel(stainIds[0], stains)} / ${stainLabel(stainIds[1], stains)}`;
    }
    lines.push(`${SLOT_LABELS[key]}：${item.name}（${dyePart}）`);
  }
  if (count === 0) return '（当前未穿戴任何装备）';
  return lines.join('\n');
}
