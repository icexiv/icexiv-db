@!(title: "item_relations 表", template: "book", description: "icexiv.sqlite 的 item_relations 统一物品关系边表结构、正反向索引与常见查询。")

# `item_relations`

统一物品关系边表，集中记录所有「物品 ↔ 规则实体」的双向获取（`source`）与用途（`use`）关系。配方产物、合成材料、秘籍解锁、任务奖励与任务交纳均收归本表；后续扩展 NPC 商店、采集点、活动奖励与副本掉落时只需新增对应实体表并写入本表边记录。

## 表结构

```sql
CREATE TABLE item_relations (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL,
  direction TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 0,
  hq INTEGER NOT NULL DEFAULT 0,
  group_id INTEGER,
  pos INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT
);

CREATE INDEX idx_item_rel_forward
  ON item_relations(item_id, direction, kind, group_id, pos, target_id);
CREATE INDEX idx_item_rel_reverse
  ON item_relations(kind, target_id, direction, pos);
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY` | 边记录自增主键 |
| `item_id` | `INTEGER` | `NOT NULL` | 严格指向 [`items.id`](items.md)（非物品奖励/消耗留在实体表自身） |
| `direction` | `TEXT` | `NOT NULL` | 关系方向：`source`（获取方式）或 `use`（用途） |
| `kind` | `TEXT` | `NOT NULL` | 实体类型：`recipe`、`recipe_book`、`quest`（后续可扩展 `shop_trade`、`gathering`、`drop` 等） |
| `target_id` | `INTEGER` | `NOT NULL` | 指向对应实体表主键（如 [`recipes.id`](recipes.md)、[`quests.id`](quests.md)） |
| `role` | `TEXT` | `NOT NULL` | 细分角色：`product` / `material` / `unlock` / `fixed` / `optional` / `class_job` / `beast_rank` / `catalyst`（`Item{Catalyst}` 碎晶/水晶奖励）/ `turn_in`（`QuestClassJobSupply` 交纳）/ `class_job_required`（`QuestClassJobReward` 职业兑换交纳）/ `script_turn_in`（`Quest.csv` 脚本 `RITEM*` 交纳物品，数量未结构化时 `qty=0`） |
| `qty` | `INTEGER` | `NOT NULL` | 涉及数量（声望分档奖励存最小正数档位，完整档位见 `meta_json`） |
| `hq` | `INTEGER` | `NOT NULL` | 是否要求或产出 HQ（`0`/`1`） |
| `group_id` | `INTEGER` | 可空 | 可选归组键（如 `use:recipe` 与 `use:recipe_book` 存成品 `item_id`，用于按成品分页） |
| `pos` | `INTEGER` | `NOT NULL` | 实体内或同方向下的稳定顺序 |
| `meta_json` | `TEXT` | 可空 | 边独有的结构化上下文（职业类别 `classJobCategory`、交纳 NPC `npc`、声望分档 `quantities` 等） |

## 常见查询

```sql
-- 1. 统计某件物品全部来源与用途分组
SELECT direction, kind, COUNT(*) AS rows, COUNT(DISTINCT group_id) AS groups
FROM item_relations
WHERE item_id = 5106
GROUP BY direction, kind;

-- 2. 按成品分组分页查询材料用途（例如火之碎晶 item 10）
SELECT DISTINCT group_id
FROM item_relations
WHERE item_id = 10 AND direction = 'use' AND kind = 'recipe'
ORDER BY group_id
LIMIT 48 OFFSET 0;

-- 3. 反向查询某任务全部物品奖励与交纳物品
SELECT direction, role, item_id, qty, hq, meta_json
FROM item_relations
WHERE kind = 'quest' AND target_id = 67749
ORDER BY direction, pos;
```
