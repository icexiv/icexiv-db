import { readFileSync } from 'node:fs';
import { formatConsumableDetail, type ConsumableBuff } from './consumables';
import {
  createRelationRegistry,
  formatQuestItemMeta,
  type BookRecipeEntry,
  type IngredientRecipe,
  type ItemRef,
  type QuestRelationEntry,
  type RelationDirection,
  type RelationGroup,
  type RelationPage,
  type UseProductEntry,
} from './item-relations';
import { buildQuestGraph, type QuestGraphData, type QuestNodeRow } from './quest-graph';
import { openReadonlySqlite, resolveDataFile, resolveDbPath, type SqliteDatabase, type SqliteStatement } from './sqlite';
import type { Section } from './urls';

export type {
  BookRecipeEntry,
  IngredientRecipe,
  ItemRef,
  QuestRelationEntry,
  RelationDirection,
  RelationGroup,
  RelationPage,
  UseProductEntry,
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
  kitStatus: string;
  kitSections: [string, [string, string, string][]][];
  hasOrchestrion: boolean;
  preview: Record<string, unknown> | null;
  sources: RelationGroup[];
  uses: RelationGroup[];
  gearGroups: GearGroup[];
}

export type QuestLink = [id: string, name: string, level?: string];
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
  genreName: string;
  sectionShort: string;
  categoryName: string;
  expansion: string;
  placeName: string;
  issuerName: string;
  targetName: string;
  repeatable: boolean;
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
  rewards: {
    gil: string;
    exp: string;
    fixed: QuestItemEntry[];
    optional: QuestItemEntry[];
    classJob: QuestItemEntry[];
    beastRank: QuestItemEntry[];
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

export interface Series {
  name: string;
  total: number;
  rows: string[][];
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
const hasQuestLinks = existingTables.has('quest_links');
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
};

const itemCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM items').get<{ cnt: number }>()?.cnt ?? 0);
const questCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM quests').get<{ cnt: number }>()?.cnt ?? 0);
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

const relationRegistry = createRelationRegistry({
  db,
  hasItemRelations,
  sectionShort: SECTION_SHORT,
  lookup,
  toItemRef,
});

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
    SELECT id, name, category, level, place
    FROM quests
    WHERE story_rank >= ? AND story_rank < ?
    ORDER BY story_rank
  `),
  questSeriesMeta: hasSeriesMembersJson
    ? db.prepare('SELECT name, total, member_ids_json FROM quest_series WHERE slug = ?')
    : db.prepare('SELECT name, total FROM quest_series WHERE slug = ?'),
  questsInSeries: db.prepare(`
    SELECT id, name, level, place, sort, category
    FROM quests
    WHERE series_slug = ?
    ORDER BY series_index
  `),
  ...(hasQuestLinks
    ? {
        questLinksForward: db.prepare(`
          SELECT ql.kind, q.id, q.name, q.level
          FROM quest_links ql
          JOIN quests q ON q.id = ql.target_quest_id
          WHERE ql.quest_id = ?
          ORDER BY ql.kind, ql.pos
        `),
        questLinksNext: db.prepare(`
          SELECT q.id, q.name, q.level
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
};

export function dbHealth(): boolean {
  const row = stmts.health.get<{ ok: number }>();
  return row?.ok === 1;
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

function buildPreviewSpec(itemId: number, dyeCount: number, previewJson: string | null): Record<string, unknown> | null {
  if (!previewJson) return null;
  const spec = { ...JSON.parse(previewJson), itemId } as Record<string, unknown>;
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
    kitStatus,
    kitSections,
    hasOrchestrion: Boolean(row.orchestrion),
    preview: buildPreviewSpec(itemId, Number(row.dye_count ?? 0), row.preview_json ? String(row.preview_json) : null),
    sources,
    uses,
    gearGroups,
  };
}

