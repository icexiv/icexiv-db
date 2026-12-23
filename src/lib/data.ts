import { readFileSync } from 'node:fs';
import { formatConsumableDetail, type ConsumableBuff } from './consumables';
import {
  createRelationRegistry,
  formatQuestItemMeta,
  type AchievementRelationEntry,
  type BookRecipeEntry,
  type CompanyCraftSourceEntry,
  type CompanyCraftUseEntry,
  type FishingSourceEntry,
  type GatheringSourceEntry,
  type IngredientRecipe,
  type ItemRef,
  type LeveRelationEntry,
  type MirageOutfitPartEntry,
  type MirageOutfitUseEntry,
  type QuestRelationEntry,
  type RelationDirection,
  type RelationGroup,
  type RelationPage,
  type RetainerSourceEntry,
  type ShopSourceEntry,
  type ShopUseEntry,
  type TripleTriadRelationEntry,
  type UseProductEntry,
} from './item-relations';
import { buildQuestGraph, type QuestGraphData, type QuestNodeRow } from './quest-graph';
import { cleanQuestName, resolveQuestIcon, type QuestIconKey } from './quest-icons';
import {
  createEmoteRegistry,
  type EmoteAchievementSource,
  type EmoteCatalogRow,
  type EmoteDetail,
  type EmoteHintSource,
  type EmoteItemSource,
  type EmotePreviewSpec,
  type EmoteQuestSource,
  type EmoteRef,
  type EmoteVariant,
} from './emote-data';
import {
  createLeveRegistry,
  type LeveCatalogRow,
  type LeveCategory,
  type LeveDetail,
  type LeveFishingSpotRef,
  type LeveNpcPin,
  type LeveRewardItemEntry,
  type LeveTurnInItemEntry,
} from './leve-data';
import {
  createNpcRegistry,
  type NpcDetail,
  type NpcEquipSlot,
  type NpcLeveRef,
  type NpcQuestRef,
  type NpcSameNameRef,
  type NpcSatisfaction,
  type NpcShopGroup,
  type NpcTripleTriad,
} from './npc-data';
import { openReadonlySqlite, resolveDataFile, resolveDbPath, type SqliteDatabase, type SqliteStatement } from './sqlite';
import {
  createWardrobeRegistry,
  type ItemWardrobeResponse,
  type PreviewHints,
  type WearableSpec,
} from './preview-wardrobe';
import type { Section } from './urls';

export type {
  AchievementRelationEntry,
  BookRecipeEntry,
  CompanyCraftSourceEntry,
  CompanyCraftUseEntry,
  EmoteAchievementSource,
  EmoteCatalogRow,
  EmoteDetail,
  EmoteHintSource,
  EmoteItemSource,
  EmotePreviewSpec,
  EmoteQuestSource,
  EmoteRef,
  EmoteVariant,
  FishingSourceEntry,
  GatheringSourceEntry,
  IngredientRecipe,
  ItemRef,
  LeveCatalogRow,
  LeveCategory,
  LeveDetail,
  LeveFishingSpotRef,
  LeveNpcPin,
  LeveRelationEntry,
  LeveRewardItemEntry,
  LeveTurnInItemEntry,
  MirageOutfitPartEntry,
  MirageOutfitUseEntry,
  NpcDetail,
  NpcEquipSlot,
  NpcLeveRef,
  NpcQuestRef,
  NpcSameNameRef,
  NpcSatisfaction,
  NpcShopGroup,
  NpcTripleTriad,
  QuestRelationEntry,
  RelationDirection,
  RelationGroup,
  RelationPage,
  RetainerSourceEntry,
  ShopSourceEntry,
  ShopUseEntry,
  TripleTriadRelationEntry,
  UseProductEntry,
  ItemWardrobeResponse,
  PreviewHints,
  WearableSpec,
};

export interface CatalogMeta {
  count: number;
  pageSize: number;
  pageCount: number;
  assetPath: string;
}
export interface ItemCatalogMeta extends CatalogMeta {
  exportSha256: string;
  source: { gameVersion: string };
}
export interface QuestCatalogMeta extends CatalogMeta {
  source: { textCount: number };
}

export interface GearGroup {
  id: number;
  title: string;
  members: ItemRef[];
}

export interface Item {
  id: string;
  name: string;
  category: string;
  searchCategory: string;
  kind: string;
  icon: string;
  description: string;
  flavor: string;
  effects: string[];
  duration: string;
  buffRows: [string, string, string][];
  buffHasHq: boolean;
  equipLevel: string;
  ilvl: string;
  slots: string;
  jobs: string;
  version: string;
  rarity: string;
  stackSize: string;
  unique: boolean;
  untradable: boolean;
  hq: boolean;
  priceMid: number;
  priceLow: number;
  kitStatus: string;
  kitSections: [string, [string, string, string][]][];
  hasOrchestrion: boolean;
  preview: Record<string, unknown> | null;
  sources: RelationGroup[];
  uses: RelationGroup[];
  gearGroups: GearGroup[];
}

export interface MapPinCoord {
  mapId: number;
  place: string;
  x: number;
  y: number;
  text: string;
}

export interface MapMarker {
  kind: 'aetheryte' | 'aethernet';
  name: string;
  x: number;
  y: number;
  icon: number;
}

export interface MapDetail {
  id: number;
  texId: string;
  placeName: string;
  subPlaceName: string;
  regionName: string;
  sizeFactor: number;
  offsetX: number;
  offsetY: number;
  markers: MapMarker[];
}

