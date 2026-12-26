import type { SqliteDatabase } from './sqlite';

export interface WearableSpec {
  id: number;
  name: string;
  icon: number;
  slot: number;
  canonicalSlot: number;
  occupies: number[];
  dyeCount: number;
  ilvl: number | null;
  equipLevel: number;
  jobCategory: number | null;
  patch: string;
  category: number;
  preview: Record<string, unknown>;
}

export interface WardrobeSetGroup {
  title: string;
  source: 'curated' | 'outfit' | 'model_cluster';
  members: WearableSpec[];
}

export interface WardrobeSameModel {
  exact: WearableSpec[];
  variants: WearableSpec[];
  totalCount: number;
}

export interface WardrobeWeaponSeries {
  title: string;
  source: 'shop' | 'prefix';
  members: WearableSpec[];
}

export interface ItemWardrobeResponse {
  current: WearableSpec;
  set: WardrobeSetGroup | null;
  sameModel: WardrobeSameModel;
  weaponSeries: WardrobeWeaponSeries | null;
}

export interface PreviewHints {
  setTitle?: string;
  setCount?: number;
  sameModelCount?: number;
  weaponSeriesCount?: number;
}

export interface WardrobeRegistry {
  itemWardrobe(itemId: number): ItemWardrobeResponse | null;
  itemPreviewHints(itemId: number): PreviewHints | null;
}

const COMBINED_CANONICAL: Record<number, number> = {
  15: 4,
  16: 4,
  18: 7,
  19: 4,
  20: 4,
  21: 4,
  22: 4,
  23: 4,
};

export const SLOT_OCCUPIES: Record<number, number[]> = {
  1: [1],
  2: [2],
  3: [3],
  4: [4],
  5: [5],
  7: [7],
  8: [8],
  9: [9],
  10: [10],
  11: [11],
  12: [12],
  13: [1, 2],
  15: [4, 7],
  16: [4, 5, 7, 8],
  18: [7, 8],
  19: [3, 4, 5, 7, 8],
  20: [4, 5, 7],
  21: [4, 7, 8],
  22: [3, 4],
  23: [4, 5],
  24: [24],
  100: [100],
};

const CORE_ARMOR_SLOTS = [3, 4, 5, 7, 8];
const MEMBER_SLOT_ORDER = new Map<number, number>([
  [3, 0],
  [4, 1],
  [5, 2],
  [7, 3],
  [8, 4],
  [9, 5],
  [10, 6],
  [11, 7],
  [12, 8],
  [24, 9],
  [100, 10],
  [1, 11],
  [13, 12],
  [2, 13],
]);

const MAX_SAME_MODEL_RETURNED = 24;
const MAX_EXACT_RESERVED = 12;
const GENERIC_PREFIXES = new Set(['过期', '风化', '破旧', '旧式', '陈旧', '老旧']);

interface InternalWearable {
  spec: WearableSpec;
  kind: 'equipment' | 'weapon' | 'facewear';
  modelId: number;
  baseId: number;
  variant: number;
  exactKey: string;
  geomKey: string;
  isExpired: boolean;
  is1x: boolean;
}

interface OutfitRecord {
  id: number;
  name: string;
  memberIds: number[];
}

interface GearGroupRecord {
  id: number;
  kind: 'set' | 'outfit';
  title: string;
  memberIds: number[];
}

interface ShopBucket {
  shopId: number;
  shopName: string;
  kind: string;
  ilvl: number;
  itemIds: number[];
}

interface WardrobeIndex {
  items: Map<number, InternalWearable>;
  outfits: Map<number, OutfitRecord>;
  exactBuckets: Map<string, InternalWearable[]>;
  geomBuckets: Map<string, InternalWearable[]>;
  byModelVarJob: Map<string, InternalWearable[]>;
  byModelVarIlvlJob: Map<string, InternalWearable[]>;
  byModelIlvlJob: Map<string, InternalWearable[]>;
  itemSetGroupIds: Map<number, number[]>;
  itemOutfitGroupIds: Map<number, number[]>;
  gearGroups: Map<number, GearGroupRecord>;
  weaponShopBucketsByItem: Map<number, ShopBucket[]>;
  weaponPrefixBuckets: Map<string, InternalWearable[]>;
}