function fetchQuestNodes(ids: number[]): Map<number, QuestNodeRow> {
  if (!ids.length) return new Map();
  const unique = [...new Set(ids)];
  const placeholders = unique.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, name, level FROM quests WHERE id IN (${placeholders})`)
    .all<{ id: number; name: string; level: number }>(...unique);
  return new Map(rows.map(r => [Number(r.id), { id: Number(r.id), name: r.name, level: Number(r.level) }]));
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
  const name = String(row.name);
  const level = Number(row.level);
  const section = String(row.section);
  const genreId = Number(row.genre);
  const categoryId = Number(row.category);
  const genre = lookup<{ name: string; category: number }>('quest_genres', genreId);
  const category = lookup<{ name: string; section: string }>('quest_categories', categoryId);

  const seriesSlug = String(row.series_slug);
  const seriesIndex = Number(row.series_index);
  const seriesTotal = Number(row.series_total);

  let seriesWindowRows: QuestNodeRow[];
  if (seriesSlug === 'c0') {
    seriesWindowRows = [{ id, name, level }];
  } else {
    const allSeries = stmts.questsInSeries.all<{ id: number; name: string; level: number }>(seriesSlug);
    if (allSeries.length <= 12) {
      seriesWindowRows = allSeries.map(r => ({ id: Number(r.id), name: r.name, level: Number(r.level) }));
    } else {
      const start = Math.max(0, seriesIndex - 2);
      seriesWindowRows = allSeries.slice(start, start + 5).map(r => ({ id: Number(r.id), name: r.name, level: Number(r.level) }));
    }
  }

  let prevRows: QuestNodeRow[] = [];
  let lockRows: QuestNodeRow[] = [];
  let nextRows: QuestNodeRow[] = [];
  if (hasQuestLinks) {
    const fwd = stmts.questLinksForward.all<{ kind: string; id: number; name: string; level: number }>(id);
    for (const r of fwd) {
      const node = { id: Number(r.id), name: r.name, level: Number(r.level) };
      if (r.kind === 'prev') prevRows.push(node);
      else if (r.kind === 'lock') lockRows.push(node);
    }
    const nxt = stmts.questLinksNext.all<{ id: number; name: string; level: number }>(id);
    nextRows = nxt.map(r => ({ id: Number(r.id), name: r.name, level: Number(r.level) }));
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
    gil?: number; exp?: number; items?: [number, number][]; optional?: [number, number][];
  };
  const steps = JSON.parse(String(row.steps_json)) as string[];

  const fixed: QuestItemEntry[] = [];
  const optional: QuestItemEntry[] = [];
  const classJob: QuestItemEntry[] = [];
  const beastRank: QuestItemEntry[] = [];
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
      } else if (r.role === 'optional') {
        optional.push(entry);
      } else if (r.role === 'class_job') {
        classJob.push(entry);
      } else if (r.role === 'beast_rank') {
        beastRank.push(entry);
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
    genreName: genre?.name ?? '未分类',
    sectionShort: SECTION_SHORT[section] ?? '未',
    categoryName: category?.name ?? '未分类',
    expansion: lookup<string>('expansions', Number(row.expansion)) ?? '未分类',
    placeName: lookup<string>('places', Number(row.place)) ?? '',
    issuerName: lookup<string>('npcs', Number(row.issuer)) ?? '',
    targetName: lookup<string>('npcs', Number(row.target)) ?? '',
    repeatable: Boolean(row.repeatable),
    series: {
      slug: seriesSlug,
      name: genre?.name ?? '未分类',
      index: seriesIndex,
      total: seriesTotal,
    },
    seriesWindow: seriesWindowRows.map(r => [String(r.id), r.name, String(r.level)]),
    prev: prevRows.map(r => [String(r.id), r.name, String(r.level)]),
    prevJoin: prevJoin === 2 ? 'or' : 'and',
    nextShow: nextRows.slice(0, 8).map(r => [String(r.id), r.name, String(r.level)]),
    nextMore: Math.max(0, nextRows.length - 8),
    lock: lockRows.map(r => [String(r.id), r.name]),
    graph,
    summary: steps[0] ?? '',
    steps: steps.slice(1),
    rewards: {
      gil: String(rawRewards.gil ?? 0),
      exp: String(rawRewards.exp ?? 0),
      fixed,
      optional,
      classJob,
      beastRank,
    },
    turnIns,
  };
}

export function questSeries(slug: string): Series | null {
  const row = stmts.questSeriesMeta.get<{ name: string; total: number }>(slug);
  if (!row) return null;
  const members = stmts.questsInSeries.all<{
    id: number; name: string; level: number; place: number; sort: number; category: number;
  }>(slug);
  const rows = members.map(m => [
    String(m.id),
    m.name,
    String(m.level),
    lookup<string>('places', m.place) ?? '',
    String(m.sort),
    lookup<{ name: string }>('quest_categories', m.category)?.name ?? '未分类',
  ]);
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
  const info = section === 'items' ? items : quests;
  if (!Number.isSafeInteger(page) || page < 1 || page > info.pageCount) return null;
  const offset = (page - 1) * info.pageSize;
  const rows: string[][] = section === 'items'
    ? (hasCatalogRank
        ? stmts.itemPage.all<{ id: number; name: string; category: number; icon: number }>(offset, offset + info.pageSize)
        : stmts.itemPage.all<{ id: number; name: string; category: number; icon: number }>(info.pageSize, offset)
      ).map(r => [String(r.id), r.name, categoryName(Number(r.category)), String(r.icon)])
    : stmts.questPage.all<{ id: number; name: string; category: number; level: number; place: number }>(offset, offset + info.pageSize)
        .map(r => [
          String(r.id),
          r.name,
          lookup<{ name: string }>('quest_categories', Number(r.category))?.name ?? '未分类',
          String(r.level),
          lookup<string>('places', Number(r.place)) ?? '',
        ]);
  return {
    label: `第 ${page} / ${info.pageCount} 页`,
    items: rows,
    previous: page === 2 ? `/${section}/index.html` : page > 2 ? `/${section}/page/${page - 1}.html` : '',
    next: page < info.pageCount ? `/${section}/page/${page + 1}.html` : '',
    pagination: paginationLinks(section, page, info.pageCount),
  };
}