export type QuestLink = [id: string, name: string, level?: string, questIcon?: QuestIconKey];
export interface QuestTodo {
  text: string;
  qty: number;
  location: string;
  coord?: MapPinCoord;
}
export interface QuestDutyEntry {
  id: number;
  name: string;
  contentType: number;
  typeName: string;
  levelReq: number;
  ilvlReq: number;
  role: string;
}
export interface QuestSoloBattle {
  pos: number;
  kind: 'instance' | 'legacy';
  battleId: number;
  contentId: number;
  name: string;
  levelReq: number;
  levelSync: number;
  timeLimit: number;
  scene: number;
}
export interface QuestRequirements {
  jobLabel: string;
  level2: number;
  levelRange: string;
  grandCompany: string;
  beastTribe: string;
  beastRank: string;
  instances: string[];
  repeatLabel: string;
  bellLabel: string;
  satisfaction: string;
  mountRequired: string;
  houseRequired: boolean;
  deliveryQuest: QuestLink | null;
  issuerCoord: string;
  issuerMapCoord?: MapPinCoord;
}
export interface QuestUnlocks {
  action: string;
  generalActions: string[];
  emote: string;
  emoteRef?: { id: string; name: string; icon: string };
  other: string;
  instanceUnlock: string;
  dutyUnlocks: string[];
  mountSpeedZones: string[];
  shopUnlocks: string[];
  classJobUnlock: string;
  reputation: number;
}
export interface QuestItemEntry {
  id: string;
  name: string;
  icon: string;
  qty: number;
  hq: boolean;
  role: string;
  roleLabel: string;
  qtyLabel: string;
  tags: string[];
}
export interface Quest {
  id: string;
  name: string;
  level: string;
  icon: string;
  questIcon: QuestIconKey;
  genreName: string;
  sectionShort: string;
  categoryName: string;
  expansion: string;
  placeName: string;
  issuerId: number;
  issuerName: string;
  targetId: number;
  targetName: string;
  repeatable: boolean;
  redoChapter: string;
  festivalName: string;
  series: { slug: string; name: string; index: number; total: number };
  seriesWindow: QuestLink[];
  prev: QuestLink[];
  prevJoin: string;
  nextShow: QuestLink[];
  nextMore: number;
  lock: QuestLink[];
  graph: QuestGraphData;
  summary: string;
  steps: string[];
  todos: QuestTodo[];
  duties: QuestDutyEntry[];
  soloBattles: QuestSoloBattle[];
  dialogues: [speaker: string, text: string][];
  requirements: QuestRequirements;
  unlocks: QuestUnlocks;
  rewards: {
    gil: string;
    exp: string;
    expValue: number;
    expMaxValue: number;
    currencies: QuestItemEntry[];
    fixed: QuestItemEntry[];
    optional: QuestItemEntry[];
    classJob: QuestItemEntry[];
    beastRank: QuestItemEntry[];
    catalyst: QuestItemEntry[];
  };
  turnIns: QuestItemEntry[];
}

export interface Page {
  label: string;
  items: string[][];
  previous: string;
  next: string;
  pagination: [string, string][];
}

export interface SeriesQuestRow {
  id: string;
  name: string;
  level: string;
  place: string;
  sort: string;
  category: string;
  questIcon: QuestIconKey;
}

export interface Series {
  name: string;
  total: number;
  rows: SeriesQuestRow[];
}

export const PAGE_SIZE = 100;
export const RECIPE_PAGE_SIZE = 48;

const SECTION_SHORT: Record<string, string> = {
  main: '主', chronicle: '编', side: '支', job: '职',
  beast: '蛮', season: '季', other: '其', unknown: '未',
};

const db: SqliteDatabase = openReadonlySqlite(resolveDbPath());

const existingTables = new Set(
  db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>().map(r => r.name),
);
const itemCols = new Set(
  db.prepare('PRAGMA table_info(items)').all<{ name: string }>().map(r => r.name),
);
const gearMemberCols = new Set(
  db.prepare('PRAGMA table_info(gear_group_members)').all<{ name: string }>().map(r => r.name),
);
const seriesCols = new Set(
  db.prepare('PRAGMA table_info(quest_series)').all<{ name: string }>().map(r => r.name),
);

const hasItemRelations = existingTables.has('item_relations');
const hasShops = existingTables.has('shops') && existingTables.has('shop_npcs') && existingTables.has('shop_trades');
const hasShopMapIds = hasShops
  && db.prepare('PRAGMA table_info(shop_npcs)').all<{ name: string }>().some(r => r.name === 'map_id');
const hasMaps = existingTables.has('maps');
const hasNpcs = existingTables.has('npcs') && existingTables.has('npc_locations');
const hasAchievements = existingTables.has('achievements');
const hasEmotes = existingTables.has('emotes') && existingTables.has('emote_sources');
const hasGathering = existingTables.has('gathering_points');
const hasFishing = existingTables.has('fishing_spots');
const hasRetainerTasks = existingTables.has('retainer_tasks');
const hasCompanyCrafts = existingTables.has('company_crafts');
const hasLeves = existingTables.has('leves');
const hasQuestLinks = existingTables.has('quest_links');
const hasQuestDialogues = existingTables.has('quest_dialogues');
const hasQuestDuties = existingTables.has('quest_duties') && existingTables.has('duties');
const hasQuestBattles = existingTables.has('quest_battles');
const hasCatalogRank = itemCols.has('catalog_rank');
const hasUnifiedGearMembers = gearMemberCols.has('is_member');
const hasSeriesMembersJson = seriesCols.has('member_ids_json');

const meta: Record<string, string> = Object.fromEntries(
  db.prepare('SELECT key, value FROM meta').all<{ key: string; value: string }>().map(r => [r.key, r.value]),
);

const lookups = new Map<string, Map<string, unknown>>();
for (const row of db.prepare('SELECT kind, id, value_json FROM lookups').all<{ kind: string; id: string; value_json: string }>()) {
  let bucket = lookups.get(row.kind);
  if (!bucket) {
    bucket = new Map();
    lookups.set(row.kind, bucket);
  }
  bucket.set(row.id, JSON.parse(row.value_json));
}

function lookup<T>(kind: string, id: string | number): T | undefined {
  return lookups.get(kind)?.get(String(id)) as T | undefined;
}

function categoryName(categoryId: number): string {
  const entry = lookup<[string, number]>('categories', categoryId);
  return entry ? entry[0] : `类型 #${categoryId}`;
}

function toItemRef(id: number, name: string | null, icon: number | null, category: number | null, version?: string | null): ItemRef {
  return {
    id: String(id),
    name: name ?? '',
    icon: String(icon ?? 0),
    kind: category !== null && category !== undefined ? categoryName(Number(category)) : '',
    ...(version ? { version } : {}),
  };
}

const receipt = JSON.parse(readFileSync(resolveDataFile('prepared.json'), 'utf8')) as {
  exportSha256: string;
  assetPath: string;
  questAssetPath?: string;
  npcAssetPath?: string;
  emoteAssetPath?: string;
  leveAssetPath?: string;
};

const itemCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM items').get<{ cnt: number }>()?.cnt ?? 0);
const questCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM quests').get<{ cnt: number }>()?.cnt ?? 0);
const npcCount = hasNpcs ? Number(db.prepare('SELECT COUNT(*) AS cnt FROM npcs').get<{ cnt: number }>()?.cnt ?? 0) : 0;
const emoteCount = hasEmotes ? Number(db.prepare('SELECT COUNT(*) AS cnt FROM emotes').get<{ cnt: number }>()?.cnt ?? 0) : 0;
const leveCount = hasLeves ? Number(db.prepare('SELECT COUNT(*) AS cnt FROM leves').get<{ cnt: number }>()?.cnt ?? 0) : 0;
const questSource = meta.quest_source_json ? JSON.parse(meta.quest_source_json) as { textCount?: number } : {};