function canonicalSlotFor(kind: 'equipment' | 'weapon' | 'facewear', slot: number): number {
  if (kind === 'facewear') return 100;
  return COMBINED_CANONICAL[slot] ?? slot;
}

function occupiesFor(kind: 'equipment' | 'weapon' | 'facewear', slot: number): number[] {
  if (kind === 'facewear') return [100];
  return SLOT_OCCUPIES[slot] ? [...SLOT_OCCUPIES[slot]] : (slot > 0 ? [slot] : []);
}

function pushToMap<K, V>(map: Map<K, V[]>, key: K, val: V): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(val);
}

function cleanSetTitle(raw: string): string {
  return raw.replace(/^同套装装备\s*·\s*/, '').trim();
}

function commonPrefix(names: string[]): string {
  if (!names.length) return '';
  let prefix = names[0];
  for (let i = 1; i < names.length; i++) {
    const s = names[i];
    let j = 0;
    const max = Math.min(prefix.length, s.length);
    while (j < max && prefix[j] === s[j]) j++;
    prefix = prefix.slice(0, j);
    if (!prefix) break;
  }
  return prefix.replace(/[·\s\-—_]+$/, '').trim();
}

function inferSetTitle(members: InternalWearable[], fallback = '同套装备'): string {
  const cp = commonPrefix(members.map(m => m.spec.name));
  if (cp.length >= 2) return cp.endsWith('套装') ? cp : `${cp}套装`;
  return fallback;
}

function compareSameModel(a: InternalWearable, b: InternalWearable): number {
  if (a.spec.dyeCount !== b.spec.dyeCount) return b.spec.dyeCount - a.spec.dyeCount;
  if (a.isExpired !== b.isExpired) return a.isExpired ? 1 : -1;
  if (a.is1x !== b.is1x) return a.is1x ? 1 : -1;
  const ai = a.spec.ilvl ?? -1;
  const bi = b.spec.ilvl ?? -1;
  if (ai !== bi) return bi - ai;
  return a.spec.id - b.spec.id;
}

function sortSetMembers(members: InternalWearable[]): WearableSpec[] {
  const sorted = [...members].sort((a, b) => {
    const oa = MEMBER_SLOT_ORDER.get(a.spec.canonicalSlot) ?? 99;
    const ob = MEMBER_SLOT_ORDER.get(b.spec.canonicalSlot) ?? 99;
    if (oa !== ob) return oa - ob;
    return a.spec.id - b.spec.id;
  });
  return sorted.map(m => m.spec);
}

function prefix3(name: string): string {
  return Array.from(name.trim()).slice(0, 3).join('');
}

function isGenericPrefix(p: string): boolean {
  for (const g of GENERIC_PREFIXES) {
    if (p.startsWith(g)) return true;
  }
  return false;
}

