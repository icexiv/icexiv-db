// Forward-compatible capability-probed hooks for @icexiv/renderer v0.7.0+ incremental APIs
// (`setEquipmentStain` / `setEquipmentStains` and `setActorEquipmentSlot`).
// Automatically falls back to full `loadScene` on older SDKs or on complex multi-slot changes.
import {equipmentPiece} from './equipment-model.js';
import {isCombinedArmorItem, isMonkGloveWeaponItem} from './preview-wardrobe.js';

// Map internal wardrobe slot keys (and canonical SDK short names) to v0.7.0 EquipmentSlotName.
export const WARDROBE_KEY_TO_SDK_SLOT = Object.freeze({
  head: 'met',
  met: 'met',
  body: 'top',
  top: 'top',
  hands: 'glv',
  glv: 'glv',
  legs: 'dwn',
  dwn: 'dwn',
  feet: 'sho',
  sho: 'sho',
  ear: 'ear',
  neck: 'nek',
  nek: 'nek',
  wrist: 'wrs',
  wrs: 'wrs',
  ring: 'rir',
  rir: 'rir',
  ril: 'ril',
  facewear: 'facewear',
});

export function resolveSdkEquipmentSlot(slotKey) {
  if (typeof slotKey !== 'string') return null;
  const key = slotKey.trim().toLowerCase();
  return Object.hasOwn(WARDROBE_KEY_TO_SDK_SLOT, key) ? WARDROBE_KEY_TO_SDK_SLOT[key] : null;
}

export function resolveStainTargetEntities({mode, slotKey, wardrobe}) {
  if (mode !== 'actor' || !wardrobe) {
    return ['item'];
  }
  if (slotKey === 'main') {
    const mainItem = wardrobe.slots?.main?.item;
    if (mainItem && isMonkGloveWeaponItem(mainItem)) {
      return ['gear:glv', 'item', 'item:sub'];
    }
    const targets = ['item'];
    if (mainItem?.preview?.modelSub && !wardrobe.slots?.off) targets.push('item:sub');
    return targets;
  }
  if (slotKey === 'off') return ['item:off'];
  const normalizedKey = slotKey === 'ring' ? 'rir' : slotKey;
  return [`gear:${normalizedKey}`];
}

export function buildStainUpdates({mode, slotKey, wardrobe, stainIds}) {
  const stains = [...(stainIds ?? [0, 0])];
  const entities = resolveStainTargetEntities({mode, slotKey, wardrobe});
  return entities.map(entityId => {
    if (mode === 'actor' && entityId.startsWith('gear:')) {
      const sdkSlot = resolveSdkEquipmentSlot(entityId.slice(5));
      if (sdkSlot) {
        return {actorId: 'wearer', slot: sdkSlot, entityId, stainIds: stains};
      }
    }
    return {entityId, stainIds: stains};
  });
}

function patchSceneEquipmentSlot(scene, slotKey, piece) {
  if (!scene || !Array.isArray(scene.entities)) return;
  const normalizedKey = slotKey === 'ring' ? 'rir' : slotKey;
  const entityId = `gear:${normalizedKey}`;
  const idx = scene.entities.findIndex(e => e.id === entityId);
  if (piece) {
    const nextAsset = {kind: 'equipment', ...piece};
    if (idx >= 0) {
      scene.entities[idx] = {...scene.entities[idx], asset: nextAsset};
    } else {
      scene.entities.push({id: entityId, asset: nextAsset});
    }
    if (!Array.isArray(scene.attachments)) scene.attachments = [];
    if (!scene.attachments.some(a => a.kind === 'wear' && a.parent === 'wearer' && a.child === entityId)) {
      scene.attachments.push({kind: 'wear', parent: 'wearer', child: entityId});
    }
  } else {
    if (idx >= 0) scene.entities.splice(idx, 1);
    if (Array.isArray(scene.attachments)) {
      scene.attachments = scene.attachments.filter(
        a => !(a.kind === 'wear' && a.parent === 'wearer' && a.child === entityId),
      );
    }
  }
}

export async function applyStainUpdate({viewport, updates, scene = null, fallback}) {
  if (!Array.isArray(updates) || updates.length === 0) return {incremental: false};
  const hasBatch = typeof viewport?.setEquipmentStains === 'function';
  const hasSingle = typeof viewport?.setEquipmentStain === 'function';
  if (!hasBatch && !hasSingle) {
    await fallback?.();
    return {incremental: false};
  }
  try {
    if (hasBatch && updates.length > 1) {
      await viewport.setEquipmentStains(updates);
    } else if (hasSingle) {
      for (const u of updates) {
        if (u.actorId && u.slot) {
          await viewport.setEquipmentStain(u.actorId, u.slot, u.stainIds);
        } else {
          await viewport.setEquipmentStain(u.entityId, u.stainIds);
        }
      }
    } else {
      await viewport.setEquipmentStains(updates);
    }
    if (scene?.entities) {
      const byId = new Map(updates.map(u => [u.entityId, u.stainIds]));
      for (const ent of scene.entities) {
        if (byId.has(ent.id) && ent.asset) {
          ent.asset = {...ent.asset, stainIds: [...byId.get(ent.id)]};
        }
      }
    }
    return {incremental: true, updated: updates.length};
  } catch {
    await fallback?.();
    return {incremental: false, fallbackAfterError: true};
  }
}