export const items: ItemCatalogMeta = {
  count: itemCount,
  pageSize: PAGE_SIZE,
  pageCount: Math.max(1, Math.ceil(itemCount / PAGE_SIZE)),
  assetPath: receipt.assetPath,
  exportSha256: receipt.exportSha256,
  source: { gameVersion: meta.game_version ?? 'unknown' },
};

export const quests: QuestCatalogMeta = {
  count: questCount,
  pageSize: PAGE_SIZE,
  pageCount: Math.max(1, Math.ceil(questCount / PAGE_SIZE)),
  assetPath: receipt.questAssetPath ?? '',
  source: { textCount: Number(questSource.textCount ?? 0) },
};

export const npcs: CatalogMeta = {
  count: npcCount,
  pageSize: PAGE_SIZE,
  pageCount: Math.max(1, Math.ceil(npcCount / PAGE_SIZE)),
  assetPath: receipt.npcAssetPath ?? '',
};

export const emotes: CatalogMeta = {
  count: emoteCount,
  pageSize: Math.max(1, emoteCount),
  pageCount: 1,
  assetPath: receipt.emoteAssetPath ?? '',
};

export const LEVE_PAGE_SIZE = 50;

export const leves: CatalogMeta = {
  count: leveCount,
  pageSize: LEVE_PAGE_SIZE,
  pageCount: Math.max(1, Math.ceil(leveCount / LEVE_PAGE_SIZE)),
  assetPath: receipt.leveAssetPath ?? '',
};

const npcRegistry = createNpcRegistry({
  db,
  hasNpcs,
  hasShops,
  hasLeves,
  sectionShort: SECTION_SHORT,
  lookup,
  toItemRef,
});

export function npcDetail(id: number): NpcDetail | null {
  return npcRegistry.npcDetail(id);
}

const leveRegistry = createLeveRegistry({
  db,
  hasLeves,
  hasNpcs,
  hasMaps,
  hasFishing,
  lookup,
  toItemRef,
});

export function leveDetail(id: number): LeveDetail | null {
  return leveRegistry.leveDetail(id);
}

export function leveCatalogRows(limit = LEVE_PAGE_SIZE, offset = 0): LeveCatalogRow[] {
  return leveRegistry.leveCatalogRows(limit, offset);
}

const relationRegistry = createRelationRegistry({
  db,
  hasItemRelations,
  hasShops,
  hasShopMapIds,
  hasAchievements,
  hasDuties: hasQuestDuties,
  hasNpcs,
  hasGathering,
  hasFishing,
  hasRetainerTasks,
  hasCompanyCrafts,
  hasLeves,
  sectionShort: SECTION_SHORT,
  lookup,
  toItemRef,
});

const emoteRegistry = createEmoteRegistry({
  db,
  hasEmotes,
  hasAchievements,
  sectionShort: SECTION_SHORT,
  lookup,
  toItemRef,
  loadItemSources: itemId => relationRegistry.loadItemRelations(itemId).sources,
});

export function emoteDetail(id: number): EmoteDetail | null {
  return emoteRegistry.emoteDetail(id);
}

export function emotesByItem(itemId: number): EmoteRef[] {
  return emoteRegistry.emotesByItem(itemId);
}

export function emoteCatalogRows(): EmoteCatalogRow[] {
  return emoteRegistry.emoteCatalogRows();
}

const wardrobeRegistry = createWardrobeRegistry(db);

export function itemWardrobe(itemId: number): ItemWardrobeResponse | null {
  return wardrobeRegistry.itemWardrobe(itemId);
}

const stmts: Record<string, SqliteStatement> = {
  health: db.prepare('SELECT 1 AS ok'),
  itemById: db.prepare('SELECT * FROM items WHERE id = ?'),
  itemPage: hasCatalogRank
    ? db.prepare(`
        SELECT id, name, category, icon
        FROM items
        WHERE catalog_rank >= ? AND catalog_rank < ?
        ORDER BY catalog_rank
      `)
    : db.prepare(`
        SELECT id, name, category, icon
        FROM items
        ORDER BY id
        LIMIT ? OFFSET ?
      `),
  gearGroups: hasUnifiedGearMembers
    ? db.prepare(`
        SELECT g.id AS group_id, g.title, m.item_id, i.name, i.icon, i.category, i.patch
        FROM gear_group_members owner
        JOIN gear_groups g ON g.id = owner.group_id
        JOIN gear_group_members m ON m.group_id = g.id AND m.is_member = 1
        JOIN items i ON i.id = m.item_id
        WHERE owner.item_id = ? AND owner.item_pos IS NOT NULL AND m.item_id != ?
        ORDER BY owner.item_pos, m.member_pos
      `)
    : db.prepare(`
        SELECT g.id AS group_id, g.title, m.item_id, i.name, i.icon, i.category, i.patch
        FROM item_gear_groups ig
        JOIN gear_groups g ON g.id = ig.group_id
        JOIN gear_group_members m ON m.group_id = g.id
        JOIN items i ON i.id = m.item_id
        WHERE ig.item_id = ? AND m.item_id != ?
        ORDER BY ig.pos, m.pos
      `),
  questById: db.prepare('SELECT * FROM quests WHERE id = ?'),
  questPage: db.prepare(`
    SELECT id, name, category, level, place, event_icon, repeatable
    FROM quests
    WHERE story_rank >= ? AND story_rank < ?
    ORDER BY story_rank
  `),
  questSeriesMeta: hasSeriesMembersJson
    ? db.prepare('SELECT name, total, member_ids_json FROM quest_series WHERE slug = ?')
    : db.prepare('SELECT name, total FROM quest_series WHERE slug = ?'),
  questsInSeries: db.prepare(`
    SELECT id, name, level, place, sort, category, event_icon, repeatable
    FROM quests
    WHERE series_slug = ?
    ORDER BY series_index
  `),
  ...(hasQuestLinks
    ? {
        questLinksForward: db.prepare(`
          SELECT ql.kind, q.id, q.name, q.level, q.event_icon, q.repeatable
          FROM quest_links ql
          JOIN quests q ON q.id = ql.target_quest_id
          WHERE ql.quest_id = ?
          ORDER BY ql.kind, ql.pos
        `),
        questLinksNext: db.prepare(`
          SELECT q.id, q.name, q.level, q.event_icon, q.repeatable
          FROM quest_links ql
          JOIN quests q ON q.id = ql.quest_id
          WHERE ql.kind = 'prev' AND ql.target_quest_id = ?
          ORDER BY q.sort, q.id
        `),
      }
    : {}),
  ...(hasItemRelations
    ? {
        questItems: db.prepare(`
          SELECT ir.direction, ir.role, ir.item_id, ir.qty, ir.hq, ir.meta_json, i.name, i.icon
          FROM item_relations ir
          LEFT JOIN items i ON i.id = ir.item_id
          WHERE ir.kind = 'quest' AND ir.target_id = ?
          ORDER BY ir.direction, ir.pos
        `),
      }
    : {}),
  ...(hasQuestDialogues
    ? {
        questDialogue: db.prepare('SELECT lines_json FROM quest_dialogues WHERE quest_id = ?'),
      }
    : {}),
  ...(hasQuestDuties
    ? {
        questDuties: db.prepare(`
          SELECT d.id, d.name, d.content_type, d.type_name, d.level_req, d.ilvl_req, qd.role
          FROM quest_duties qd
          JOIN duties d ON d.id = qd.duty_id
          WHERE qd.quest_id = ?
          ORDER BY qd.pos, d.id
        `),
      }
    : {}),
  ...(hasQuestBattles
    ? {
        questBattles: db.prepare(`
          SELECT pos, kind, battle_id, content_id, name, level_req, level_sync, time_limit, scene
          FROM quest_battles
          WHERE quest_id = ?
          ORDER BY pos
        `),
      }
    : {}),
  ...(hasMaps
    ? {
        mapById: db.prepare(`
          SELECT id, tex_id, place_id, sub_place_id, region_id,
                 size_factor, offset_x, offset_y, markers_json
          FROM maps
          WHERE id = ?
        `),
      }
    : {}),
};