function buildIndex(db: SqliteDatabase): WardrobeIndex {
  const existingTables = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>().map(r => r.name),
  );
  const gearMemberCols = existingTables.has('gear_group_members')
    ? new Set(db.prepare('PRAGMA table_info(gear_group_members)').all<{ name: string }>().map(r => r.name))
    : new Set<string>();
  const hasUnifiedGearMembers = gearMemberCols.has('is_member');

  const items = new Map<number, InternalWearable>();
  const outfits = new Map<number, OutfitRecord>();
  const exactBuckets = new Map<string, InternalWearable[]>();
  const geomBuckets = new Map<string, InternalWearable[]>();
  const byModelVarJob = new Map<string, InternalWearable[]>();
  const byModelVarIlvlJob = new Map<string, InternalWearable[]>();
  const byModelIlvlJob = new Map<string, InternalWearable[]>();
  const weaponPrefixBuckets = new Map<string, InternalWearable[]>();

  const rows = db.prepare(`
    SELECT id, name, icon, category, equip_level, item_level, equip_slot, job_category, patch, dye_count, preview_json
    FROM items
    WHERE preview_json IS NOT NULL
  `).all<{
    id: number;
    name: string;
    icon: number;
    category: number;
    equip_level: number;
    item_level: number | null;
    equip_slot: number | null;
    job_category: number | null;
    patch: string | null;
    dye_count: number | null;
    preview_json: string;
  }>();

  for (const row of rows) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(row.preview_json) as Record<string, unknown>;
    } catch {
      continue;
    }
    const kind = parsed.kind;
    const id = Number(row.id);

    if (kind === 'outfit' && Array.isArray(parsed.itemIds)) {
      outfits.set(id, {
        id,
        name: String(row.name),
        memberIds: parsed.itemIds.map(Number).filter(n => Number.isSafeInteger(n) && n > 0),
      });
      continue;
    }

    if (kind !== 'equipment' && kind !== 'weapon' && kind !== 'facewear') continue;

    const slot = kind === 'facewear'
      ? 0
      : Number(row.equip_slot ?? parsed.slot ?? 0);
    const canonicalSlot = canonicalSlotFor(kind, slot);
    const occupies = occupiesFor(kind, slot);
    const dyeCount = Number(row.dye_count ?? 0);
    const ilvl = row.item_level !== null && row.item_level !== undefined ? Number(row.item_level) : null;
    const equipLevel = Number(row.equip_level ?? 0);
    const jobCategory = row.job_category !== null && row.job_category !== undefined ? Number(row.job_category) : null;
    const patch = String(row.patch ?? '未归档');
    const category = Number(row.category ?? 0);
    const name = String(row.name ?? '');

    const preview: Record<string, unknown> = { ...parsed, itemId: id };
    if (dyeCount > 0) preview.dyeCount = dyeCount;
    if (kind === 'weapon') {
      preview.category = category;
      if (preview.slot === undefined && slot > 0) preview.slot = slot;
      if (jobCategory !== null) preview.jobCategory = jobCategory;
    }

    let modelId = 0;
    let baseId = 0;
    let variant = 0;
    let exactKey = '';
    let geomKey = '';

    if (kind === 'equipment') {
      const mm = BigInt(String(parsed.modelMain ?? '0'));
      modelId = Number(mm & 65535n);
      variant = Number((mm >> 16n) & 65535n);
      exactKey = `eq:${canonicalSlot}:${modelId}:${variant}`;
      geomKey = `eq:${canonicalSlot}:${modelId}`;
    } else if (kind === 'weapon') {
      const mm = BigInt(String(parsed.modelMain ?? '0'));
      modelId = Number(mm & 65535n);
      baseId = Number((mm >> 16n) & 65535n);
      variant = Number((mm >> 32n) & 65535n);
      const subStr = parsed.modelSub ? String(parsed.modelSub) : '';
      exactKey = `wp:${slot}:${String(parsed.modelMain ?? '')}:${subStr}`;
      geomKey = `wp:${slot}:${modelId}:${baseId}`;
    } else {
      const modelStr = String(parsed.model ?? '');
      const styleStr = String(parsed.style ?? '');
      modelId = Number(modelStr) || 0;
      variant = Number(styleStr) || 0;
      exactKey = `fw:${modelStr}:${styleStr}`;
      geomKey = `fw:${modelStr}`;
    }

    const spec: WearableSpec = {
      id,
      name,
      icon: Number(row.icon ?? 0),
      slot,
      canonicalSlot,
      occupies,
      dyeCount,
      ilvl,
      equipLevel,
      jobCategory,
      patch,
      category,
      preview,
    };

    const entry: InternalWearable = {
      spec,
      kind,
      modelId,
      baseId,
      variant,
      exactKey,
      geomKey,
      isExpired: name.startsWith('过期') || name.startsWith('风化'),
      is1x: patch.startsWith('1.'),
    };

    items.set(id, entry);
    pushToMap(exactBuckets, exactKey, entry);
    pushToMap(geomBuckets, geomKey, entry);

    if (kind === 'equipment' && modelId > 0 && jobCategory !== null) {
      pushToMap(byModelVarJob, `${modelId}:${variant}:${jobCategory}`, entry);
      if (ilvl !== null) {
        pushToMap(byModelVarIlvlJob, `${modelId}:${variant}:${ilvl}:${jobCategory}`, entry);
        pushToMap(byModelIlvlJob, `${modelId}:${ilvl}:${jobCategory}`, entry);
      }
    }

    if (kind === 'weapon' && ilvl !== null && Array.from(name.trim()).length >= 4) {
      const p3 = prefix3(name);
      if (p3.length >= 3 && !isGenericPrefix(p3)) {
        pushToMap(weaponPrefixBuckets, `${p3}|${ilvl}|${patch}`, entry);
      }
    }
  }

  const gearGroups = new Map<number, GearGroupRecord>();
  const itemSetGroupIds = new Map<number, number[]>();
  const itemOutfitGroupIds = new Map<number, number[]>();

  if (existingTables.has('gear_groups') && existingTables.has('gear_group_members')) {
    const groups = db.prepare(`
      SELECT id, kind, title FROM gear_groups WHERE kind IN ('set', 'outfit')
    `).all<{ id: number; kind: string; title: string }>();
    const ownerNames = new Map<number, string>();

    if (hasUnifiedGearMembers) {
      for (const row of db.prepare(`
        SELECT m.group_id, i.name
        FROM gear_group_members m
        JOIN gear_groups g ON g.id = m.group_id
        JOIN items i ON i.id = m.item_id
        WHERE g.kind = 'outfit' AND m.is_member = 0
      `).all<{ group_id: number; name: string }>()) {
        ownerNames.set(Number(row.group_id), row.name);
      }
    }

    for (const g of groups) {
      const gid = Number(g.id);
      const kind = g.kind === 'outfit' ? 'outfit' : 'set';
      const title = kind === 'outfit'
        ? (ownerNames.get(gid) ?? g.title)
        : cleanSetTitle(g.title);
      gearGroups.set(gid, { id: gid, kind, title, memberIds: [] });
    }

    const memberSql = hasUnifiedGearMembers
      ? `
          SELECT m.group_id, m.item_id
          FROM gear_group_members m
          JOIN gear_groups g ON g.id = m.group_id
          WHERE g.kind IN ('set', 'outfit') AND m.is_member = 1
          ORDER BY m.group_id, m.member_pos, m.item_id
        `
      : `
          SELECT m.group_id, m.item_id
          FROM gear_group_members m
          JOIN gear_groups g ON g.id = m.group_id
          WHERE g.kind IN ('set', 'outfit')
          ORDER BY m.group_id, m.pos, m.item_id
        `;
    for (const m of db.prepare(memberSql).all<{ group_id: number; item_id: number }>()) {
      const gid = Number(m.group_id);
      const itemId = Number(m.item_id);
      const group = gearGroups.get(gid);
      if (!group || !items.has(itemId)) continue;
      group.memberIds.push(itemId);
      if (group.kind === 'set') pushToMap(itemSetGroupIds, itemId, gid);
      else pushToMap(itemOutfitGroupIds, itemId, gid);
    }
  }

  const weaponShopBucketsByItem = new Map<number, ShopBucket[]>();
  if (existingTables.has('item_relations') && existingTables.has('shop_trades') && existingTables.has('shops')) {
    const shopRows = db.prepare(`
      SELECT DISTINCT ir.item_id, ir.kind AS rel_kind, st.shop_id, s.name AS shop_name
      FROM item_relations ir
      JOIN shop_trades st ON st.id = ir.target_id
      JOIN shops s ON s.id = st.shop_id
      WHERE ir.direction = 'source' AND ir.kind IN ('shop_exchange', 'shop_gil')
    `).all<{ item_id: number; rel_kind: string; shop_id: number; shop_name: string }>();

    const buckets = new Map<string, { bucket: ShopBucket; seen: Set<number> }>();
    for (const r of shopRows) {
      const item = items.get(Number(r.item_id));
      if (!item || item.kind !== 'weapon' || item.spec.ilvl === null) continue;
      const shopId = Number(r.shop_id);
      const key = `${shopId}:${item.spec.ilvl}`;
      let entry = buckets.get(key);
      if (!entry) {
        entry = {
          bucket: {
            shopId,
            shopName: String(r.shop_name ?? ''),
            kind: String(r.rel_kind),
            ilvl: item.spec.ilvl,
            itemIds: [],
          },
          seen: new Set(),
        };
        buckets.set(key, entry);
      } else if (r.rel_kind === 'shop_exchange' && entry.bucket.kind !== 'shop_exchange') {
        entry.bucket.kind = 'shop_exchange';
      }
      if (!entry.seen.has(item.spec.id)) {
        entry.seen.add(item.spec.id);
        entry.bucket.itemIds.push(item.spec.id);
      }
    }

    for (const { bucket } of buckets.values()) {
      if (bucket.itemIds.length < 2) continue;
      bucket.itemIds.sort((a, b) => a - b);
      for (const itemId of bucket.itemIds) {
        pushToMap(weaponShopBucketsByItem, itemId, bucket);
      }
    }
  }

  return {
    items,
    outfits,
    exactBuckets,
    geomBuckets,
    byModelVarJob,
    byModelVarIlvlJob,
    byModelIlvlJob,
    itemSetGroupIds,
    itemOutfitGroupIds,
    gearGroups,
    weaponShopBucketsByItem,
    weaponPrefixBuckets,
  };
}