export function detectSimpleSingleSlotArmorDelta(prevWardrobe, nextWardrobe) {
  if (!prevWardrobe?.slots || !nextWardrobe?.slots) return null;
  const allKeys = new Set([...Object.keys(prevWardrobe.slots), ...Object.keys(nextWardrobe.slots)]);
  const changed = [];
  for (const key of allKeys) {
    const a = prevWardrobe.slots[key];
    const b = nextWardrobe.slots[key];
    const sameItem = (a?.item?.id ?? null) === (b?.item?.id ?? null)
      && (a?.item?.preview?.modelMain ?? null) === (b?.item?.preview?.modelMain ?? null)
      && (a?.item?.preview?.model ?? null) === (b?.item?.preview?.model ?? null);
    const sameStain = (a?.stainIds?.[0] ?? 0) === (b?.stainIds?.[0] ?? 0)
      && (a?.stainIds?.[1] ?? 0) === (b?.stainIds?.[1] ?? 0);
    if (!sameItem || !sameStain) changed.push(key);
  }
  if (changed.length !== 1) return null;
  const slotKey = changed[0];
  if (slotKey === 'main' || slotKey === 'off') return null;
  const sdkSlot = resolveSdkEquipmentSlot(slotKey);
  if (!sdkSlot) return null;
  const prevEq = prevWardrobe.slots[slotKey] ?? null;
  const nextEq = nextWardrobe.slots[slotKey] ?? null;
  const mainItem = nextWardrobe.slots.main?.item ?? prevWardrobe.slots.main?.item;
  if (slotKey === 'hands' && mainItem && isMonkGloveWeaponItem(mainItem)) return null;
  if ((prevEq?.item && isCombinedArmorItem(prevEq.item)) || (nextEq?.item && isCombinedArmorItem(nextEq.item))) {
    return null;
  }
  return {
    slotKey,
    sdkSlot,
    prevEq,
    nextEq,
    itemChanged: (prevEq?.item?.id ?? null) !== (nextEq?.item?.id ?? null)
      || (prevEq?.item?.preview?.modelMain ?? null) !== (nextEq?.item?.preview?.modelMain ?? null)
      || (prevEq?.item?.preview?.model ?? null) !== (nextEq?.item?.preview?.model ?? null),
  };
}

export async function commitWardrobeDelta({
  viewport,
  prevWardrobe,
  nextWardrobe,
  mode,
  hasRenderedOnce,
  weaponChanged = false,
  scene = null,
  signal,
  checkPieceAvailable,
  onHeadChanged,
  fallback,
}) {
  if (mode !== 'actor' || !hasRenderedOnce || weaponChanged) {
    await fallback?.();
    return {incremental: false};
  }
  const delta = detectSimpleSingleSlotArmorDelta(prevWardrobe, nextWardrobe);
  if (!delta) {
    await fallback?.();
    return {incremental: false};
  }
  if (!delta.itemChanged && delta.nextEq) {
    const normalizedKey = delta.slotKey === 'ring' ? 'rir' : delta.slotKey;
    return applyStainUpdate({
      viewport,
      updates: [{
        actorId: 'wearer',
        slot: delta.sdkSlot,
        entityId: `gear:${normalizedKey}`,
        stainIds: [...(delta.nextEq.stainIds ?? [0, 0])],
      }],
      scene,
      fallback,
    });
  }
  if (typeof viewport?.setActorEquipmentSlot !== 'function') {
    await fallback?.();
    return {incremental: false};
  }
  try {
    const slotVariant = (delta.sdkSlot === 'rir' || delta.sdkSlot === 'ril' || delta.sdkSlot === 'facewear')
      ? delta.sdkSlot
      : undefined;
    const piece = delta.nextEq?.item?.preview
      ? equipmentPiece(delta.nextEq.item.preview, delta.nextEq.stainIds ?? [0, 0], {slotVariant})
      : null;
    if (piece && typeof checkPieceAvailable === 'function') {
      const available = await checkPieceAvailable(piece);
      if (!available) {
        if (delta.prevEq) {
          await viewport.setActorEquipmentSlot('wearer', delta.sdkSlot, null, {signal});
          patchSceneEquipmentSlot(scene, delta.slotKey, null);
        }
        return {
          incremental: true,
          skippedMissingAsset: true,
          slotKey: delta.slotKey,
          sdkSlot: delta.sdkSlot,
          itemName: delta.nextEq?.item?.name || delta.slotKey,
        };
      }
    }
    const result = await viewport.setActorEquipmentSlot('wearer', delta.sdkSlot, piece, {signal});
    patchSceneEquipmentSlot(scene, delta.slotKey, piece);
    const visorSupported = typeof result?.visorSupported === 'boolean' ? result.visorSupported : null;
    if (delta.slotKey === 'head' || delta.sdkSlot === 'met') {
      await onHeadChanged?.({piece, visorSupported, result});
    }
    return {
      incremental: true,
      slotKey: delta.slotKey,
      sdkSlot: delta.sdkSlot,
      ...(visorSupported !== null ? {visorSupported} : {}),
    };
  } catch {
    await fallback?.();
    return {incremental: false, fallbackAfterError: true};
  }
}