export function dbHealth(): boolean {
  const row = stmts.health.get<{ ok: number }>();
  return row?.ok === 1;
}

export function mapDetail(mapId: number): MapDetail | null {
  if (!hasMaps || !Number.isSafeInteger(mapId) || mapId <= 0) return null;
  const row = stmts.mapById.get<{
    id: number; tex_id: string; place_id: number; sub_place_id: number; region_id: number;
    size_factor: number; offset_x: number; offset_y: number; markers_json: string;
  }>(mapId);
  if (!row) return null;
  const rawMarkers = row.markers_json ? (JSON.parse(row.markers_json) as [string, string, number, number, number][]) : [];
  const markers: MapMarker[] = rawMarkers.map(([kind, name, x, y, icon]) => ({
    kind: kind === 'aethernet' ? 'aethernet' : 'aetheryte',
    name: String(name),
    x: Number(x),
    y: Number(y),
    icon: Number(icon || 0),
  }));
  return {
    id: Number(row.id),
    texId: String(row.tex_id || ''),
    placeName: row.place_id > 0 ? (lookup<string>('places', row.place_id) ?? '') : '',
    subPlaceName: row.sub_place_id > 0 ? (lookup<string>('places', row.sub_place_id) ?? '') : '',
    regionName: row.region_id > 0 ? (lookup<string>('places', row.region_id) ?? '') : '',
    sizeFactor: Number(row.size_factor || 100),
    offsetX: Number(row.offset_x || 0),
    offsetY: Number(row.offset_y || 0),
    markers,
  };
}

export function itemRelationPage(
  itemId: number,
  direction: RelationDirection,
  kind: string,
  offset = 0,
  limit = RECIPE_PAGE_SIZE,
): RelationPage | null {
  return relationRegistry.fetchPage(itemId, direction, kind, offset, limit);
}

export function itemBookPage(itemId: number, offset = 0, limit = RECIPE_PAGE_SIZE): { total: number; entries: BookRecipeEntry[] } {
  const page = relationRegistry.fetchPage(itemId, 'use', 'recipe_book', offset, limit);
  return { total: page?.total ?? 0, entries: (page?.entries ?? []) as BookRecipeEntry[] };
}

export function itemUsesPage(itemId: number, offset = 0, limit = RECIPE_PAGE_SIZE): { total: number; entries: UseProductEntry[] } {
  const page = relationRegistry.fetchPage(itemId, 'use', 'recipe', offset, limit);
  return { total: page?.total ?? 0, entries: (page?.entries ?? []) as UseProductEntry[] };
}

function buildPreviewSpec(
  itemId: number,
  dyeCount: number,
  previewJson: string | null,
  extra?: { category?: number; slot?: number | null; jobCategory?: number | null },
): Record<string, unknown> | null {
  if (!previewJson) return null;
  const spec = { ...JSON.parse(previewJson), itemId } as Record<string, unknown>;
  if (spec.kind === 'weapon' && extra) {
    if (extra.category !== undefined) spec.category = extra.category;
    if (spec.slot === undefined && extra.slot !== null && extra.slot !== undefined) spec.slot = extra.slot;
    if (extra.jobCategory !== null && extra.jobCategory !== undefined) spec.jobCategory = extra.jobCategory;
  }
  if (spec.kind === 'outfit' && Array.isArray(spec.itemIds)) {
    const memberIds = spec.itemIds as number[];
    delete spec.itemIds;
    if (memberIds.length) {
      const placeholders = memberIds.map(() => '?').join(',');
      const memberRows = db.prepare(
        `SELECT id, name, dye_count, preview_json FROM items WHERE id IN (${placeholders})`,
      ).all<{ id: number; name: string; dye_count: number; preview_json: string | null }>(...memberIds);
      const byId = new Map(memberRows.map(m => [Number(m.id), m]));
      spec.members = memberIds.map(mid => {
        const m = byId.get(mid);
        if (!m?.preview_json) throw new Error(`Outfit ${itemId} member ${mid} has no equipment preview`);
        return {
          ...JSON.parse(m.preview_json),
          itemId: mid,
          name: m.name,
          dyeCount: Number(m.dye_count || 0),
        };
      });
    } else {
      spec.members = [];
    }
  }
  if (dyeCount > 0) spec.dyeCount = dyeCount;
  if (spec.kind === 'equipment' || spec.kind === 'weapon' || spec.kind === 'facewear' || spec.kind === 'outfit') {
    const hints = wardrobeRegistry.itemPreviewHints(itemId);
    if (hints) spec.previewHints = hints;
  }
  return spec;
}