function coveredCoreSlots(members: InternalWearable[]): Set<number> {
  const covered = new Set<number>();
  for (const m of members) {
    for (const s of m.spec.occupies) covered.add(s);
  }
  return covered;
}

function dedupeBySlot(candidates: InternalWearable[], anchor: InternalWearable): InternalWearable[] {
  const bySlot = new Map<number, InternalWearable>();
  bySlot.set(anchor.spec.canonicalSlot, anchor);
  for (const c of candidates) {
    if (c.spec.id === anchor.spec.id) continue;
    const prev = bySlot.get(c.spec.canonicalSlot);
    if (!prev) {
      bySlot.set(c.spec.canonicalSlot, c);
      continue;
    }
    if (prev.spec.id === anchor.spec.id) continue;
    const preferC =
      (c.variant === anchor.variant && prev.variant !== anchor.variant)
      || (c.variant === prev.variant && c.spec.dyeCount > prev.spec.dyeCount)
      || (c.variant === prev.variant && c.spec.dyeCount === prev.spec.dyeCount
        && Math.abs(c.spec.id - anchor.spec.id) < Math.abs(prev.spec.id - anchor.spec.id));
    if (preferC) bySlot.set(c.spec.canonicalSlot, c);
  }
  return [...bySlot.values()];
}

