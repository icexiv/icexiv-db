import { resolveLeveIcon, resolveQuestIcon, type QuestIconKey, type QuestRef } from './quest-icons';
import type { SqliteDatabase, SqliteStatement } from './sqlite';

export type RelationDirection = 'source' | 'use';

export interface ItemRef {
  id: string;
  name: string;
  icon: string;
  kind: string;
  version?: string;
}

export interface IngredientRecipe {
  id: number;
  craft: string;
  yieldCount: number;
  materials: { item: ItemRef; qty: number }[];
}

export interface BookRecipeEntry {
  recipe: number;
  qty: number;
  product: ItemRef;
}

export interface UseProductEntry {
  product: ItemRef;
  recipes: { recipe: number; craft: string; qty: number }[];
}

export interface QuestRelationEntry {
  questId: string;
  questName: string;
  level: string;
  sectionShort: string;
  questIcon: QuestIconKey;
  genreName: string;
  role: string;
  roleLabel: string;
  qty: number;
  hq: boolean;
  qtyLabel: string;
  tags: string[];
}

export interface ShopNpcInfo {
  actorType: 'npc' | 'eobj';
  actorId: number;
  name: string;
  place: string;
  coord: string;
  mapId?: number;
  mapX?: number;
  mapY?: number;
  tabName: string;
  unlockQuest?: QuestRef;
}

export interface ShopItemEntry {
  item?: ItemRef;
  currencyLabel?: string;
  qty: number;
  qtyLabel: string;
  hq?: boolean;
  collectabilityLabel?: string;
}

export interface ShopRequirementEntry {
  label: string;
  questId?: string;
  questName?: string;
  questIcon?: QuestIconKey;
}

export interface ShopSourceEntry {
  tradeKind: string;
  kindLabel: string;
  shopName?: string;
  receives: ShopItemEntry[];
  costs: ShopItemEntry[];
  free: boolean;
  requirements: ShopRequirementEntry[];
  npcs: ShopNpcInfo[];
}

export interface AchievementRelationEntry {
  achievementId: number;
  name: string;
  description: string;
  points: number;
  categoryLabel: string;
  titleName?: string;
}

export interface TripleTriadNpcInfo {
  id: number;
  name: string;
  place: string;
  coord: string;
  mapId?: number;
  mapX?: number;
  mapY?: number;
}

export interface TripleTriadRelationEntry {
  role: string;
  roleLabel: string;
  title: string;
  sub?: string;
  href?: string;
  item?: ItemRef;
  npc?: TripleTriadNpcInfo;
  unlockQuest?: QuestRef;
  tags: string[];
}

export interface MirageOutfitPartEntry {
  item: ItemRef;
}

export interface MirageOutfitUseEntry {
  outfit: ItemRef;
  partCount: number;
}

export interface GatheringNodePin {
  place: string;
  coord: string;
  level: number;
  mapId?: number;
  mapX?: number;
  mapY?: number;
}

export interface GatheringSourceEntry {
  role: string;
  typeLabel: string;
  zoneName: string;
  levelLabel: string;
  nodes: GatheringNodePin[];
  timedKind?: 'rare' | 'ephemeral';
  timedLabel?: string;
  hidden?: boolean;
  perceptionReq?: number;
  folklore?: ItemRef;
  reqQuest?: QuestRef;
}

export interface FishingSourceEntry {
  role: 'spot' | 'spear' | 'ocean';
  kindLabel: string;
  spotName: string;
  zoneName: string;
  categoryLabel?: string;
  levelLabel: string;
  coord: string;
  mapId?: number;
  mapX?: number;
  mapY?: number;
  isShadow?: boolean;
  oceanStars?: number;
  timeRestr?: boolean;
  weatherRestr?: number;
  hidden?: boolean;
  folklore?: ItemRef;
}

export interface RetainerTier {
  qty: number;
  threshold?: string;
}

export interface RetainerSourceEntry {
  taskId: number;
  jobLabel: string;
  level: number;
  ventureCost: number;
  durationMin: number;
  durationLabel: string;
  reqLabel?: string;
  statLabel?: string;
  tiers: RetainerTier[];
}

export interface CompanyCraftMatEntry {
  item: ItemRef;
  setQty: number;
  sets: number;
  total: number;
}

export interface CompanyCraftPartEntry {
  typeName: string;
  processes: CompanyCraftMatEntry[][];
}

export interface CompanyCraftSourceEntry {
  seqId: number;
  craftType: string;
  draftCategory: string;
  draftName?: string;
  draftItems: { item: ItemRef; qty: number }[];
  parts: CompanyCraftPartEntry[];
}

export interface CompanyCraftUseEntry {
  seqId: number;
  product: ItemRef;
  craftType: string;
  role: 'material' | 'draft';
  qty: number;
  draftName?: string;
}

export interface LeveRelationEntry {
  leveId: number;
  name: string;
  level: number;
  questIcon: QuestIconKey;
  categoryLabel: string;
  typeName: string;
  placeLabel: string;
  qty: number;
  hq: boolean;
  roleLabel: string;
  qtyLabel: string;
  tags: string[];
  probLabel?: string;
  repeats?: number;
  gilReward?: number;
  allowanceCost?: number;
}

export interface ShopUseEntry {
  tradeKind: string;
  kindLabel: string;
  product?: ItemRef;
  productQtyLabel: string;
  productHq?: boolean;
  extraReceives: ShopItemEntry[];
  costs: ShopItemEntry[];
  requirements: ShopRequirementEntry[];
  npcSummary: string;
  npcs: ShopNpcInfo[];
}

export interface GenericRelationEntry {
  title: string;
  href?: string;
  qty?: number;
  hq?: boolean;
  tags: string[];
  peers?: { item: ItemRef; qty?: number; role?: string }[];
}

export type RelationEntry =
  | IngredientRecipe
  | BookRecipeEntry
  | UseProductEntry
  | QuestRelationEntry
  | ShopSourceEntry
  | ShopUseEntry
  | AchievementRelationEntry
  | TripleTriadRelationEntry
  | MirageOutfitPartEntry
  | MirageOutfitUseEntry
  | GatheringSourceEntry
  | FishingSourceEntry
  | RetainerSourceEntry
  | CompanyCraftSourceEntry
  | CompanyCraftUseEntry
  | LeveRelationEntry
  | GenericRelationEntry;

export interface RelationGroup {
  direction: RelationDirection;
  kind: string;
  label: string;
  countUnit: string;
  countText?: string;
  pillCount?: number;
  total: number;
  pageSize: number;
  entries: RelationEntry[];
}

export interface RelationPage {
  total: number;
  entries: RelationEntry[];
}

export interface RelationProvider {
  direction: RelationDirection;
  kind: string;
  label: string;
  countUnit: string;
  order: number;
  initialLimit: number;
  pageSize: number;
  fetchPage(itemId: number, offset: number, limit: number): RelationPage;
}

export interface RelationContext {
  db: SqliteDatabase;
  hasItemRelations: boolean;
  hasShops?: boolean;
  hasShopMapIds?: boolean;
  hasAchievements?: boolean;
  hasDuties?: boolean;
  hasNpcs?: boolean;
  hasGathering?: boolean;
  hasFishing?: boolean;
  hasRetainerTasks?: boolean;
  hasCompanyCrafts?: boolean;
  hasLeves?: boolean;
  sectionShort: Record<string, string>;
  lookup: <T>(kind: string, id: string | number) => T | undefined;
  toItemRef: (id: number, name: string | null, icon: number | null, category: number | null, version?: string | null) => ItemRef;
}

const SHOP_KIND_LABEL: Record<string, string> = {
  gil: '金币商店',
  special: '特殊兑换',
  gc_scrip: '军票兑换',
  fcc: '部队战绩',
  disposal: '回收置换',
  collectables: '收藏品交纳',
  anima_sand: '水晶砂交换',
  hwd_inspect: '云冠检验',
  lottery: 'NPC 鉴定',
};

const CURRENCY_LABEL: Record<string, string> = {
  fc_credits: '部队战绩',
};

const QUEST_ROLE_LABEL: Record<string, string> = {
  fixed: '固定奖励',
  optional: '可选奖励',
  class_job: '职业奖励',
  beast_rank: '声望分档',
  catalyst: '水晶奖励',
  currency: '任务货币',
  tomestone: '神典石奖励',
  turn_in: '任务交纳',
  class_job_required: '职业交纳',
  script_turn_in: '任务交纳',
};

const TRIPLE_TRIAD_ROLE_LABEL: Record<string, string> = {
  duty: '副本掉落',
  npc_duel: 'NPC 对战',
  npc_buy: 'NPC 购买',
  card_pack: '幻卡包',
  treasure: '埋藏宝藏',
  achievement: '成就奖励',
  fate: '危命任务',
  tournament: '幻卡大赛',
  default: '初始赠送',
  other: '其他途径',
};

const GATHERING_TYPE_LABEL: Record<number, string> = {
  0: '采矿',
  1: '碎石',
  2: '采伐',
  3: '割草',
};

const GATHERING_ROLE_LABEL: Record<string, string> = {
  mining: '采矿',
  quarrying: '碎石',
  logging: '采伐',
  harvesting: '割草',
  orphan: '大地使者采集',
};

const FISHING_ROLE_LABEL: Record<string, string> = {
  spot: '常规钓鱼',
  spear: '刺鱼',
  ocean: '海钓',
};

const FISHING_CATEGORY_LABEL: Record<number, string> = {
  1: '沿岸',
  2: '淡水',
  3: '沙海',
  4: '云海',
  5: '苍天云海',
  6: '熔岩',
  7: '魔泉',
  8: '盐湖',
  9: '星空',
};

function formatLeveCategory(assignType: number): string {
  if (assignType === 1) return '战斗理符';
  if (assignType >= 2 && assignType <= 4) return '采集理符';
  if (assignType >= 5 && assignType <= 12) return '制作理符';
  if (assignType >= 13 && assignType <= 15) return '军队理符';
  return '理符';
}

function formatStars(stars: number): string {
  if (!stars || stars <= 0) return '';
  return ` ${'★'.repeat(Math.min(4, stars))}`;
}