export function itemDetail(itemId: number): Item | null {
  if (!Number.isSafeInteger(itemId) || itemId <= 0) return null;
  const row = stmts.itemById.get<Record<string, unknown>>(itemId);
  if (!row) return null;

  const categoryId = Number(row.category);
  const kind = categoryName(categoryId);
  const description = String(row.description);
  const hq = Boolean(row.hq);
  const consumableBuff = row.consumable_json ? (JSON.parse(String(row.consumable_json)) as ConsumableBuff) : null;
  const { flavor, effects, duration, buffRows, buffHasHq } = formatConsumableDetail(kind, description, hq, consumableBuff);

  let kitStatus = '';
  let kitSections: [string, [string, string, string][]][] = [];
  if (row.portrait_json) {
    const kit = JSON.parse(String(row.portrait_json)) as Record<string, [string, string, number][]>;
    const hasParts = Object.values(kit).some(parts => parts.length > 0);
    kitStatus = hasParts ? '已收录' : '未匹配';
    if (hasParts) {
      kitSections = Object.entries(kit).map(([group, parts]) => [
        group,
        parts.map(([title, label, image]) => [title, label, image ? String(image) : '']),
      ]);
    }
  }

  const slotId = row.equip_slot !== null && row.equip_slot !== undefined ? Number(row.equip_slot) : null;
  const jobId = row.job_category !== null && row.job_category !== undefined ? Number(row.job_category) : null;
  const slots = slotId !== null ? (lookup<string[]>('equip_slots', slotId) ?? []).join('、') : '';
  const jobs = jobId !== null ? (lookup<{ label: string }>('job_categories', jobId)?.label ?? '') : '';

  const { sources, uses } = relationRegistry.loadItemRelations(itemId);

  const gearRows = stmts.gearGroups.all<{
    group_id: number; title: string; item_id: number;
    name: string; icon: number; category: number; patch: string;
  }>(itemId, itemId);
  const gearGroups: GearGroup[] = [];
  let currentGroup: GearGroup | null = null;
  for (const g of gearRows) {
    const gid = Number(g.group_id);
    if (!currentGroup || currentGroup.id !== gid) {
      currentGroup = { id: gid, title: g.title, members: [] };
      gearGroups.push(currentGroup);
    }
    currentGroup.members.push(toItemRef(g.item_id, g.name, g.icon, g.category, g.patch));
  }

  return {
    id: String(row.id),
    name: String(row.name),
    category: String(categoryId),
    searchCategory: String(row.search_category),
    kind,
    icon: String(row.icon),
    description,
    flavor,
    effects,
    duration,
    buffRows,
    buffHasHq,
    equipLevel: String(row.equip_level),
    ilvl: row.item_level !== null && row.item_level !== undefined ? String(row.item_level) : '',
    slots,
    jobs,
    version: String(row.patch ?? '未归档'),
    rarity: String(row.rarity),
    stackSize: String(row.stack_size),
    unique: Boolean(row.is_unique),
    untradable: Boolean(row.untradable),
    hq,
    priceMid: Number(row.price_mid ?? 0),
    priceLow: Number(row.price_low ?? 0),
    kitStatus,
    kitSections,
    hasOrchestrion: Boolean(row.orchestrion),
    preview: buildPreviewSpec(
      itemId,
      Number(row.dye_count ?? 0),
      row.preview_json ? String(row.preview_json) : null,
      { category: categoryId, slot: slotId, jobCategory: jobId },
    ),
    sources,
    uses,
    gearGroups,
  };
}

function fetchQuestNodes(ids: number[]): Map<number, QuestNodeRow> {
  if (!ids.length) return new Map();
  const unique = [...new Set(ids)];
  const placeholders = unique.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, name, level, event_icon, repeatable FROM quests WHERE id IN (${placeholders})`)
    .all<{ id: number; name: string; level: number; event_icon: number; repeatable: number }>(...unique);
  return new Map(
    rows.map(r => [
      Number(r.id),
      {
        id: Number(r.id),
        name: cleanQuestName(r.name),
        level: Number(r.level),
        questIcon: resolveQuestIcon(r.event_icon, r.repeatable),
      },
    ]),
  );
}

function fetchLegacyRewardItems(entries: [number, number][], role: string): QuestItemEntry[] {
  if (!entries.length) return [];
  const ids = [...new Set(entries.map(([id]) => id))];
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, name, icon FROM items WHERE id IN (${placeholders})`)
    .all<{ id: number; name: string; icon: number }>(...ids);
  const byId = new Map(rows.map(r => [Number(r.id), r]));
  return entries.map(([id, qty]) => {
    const item = byId.get(id);
    const formatted = formatQuestItemMeta(role, qty, false, null, lookup);
    return {
      id: item ? String(id) : '',
      name: item ? item.name : `物品 #${id}（未收录）`,
      icon: item ? String(item.icon) : '0',
      qty,
      hq: false,
      role,
      roleLabel: formatted.roleLabel,
      qtyLabel: formatted.qtyLabel,
      tags: formatted.tags,
    };
  });
}