function resolveSet(index: WardrobeIndex, current: InternalWearable): WardrobeSetGroup | null {
  if (current.kind !== 'equipment') return null;

  // Tier 1: curated gear_groups[set] + core 5-slot gap completion
  const setGroupIds = index.itemSetGroupIds.get(current.spec.id);
  if (setGroupIds?.length) {
    let bestGroup: GearGroupRecord | null = null;
    for (const gid of setGroupIds) {
      const g = index.gearGroups.get(gid);
      if (!g) continue;
      if (!bestGroup || g.memberIds.length > bestGroup.memberIds.length) bestGroup = g;
    }
    if (bestGroup) {
      const seen = new Set<number>();
      const members: InternalWearable[] = [];
      for (const mid of bestGroup.memberIds) {
        const m = index.items.get(mid);
        if (m && !seen.has(mid)) {
          seen.add(mid);
          members.push(m);
        }
      }
      if (!seen.has(current.spec.id)) {
        seen.add(current.spec.id);
        members.push(current);
      }

      // Core 5-slot gap completion: (eXXXX, variant, job_category) with Δilvl <= 10
      const covered = coveredCoreSlots(members);
      const missingCore = CORE_ARMOR_SLOTS.filter(s => !covered.has(s));
      if (missingCore.length > 0 && current.modelId > 0 && current.spec.jobCategory !== null && current.spec.ilvl !== null) {
        const poolKey = `${current.modelId}:${current.variant}:${current.spec.jobCategory}`;
        const pool = index.byModelVarJob.get(poolKey) ?? [];
        const setPrefix = commonPrefix(members.map(m => m.spec.name));
        const ilvls = members.map(m => m.spec.ilvl).filter((v): v is number => v !== null);
        const minIlvl = ilvls.length ? Math.min(...ilvls) : current.spec.ilvl;
        const maxIlvl = ilvls.length ? Math.max(...ilvls) : current.spec.ilvl;

        for (const missingSlot of missingCore) {
          let cands = pool.filter(c =>
            !seen.has(c.spec.id)
            && c.spec.canonicalSlot === missingSlot
            && c.spec.ilvl !== null
            && Math.abs(c.spec.ilvl - minIlvl) <= 10
            && Math.abs(c.spec.ilvl - maxIlvl) <= 10,
          );
          if (cands.length > 1) {
            const notInOtherSet = cands.filter(c => !(index.itemSetGroupIds.get(c.spec.id)?.length));
            if (notInOtherSet.length >= 1) cands = notInOtherSet;
          }
          if (cands.length > 1) {
            const sameDye = cands.filter(c => c.spec.dyeCount === current.spec.dyeCount);
            if (sameDye.length >= 1) cands = sameDye;
          }
          if (cands.length > 1 && setPrefix.length >= 2) {
            const sameNamePrefix = cands.filter(c => c.spec.name.startsWith(setPrefix));
            if (sameNamePrefix.length >= 1) cands = sameNamePrefix;
          }
          if (cands.length === 1) {
            const chosen = cands[0];
            seen.add(chosen.spec.id);
            members.push(chosen);
          }
        }
      }

      if (members.length >= 2) {
        return {
          title: bestGroup.title || inferSetTitle(members),
          source: 'curated',
          members: sortSetMembers(members),
        };
      }
    }
  }

  // Tier 2: gear_groups[outfit]
  const outfitGroupIds = index.itemOutfitGroupIds.get(current.spec.id);
  if (outfitGroupIds?.length) {
    let bestGroup: GearGroupRecord | null = null;
    for (const gid of outfitGroupIds) {
      const g = index.gearGroups.get(gid);
      if (!g) continue;
      if (!bestGroup || g.memberIds.length > bestGroup.memberIds.length) bestGroup = g;
    }
    if (bestGroup) {
      const members = bestGroup.memberIds
        .map(id => index.items.get(id))
        .filter((m): m is InternalWearable => Boolean(m));
      if (members.length >= 2) {
        return {
          title: bestGroup.title || inferSetTitle(members),
          source: 'outfit',
          members: sortSetMembers(members),
        };
      }
    }
  }

  // Tier 3: (eXXXX, variant, ilvl, job_cat)
  if (current.modelId > 0 && current.spec.jobCategory !== null && current.spec.ilvl !== null) {
    const exactBucket = index.byModelVarIlvlJob.get(
      `${current.modelId}:${current.variant}:${current.spec.ilvl}:${current.spec.jobCategory}`,
    ) ?? [];
    const exactMembers = dedupeBySlot(exactBucket, current);
    if (exactMembers.length >= 2) {
      return {
        title: inferSetTitle(exactMembers),
        source: 'model_cluster',
        members: sortSetMembers(exactMembers),
      };
    }

    // Tier 4: (eXXXX, ilvl, job_cat)
    const crossVarBucket = index.byModelIlvlJob.get(
      `${current.modelId}:${current.spec.ilvl}:${current.spec.jobCategory}`,
    ) ?? [];
    const crossVarMembers = dedupeBySlot(crossVarBucket, current);
    if (crossVarMembers.length >= 2) {
      return {
        title: inferSetTitle(crossVarMembers),
        source: 'model_cluster',
        members: sortSetMembers(crossVarMembers),
      };
    }

    // Tier 5: (eXXXX, variant, job_cat) within Δilvl <= 10 (catches reverse lookup e.g. #3223 腾龙战铠 ilvl 55)
    const nearPool = (index.byModelVarJob.get(`${current.modelId}:${current.variant}:${current.spec.jobCategory}`) ?? [])
      .filter(c =>
        c.spec.ilvl !== null
        && Math.abs(c.spec.ilvl - current.spec.ilvl!) <= 10
        && c.spec.dyeCount === current.spec.dyeCount,
      );
    const nearMembers = dedupeBySlot(nearPool, current);
    if (nearMembers.length >= 2) {
      return {
        title: inferSetTitle(nearMembers),
        source: 'model_cluster',
        members: sortSetMembers(nearMembers),
      };
    }
  }

  return null;
}

