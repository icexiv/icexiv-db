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
  unlockQuest?: { id: string; name: string };
}

export interface ShopItemEntry {
  item?: ItemRef;
  currencyLabel?: string;
  qty: number;
  qtyLabel: string;
  hq?: boolean;
  collectabilityLabel?: string;
}

export interface ShopSourceEntry {
  tradeKind: string;
  kindLabel: string;
  receives: ShopItemEntry[];
  costs: ShopItemEntry[];
  free: boolean;
  requirements: { label: string; questId?: string }[];
  npcs: ShopNpcInfo[];
}

export interface ShopUseEntry {
  tradeKind: string;
  kindLabel: string;
  product?: ItemRef;
  productQtyLabel: string;
  productHq?: boolean;
  extraReceives: ShopItemEntry[];
  costs: ShopItemEntry[];
  requirements: { label: string; questId?: string }[];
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
  turn_in: '任务交纳',
  class_job_required: '职业交纳',
  script_turn_in: '任务交纳',
};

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
  const { db, hasItemRelations, hasShops = false, hasShopMapIds = false, sectionShort, lookup, toItemRef } = ctx;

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
      name: string; level: number; section: string; genre: number; repeatable: number;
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

  function batchLoadQuestNames(ids: Set<number>): Map<number, string> {
    const out = new Map<number, string>();
    if (!ids.size) return out;
    const list = [...ids];
    const placeholders = list.map(() => '?').join(',');
    const rows = db.prepare(
      `SELECT id, name FROM quests WHERE id IN (${placeholders})`,
    ).all<{ id: number; name: string }>(...list);
    for (const r of rows) {
      out.set(Number(r.id), r.name.replace(/[\ue000-\uf8ff]\s*/g, '').trim());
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
    questNames: Map<number, string>,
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
        const qName = n.unlockQuest > 0 ? questNames.get(n.unlockQuest) : undefined;
        out.push({
          actorType: n.actorType,
          actorId: n.actorId,
          name,
          place,
          coord,
          ...(n.mapId > 0 && n.mapX !== null && n.mapY !== null ? { mapId: n.mapId, mapX: n.mapX, mapY: n.mapY } : {}),
          tabName: n.tabName,
          ...(qName ? { unlockQuest: { id: String(n.unlockQuest), name: qName } } : {}),
        });
      }
    }
    out.sort((a, b) => Number(!a.place) - Number(!b.place) || Number(!a.coord) - Number(!b.coord));
    return out;
  }

  function formatShopRequirements(
    req: RawShopReq | null,
    shopUnlockQuest: number,
    questNames: Map<number, string>,
  ): { label: string; questId?: string }[] {
    const out: { label: string; questId?: string }[] = [];
    const questIds = new Set<number>();
    if (shopUnlockQuest > 0) questIds.add(shopUnlockQuest);
    for (const qid of req?.quests ?? []) {
      if (qid > 0) questIds.add(qid);
    }
    for (const qid of questIds) {
      const qname = questNames.get(qid);
      out.push({
        label: qname ? `前置任务：${qname}` : `前置任务 #${qid}`,
        ...(qname ? { questId: String(qid) } : {}),
      });
    }
    if (req?.achievement && req.achievement > 0) {
      const achName = lookup<string>('achievements', req.achievement);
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
    const questNames = batchLoadQuestNames(questIds);

    const entries: ShopSourceEntry[] = slice.map(g => {
      const npcs = resolveNpcsForShops(g.shopIds, npcsByShop, questNames);
      return {
        tradeKind: g.kind,
        kindLabel: SHOP_KIND_LABEL[g.kind] ?? g.kind,
        receives: toShopItemEntries(g.receives, itemsById),
        costs: toShopItemEntries(g.costs, itemsById),
        free: g.costs.length === 0,
        requirements: formatShopRequirements(g.req, g.shopUnlockQuest, questNames),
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
    const questNames = batchLoadQuestNames(questIds);

    const entries: ShopUseEntry[] = [];
    for (const gid of groupIds) {
      const g = byGroup.get(gid);
      if (!g) continue;
      const recvEntries = toShopItemEntries(g.receives, itemsById);
      const primaryRecv = recvEntries[0];
      const npcs = resolveNpcsForShops(g.shopIds, npcsByShop, questNames);
      entries.push({
        tradeKind: g.primary.kind,
        kindLabel: SHOP_KIND_LABEL[g.primary.kind] ?? g.primary.kind,
        ...(primaryRecv?.item ? { product: primaryRecv.item } : {}),
        productQtyLabel: primaryRecv?.qtyLabel ?? '',
        ...(primaryRecv?.hq ? { productHq: true } : {}),
        extraReceives: recvEntries.slice(1),
        costs: toShopItemEntries(g.costs, itemsById),
        requirements: formatShopRequirements(g.req, Number(g.primary.shop_unlock_quest || 0), questNames),
        npcSummary: summarizeNpcs(npcs),
        npcs: npcs.slice(0, 6),
      });
    }
    return { total, entries };
  }

  // Extensible provider registry: adding shops / gathering / activities / drops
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
      kind: 'quest',
      label: '任务奖励',
      countUnit: '个任务',
      order: 30,
      initialLimit: 10,
      pageSize: 10,
      fetchPage: (id, offset, limit) => fetchQuestRelations('source', id, offset, limit),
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