export function questDetail(questId: number): Quest | null {
  if (!Number.isSafeInteger(questId) || questId <= 0) return null;
  const row = stmts.questById.get<Record<string, unknown>>(questId);
  if (!row) return null;

  const id = Number(row.id);
  const name = cleanQuestName(String(row.name));
  const level = Number(row.level);
  const section = String(row.section);
  const genreId = Number(row.genre);
  const categoryId = Number(row.category);
  const genre = lookup<{ name: string; category: number }>('quest_genres', genreId);
  const category = lookup<{ name: string; section: string }>('quest_categories', categoryId);

  const seriesSlug = String(row.series_slug);
  const seriesIndex = Number(row.series_index);
  const seriesTotal = Number(row.series_total);

  const questIcon = resolveQuestIcon(Number(row.event_icon ?? 0), Number(row.repeatable ?? 0));

  let seriesWindowRows: QuestNodeRow[];
  if (seriesSlug === 'c0') {
    seriesWindowRows = [{ id, name, level, questIcon }];
  } else {
    const allSeries = stmts.questsInSeries.all<{
      id: number; name: string; level: number; event_icon: number; repeatable: number;
    }>(seriesSlug);
    const toNode = (r: { id: number; name: string; level: number; event_icon: number; repeatable: number }): QuestNodeRow => ({
      id: Number(r.id),
      name: cleanQuestName(r.name),
      level: Number(r.level),
      questIcon: resolveQuestIcon(r.event_icon, r.repeatable),
    });
    if (allSeries.length <= 12) {
      seriesWindowRows = allSeries.map(toNode);
    } else {
      const start = Math.max(0, seriesIndex - 2);
      seriesWindowRows = allSeries.slice(start, start + 5).map(toNode);
    }
  }

  let prevRows: QuestNodeRow[] = [];
  let lockRows: QuestNodeRow[] = [];
  let nextRows: QuestNodeRow[] = [];
  if (hasQuestLinks) {
    const fwd = stmts.questLinksForward.all<{
      kind: string; id: number; name: string; level: number; event_icon: number; repeatable: number;
    }>(id);
    for (const r of fwd) {
      const node: QuestNodeRow = {
        id: Number(r.id),
        name: cleanQuestName(r.name),
        level: Number(r.level),
        questIcon: resolveQuestIcon(r.event_icon, r.repeatable),
      };
      if (r.kind === 'prev') prevRows.push(node);
      else if (r.kind === 'lock') lockRows.push(node);
    }
    const nxt = stmts.questLinksNext.all<{
      id: number; name: string; level: number; event_icon: number; repeatable: number;
    }>(id);
    nextRows = nxt.map(r => ({
      id: Number(r.id),
      name: cleanQuestName(r.name),
      level: Number(r.level),
      questIcon: resolveQuestIcon(r.event_icon, r.repeatable),
    }));
  } else {
    const prevIds = JSON.parse(String(row.prev_json)) as number[];
    const nextIds = JSON.parse(String(row.next_json)) as number[];
    const lockIds = JSON.parse(String(row.lock_json)) as number[];
    const nodeMap = fetchQuestNodes([...prevIds, ...nextIds, ...lockIds]);
    prevRows = prevIds.map(qid => nodeMap.get(qid)).filter((r): r is QuestNodeRow => Boolean(r));
    nextRows = nextIds.map(qid => nodeMap.get(qid)).filter((r): r is QuestNodeRow => Boolean(r));
    lockRows = lockIds.map(qid => nodeMap.get(qid)).filter((r): r is QuestNodeRow => Boolean(r));
  }

  const prevJoin = Number(row.prev_join);
  const graph = buildQuestGraph({ id, name, level }, prevJoin, prevRows, nextRows, seriesWindowRows);

  const rawRewards = JSON.parse(String(row.rewards_json)) as {
    gil?: number;
    exp?: number;
    expValue?: number;
    expMaxValue?: number;
    emote?: number;
    action?: number;
    other?: number;
    generalActions?: number[];
    instanceUnlock?: number;
    dutyUnlocks?: string[];
    mountSpeedZones?: number[];
    shopUnlocks?: string[];
    classJobUnlock?: number;
    reputation?: number;
    currency?: number;
    currencyCount?: number;
    tomestone?: number;
    tomestoneCount?: number;
    items?: [number, number][];
    optional?: [number, number][];
  };
  const steps = JSON.parse(String(row.steps_json)) as string[];

  const parseCoord = (coord?: number[]): MapPinCoord | undefined => {
    if (!Array.isArray(coord) || coord.length < 3) return undefined;
    const [coordPlaceId, cx, cy, mapId = 0] = coord;
    const place = lookup<string>('places', coordPlaceId) ?? '';
    const x = Number(cx);
    const y = Number(cy);
    const coordStr = `(${x.toFixed(1)}, ${y.toFixed(1)})`;
    const text = place ? `${place} ${coordStr}` : coordStr;
    return { mapId: Number(mapId || 0), place, x, y, text };
  };

  const todos: QuestTodo[] = row.todos_json
    ? (JSON.parse(String(row.todos_json)) as { text?: string; qty?: number; loc?: number[] }[])
        .filter(t => t && typeof t.text === 'string' && t.text)
        .map(t => {
          const parsed = parseCoord(t.loc);
          return {
            text: String(t.text),
            qty: Number(t.qty ?? 0),
            location: parsed?.text ?? '',
            ...(parsed && parsed.mapId > 0 ? { coord: parsed } : {}),
          };
        })
    : [];

  const dialogues: [string, string][] = hasQuestDialogues
    ? (() => {
        const dRow = stmts.questDialogue.get<{ lines_json: string }>(id);
        return dRow?.lines_json ? (JSON.parse(dRow.lines_json) as [string, string][]) : [];
      })()
    : [];

  const duties: QuestDutyEntry[] = hasQuestDuties
    ? stmts.questDuties.all<{
        id: number; name: string; content_type: number; type_name: string;
        level_req: number; ilvl_req: number; role: string;
      }>(id).map(d => ({
        id: Number(d.id),
        name: String(d.name),
        contentType: Number(d.content_type),
        typeName: String(d.type_name),
        levelReq: Number(d.level_req),
        ilvlReq: Number(d.ilvl_req),
        role: String(d.role),
      }))
    : [];

  const soloBattles: QuestSoloBattle[] = hasQuestBattles
    ? stmts.questBattles.all<{
        pos: number; kind: string; battle_id: number; content_id: number; name: string;
        level_req: number; level_sync: number; time_limit: number; scene: number;
      }>(id).map(b => ({
        pos: Number(b.pos),
        kind: b.kind === 'instance' ? 'instance' : 'legacy',
        battleId: Number(b.battle_id),
        contentId: Number(b.content_id),
        name: String(b.name || ''),
        levelReq: Number(b.level_req),
        levelSync: Number(b.level_sync),
        timeLimit: Number(b.time_limit),
        scene: Number(b.scene),
      }))
    : [];

  const rawReqs = row.requirements_json
    ? (JSON.parse(String(row.requirements_json)) as {
        jobCategory?: number;
        jobRequired?: number;
        levelMax?: number;
        grandCompany?: number;
        grandCompanyRank?: number;
        beastRank?: number;
        instances?: number[];
        repeatInterval?: number;
        bell?: [number, number];
        satisfactionNpc?: number;
        satisfactionLevel?: number;
        mountRequired?: number;
        houseRequired?: boolean;
        deliveryQuest?: number;
        issuerCoord?: [number, number, number];
      })
    : {};

  const level2Num = Number(row.level2 ?? 0);
  const level2 = level2Num > 0 && level2Num !== level ? level2Num : 0;
  const jobReqName = rawReqs.jobRequired ? (lookup<string>('class_jobs', rawReqs.jobRequired) ?? '') : '';
  const jobCatLabel = rawReqs.jobCategory ? (lookup<{ label: string }>('job_categories', rawReqs.jobCategory)?.label ?? '') : '';
  const jobLabel = jobReqName || (jobCatLabel && jobCatLabel !== '所有职业' ? jobCatLabel : '');
  const levelMax = Number(rawReqs.levelMax ?? 0);
  const levelRange = levelMax > level ? `Lv.${level}–${levelMax}` : '';
  const gcName = rawReqs.grandCompany ? (lookup<string>('grand_companies', rawReqs.grandCompany) ?? '') : '';
  const gcRankName = rawReqs.grandCompanyRank
    ? (rawReqs.grandCompany
        ? (lookup<string>('gc_ranks', `${rawReqs.grandCompany}:${rawReqs.grandCompanyRank}`) ?? `军衔 ${rawReqs.grandCompanyRank}`)
        : ([1, 2, 3]
            .map(gid => lookup<string>('gc_ranks', `${gid}:${rawReqs.grandCompanyRank}`))
            .filter(Boolean)
            .join(' / ') || `军衔 ${rawReqs.grandCompanyRank}`))
    : '';
  const grandCompany = [gcName, gcRankName].filter(Boolean).join(' · ');
  const beastId = Number(row.beast ?? 0);
  const beastTribe = beastId > 0 ? (lookup<string>('beast_tribes', beastId) ?? '') : '';
  const beastRank = rawReqs.beastRank ? (lookup<string>('beast_ranks', rawReqs.beastRank) ?? '') : '';
  const reqInstances = (rawReqs.instances ?? [])
    .map(cid => lookup<string>('instances', cid))
    .filter((v): v is string => Boolean(v));
  const repeatInterval = Number(rawReqs.repeatInterval ?? 0);
  const repeatLabel = repeatInterval === 1
    ? '每日可重复'
    : repeatInterval === 2
      ? '每周可重复'
      : Boolean(row.repeatable)
        ? '可重复'
        : '';
  const formatBell = (v: number) => `${String(Math.floor(v / 100)).padStart(2, '0')}:${String(v % 100).padStart(2, '0')}`;
  const bellLabel = Array.isArray(rawReqs.bell) && rawReqs.bell.length === 2 && (rawReqs.bell[0] > 0 || rawReqs.bell[1] > 0)
    ? `ET ${formatBell(Number(rawReqs.bell[0]))}–${formatBell(Number(rawReqs.bell[1]))}`
    : '';
  const satNpcName = rawReqs.satisfactionNpc ? (lookup<string>('npcs', rawReqs.satisfactionNpc) ?? '') : '';
  const satisfaction = satNpcName
    ? (rawReqs.satisfactionLevel ? `${satNpcName} · 信赖等级 ${rawReqs.satisfactionLevel}` : satNpcName)
    : '';
  const mountRequired = rawReqs.mountRequired ? (lookup<string>('mounts', rawReqs.mountRequired) ?? '') : '';
  const houseRequired = Boolean(rawReqs.houseRequired);
  let deliveryQuest: QuestLink | null = null;
  if (rawReqs.deliveryQuest) {
    const dq = fetchQuestNodes([Number(rawReqs.deliveryQuest)]).get(Number(rawReqs.deliveryQuest));
    if (dq) deliveryQuest = [String(dq.id), dq.name, String(dq.level), dq.questIcon];
  }
  const issuerParsed = parseCoord(rawReqs.issuerCoord);
  const issuerCoord = issuerParsed?.text ?? '';

  const requirements: QuestRequirements = {
    jobLabel,
    level2,
    levelRange,
    grandCompany,
    beastTribe,
    beastRank,
    instances: reqInstances,
    repeatLabel,
    bellLabel,
    satisfaction,
    mountRequired,
    houseRequired,
    deliveryQuest,
    issuerCoord,
    ...(issuerParsed && issuerParsed.mapId > 0 ? { issuerMapCoord: issuerParsed } : {}),
  };

  const otherEntry = rawRewards.other
    ? lookup<{ name: string; icon?: number }>('quest_reward_others', rawRewards.other)
    : undefined;
  const instanceUnlock = rawRewards.instanceUnlock ? (lookup<string>('instances', rawRewards.instanceUnlock) ?? '') : '';
  const dutyUnlocks = [...new Set([
    ...(instanceUnlock ? [instanceUnlock] : []),
    ...(rawRewards.dutyUnlocks ?? []),
  ])];
  const mountSpeedZones = (rawRewards.mountSpeedZones ?? [])
    .map(pid => lookup<string>('places', pid))
    .filter((v): v is string => Boolean(v));
  const rewardEmoteRef = rawRewards.emote ? emoteRegistry.emoteRefById(Number(rawRewards.emote)) : null;
  const unlocks: QuestUnlocks = {
    action: rawRewards.action ? (lookup<string>('actions', rawRewards.action) ?? '') : '',
    generalActions: (rawRewards.generalActions ?? [])
      .map(gid => lookup<string>('general_actions', gid))
      .filter((v): v is string => Boolean(v)),
    emote: rewardEmoteRef?.name ?? (rawRewards.emote ? (lookup<string>('emotes', rawRewards.emote) ?? '') : ''),
    ...(rewardEmoteRef ? { emoteRef: { id: rewardEmoteRef.id, name: rewardEmoteRef.name, icon: rewardEmoteRef.icon } } : {}),
    other: otherEntry?.name ?? '',
    instanceUnlock,
    dutyUnlocks,
    mountSpeedZones,
    shopUnlocks: rawRewards.shopUnlocks ?? [],
    classJobUnlock: rawRewards.classJobUnlock ? (lookup<string>('class_jobs', rawRewards.classJobUnlock) ?? '') : '',
    reputation: Number(rawRewards.reputation ?? 0),
  };

  const redoChapterId = Number(row.redo_chapter ?? 0);
  const redoChapter = redoChapterId > 0 ? (lookup<string>('quest_redo_chapters', redoChapterId) ?? '') : '';
  const festivalId = Number(row.festival ?? 0);
  const festivalName = festivalId > 0 ? (lookup<string>('festivals', festivalId) ?? '') : '';

  const currencyPairs: [number, number][] = [];
  if (rawRewards.currency && rawRewards.currencyCount) {
    currencyPairs.push([Number(rawRewards.currency), Number(rawRewards.currencyCount)]);
  }
  if (rawRewards.tomestone && rawRewards.tomestoneCount) {
    currencyPairs.push([Number(rawRewards.tomestone), Number(rawRewards.tomestoneCount)]);
  }
  const currencies = fetchLegacyRewardItems(currencyPairs, 'fixed');

  const fixed: QuestItemEntry[] = [];
  const optional: QuestItemEntry[] = [];
  const classJob: QuestItemEntry[] = [];
  const beastRankItems: QuestItemEntry[] = [];
  const catalyst: QuestItemEntry[] = [];
  const turnIns: QuestItemEntry[] = [];

  if (hasItemRelations) {
    const relRows = stmts.questItems.all<{
      direction: string; role: string; item_id: number; qty: number; hq: number;
      meta_json: string | null; name: string | null; icon: number | null;
    }>(id);
    for (const r of relRows) {
      const itemIdNum = Number(r.item_id);
      const qty = Number(r.qty);
      const hq = Boolean(r.hq);
      const formatted = formatQuestItemMeta(r.role, qty, hq, r.meta_json, lookup);
      const entry: QuestItemEntry = {
        id: r.name !== null ? String(itemIdNum) : '',
        name: r.name !== null ? r.name : `物品 #${itemIdNum}（未收录）`,
        icon: r.icon !== null ? String(r.icon) : '0',
        qty,
        hq,
        role: r.role,
        roleLabel: formatted.roleLabel,
        qtyLabel: formatted.qtyLabel,
        tags: formatted.tags,
      };
      if (r.direction === 'use') {
        turnIns.push(entry);
      } else if (r.role === 'currency' || r.role === 'tomestone') {
        // Already rendered in the dedicated rewards.currencies section from rewards_json.
        continue;
      } else if (r.role === 'optional') {
        optional.push(entry);
      } else if (r.role === 'class_job') {
        classJob.push(entry);
      } else if (r.role === 'beast_rank') {
        beastRankItems.push(entry);
      } else if (r.role === 'catalyst') {
        catalyst.push(entry);
      } else {
        fixed.push(entry);
      }
    }
  } else {
    fixed.push(...fetchLegacyRewardItems(rawRewards.items ?? [], 'fixed'));
    optional.push(...fetchLegacyRewardItems(rawRewards.optional ?? [], 'optional'));
  }

  return {
    id: String(id),
    name,
    level: String(level),
    icon: String(Number(row.icon ?? 0)),
    questIcon,
    genreName: genre?.name ?? '未分类',
    sectionShort: SECTION_SHORT[section] ?? '未',
    categoryName: category?.name ?? '未分类',
    expansion: lookup<string>('expansions', Number(row.expansion)) ?? '未分类',
    placeName: lookup<string>('places', Number(row.place)) ?? '',
    issuerId: Number(row.issuer ?? 0),
    issuerName: lookup<string>('npcs', Number(row.issuer)) ?? '',
    targetId: Number(row.target ?? 0),
    targetName: lookup<string>('npcs', Number(row.target)) ?? '',
    repeatable: Boolean(row.repeatable),
    redoChapter,
    festivalName,
    series: {
      slug: seriesSlug,
      name: genre?.name ?? '未分类',
      index: seriesIndex,
      total: seriesTotal,
    },
    seriesWindow: seriesWindowRows.map(r => [String(r.id), r.name, String(r.level), r.questIcon]),
    prev: prevRows.map(r => [String(r.id), r.name, String(r.level), r.questIcon]),
    prevJoin: prevJoin === 2 ? 'or' : 'and',
    nextShow: nextRows.slice(0, 8).map(r => [String(r.id), r.name, String(r.level), r.questIcon]),
    nextMore: Math.max(0, nextRows.length - 8),
    lock: lockRows.map(r => [String(r.id), r.name, String(r.level), r.questIcon]),
    graph,
    summary: steps[0] ?? '',
    steps: steps.slice(1),
    todos,
    duties,
    soloBattles,
    dialogues,
    requirements,
    unlocks,
    rewards: {
      gil: String(rawRewards.gil ?? 0),
      exp: String(rawRewards.exp ?? 0),
      expValue: Number(rawRewards.expValue ?? 0),
      expMaxValue: Number(rawRewards.expMaxValue ?? 0),
      currencies,
      fixed,
      optional,
      classJob,
      beastRank: beastRankItems,
      catalyst,
    },
    turnIns,
  };
}