function resolveSameModel(index: WardrobeIndex, current: InternalWearable): WardrobeSameModel {
  const exactAll = (index.exactBuckets.get(current.exactKey) ?? [])
    .filter(item => item.spec.id !== current.spec.id)
    .sort(compareSameModel);
  const exactIds = new Set(exactAll.map(item => item.spec.id));
  exactIds.add(current.spec.id);

  const variantsAll = (index.geomBuckets.get(current.geomKey) ?? [])
    .filter(item => !exactIds.has(item.spec.id))
    .sort(compareSameModel);

  const totalCount = exactAll.length + variantsAll.length;
  let exactOut = exactAll;
  let variantsOut = variantsAll;
  if (totalCount > MAX_SAME_MODEL_RETURNED) {
    const exactLimit = Math.min(exactAll.length, MAX_EXACT_RESERVED);
    const variantsLimit = Math.max(0, MAX_SAME_MODEL_RETURNED - exactLimit);
    exactOut = exactAll.slice(0, exactLimit);
    variantsOut = variantsAll.slice(0, variantsLimit);
  }

  return {
    exact: exactOut.map(m => m.spec),
    variants: variantsOut.map(m => m.spec),
    totalCount,
  };
}

function resolveWeaponSeries(index: WardrobeIndex, current: InternalWearable): WardrobeWeaponSeries | null {
  if (current.kind !== 'weapon') return null;

  const shopBuckets = index.weaponShopBucketsByItem.get(current.spec.id) ?? [];
  if (shopBuckets.length > 0) {
    const sortedBuckets = [...shopBuckets].sort((a, b) => {
      const aIdeal = a.itemIds.length >= 2 && a.itemIds.length <= 28 ? 1 : 0;
      const bIdeal = b.itemIds.length >= 2 && b.itemIds.length <= 28 ? 1 : 0;
      if (aIdeal !== bIdeal) return bIdeal - aIdeal;
      const aEx = a.kind === 'shop_exchange' ? 1 : 0;
      const bEx = b.kind === 'shop_exchange' ? 1 : 0;
      if (aEx !== bEx) return bEx - aEx;
      if (a.itemIds.length !== b.itemIds.length) return b.itemIds.length - a.itemIds.length;
      return a.shopId - b.shopId;
    });

    const chosen = sortedBuckets[0];
    let members = chosen.itemIds
      .map(id => index.items.get(id))
      .filter((m): m is InternalWearable => Boolean(m));

    // If a generic shop sells > 28 weapons at the same ilvl, narrow by shared 2-char prefix or patch.
    if (members.length > 28) {
      const p2 = Array.from(current.spec.name.trim()).slice(0, 2).join('');
      const narrowed = p2.length >= 2
        ? members.filter(m => m.spec.name.startsWith(p2) && m.spec.patch === current.spec.patch)
        : [];
      if (narrowed.length >= 2) members = narrowed;
      else members = [];
    }

    // Supplement with 3-char prefix + (ilvl, patch) if any weapon in the series wasn't in that shop
    if (members.length >= 2 && current.spec.ilvl !== null && Array.from(current.spec.name.trim()).length >= 4) {
      const p3 = prefix3(current.spec.name);
      if (p3.length >= 3 && !isGenericPrefix(p3)) {
        const extra = index.weaponPrefixBuckets.get(`${p3}|${current.spec.ilvl}|${current.spec.patch}`) ?? [];
        const seen = new Set(members.map(m => m.spec.id));
        for (const item of extra) {
          if (!seen.has(item.spec.id)) {
            seen.add(item.spec.id);
            members.push(item);
          }
        }
      }
    }

    if (members.length >= 2) {
      members.sort((a, b) => a.spec.id - b.spec.id);
      const cp = commonPrefix(members.map(m => m.spec.name));
      const title = cp.length >= 2
        ? `${cp}系列`
        : (chosen.shopName || '同系列武器');
      return {
        title,
        source: 'shop',
        members: members.map(m => m.spec),
      };
    }
  }

  // Fallback: 3-char name prefix + (item_level, patch)
  if (current.spec.ilvl !== null && Array.from(current.spec.name.trim()).length >= 4) {
    const p3 = prefix3(current.spec.name);
    if (p3.length >= 3 && !isGenericPrefix(p3)) {
      const bucket = index.weaponPrefixBuckets.get(`${p3}|${current.spec.ilvl}|${current.spec.patch}`) ?? [];
      if (bucket.length >= 2 && bucket.length <= 30) {
        const members = [...bucket].sort((a, b) => a.spec.id - b.spec.id);
        const cp = commonPrefix(members.map(m => m.spec.name));
        return {
          title: `${cp.length >= 2 ? cp : p3}系列`,
          source: 'prefix',
          members: members.map(m => m.spec),
        };
      }
    }
  }

  return null;
}

