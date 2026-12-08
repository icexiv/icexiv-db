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
  | GenericRelationEntry;

export interface RelationGroup {
  direction: RelationDirection;
  kind: string;
  label: string;
  countUnit: string;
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
  sectionShort: Record<string, string>;
  lookup: <T>(kind: string, id: string | number) => T | undefined;
  toItemRef: (id: number, name: string | null, icon: number | null, category: number | null, version?: string | null) => ItemRef;
}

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
  const { db, hasItemRelations, sectionShort, lookup, toItemRef } = ctx;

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

  // Extensible provider registry: adding shops / gathering / activities / drops
  // only requires adding a provider here and writing edges to item_relations.
  const providers: RelationProvider[] = [
    {
      direction: 'source',
      kind: 'recipe',
      label: '制作',
      countUnit: '条配方',
      order: 10,
      initialLimit: 100,
      pageSize: 48,
      fetchPage: fetchSourceRecipes,
    },
    {
      direction: 'source',
      kind: 'quest',
      label: '任务奖励',
      countUnit: '个任务',
      order: 20,
      initialLimit: 24,
      pageSize: 48,
      fetchPage: (id, offset, limit) => fetchQuestRelations('source', id, offset, limit),
    },
    {
      direction: 'use',
      kind: 'recipe_book',
      label: '解锁配方',
      countUnit: '条配方',
      order: 10,
      initialLimit: 48,
      pageSize: 48,
      fetchPage: fetchBookUses,
    },
    {
      direction: 'use',
      kind: 'recipe',
      label: '合成材料',
      countUnit: '种成品',
      order: 20,
      initialLimit: 48,
      pageSize: 48,
      fetchPage: fetchRecipeMaterialUses,
    },
    {
      direction: 'use',
      kind: 'quest',
      label: '任务交纳',
      countUnit: '个任务',
      order: 30,
      initialLimit: 24,
      pageSize: 48,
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