export function questSeries(slug: string): Series | null {
  const row = stmts.questSeriesMeta.get<{ name: string; total: number }>(slug);
  if (!row) return null;
  const members = stmts.questsInSeries.all<{
    id: number; name: string; level: number; place: number; sort: number; category: number;
    event_icon: number; repeatable: number;
  }>(slug);
  const rows: SeriesQuestRow[] = members.map(m => ({
    id: String(m.id),
    name: cleanQuestName(m.name),
    level: String(m.level),
    place: lookup<string>('places', m.place) ?? '',
    sort: String(m.sort),
    category: lookup<{ name: string }>('quest_categories', m.category)?.name ?? '未分类',
    questIcon: resolveQuestIcon(m.event_icon, m.repeatable),
  }));
  return { name: row.name, total: Number(row.total), rows };
}

function paginationLinks(section: Section, page: number, total: number): [string, string][] {
  const pagePath = (n: number) => (n === 1 ? `/${section}/index.html` : `/${section}/page/${n}.html`);
  const start = Math.max(1, Math.min(page - 2, total - 4));
  const visible = new Set<number>([1, total]);
  for (let n = start; n <= Math.min(start + 4, total); n++) visible.add(n);
  const sorted = [...visible].sort((a, b) => a - b);
  const links: [string, string][] = [];
  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    if (i > 0) {
      const gap = n - sorted[i - 1];
      if (gap > 2) links.push(['…', '']);
      else if (gap === 2) links.push([String(n - 1), pagePath(n - 1)]);
    }
    links.push([String(n), n === page ? '' : pagePath(n)]);
  }
  return links;
}