function formatRetainerDuration(mins: number): string {
  if (mins <= 0) return '';
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60} 小时`;
  return `${mins} 分钟`;
}

export function formatAchievementCategory(
  lookup: <T>(kind: string, id: string | number) => T | undefined,
  categoryId: number,
  kindId: number,
): string {
  const cat = categoryId > 0 ? lookup<{ name: string; kind: number }>('achievement_categories', categoryId) : undefined;
  const resolvedKindId = kindId > 0 ? kindId : (cat?.kind ?? 0);
  const kindName = resolvedKindId > 0 ? (lookup<string>('achievement_kinds', resolvedKindId) ?? '') : '';
  const catName = cat?.name ?? '';
  if (kindName && catName && kindName !== catName) return `${kindName} · ${catName}`;
  return catName || kindName;
}

export function formatTitleName(
  lookup: <T>(kind: string, id: string | number) => T | undefined,
  titleId: number,
): string | undefined {
  if (titleId <= 0) return undefined;
  const title = lookup<{ m: string; f: string }>('titles', titleId);
  if (!title) return undefined;
  if (title.m && title.f && title.m !== title.f) return `${title.m} / ${title.f}`;
  return title.m || title.f || undefined;
}

export function formatQuestItemMeta(
  role: string,
  qty: number,
  hq: boolean,
  metaRaw: string | null,
  lookup: <T>(kind: string, id: string | number) => T | undefined,
): { roleLabel: string; qtyLabel: string; tags: string[] } {
  const roleLabel = QUEST_ROLE_LABEL[role] ?? role;
  const tags: string[] = [];
  let qtyLabel = qty > 0 ? `×${qty}` : '';

  const meta = metaRaw ? (JSON.parse(metaRaw) as Record<string, unknown>) : null;
  if (hq) tags.push('HQ');
  if (meta) {
    if (typeof meta.classJobCategory === 'number' && meta.classJobCategory > 0) {
      const label = lookup<{ label: string }>('job_categories', meta.classJobCategory)?.label;
      if (label) tags.push(label);
    }
    if (meta.exchange) tags.push('职业兑换');
    if (typeof meta.npc === 'number' && meta.npc > 0) {
      const npcName = lookup<string>('npcs', meta.npc);
      if (npcName) tags.push(`交纳 NPC：${npcName}`);
    }
    if (Array.isArray(meta.quantities)) {
      const nums = meta.quantities.map(Number).filter(n => Number.isFinite(n));
      const minQty = Number(meta.minQty ?? 0);
      const maxQty = Number(meta.maxQty ?? 0);
      if (minQty > 0 && maxQty > minQty) qtyLabel = `×${minQty}~${maxQty}`;
      else if (maxQty > 0) qtyLabel = `×${maxQty}`;
      if (nums.length) tags.push(`分档：${nums.join('/')}`);
    }
    if (typeof meta.beastTribe === 'number' && meta.beastTribe > 0) {
      const tribe = lookup<string>('beast_tribes', meta.beastTribe);
      if (tribe) tags.push(tribe);
    }
  }
  return { roleLabel, qtyLabel, tags };
}

export function createRelationRegistry(ctx: RelationContext) {
  const {
    db,
    hasItemRelations,
    hasShops = false,
    hasShopMapIds = false,
    hasAchievements = false,
    hasDuties = false,
    hasNpcs = false,
    hasGathering = false,
    hasFishing = false,
    hasRetainerTasks = false,
    hasCompanyCrafts = false,
    hasLeves = false,
    sectionShort,
    lookup,
    toItemRef,
  } = ctx;

  const hasQuestEventIcon = db
    .prepare('PRAGMA table_info(quests)')
    .all<{ name: string }>()
    .some(col => col.name === 'event_icon');

  const stmts: Record<string, SqliteStatement> = hasItemRelations
    ? {
        summary: db.prepare(`
          SELECT direction, kind, COUNT(*) AS rows, COUNT(DISTINCT group_id) AS groups
          FROM item_relations
          WHERE item_id = ?
          GROUP BY direction, kind
        `),
        sourceRecipes: db.prepare(`
          SELECT r.id, r.craft, r.yield_count
          FROM item_relations ir
          JOIN recipes r ON r.id = ir.target_id
          WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'recipe'
          ORDER BY ir.pos, r.id
        `),
        bookCount: db.prepare(`
          SELECT COUNT(*) AS cnt
          FROM item_relations
          WHERE item_id = ? AND direction = 'use' AND kind = 'recipe_book'
        `),
        bookPage: db.prepare(`
          SELECT ir.target_id AS recipe_id, ir.group_id AS product_item_id, ir.qty AS yield_count,
                 i.name, i.icon, i.category
          FROM item_relations ir
          LEFT JOIN items i ON i.id = ir.group_id
          WHERE ir.item_id = ? AND ir.direction = 'use' AND ir.kind = 'recipe_book'
          ORDER BY ir.pos, ir.target_id
          LIMIT ? OFFSET ?
        `),
        useRecipeCount: db.prepare(`
          SELECT COUNT(DISTINCT group_id) AS cnt
          FROM item_relations
          WHERE item_id = ? AND direction = 'use' AND kind = 'recipe'
        `),
        useRecipeProductsPage: db.prepare(`
          SELECT p.product_id, i.name, i.icon, i.category
          FROM (
            SELECT DISTINCT group_id AS product_id
            FROM item_relations
            WHERE item_id = ? AND direction = 'use' AND kind = 'recipe' AND group_id IS NOT NULL
            ORDER BY group_id
            LIMIT ? OFFSET ?
          ) p
          LEFT JOIN items i ON i.id = p.product_id
          ORDER BY p.product_id
        `),
        questCount: db.prepare(`
          SELECT COUNT(*) AS cnt
          FROM item_relations
          WHERE item_id = ? AND direction = ? AND kind = 'quest'
        `),
        questPage: db.prepare(`
          SELECT ir.target_id AS quest_id, ir.role, ir.qty, ir.hq, ir.meta_json,
                 q.name, q.level, q.section, q.genre, q.repeatable
                 ${hasQuestEventIcon ? ', q.event_icon' : ', 0 AS event_icon'}
          FROM item_relations ir
          JOIN quests q ON q.id = ir.target_id
          WHERE ir.item_id = ? AND ir.direction = ? AND ir.kind = 'quest'
          ORDER BY q.level, q.id, ir.pos
          LIMIT ? OFFSET ?
        `),
        ...(hasShops
          ? {
              shopSources: db.prepare(`
                SELECT st.id, st.shop_id, st.kind, st.receives_json, st.costs_json, st.req_json,
                       s.name AS shop_name, s.unlock_quest AS shop_unlock_quest
                FROM item_relations ir
                JOIN shop_trades st ON st.id = ir.target_id
                JOIN shops s ON s.id = st.shop_id
                WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = ?
                ORDER BY st.id
              `),
              shopUseGroupCount: db.prepare(`
                SELECT COUNT(DISTINCT group_id) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = 'use' AND kind = ? AND group_id IS NOT NULL
              `),
              shopUseGroupsPage: db.prepare(`
                SELECT DISTINCT group_id
                FROM item_relations
                WHERE item_id = ? AND direction = 'use' AND kind = ? AND group_id IS NOT NULL
                ORDER BY CASE WHEN group_id > 0 THEN 0 ELSE 1 END, ABS(group_id)
                LIMIT ? OFFSET ?
              `),
            }
          : {}),
        ...(hasAchievements
          ? {
              achievementCount: db.prepare(`
                SELECT COUNT(*) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = 'source' AND kind = 'achievement'
              `),
              achievementPage: db.prepare(`
                SELECT a.id, a.name, a.description, a.points, a.category_id, a.kind_id, a.title_id
                FROM item_relations ir
                JOIN achievements a ON a.id = ir.target_id
                WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'achievement'
                ORDER BY ir.pos, a.id
                LIMIT ? OFFSET ?
              `),
              achievementNameById: db.prepare('SELECT name FROM achievements WHERE id = ?'),
            }
          : {}),
        tripleTriadCount: db.prepare(`
          SELECT COUNT(*) AS cnt
          FROM item_relations
          WHERE item_id = ? AND direction = 'source' AND kind = 'triple_triad'
        `),
        tripleTriadPage: db.prepare(`
          SELECT role, target_id, meta_json
          FROM item_relations
          WHERE item_id = ? AND direction = 'source' AND kind = 'triple_triad'
          ORDER BY pos, id
          LIMIT ? OFFSET ?
        `),
        mirageSourceCount: db.prepare(`
          SELECT COUNT(*) AS cnt
          FROM item_relations
          WHERE item_id = ? AND direction = 'source' AND kind = 'mirage_outfit'
        `),
        mirageSourcePage: db.prepare(`
          SELECT ir.target_id AS part_id, i.name, i.icon, i.category
          FROM item_relations ir
          LEFT JOIN items i ON i.id = ir.target_id
          WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'mirage_outfit'
          ORDER BY ir.pos, ir.target_id
          LIMIT ? OFFSET ?
        `),
        mirageUseCount: db.prepare(`
          SELECT COUNT(*) AS cnt
          FROM item_relations
          WHERE item_id = ? AND direction = 'use' AND kind = 'mirage_outfit'
        `),
        mirageUsePage: db.prepare(`
          SELECT ir.target_id AS outfit_id, i.name, i.icon, i.category,
                 (SELECT COUNT(*) FROM item_relations p
                  WHERE p.item_id = ir.target_id AND p.direction = 'source' AND p.kind = 'mirage_outfit') AS part_count
          FROM item_relations ir
          LEFT JOIN items i ON i.id = ir.target_id
          WHERE ir.item_id = ? AND ir.direction = 'use' AND ir.kind = 'mirage_outfit'
          ORDER BY ir.pos, ir.target_id
          LIMIT ? OFFSET ?
        `),
        ...(hasGathering
          ? {
              gatheringSources: db.prepare(`
                SELECT ir.target_id AS point_id, ir.role, ir.meta_json,
                       gp.gathering_type, gp.level, gp.map_id, gp.place_id, gp.zone_place_id,
                       gp.map_x, gp.map_y, gp.folklore_item_id, gp.timed_json
                FROM item_relations ir
                LEFT JOIN gathering_points gp ON gp.id = ir.target_id AND ir.target_id > 0
                WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'gathering'
                ORDER BY COALESCE(gp.level, 999), COALESCE(gp.map_id, 999999), ir.pos
              `),
            }
          : {}),
        ...(hasFishing
          ? {
              fishingCount: db.prepare(`
                SELECT COUNT(*) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = 'source' AND kind = 'fishing'
              `),
              fishingPage: db.prepare(`
                SELECT ir.target_id AS spot_id, ir.role, ir.meta_json,
                       fs.kind AS spot_kind, fs.name AS spot_name, fs.level, fs.category,
                       fs.map_id, fs.place_id, fs.zone_place_id, fs.map_x, fs.map_y, fs.is_shadow
                FROM item_relations ir
                LEFT JOIN fishing_spots fs ON fs.id = ir.target_id AND ir.target_id > 0
                WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'fishing'
                ORDER BY CASE ir.role WHEN 'spot' THEN 0 WHEN 'spear' THEN 1 ELSE 2 END,
                         COALESCE(fs.level, 999), COALESCE(fs.id, 999999), ir.pos
                LIMIT ? OFFSET ?
              `),
            }
          : {}),
        ...(hasRetainerTasks
          ? {
              retainerCount: db.prepare(`
                SELECT COUNT(*) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = 'source' AND kind = 'retainer'
              `),
              retainerPage: db.prepare(`
                SELECT rt.id, rt.level, rt.job_cat, rt.venture_cost, rt.duration_min,
                       rt.req_ilvl, rt.req_gathering, rt.qtys_json, rt.thresholds_json
                FROM item_relations ir
                JOIN retainer_tasks rt ON rt.id = ir.target_id
                WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'retainer'
                ORDER BY rt.level, rt.job_cat, rt.id
                LIMIT ? OFFSET ?
              `),
            }
          : {}),
        ...(hasCompanyCrafts
          ? {
              companyCraftSourceCount: db.prepare(`
                SELECT COUNT(*) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = 'source' AND kind = 'company_craft'
              `),
              companyCraftSourcePage: db.prepare(`
                SELECT cc.id, cc.craft_type, cc.draft_category, cc.draft_id, cc.draft_name,
                       cc.draft_items_json, cc.parts_json
                FROM item_relations ir
                JOIN company_crafts cc ON cc.id = ir.target_id
                WHERE ir.item_id = ? AND ir.direction = 'source' AND ir.kind = 'company_craft'
                ORDER BY ir.pos, cc.id
                LIMIT ? OFFSET ?
              `),
              companyCraftUseCount: db.prepare(`
                SELECT COUNT(*) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = 'use' AND kind = 'company_craft'
              `),
              companyCraftUsePage: db.prepare(`
                SELECT ir.target_id AS seq_id, ir.group_id AS product_id, ir.role, ir.qty,
                       cc.craft_type, cc.draft_name,
                       i.name, i.icon, i.category
                FROM item_relations ir
                JOIN company_crafts cc ON cc.id = ir.target_id
                LEFT JOIN items i ON i.id = ir.group_id
                WHERE ir.item_id = ? AND ir.direction = 'use' AND ir.kind = 'company_craft'
                ORDER BY CASE ir.role WHEN 'material' THEN 0 ELSE 1 END, ir.qty DESC, ir.group_id
                LIMIT ? OFFSET ?
              `),
            }
          : {}),
        ...(hasLeves
          ? {
              leveCount: db.prepare(`
                SELECT COUNT(*) AS cnt
                FROM item_relations
                WHERE item_id = ? AND direction = ? AND kind = 'leve'
              `),
              levePage: db.prepare(`
                SELECT ir.target_id AS leve_id, ir.qty, ir.hq, ir.meta_json,
                       l.name, l.level, l.assignment_type, l.type_name,
                       l.place_id, l.zone_place_id, l.allowance_cost, l.gil_reward, l.repeats
                FROM item_relations ir
                JOIN leves l ON l.id = ir.target_id
                WHERE ir.item_id = ? AND ir.direction = ? AND ir.kind = 'leve'
                ORDER BY l.level, l.id, ir.pos
                LIMIT ? OFFSET ?
              `),
            }
          : {}),
      }
    : {
        // v1 fallback while an older icexiv.sqlite is still served before update-data publishes v2.
        sourceRecipes: db.prepare('SELECT id, craft, yield_count FROM recipes WHERE result_item_id = ? ORDER BY pos, id'),
        recipeMaterialsByResult: db.prepare(`
          SELECT ri.recipe_id, ri.item_id, ri.qty, i.name, i.icon, i.category
          FROM recipe_ingredients ri
          JOIN recipes r ON r.id = ri.recipe_id
          LEFT JOIN items i ON i.id = ri.item_id
          WHERE r.result_item_id = ?
          ORDER BY r.pos, r.id, ri.pos
        `),
        bookCount: db.prepare('SELECT COUNT(*) AS cnt FROM recipe_books WHERE book_item_id = ?'),
        bookPage: db.prepare(`
          SELECT rb.recipe_id, rb.product_item_id, rb.yield_count, i.name, i.icon, i.category
          FROM recipe_books rb
          LEFT JOIN items i ON i.id = rb.product_item_id
          WHERE rb.book_item_id = ?
          ORDER BY rb.pos
          LIMIT ? OFFSET ?
        `),
        useRecipeCount: db.prepare(`
          SELECT COUNT(DISTINCT result_item_id) AS cnt
          FROM recipe_ingredients
          WHERE item_id = ?
        `),
        useRecipeProductsPage: db.prepare(`
          SELECT p.result_item_id AS product_id, i.name, i.icon, i.category
          FROM (
            SELECT DISTINCT result_item_id
            FROM recipe_ingredients
            WHERE item_id = ?
            ORDER BY result_item_id
            LIMIT ? OFFSET ?
          ) p
          LEFT JOIN items i ON i.id = p.result_item_id
          ORDER BY p.result_item_id
        `),
      };

  function fetchSourceRecipes(itemId: number, offset: number, limit: number): RelationPage {
    const recipeRows = stmts.sourceRecipes.all<{ id: number; craft: string; yield_count: number }>(itemId);
    if (!recipeRows.length) return { total: 0, entries: [] };
    const slice = recipeRows.slice(offset, offset + limit);
    if (!slice.length) return { total: recipeRows.length, entries: [] };

    const ingRows = hasItemRelations
      ? (() => {
          const rids = slice.map(r => Number(r.id));
          const placeholders = rids.map(() => '?').join(',');
          return db.prepare(`
            SELECT ir.target_id AS recipe_id, ir.item_id, ir.qty, i.name, i.icon, i.category
            FROM item_relations ir
            LEFT JOIN items i ON i.id = ir.item_id
            WHERE ir.kind = 'recipe' AND ir.target_id IN (${placeholders}) AND ir.direction = 'use'
            ORDER BY ir.target_id, ir.pos
          `).all<{
            recipe_id: number; item_id: number; qty: number;
            name: string | null; icon: number | null; category: number | null;
          }>(...rids);
        })()
      : stmts.recipeMaterialsByResult.all<{
          recipe_id: number; item_id: number; qty: number;
          name: string | null; icon: number | null; category: number | null;
        }>(itemId);
    const byRecipe = new Map<number, { item: ItemRef; qty: number }[]>();
    for (const ing of ingRows) {
      const rid = Number(ing.recipe_id);
      let list = byRecipe.get(rid);
      if (!list) {
        list = [];
        byRecipe.set(rid, list);
      }
      list.push({ item: toItemRef(ing.item_id, ing.name, ing.icon, ing.category), qty: Number(ing.qty) });
    }
    const entries: IngredientRecipe[] = slice.map(r => ({
      id: Number(r.id),
      craft: r.craft,
      yieldCount: Number(r.yield_count),
      materials: byRecipe.get(Number(r.id)) ?? [],
    }));
    return { total: recipeRows.length, entries };
  }

  function fetchBookUses(itemId: number, offset: number, limit: number): RelationPage {
    const total = Number(stmts.bookCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.bookPage.all<{
      recipe_id: number; product_item_id: number; yield_count: number;
      name: string | null; icon: number | null; category: number | null;
    }>(itemId, limit, offset);
    const entries: BookRecipeEntry[] = rows.map(r => ({
      recipe: Number(r.recipe_id),
      qty: Number(r.yield_count),
      product: toItemRef(r.product_item_id, r.name, r.icon, r.category),
    }));
    return { total, entries };
  }

  function fetchRecipeMaterialUses(itemId: number, offset: number, limit: number): RelationPage {
    const total = Number(stmts.useRecipeCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const products = stmts.useRecipeProductsPage.all<{
      product_id: number; name: string | null; icon: number | null; category: number | null;
    }>(itemId, limit, offset);
    if (!products.length) return { total, entries: [] };

    const productIds = products.map(p => Number(p.product_id));
    const placeholders = productIds.map(() => '?').join(',');
    const recipeRows = hasItemRelations
      ? db.prepare(`
          SELECT ir.group_id AS product_id, r.id AS recipe_id, r.craft, ir.qty
          FROM item_relations ir
          JOIN recipes r ON r.id = ir.target_id
          WHERE ir.item_id = ? AND ir.direction = 'use' AND ir.kind = 'recipe'
            AND ir.group_id IN (${placeholders})
          ORDER BY ir.group_id, r.id, ir.pos
        `).all<{ product_id: number; recipe_id: number; craft: string; qty: number }>(itemId, ...productIds)
      : db.prepare(`
          SELECT ri.result_item_id AS product_id, r.id AS recipe_id, r.craft, ri.qty
          FROM recipe_ingredients ri
          JOIN recipes r ON r.id = ri.recipe_id
          WHERE ri.item_id = ? AND ri.result_item_id IN (${placeholders})
          ORDER BY ri.result_item_id, r.pos, r.id, ri.pos
        `).all<{ product_id: number; recipe_id: number; craft: string; qty: number }>(itemId, ...productIds);

    const byProduct = new Map<number, { recipe: number; craft: string; qty: number }[]>();
    for (const r of recipeRows) {
      const pid = Number(r.product_id);
      let list = byProduct.get(pid);
      if (!list) {
        list = [];
        byProduct.set(pid, list);
      }
      list.push({ recipe: Number(r.recipe_id), craft: r.craft, qty: Number(r.qty) });
    }
    const entries: UseProductEntry[] = products.map(p => ({
      product: toItemRef(p.product_id, p.name, p.icon, p.category),
      recipes: byProduct.get(Number(p.product_id)) ?? [],
    }));
    return { total, entries };
  }

  function fetchQuestRelations(direction: RelationDirection, itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations) return { total: 0, entries: [] };
    const total = Number(stmts.questCount.get<{ cnt: number }>(itemId, direction)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.questPage.all<{
      quest_id: number; role: string; qty: number; hq: number; meta_json: string | null;
      name: string; level: number; section: string; genre: number; repeatable: number; event_icon: number;
    }>(itemId, direction, limit, offset);
    const entries: QuestRelationEntry[] = rows.map(r => {
      const genre = lookup<{ name: string }>('quest_genres', Number(r.genre));
      const formatted = formatQuestItemMeta(r.role, Number(r.qty), Boolean(r.hq), r.meta_json, lookup);
      const tags = [...formatted.tags];
      if (r.repeatable) tags.push('可重复');
      return {
        questId: String(r.quest_id),
        questName: r.name,
        level: String(r.level),
        sectionShort: sectionShort[r.section] ?? '未',
        questIcon: resolveQuestIcon(r.event_icon, r.repeatable),
        genreName: genre?.name ?? '未分类',
        role: r.role,
        roleLabel: formatted.roleLabel,
        qty: Number(r.qty),
        hq: Boolean(r.hq),
        qtyLabel: formatted.qtyLabel,
        tags,
      };
    });
    return { total, entries };
  }

  interface RawShopAtom {
    itemId?: number;
    currency?: string;
    qty?: number;
    hq?: boolean;
    tiers?: number[];
    collectability?: number;
    collectabilityTiers?: number[];
  }

  interface RawShopReq {
    quests?: number[];
    achievement?: number;
    gc?: number;
    gcRank?: number;
    fcRank?: number;
    group?: string;
    levelMin?: number;
    levelMax?: number;
  }

  interface RawShopTradeRow {
    id: number;
    shop_id: number;
    kind: string;
    receives_json: string;
    costs_json: string;
    req_json: string | null;
    shop_name: string;
    shop_unlock_quest: number;
    group_id?: number;
  }

  function normalizeShopDisplayName(name: string): string {
    if (name === '収集品納品') return '收藏品交易';
    return name;
  }

  function formatShopQty(qty: number, tiers?: number[]): string {
    if (Array.isArray(tiers)) {
      const nums = tiers.map(Number).filter(n => Number.isFinite(n) && n > 0);
      if (nums.length) {
        const min = Math.min(...nums);
        const max = Math.max(...nums);
        if (min < max) return `×${min.toLocaleString('zh-CN')}~${max.toLocaleString('zh-CN')}`;
        return `×${max.toLocaleString('zh-CN')}`;
      }
    }
    return qty > 0 ? `×${qty.toLocaleString('zh-CN')}` : '';
  }

  function formatCollectability(atom: RawShopAtom): string | undefined {
    if (Array.isArray(atom.collectabilityTiers)) {
      const nums = atom.collectabilityTiers.map(Number).filter(n => Number.isFinite(n) && n > 0);
      if (nums.length) return `收藏价值 ${nums.join('/')}`;
    }
    if (typeof atom.collectability === 'number' && atom.collectability > 0) {
      return `收藏价值 ${atom.collectability}+`;
    }
    return undefined;
  }

  function batchLoadItems(ids: Set<number>): Map<number, ItemRef> {
    const out = new Map<number, ItemRef>();
    if (!ids.size) return out;
    const list = [...ids];
    const placeholders = list.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT id, name, icon, category FROM items WHERE id IN (${placeholders})`,
    ).all<{ id: number; name: string | null; icon: number | null; category: number | null }>(...list);
    for (const r of rows) {
      out.set(Number(r.id), toItemRef(r.id, r.name, r.icon, r.category));
    }
    return out;
  }

  function batchLoadQuestRefs(ids: Set<number>): Map<number, QuestRef> {
    const out = new Map<number, QuestRef>();
    if (!ids.size) return out;
    const list = [...ids];
    const placeholders = list.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT id, name, repeatable${hasQuestEventIcon ? ', event_icon' : ', 0 AS event_icon'} FROM quests WHERE id IN (${placeholders})`,
    ).all<{ id: number; name: string; repeatable: number; event_icon: number }>(...list);
    for (const r of rows) {
      out.set(Number(r.id), {
        id: String(r.id),
        name: r.name.replace(/[\ue000-\uf8ff]\s*/g, '').trim(),
        questIcon: resolveQuestIcon(r.event_icon, r.repeatable),
      });
    }
    return out;
  }

  function batchLoadShopNpcs(
    shopIds: Set<number>,
    shopNames: Map<number, string>,
  ): {
    byShop: Map<number, { actorType: 'npc' | 'eobj'; actorId: number; mapId: number; placeId: number; mapX: number | null; mapY: number | null; tabName: string; unlockQuest: number }[]>;
    questIds: Set<number>;
  } {
    const byShop = new Map<number, { actorType: 'npc' | 'eobj'; actorId: number; mapId: number; placeId: number; mapX: number | null; mapY: number | null; tabName: string; unlockQuest: number }[]>();
    const questIds = new Set<number>();
    if (!shopIds.size) return { byShop, questIds };
    const list = [...shopIds];
    const placeholders = list.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT shop_id, actor_type, actor_id, ${hasShopMapIds ? 'map_id' : '0 AS map_id'}, place_id, map_x, map_y, tab_name, unlock_quest
      FROM shop_npcs
      WHERE shop_id IN (${placeholders})
      ORDER BY shop_id, pos
    `).all<{
      shop_id: number; actor_type: string; actor_id: number; map_id: number; place_id: number;
      map_x: number | null; map_y: number | null; tab_name: string; unlock_quest: number;
    }>(...list);
    for (const r of rows) {
      const sid = Number(r.shop_id);
      let bucket = byShop.get(sid);
      if (!bucket) {
        bucket = [];
        byShop.set(sid, bucket);
      }
      const uq = Number(r.unlock_quest || 0);
      if (uq > 0) questIds.add(uq);
      const tab = r.tab_name || normalizeShopDisplayName(shopNames.get(sid) ?? '');
      bucket.push({
        actorType: r.actor_type === 'eobj' ? 'eobj' : 'npc',
        actorId: Number(r.actor_id),
        mapId: Number(r.map_id || 0),
        placeId: Number(r.place_id || 0),
        mapX: r.map_x !== null && r.map_x !== undefined ? Number(r.map_x) : null,
        mapY: r.map_y !== null && r.map_y !== undefined ? Number(r.map_y) : null,
        tabName: normalizeShopDisplayName(tab),
        unlockQuest: uq,
      });
    }
    return { byShop, questIds };
  }

  function resolveNpcsForShops(
    shopIds: number[],
    npcsByShop: Map<number, { actorType: 'npc' | 'eobj'; actorId: number; mapId: number; placeId: number; mapX: number | null; mapY: number | null; tabName: string; unlockQuest: number }[]>,
    questRefs: Map<number, QuestRef>,
  ): ShopNpcInfo[] {
    const out: ShopNpcInfo[] = [];
    const seen = new Set<string>();
    for (const sid of shopIds) {
      for (const n of npcsByShop.get(sid) ?? []) {
        const name = n.actorType === 'eobj'
          ? (lookup<string>('eobjs', n.actorId) ?? `物件 #${n.actorId}`)
          : (lookup<string>('npcs', n.actorId) ?? `NPC #${n.actorId}`);
        const place = n.placeId > 0 ? (lookup<string>('places', n.placeId) ?? '') : '';
        const coord = n.mapX !== null && n.mapY !== null ? `(${n.mapX.toFixed(1)}, ${n.mapY.toFixed(1)})` : '';
        const dedupKey = `${n.actorType}:${name}:${n.mapId}:${place}:${coord}:${n.tabName}:${n.unlockQuest}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        const qRef = n.unlockQuest > 0 ? questRefs.get(n.unlockQuest) : undefined;
        out.push({
          actorType: n.actorType,
          actorId: n.actorId,
          name,
          place,
          coord,
          ...(n.mapId > 0 && n.mapX !== null && n.mapY !== null ? { mapId: n.mapId, mapX: n.mapX, mapY: n.mapY } : {}),
          tabName: n.tabName,
          ...(qRef ? { unlockQuest: qRef } : {}),
        });
      }
    }
    out.sort((a, b) => Number(!a.place) - Number(!b.place) || Number(!a.coord) - Number(!b.coord));
    return out;
  }

  function formatShopRequirements(
    req: RawShopReq | null,
    shopUnlockQuest: number,
    questRefs: Map<number, QuestRef>,
  ): ShopRequirementEntry[] {
    const out: ShopRequirementEntry[] = [];
    const questIds = new Set<number>();
    if (shopUnlockQuest > 0) questIds.add(shopUnlockQuest);
    for (const qid of req?.quests ?? []) {
      if (qid > 0) questIds.add(qid);
    }
    for (const qid of questIds) {
      const qRef = questRefs.get(qid);
      out.push({
        label: qRef ? `前置任务：${qRef.name}` : `前置任务 #${qid}`,
        ...(qRef ? { questId: qRef.id, questName: qRef.name, questIcon: qRef.questIcon } : {}),
      });
    }
    if (req?.achievement && req.achievement > 0) {
      const achName = lookup<string>('achievements', req.achievement)
        ?? (hasAchievements ? stmts.achievementNameById.get<{ name: string }>(req.achievement)?.name : undefined);
      out.push({ label: achName ? `需成就：${achName}` : `需成就 #${req.achievement}` });
    }
    if (req?.gc && req.gc > 0) {
      const gcName = lookup<string>('grand_companies', req.gc) ?? '';
      const rankName = req.gcRank ? lookup<string>('gc_ranks', `${req.gc}:${req.gcRank}`) : undefined;
      if (gcName && rankName) out.push({ label: `${gcName} · ${rankName}以上` });
      else if (rankName) out.push({ label: `军衔 ${rankName} 以上` });
      else if (gcName) out.push({ label: gcName });
    }
    if (req?.fcRank && req.fcRank > 0) {
      out.push({ label: `部队等级 ${req.fcRank} 级以上` });
    }
    if (req?.group) {
      out.push({ label: req.group });
    } else if (req?.levelMin && req.levelMin > 0) {
      const lv = req.levelMax && req.levelMax > req.levelMin
        ? `Lv.${req.levelMin}~${req.levelMax}`
        : `Lv.${req.levelMin}`;
      out.push({ label: lv });
    }
    return out;
  }

  function toShopItemEntries(atoms: RawShopAtom[], itemsById: Map<number, ItemRef>): ShopItemEntry[] {
    return atoms.map(atom => {
      const qty = Number(atom.qty ?? 1);
      const item = atom.itemId ? itemsById.get(Number(atom.itemId)) : undefined;
      const currencyLabel = atom.currency ? (CURRENCY_LABEL[atom.currency] ?? atom.currency) : undefined;
      return {
        ...(item ? { item } : {}),
        ...(currencyLabel ? { currencyLabel } : {}),
        qty,
        qtyLabel: formatShopQty(qty, atom.tiers),
        ...(atom.hq ? { hq: true } : {}),
        ...(formatCollectability(atom) ? { collectabilityLabel: formatCollectability(atom) } : {}),
      };
    });
  }

  function summarizeNpcs(npcs: ShopNpcInfo[]): string {
    if (!npcs.length) return '';
    const first = npcs[0];
    const loc = [first.place, first.coord].filter(Boolean).join(' ');
    if (npcs.length === 1) {
      return loc ? `${first.name} · ${loc}` : first.name;
    }
    return `${first.name}${loc ? ` (${first.place})` : ''} 等 ${npcs.length} 个 NPC`;
  }

  function fetchShopSources(relKind: 'shop_gil' | 'shop_exchange', itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasShops) return { total: 0, entries: [] };
    const rows = stmts.shopSources.all<RawShopTradeRow>(itemId, relKind);
    if (!rows.length) return { total: 0, entries: [] };

    // Aggregate identical trade terms across multiple shops/NPCs so vendors collapse cleanly.
    const groups: {
      kind: string;
      receives: RawShopAtom[];
      costs: RawShopAtom[];
      req: RawShopReq | null;
      shopUnlockQuest: number;
      shopIds: number[];
      shopNames: Map<number, string>;
    }[] = [];
    const byKey = new Map<string, number>();

    for (const r of rows) {
      const key = `${r.kind}|${r.receives_json}|${r.costs_json}|${r.req_json ?? ''}|${r.shop_unlock_quest || 0}`;
      let idx = byKey.get(key);
      if (idx === undefined) {
        idx = groups.length;
        byKey.set(key, idx);
        groups.push({
          kind: r.kind,
          receives: JSON.parse(r.receives_json) as RawShopAtom[],
          costs: JSON.parse(r.costs_json) as RawShopAtom[],
          req: r.req_json ? (JSON.parse(r.req_json) as RawShopReq) : null,
          shopUnlockQuest: Number(r.shop_unlock_quest || 0),
          shopIds: [],
          shopNames: new Map(),
        });
      }
      const g = groups[idx];
      const sid = Number(r.shop_id);
      if (!g.shopNames.has(sid)) {
        g.shopIds.push(sid);
        g.shopNames.set(sid, r.shop_name);
      }
    }

    const total = groups.length;
    const slice = groups.slice(offset, offset + limit);
    if (!slice.length) return { total, entries: [] };

    const itemIds = new Set<number>();
    const shopIds = new Set<number>();
    const shopNames = new Map<number, string>();
    const questIds = new Set<number>();

    for (const g of slice) {
      for (const a of g.receives) if (a.itemId) itemIds.add(Number(a.itemId));
      for (const a of g.costs) if (a.itemId) itemIds.add(Number(a.itemId));
      if (g.shopUnlockQuest > 0) questIds.add(g.shopUnlockQuest);
      for (const qid of g.req?.quests ?? []) if (qid > 0) questIds.add(qid);
      for (const sid of g.shopIds) {
        shopIds.add(sid);
        shopNames.set(sid, g.shopNames.get(sid) ?? '');
      }
    }

    const itemsById = batchLoadItems(itemIds);
    const { byShop: npcsByShop, questIds: npcQuestIds } = batchLoadShopNpcs(shopIds, shopNames);
    for (const qid of npcQuestIds) questIds.add(qid);
    const questRefs = batchLoadQuestRefs(questIds);

    const entries: ShopSourceEntry[] = slice.map(g => {
      const npcs = resolveNpcsForShops(g.shopIds, npcsByShop, questRefs);
      const fallbackShopName = !npcs.length
        ? g.shopIds.map(sid => normalizeShopDisplayName(g.shopNames.get(sid) ?? '')).find(Boolean)
        : undefined;
      return {
        tradeKind: g.kind,
        kindLabel: SHOP_KIND_LABEL[g.kind] ?? g.kind,
        ...(fallbackShopName ? { shopName: fallbackShopName } : {}),
        receives: toShopItemEntries(g.receives, itemsById),
        costs: toShopItemEntries(g.costs, itemsById),
        free: g.costs.length === 0,
        requirements: formatShopRequirements(g.req, g.shopUnlockQuest, questRefs),
        npcs,
      };
    });
    return { total, entries };
  }

  function fetchShopUses(relKind: 'shop_gil' | 'shop_exchange', itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasShops) return { total: 0, entries: [] };
    const total = Number(stmts.shopUseGroupCount.get<{ cnt: number }>(itemId, relKind)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };

    const groupRows = stmts.shopUseGroupsPage.all<{ group_id: number }>(itemId, relKind, limit, offset);
    if (!groupRows.length) return { total, entries: [] };
    const groupIds = groupRows.map(g => Number(g.group_id));
    const placeholders = groupIds.map(() => '?').join(',');

    const tradeRows = db.prepare(`
      SELECT ir.group_id, st.id, st.shop_id, st.kind, st.receives_json, st.costs_json, st.req_json,
             s.name AS shop_name, s.unlock_quest AS shop_unlock_quest
      FROM item_relations ir
      JOIN shop_trades st ON st.id = ir.target_id
      JOIN shops s ON s.id = st.shop_id
      WHERE ir.item_id = ? AND ir.direction = 'use' AND ir.kind = ?
        AND ir.group_id IN (${placeholders})
      ORDER BY st.id
    `).all<RawShopTradeRow>(itemId, relKind, ...groupIds);

    const byGroup = new Map<number, {
      primary: RawShopTradeRow;
      receives: RawShopAtom[];
      costs: RawShopAtom[];
      req: RawShopReq | null;
      shopIds: number[];
      shopNames: Map<number, string>;
    }>();

    for (const r of tradeRows) {
      const gid = Number(r.group_id);
      const sid = Number(r.shop_id);
      let entry = byGroup.get(gid);
      if (!entry) {
        entry = {
          primary: r,
          receives: JSON.parse(r.receives_json) as RawShopAtom[],
          costs: JSON.parse(r.costs_json) as RawShopAtom[],
          req: r.req_json ? (JSON.parse(r.req_json) as RawShopReq) : null,
          shopIds: [],
          shopNames: new Map(),
        };
        byGroup.set(gid, entry);
      }
      if (!entry.shopNames.has(sid)) {
        entry.shopIds.push(sid);
        entry.shopNames.set(sid, r.shop_name);
      }
    }

    const itemIds = new Set<number>();
    const shopIds = new Set<number>();
    const shopNames = new Map<number, string>();
    const questIds = new Set<number>();

    for (const gid of groupIds) {
      const g = byGroup.get(gid);
      if (!g) continue;
      for (const a of g.receives) if (a.itemId) itemIds.add(Number(a.itemId));
      for (const a of g.costs) if (a.itemId) itemIds.add(Number(a.itemId));
      const uq = Number(g.primary.shop_unlock_quest || 0);
      if (uq > 0) questIds.add(uq);
      for (const qid of g.req?.quests ?? []) if (qid > 0) questIds.add(qid);
      for (const sid of g.shopIds) {
        shopIds.add(sid);
        shopNames.set(sid, g.shopNames.get(sid) ?? '');
      }
    }

    const itemsById = batchLoadItems(itemIds);
    const { byShop: npcsByShop, questIds: npcQuestIds } = batchLoadShopNpcs(shopIds, shopNames);
    for (const qid of npcQuestIds) questIds.add(qid);
    const questRefs = batchLoadQuestRefs(questIds);

    const entries: ShopUseEntry[] = [];
    for (const gid of groupIds) {
      const g = byGroup.get(gid);
      if (!g) continue;
      const recvEntries = toShopItemEntries(g.receives, itemsById);
      const primaryRecv = recvEntries[0];
      const npcs = resolveNpcsForShops(g.shopIds, npcsByShop, questRefs);
      entries.push({
        tradeKind: g.primary.kind,
        kindLabel: SHOP_KIND_LABEL[g.primary.kind] ?? g.primary.kind,
        ...(primaryRecv?.item ? { product: primaryRecv.item } : {}),
        productQtyLabel: primaryRecv?.qtyLabel ?? '',
        ...(primaryRecv?.hq ? { productHq: true } : {}),
        extraReceives: recvEntries.slice(1),
        costs: toShopItemEntries(g.costs, itemsById),
        requirements: formatShopRequirements(g.req, Number(g.primary.shop_unlock_quest || 0), questRefs),
        npcSummary: summarizeNpcs(npcs),
        npcs: npcs.slice(0, 6),
      });
    }
    return { total, entries };
  }

  function fetchAchievementSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasAchievements) return { total: 0, entries: [] };
    const total = Number(stmts.achievementCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.achievementPage.all<{
      id: number; name: string; description: string; points: number;
      category_id: number; kind_id: number; title_id: number;
    }>(itemId, limit, offset);
    const entries: AchievementRelationEntry[] = rows.map(r => {
      const titleName = formatTitleName(lookup, Number(r.title_id || 0));
      return {
        achievementId: Number(r.id),
        name: r.name,
        description: r.description || '',
        points: Number(r.points || 0),
        categoryLabel: formatAchievementCategory(lookup, Number(r.category_id || 0), Number(r.kind_id || 0)),
        ...(titleName ? { titleName } : {}),
      };
    });
    return { total, entries };
  }

  function fetchTripleTriadSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations) return { total: 0, entries: [] };
    const total = Number(stmts.tripleTriadCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.tripleTriadPage.all<{ role: string; target_id: number; meta_json: string | null }>(itemId, limit, offset);
    if (!rows.length) return { total, entries: [] };

    const parsed = rows.map(r => ({
      role: r.role,
      targetId: Number(r.target_id),
      meta: r.meta_json ? (JSON.parse(r.meta_json) as Record<string, unknown>) : null,
    }));

    const dutyIds = new Set<number>();
    const npcIds = new Set<number>();
    const packItemIds = new Set<number>();
    const achIds = new Set<number>();
    const questIds = new Set<number>();

    for (const r of parsed) {
      if (r.role === 'duty' && r.targetId > 0) dutyIds.add(r.targetId);
      if ((r.role === 'npc_duel' || r.role === 'npc_buy') && r.targetId > 0) npcIds.add(r.targetId);
      if ((r.role === 'card_pack' || r.role === 'treasure') && r.targetId > 0) packItemIds.add(r.targetId);
      if (r.role === 'achievement' && r.targetId > 0) achIds.add(r.targetId);
      if (r.role === 'default' && r.targetId > 0) questIds.add(r.targetId);
      if (r.role === 'fate' && typeof r.meta?.dutyId === 'number' && r.meta.dutyId > 0) {
        dutyIds.add(r.meta.dutyId);
      }
    }

    const dutiesById = new Map<number, { name: string; typeName: string; levelReq: number }>();
    const dutyUnlockQuest = new Map<number, QuestRef>();
    if (hasDuties && dutyIds.size) {
      const list = [...dutyIds];
      const placeholders = list.map(() => '?').join(',');
      for (const d of db.prepare(
        `SELECT id, name, type_name, level_req FROM duties WHERE id IN (${placeholders})`,
      ).all<{ id: number; name: string; type_name: string; level_req: number }>(...list)) {
        dutiesById.set(Number(d.id), {
          name: d.name,
          typeName: d.type_name || '',
          levelReq: Number(d.level_req || 0),
        });
      }
      for (const qd of db.prepare(`
        SELECT qd.duty_id, q.id AS quest_id, q.name, q.repeatable${hasQuestEventIcon ? ', q.event_icon' : ', 0 AS event_icon'}
        FROM quest_duties qd
        JOIN quests q ON q.id = qd.quest_id
        WHERE qd.duty_id IN (${placeholders}) AND qd.role IN ('unlock', 'unlock_and_clear')
        ORDER BY qd.duty_id, q.id
      `).all<{ duty_id: number; quest_id: number; name: string; repeatable: number; event_icon: number }>(...list)) {
        const did = Number(qd.duty_id);
        if (!dutyUnlockQuest.has(did)) {
          dutyUnlockQuest.set(did, {
            id: String(qd.quest_id),
            name: qd.name.replace(/[\ue000-\uf8ff]\s*/g, '').trim(),
            questIcon: resolveQuestIcon(qd.event_icon, qd.repeatable),
          });
        }
      }
    }

    const npcsById = new Map<number, { name: string; fee: number; loc?: { mapId: number; placeId: number; mapX: number; mapY: number } }>();
    if (hasNpcs && npcIds.size) {
      const list = [...npcIds];
      const placeholders = list.map(() => '?').join(',');
      for (const n of db.prepare(
        `SELECT id, name, triple_triad_json FROM npcs WHERE id IN (${placeholders})`,
      ).all<{ id: number; name: string; triple_triad_json: string | null }>(...list)) {
        let fee = 0;
        if (n.triple_triad_json) {
          try {
            const tt = JSON.parse(n.triple_triad_json) as { fee?: number };
            fee = Number(tt.fee || 0);
          } catch {
            fee = 0;
          }
        }
        npcsById.set(Number(n.id), { name: n.name, fee });
      }
      for (const loc of db.prepare(`
        SELECT npc_id, map_id, place_id, map_x, map_y
        FROM npc_locations
        WHERE npc_id IN (${placeholders})
        ORDER BY npc_id, pos
      `).all<{ npc_id: number; map_id: number; place_id: number; map_x: number; map_y: number }>(...list)) {
        const bucket = npcsById.get(Number(loc.npc_id));
        if (bucket && !bucket.loc) {
          bucket.loc = {
            mapId: Number(loc.map_id || 0),
            placeId: Number(loc.place_id || 0),
            mapX: Number(loc.map_x),
            mapY: Number(loc.map_y),
          };
        }
      }
    }

    const itemsById = batchLoadItems(packItemIds);
    const questRefs = batchLoadQuestRefs(questIds);

    const achsById = new Map<number, { name: string; points: number }>();
    if (hasAchievements && achIds.size) {
      const list = [...achIds];
      const placeholders = list.map(() => '?').join(',');
      for (const a of db.prepare(
        `SELECT id, name, points FROM achievements WHERE id IN (${placeholders})`,
      ).all<{ id: number; name: string; points: number }>(...list)) {
        achsById.set(Number(a.id), { name: a.name, points: Number(a.points || 0) });
      }
    }

    const entries: TripleTriadRelationEntry[] = parsed.map(r => {
      const roleLabel = TRIPLE_TRIAD_ROLE_LABEL[r.role] ?? r.role;
      const tags: string[] = [];

      if (r.role === 'duty') {
        const d = dutiesById.get(r.targetId);
        const uq = dutyUnlockQuest.get(r.targetId);
        if (d?.typeName) tags.push(d.typeName);
        if (d && d.levelReq > 0) tags.push(`Lv.${d.levelReq}`);
        return {
          role: r.role,
          roleLabel,
          title: d?.name ?? `副本 #${r.targetId}`,
          ...(uq ? { unlockQuest: uq } : {}),
          tags,
        };
      }

      if (r.role === 'npc_duel' || r.role === 'npc_buy') {
        const n = npcsById.get(r.targetId);
        const name = n?.name ?? lookup<string>('npcs', r.targetId) ?? `NPC #${r.targetId}`;
        const place = n?.loc && n.loc.placeId > 0 ? (lookup<string>('places', n.loc.placeId) ?? '') : '';
        const coord = n?.loc ? `(${n.loc.mapX.toFixed(1)}, ${n.loc.mapY.toFixed(1)})` : '';
        if (r.role === 'npc_duel' && n && n.fee > 0) {
          tags.push(`对战费 ${n.fee} 金碟币`);
        }
        return {
          role: r.role,
          roleLabel,
          title: name,
          href: `npcs/${r.targetId}.html`,
          npc: {
            id: r.targetId,
            name,
            place,
            coord,
            ...(n?.loc && n.loc.mapId > 0 ? { mapId: n.loc.mapId, mapX: n.loc.mapX, mapY: n.loc.mapY } : {}),
          },
          tags,
        };
      }

      if (r.role === 'card_pack' || r.role === 'treasure') {
        const packItem = itemsById.get(r.targetId);
        return {
          role: r.role,
          roleLabel,
          title: packItem?.name ?? `物品 #${r.targetId}`,
          ...(packItem ? { item: packItem, href: `items/${packItem.id}.html` } : {}),
          tags,
        };
      }

      if (r.role === 'achievement') {
        const ach = achsById.get(r.targetId);
        const name = ach?.name ?? lookup<string>('achievements', r.targetId) ?? `成就 #${r.targetId}`;
        if (ach && ach.points > 0) tags.push(`${ach.points} 成就点`);
        return { role: r.role, roleLabel, title: name, tags };
      }

      if (r.role === 'fate') {
        const fateName = typeof r.meta?.fateName === 'string' && r.meta.fateName ? r.meta.fateName : `危命任务 #${r.targetId}`;
        if (typeof r.meta?.dutyId === 'number' && r.meta.dutyId > 0) {
          const d = dutiesById.get(r.meta.dutyId);
          if (d?.name) tags.push(d.name);
        }
        if (typeof r.meta?.placeId === 'number' && r.meta.placeId > 0) {
          const pName = lookup<string>('places', r.meta.placeId);
          if (pName) tags.push(pName);
        }
        return { role: r.role, roleLabel, title: fateName, tags };
      }

      if (r.role === 'tournament') {
        const comp = typeof r.meta?.competition === 'string' && r.meta.competition ? r.meta.competition : '九宫幻卡大赛';
        return { role: r.role, roleLabel, title: comp, tags };
      }

      if (r.role === 'default') {
        const note = typeof r.meta?.note === 'string' && r.meta.note ? r.meta.note : '解锁九宫幻卡初始赠送';
        const qRef = r.targetId > 0 ? questRefs.get(r.targetId) : undefined;
        return {
          role: r.role,
          roleLabel,
          title: note,
          ...(qRef ? { unlockQuest: qRef } : {}),
          tags,
        };
      }

      return { role: r.role, roleLabel, title: `九宫幻卡来源 #${r.targetId}`, tags };
    });

    return { total, entries };
  }

  function fetchMirageOutfitSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations) return { total: 0, entries: [] };
    const total = Number(stmts.mirageSourceCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.mirageSourcePage.all<{
      part_id: number; name: string | null; icon: number | null; category: number | null;
    }>(itemId, limit, offset);
    const entries: MirageOutfitPartEntry[] = rows.map(r => ({
      item: toItemRef(r.part_id, r.name, r.icon, r.category),
    }));
    return { total, entries };
  }

  function fetchMirageOutfitUses(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations) return { total: 0, entries: [] };
    const total = Number(stmts.mirageUseCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.mirageUsePage.all<{
      outfit_id: number; name: string | null; icon: number | null; category: number | null; part_count: number;
    }>(itemId, limit, offset);
    const entries: MirageOutfitUseEntry[] = rows.map(r => ({
      outfit: toItemRef(r.outfit_id, r.name, r.icon, r.category),
      partCount: Number(r.part_count || 0),
    }));
    return { total, entries };
  }

  function fetchGatheringSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasGathering) return { total: 0, entries: [] };
    const rows = stmts.gatheringSources.all<{
      point_id: number;
      role: string;
      meta_json: string | null;
      gathering_type: number | null;
      level: number | null;
      map_id: number | null;
      place_id: number | null;
      zone_place_id: number | null;
      map_x: number | null;
      map_y: number | null;
      folklore_item_id: number | null;
      timed_json: string | null;
    }>(itemId);
    if (!rows.length) return { total: 0, entries: [] };

    // Aggregate nodes in the same map/zone with matching type, timing, folklore, hidden & quest.
    type Bucket = {
      role: string;
      typeLabel: string;
      zoneName: string;
      mapId: number;
      levels: number[];
      stars: number;
      nodes: GatheringNodePin[];
      seenNodes: Set<string>;
      timedKind?: 'rare' | 'ephemeral';
      timedLabel?: string;
      hidden: boolean;
      perceptionReq: number;
      folkloreItemId: number;
      questId: number;
    };
    const buckets: Bucket[] = [];
    const byKey = new Map<string, Bucket>();

    for (const r of rows) {
      const meta = r.meta_json ? (JSON.parse(r.meta_json) as Record<string, unknown>) : null;
      const itemLevel = Number(meta?.itemLevel ?? 0);
      const stars = Number(meta?.stars ?? 0);
      const hidden = Boolean(meta?.hidden);
      const questId = Number(meta?.quest ?? 0);
      const perceptionReq = Number(meta?.perception ?? 0);
      const gtype = r.gathering_type !== null && r.gathering_type !== undefined ? Number(r.gathering_type) : -1;
      const typeLabel = GATHERING_TYPE_LABEL[gtype] ?? GATHERING_ROLE_LABEL[r.role] ?? '采集';
      const mapId = Number(r.map_id ?? 0);
      const placeId = Number(r.place_id ?? 0);
      const zonePlaceId = Number(r.zone_place_id ?? 0);
      const zoneName = (zonePlaceId > 0 ? lookup<string>('places', zonePlaceId) : undefined)
        ?? (placeId > 0 ? lookup<string>('places', placeId) : undefined)
        ?? (r.role === 'orphan' ? '野外 / 特殊采集' : '未知区域');
      const placeName = (placeId > 0 ? lookup<string>('places', placeId) : undefined) ?? zoneName;
      const level = Number(r.level || itemLevel || 0);
      const folkloreItemId = Number(r.folklore_item_id ?? 0);

      let timedKind: 'rare' | 'ephemeral' | undefined;
      let timedLabel: string | undefined;
      if (r.timed_json) {
        try {
          const t = JSON.parse(r.timed_json) as { kind?: string; windows?: [string, string][] };
          if (Array.isArray(t.windows) && t.windows.length) {
            timedKind = t.kind === 'ephemeral' ? 'ephemeral' : 'rare';
            const prefix = timedKind === 'ephemeral' ? '精选 ET ' : '限时 ET ';
            timedLabel = prefix + t.windows.map(([s, e]) => `${s}–${e}`).join(' / ');
          }
        } catch {
          timedKind = undefined;
          timedLabel = undefined;
        }
      }

      const key = `${mapId}|${zoneName}|${typeLabel}|${timedLabel ?? ''}|${folkloreItemId}|${hidden ? 1 : 0}|${questId}`;
      let b = byKey.get(key);
      if (!b) {
        b = {
          role: r.role,
          typeLabel,
          zoneName,
          mapId,
          levels: [],
          stars,
          nodes: [],
          seenNodes: new Set(),
          timedKind,
          timedLabel,
          hidden,
          perceptionReq,
          folkloreItemId,
          questId,
        };
        byKey.set(key, b);
        buckets.push(b);
      }
      if (level > 0) b.levels.push(level);
      if (stars > b.stars) b.stars = stars;
      if (perceptionReq > b.perceptionReq) b.perceptionReq = perceptionReq;

      if (r.point_id > 0) {
        const hasCoord = r.map_x !== null && r.map_x !== undefined && r.map_y !== null && r.map_y !== undefined;
        const coord = hasCoord ? `(${Number(r.map_x).toFixed(1)}, ${Number(r.map_y).toFixed(1)})` : '';
        const nodeKey = `${placeName}|${coord}|${level}`;
        if (!b.seenNodes.has(nodeKey)) {
          b.seenNodes.add(nodeKey);
          b.nodes.push({
            place: placeName,
            coord,
            level,
            ...(mapId > 0 && hasCoord ? { mapId, mapX: Number(r.map_x), mapY: Number(r.map_y) } : {}),
          });
        }
      }
    }

    const total = buckets.length;
    const slice = buckets.slice(offset, offset + limit);
    if (!slice.length) return { total, entries: [] };

    const folkloreIds = new Set<number>();
    const questIds = new Set<number>();
    for (const b of slice) {
      if (b.folkloreItemId > 0) folkloreIds.add(b.folkloreItemId);
      if (b.questId > 0) questIds.add(b.questId);
    }
    const itemsById = batchLoadItems(folkloreIds);
    const questRefs = batchLoadQuestRefs(questIds);

    const entries: GatheringSourceEntry[] = slice.map(b => {
      let levelLabel = '';
      if (b.levels.length) {
        const minL = Math.min(...b.levels);
        const maxL = Math.max(...b.levels);
        levelLabel = minL === maxL ? `Lv.${minL}` : `Lv.${minL}~${maxL}`;
        if (b.stars > 0) levelLabel += formatStars(b.stars);
      }
      const folklore = b.folkloreItemId > 0 ? itemsById.get(b.folkloreItemId) : undefined;
      const reqQuest = b.questId > 0 ? questRefs.get(b.questId) : undefined;
      return {
        role: b.role,
        typeLabel: b.typeLabel,
        zoneName: b.zoneName,
        levelLabel,
        nodes: b.nodes,
        ...(b.timedKind ? { timedKind: b.timedKind, timedLabel: b.timedLabel } : {}),
        ...(b.hidden ? { hidden: true } : {}),
        ...(b.perceptionReq > 0 ? { perceptionReq: b.perceptionReq } : {}),
        ...(folklore ? { folklore } : {}),
        ...(reqQuest ? { reqQuest } : {}),
      };
    });
    return { total, entries };
  }

  function fetchFishingSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasFishing) return { total: 0, entries: [] };
    const total = Number(stmts.fishingCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.fishingPage.all<{
      spot_id: number;
      role: string;
      meta_json: string | null;
      spot_kind: string | null;
      spot_name: string | null;
      level: number | null;
      category: number | null;
      map_id: number | null;
      place_id: number | null;
      zone_place_id: number | null;
      map_x: number | null;
      map_y: number | null;
      is_shadow: number | null;
    }>(itemId, limit, offset);
    if (!rows.length) return { total, entries: [] };

    const parsed = rows.map(r => ({
      row: r,
      meta: r.meta_json ? (JSON.parse(r.meta_json) as Record<string, unknown>) : null,
    }));
    const folkloreIds = new Set<number>();
    for (const p of parsed) {
      const fid = Number(p.meta?.folklore ?? 0);
      if (fid > 0) folkloreIds.add(fid);
    }
    const itemsById = batchLoadItems(folkloreIds);

    const entries: FishingSourceEntry[] = parsed.map(({ row: r, meta }) => {
      const role: 'spot' | 'spear' | 'ocean' =
        r.role === 'spear' ? 'spear' : r.role === 'ocean' ? 'ocean' : 'spot';
      const kindLabel = FISHING_ROLE_LABEL[role] ?? '钓鱼';
      const itemLevel = Number(meta?.itemLevel ?? 0);
      const stars = Number(meta?.stars ?? 0);
      const level = Number(r.level || itemLevel || 0);
      const levelLabel = level > 0 ? `Lv.${level}${formatStars(stars)}` : '';
      const spotName = r.spot_name || (role === 'spear' ? '刺鱼（未绑定具体刺鱼点）' : '钓鱼（未绑定具体钓场）');
      const zonePlaceId = Number(r.zone_place_id ?? 0);
      const zoneName = zonePlaceId > 0 ? (lookup<string>('places', zonePlaceId) ?? '') : '';
      const mapId = Number(r.map_id ?? 0);
      const hasCoord = mapId > 0 && r.map_x !== null && r.map_x !== undefined && r.map_y !== null && r.map_y !== undefined;
      const coord = hasCoord ? `(${Number(r.map_x).toFixed(1)}, ${Number(r.map_y).toFixed(1)})` : '';
      const catId = Number(r.category ?? 0);
      const categoryLabel = catId > 0 ? FISHING_CATEGORY_LABEL[catId] : undefined;
      const folkloreId = Number(meta?.folklore ?? 0);
      const folklore = folkloreId > 0 ? itemsById.get(folkloreId) : undefined;
      const timeRestr = Number(meta?.timeRestr ?? 0) > 0;
      const weatherRestr = Number(meta?.weatherRestr ?? 0);
      const oceanStars = Number(meta?.oceanStars ?? 0);
      const hidden = Boolean(meta?.hidden);
      return {
        role,
        kindLabel,
        spotName,
        zoneName: zoneName && zoneName !== spotName ? zoneName : '',
        ...(categoryLabel ? { categoryLabel } : {}),
        levelLabel,
        coord,
        ...(hasCoord ? { mapId, mapX: Number(r.map_x), mapY: Number(r.map_y) } : {}),
        ...(r.is_shadow ? { isShadow: true } : {}),
        ...(oceanStars > 0 ? { oceanStars } : {}),
        ...(timeRestr ? { timeRestr: true } : {}),
        ...(weatherRestr > 0 ? { weatherRestr } : {}),
        ...(hidden ? { hidden: true } : {}),
        ...(folklore ? { folklore } : {}),
      };
    });
    return { total, entries };
  }

  function fetchRetainerSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasRetainerTasks) return { total: 0, entries: [] };
    const total = Number(stmts.retainerCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.retainerPage.all<{
      id: number;
      level: number;
      job_cat: number;
      venture_cost: number;
      duration_min: number;
      req_ilvl: number;
      req_gathering: number;
      qtys_json: string;
      thresholds_json: string | null;
    }>(itemId, limit, offset);

    const entries: RetainerSourceEntry[] = rows.map(r => {
      const jobCat = Number(r.job_cat || 0);
      const jobLabel = jobCat > 0
        ? (lookup<{ label: string }>('job_categories', jobCat)?.label ?? `职业组 #${jobCat}`)
        : '雇员';
      const qtys = JSON.parse(r.qtys_json) as number[];
      const thresh = r.thresholds_json
        ? (JSON.parse(r.thresholds_json) as { stat?: string; values?: number[] })
        : null;
      const statLabel = thresh?.stat === 'ilvl' ? '装等' : thresh?.stat === 'perception' ? '鉴别力' : undefined;
      const values = Array.isArray(thresh?.values) ? thresh.values : [];
      const tiers: RetainerTier[] = qtys.map((q, idx) => {
        if (idx === 0) return { qty: Number(q), threshold: '基础' };
        const tv = Number(values[idx - 1] ?? 0);
        return {
          qty: Number(q),
          threshold: tv > 0 ? `${tv}+` : `档位 ${idx + 1}`,
        };
      });
      let reqLabel: string | undefined;
      if (Number(r.req_ilvl) > 0) reqLabel = `需装等 ${r.req_ilvl}+`;
      else if (Number(r.req_gathering) > 0) reqLabel = `需获得力 ${r.req_gathering}+`;

      return {
        taskId: Number(r.id),
        jobLabel,
        level: Number(r.level || 0),
        ventureCost: Number(r.venture_cost || 0),
        durationMin: Number(r.duration_min || 0),
        durationLabel: formatRetainerDuration(Number(r.duration_min || 0)),
        ...(reqLabel ? { reqLabel } : {}),
        ...(statLabel ? { statLabel } : {}),
        tiers,
      };
    });
    return { total, entries };
  }

  function fetchCompanyCraftSources(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasCompanyCrafts) return { total: 0, entries: [] };
    const total = Number(stmts.companyCraftSourceCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.companyCraftSourcePage.all<{
      id: number;
      craft_type: string;
      draft_category: string;
      draft_id: number;
      draft_name: string;
      draft_items_json: string | null;
      parts_json: string;
    }>(itemId, limit, offset);
    if (!rows.length) return { total, entries: [] };

    type RawPart = { type: string; processes: { item: number; setQty: number; sets: number; total: number }[][] };
    const parsed = rows.map(r => ({
      row: r,
      draftItems: r.draft_items_json ? (JSON.parse(r.draft_items_json) as [number, number][]) : [],
      parts: JSON.parse(r.parts_json) as RawPart[],
    }));

    const itemIds = new Set<number>();
    for (const p of parsed) {
      for (const [iid] of p.draftItems) if (iid > 0) itemIds.add(Number(iid));
      for (const part of p.parts) {
        for (const proc of part.processes) {
          for (const m of proc) if (m.item > 0) itemIds.add(Number(m.item));
        }
      }
    }
    const itemsById = batchLoadItems(itemIds);

    const entries: CompanyCraftSourceEntry[] = parsed.map(({ row: r, draftItems, parts }) => ({
      seqId: Number(r.id),
      craftType: r.craft_type || '',
      draftCategory: r.draft_category || '',
      ...(r.draft_name ? { draftName: r.draft_name } : {}),
      draftItems: draftItems
        .map(([iid, qty]) => {
          const item = itemsById.get(Number(iid));
          return item ? { item, qty: Number(qty) } : null;
        })
        .filter((x): x is { item: ItemRef; qty: number } => x !== null),
      parts: parts.map(part => ({
        typeName: part.type || '',
        processes: part.processes.map(proc =>
          proc.map(m => ({
            item: itemsById.get(Number(m.item)) ?? toItemRef(m.item, `物品 #${m.item}`, 0, null),
            setQty: Number(m.setQty),
            sets: Number(m.sets),
            total: Number(m.total),
          })),
        ),
      })),
    }));
    return { total, entries };
  }

  function fetchCompanyCraftUses(itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasCompanyCrafts) return { total: 0, entries: [] };
    const total = Number(stmts.companyCraftUseCount.get<{ cnt: number }>(itemId)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.companyCraftUsePage.all<{
      seq_id: number;
      product_id: number;
      role: string;
      qty: number;
      craft_type: string;
      draft_name: string;
      name: string | null;
      icon: number | null;
      category: number | null;
    }>(itemId, limit, offset);
    const entries: CompanyCraftUseEntry[] = rows.map(r => ({
      seqId: Number(r.seq_id),
      product: toItemRef(r.product_id, r.name, r.icon, r.category),
      craftType: r.craft_type || '',
      role: r.role === 'draft' ? 'draft' : 'material',
      qty: Number(r.qty || 0),
      ...(r.role === 'draft' && r.draft_name ? { draftName: r.draft_name } : {}),
    }));
    return { total, entries };
  }

  function fetchLeveRelations(direction: RelationDirection, itemId: number, offset: number, limit: number): RelationPage {
    if (!hasItemRelations || !hasLeves) return { total: 0, entries: [] };
    const total = Number(stmts.leveCount.get<{ cnt: number }>(itemId, direction)?.cnt ?? 0);
    if (!total || offset >= total) return { total, entries: [] };
    const rows = stmts.levePage.all<{
      leve_id: number;
      qty: number;
      hq: number;
      meta_json: string | null;
      name: string;
      level: number;
      assignment_type: number;
      type_name: string;
      place_id: number;
      zone_place_id: number;
      allowance_cost: number;
      gil_reward: number;
      repeats: number;
    }>(itemId, direction, limit, offset);

    const entries: LeveRelationEntry[] = rows.map(r => {
      const meta = r.meta_json ? (JSON.parse(r.meta_json) as Record<string, unknown>) : null;
      const place = r.place_id > 0 ? (lookup<string>('places', r.place_id) ?? '') : '';
      const zone = r.zone_place_id > 0 ? (lookup<string>('places', r.zone_place_id) ?? '') : '';
      const placeLabel = zone && place && zone !== place ? `${zone} · ${place}` : (place || zone);
      const prob = typeof meta?.prob === 'number' && meta.prob > 0 ? meta.prob : 0;
      const probLabel = prob > 0 ? `${Number.isInteger(prob) ? prob : prob.toFixed(1)}%` : undefined;
      const repeats = Number(meta?.repeats ?? r.repeats ?? 0);
      const assignType = Number(r.assignment_type || 0);
      const allowanceCost = Number(r.allowance_cost || 1);
      const categoryLabel = formatLeveCategory(assignType);
      const typeName = r.type_name || '';
      const qty = Number(r.qty || 0);
      const hq = Boolean(r.hq);
      const roleLabel = typeName && typeName !== categoryLabel ? `${categoryLabel} · ${typeName}` : categoryLabel;
      const qtyLabel = qty > 0 ? `×${qty}` : '';
      const tags: string[] = [];
      if (hq) tags.push('HQ');
      if (probLabel) tags.push(`概率 ${probLabel}`);
      if (direction === 'use' && repeats > 0) tags.push(`可连交 ${repeats + 1} 次`);
      if (allowanceCost > 1) tags.push(`受理限额 ×${allowanceCost}`);
      return {
        leveId: Number(r.leve_id),
        name: r.name,
        level: Number(r.level || 0),
        questIcon: resolveLeveIcon(assignType, allowanceCost),
        categoryLabel,
        typeName,
        placeLabel,
        qty,
        hq,
        roleLabel,
        qtyLabel,
        tags,
        ...(probLabel ? { probLabel } : {}),
        ...(direction === 'use' && repeats > 0 ? { repeats } : {}),
        ...(Number(r.gil_reward) > 0 ? { gilReward: Number(r.gil_reward) } : {}),
        ...(allowanceCost > 1 ? { allowanceCost } : {}),
      };
    });
    return { total, entries };
  }
  // only requires adding a provider here and writing edges to item_relations.
  const providers: RelationProvider[] = [
    {
      direction: 'source',
      kind: 'shop_gil',
      label: '商店购买',
      countUnit: '组条件',
      order: 10,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchShopSources('shop_gil', id, offset, limit),
    },
    {
      direction: 'source',
      kind: 'shop_exchange',
      label: 'NPC 兑换',
      countUnit: '项兑换',
      order: 15,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchShopSources('shop_exchange', id, offset, limit),
    },
    {
      direction: 'source',
      kind: 'recipe',
      label: '制作',
      countUnit: '条配方',
      order: 20,
      initialLimit: 100,
      pageSize: 100,
      fetchPage: fetchSourceRecipes,
    },
    {
      direction: 'source',
      kind: 'company_craft',
      label: '部队合建',
      countUnit: '套合建',
      order: 22,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: fetchCompanyCraftSources,
    },
    {
      direction: 'source',
      kind: 'gathering',
      label: '采集',
      countUnit: '处区域',
      order: 25,
      initialLimit: 12,
      pageSize: 12,
      fetchPage: fetchGatheringSources,
    },
    {
      direction: 'source',
      kind: 'fishing',
      label: '钓鱼/刺鱼',
      countUnit: '处钓场',
      order: 26,
      initialLimit: 12,
      pageSize: 12,
      fetchPage: fetchFishingSources,
    },
    {
      direction: 'source',
      kind: 'retainer',
      label: '雇员筹集',
      countUnit: '项委托',
      order: 28,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: fetchRetainerSources,
    },
    {
      direction: 'source',
      kind: 'quest',
      label: '任务奖励',
      countUnit: '个任务',
      order: 30,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchQuestRelations('source', id, offset, limit),
    },
    {
      direction: 'source',
      kind: 'leve',
      label: '理符奖励',
      countUnit: '个理符',
      order: 32,
      initialLimit: 6,
      pageSize: 6,
      fetchPage: (id, offset, limit) => fetchLeveRelations('source', id, offset, limit),
    },
    {
      direction: 'source',
      kind: 'achievement',
      label: '成就奖励',
      countUnit: '项成就',
      order: 35,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: fetchAchievementSources,
    },
    {
      direction: 'source',
      kind: 'triple_triad',
      label: '九宫幻卡',
      countUnit: '条途径',
      order: 40,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: fetchTripleTriadSources,
    },
    {
      direction: 'source',
      kind: 'mirage_outfit',
      label: '幻化柜打包',
      countUnit: '件部件',
      order: 60,
      initialLimit: 24,
      pageSize: 24,
      fetchPage: fetchMirageOutfitSources,
    },
    {
      direction: 'use',
      kind: 'recipe_book',
      label: '解锁配方',
      countUnit: '条配方',
      order: 10,
      initialLimit: 16,
      pageSize: 16,
      fetchPage: fetchBookUses,
    },
    {
      direction: 'use',
      kind: 'recipe',
      label: '合成材料',
      countUnit: '种成品',
      order: 20,
      initialLimit: 16,
      pageSize: 16,
      fetchPage: fetchRecipeMaterialUses,
    },
    {
      direction: 'use',
      kind: 'company_craft',
      label: '部队合建材料',
      countUnit: '种成品',
      order: 22,
      initialLimit: 12,
      pageSize: 12,
      fetchPage: fetchCompanyCraftUses,
    },
    {
      direction: 'use',
      kind: 'shop_gil',
      label: '商店购买',
      countUnit: '种商品',
      order: 25,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchShopUses('shop_gil', id, offset, limit),
    },
    {
      direction: 'use',
      kind: 'shop_exchange',
      label: 'NPC 兑换',
      countUnit: '项兑换',
      order: 28,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchShopUses('shop_exchange', id, offset, limit),
    },
    {
      direction: 'use',
      kind: 'quest',
      label: '任务交纳',
      countUnit: '个任务',
      order: 30,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchQuestRelations('use', id, offset, limit),
    },
    {
      direction: 'use',
      kind: 'leve',
      label: '理符交纳',
      countUnit: '个理符',
      order: 32,
      initialLimit: 6,
      pageSize: 6,
      fetchPage: (id, offset, limit) => fetchLeveRelations('use', id, offset, limit),
    },
    {
      direction: 'use',
      kind: 'mirage_outfit',
      label: '幻化套装打包',
      countUnit: '套',
      order: 35,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: fetchMirageOutfitUses,
    },
  ];

  const byKey = new Map<string, RelationProvider>(
    providers.map(p => [`${p.direction}:${p.kind}`, p]),
  );

  function getProvider(direction: RelationDirection, kind: string): RelationProvider | undefined {
    return byKey.get(`${direction}:${kind}`);
  }

  function loadItemRelations(itemId: number): { sources: RelationGroup[]; uses: RelationGroup[] } {
    const sources: RelationGroup[] = [];
    const uses: RelationGroup[] = [];

    let presentKeys: Set<string> | null = null;
    if (hasItemRelations) {
      presentKeys = new Set<string>();
      const summaryRows = stmts.summary.all<{ direction: string; kind: string; rows: number }>(itemId);
      for (const r of summaryRows) {
        if (Number(r.rows) > 0) presentKeys.add(`${r.direction}:${r.kind}`);
      }
    }

    const sorted = [...providers].sort((a, b) => a.order - b.order);
    for (const provider of sorted) {
      const key = `${provider.direction}:${provider.kind}`;
      if (presentKeys !== null && !presentKeys.has(key)) continue;
      const page = provider.fetchPage(itemId, 0, provider.initialLimit);
      if (!page.total) continue;
      const group: RelationGroup = {
        direction: provider.direction,
        kind: provider.kind,
        label: provider.label,
        countUnit: provider.countUnit,
        total: page.total,
        pageSize: provider.pageSize,
        entries: page.entries,
      };
      if (provider.direction === 'source' && (provider.kind === 'shop_gil' || provider.kind === 'shop_exchange') && page.entries.length === page.total) {
        const shopEntries = page.entries as ShopSourceEntry[];
        const vendorTotal = shopEntries.reduce((sum, e) => sum + e.npcs.length, 0);
        if (provider.kind === 'shop_gil' && vendorTotal > 0) {
          const distinctPrices = new Set(shopEntries.map(e =>
            e.free ? 'free' : e.costs.map(c => `${c.item?.id ?? c.currencyLabel ?? ''}:${c.qtyLabel}`).join('+'),
          )).size;
          group.pillCount = vendorTotal;
          if (page.total === 1) {
            group.countText = `${vendorTotal} 个出售点`;
          } else if (distinctPrices === 1) {
            group.countText = `${vendorTotal} 个出售点 · ${page.total} 组条件`;
          } else {
            group.countText = `${distinctPrices} 种价格 · ${vendorTotal} 个出售点`;
          }
        } else if (provider.kind === 'shop_exchange' && vendorTotal > page.total) {
          group.countText = `${page.total} 项兑换 · ${vendorTotal} 个兑换点`;
        }
      }
      if (provider.direction === 'source') sources.push(group);
      else uses.push(group);
    }

    return { sources, uses };
  }

  return {
    getProvider,
    loadItemRelations,
    fetchPage(itemId: number, direction: RelationDirection, kind: string, offset: number, limit: number): RelationPage | null {
      const provider = getProvider(direction, kind);
      return provider ? provider.fetchPage(itemId, offset, limit) : null;
    },
  };
}