export function createWardrobeRegistry(db: SqliteDatabase): WardrobeRegistry {
  let cachedIndex: WardrobeIndex | null = null;
  function getIndex(): WardrobeIndex {
    if (!cachedIndex) cachedIndex = buildIndex(db);
    return cachedIndex;
  }

  function itemWardrobe(itemId: number): ItemWardrobeResponse | null {
    if (!Number.isSafeInteger(itemId) || itemId <= 0) return null;
    const index = getIndex();

    const wearable = index.items.get(itemId);
    if (wearable) {
      return {
        current: wearable.spec,
        set: resolveSet(index, wearable),
        sameModel: resolveSameModel(index, wearable),
        weaponSeries: resolveWeaponSeries(index, wearable),
      };
    }

    const outfit = index.outfits.get(itemId);
    if (outfit) {
      const members = outfit.memberIds
        .map(id => index.items.get(id))
        .filter((m): m is InternalWearable => Boolean(m));
      if (!members.length) return null;
      const primary = members.find(m => m.spec.canonicalSlot === 4) ?? members[0];
      return {
        current: primary.spec,
        set: {
          title: outfit.name,
          source: 'outfit',
          members: sortSetMembers(members),
        },
        sameModel: resolveSameModel(index, primary),
        weaponSeries: null,
      };
    }

    return null;
  }

  function itemPreviewHints(itemId: number): PreviewHints | null {
    const data = itemWardrobe(itemId);
    if (!data) return null;
    const hints: PreviewHints = {};
    if (data.set && data.set.members.length >= 2) {
      hints.setTitle = data.set.title;
      hints.setCount = data.set.members.length;
    }
    if (data.sameModel.totalCount > 0) {
      hints.sameModelCount = data.sameModel.totalCount;
    }
    if (data.weaponSeries && data.weaponSeries.members.length >= 2) {
      hints.weaponSeriesCount = data.weaponSeries.members.length;
    }
    return Object.keys(hints).length > 0 ? hints : null;
  }

  return { itemWardrobe, itemPreviewHints };
}