export function catalogPage(section: Section, page: number): Page | null {
  const info = section === 'items' ? items : section === 'quests' ? quests : npcs;
  if (!Number.isSafeInteger(page) || page < 1 || page > info.pageCount) return null;
  const offset = (page - 1) * info.pageSize;
  const rows: string[][] = section === 'items'
    ? (hasCatalogRank
        ? stmts.itemPage.all<{ id: number; name: string; category: number; icon: number }>(offset, offset + info.pageSize)
        : stmts.itemPage.all<{ id: number; name: string; category: number; icon: number }>(info.pageSize, offset)
      ).map(r => [String(r.id), r.name, categoryName(Number(r.category)), String(r.icon)])
    : section === 'quests'
      ? stmts.questPage.all<{
          id: number; name: string; category: number; level: number; place: number;
          event_icon: number; repeatable: number;
        }>(offset, offset + info.pageSize)
          .map(r => [
            String(r.id),
            cleanQuestName(r.name),
            lookup<{ name: string }>('quest_categories', Number(r.category))?.name ?? '未分类',
            String(r.level),
            lookup<string>('places', Number(r.place)) ?? '',
            resolveQuestIcon(r.event_icon, r.repeatable),
          ])
      : npcRegistry.npcPageRows(info.pageSize, offset);
  return {
    label: `第 ${page} / ${info.pageCount} 页`,
    items: rows,
    previous: page === 2 ? `/${section}/index.html` : page > 2 ? `/${section}/page/${page - 1}.html` : '',
    next: page < info.pageCount ? `/${section}/page/${page + 1}.html` : '',
    pagination: paginationLinks(section, page, info.pageCount),
  };
}
