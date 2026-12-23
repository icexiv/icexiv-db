#import "notist/ssg": Page;
@!Page { title: "item_relations 表", template: "book", description: "icexiv.sqlite 的 item_relations 统一物品关系边表结构、正反向索引与常见查询。" }

# `item_relations`

统一物品关系边表，集中记录所有「物品 ↔ 规则实体」的双向获取（`source`）与用途（`use`）关系。配方产物、合成材料、秘籍解锁、部队合建、大地使者采集、钓鱼/刺鱼/海钓、雇员筹集委托、理符奖励与交纳、商店购买、NPC 兑换、任务奖励/货币/神典石与任务交纳、成就奖励、九宫幻卡获取途径以及幻化柜套装打包均收归本表。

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
| `kind` | `TEXT` | `NOT NULL` | 实体类型：`recipe`、`recipe_book`、`company_craft`（部队合建）、`gathering`（采矿/园艺采集）、`fishing`（钓鱼/刺鱼/海钓）、`retainer`（雇员筹集）、`leve`（理符奖励与制作交纳）、`quest`、`shop_gil`（金币商店购买）、`shop_exchange`（特殊商店/军票/部队战绩/回收置换/收藏品/魂武水晶砂/云冠检验/宝藏鉴定）、`achievement`（成就物品奖励）、`triple_triad`（九宫幻卡获取途径）、`mirage_outfit`（幻化柜套装打包） |
| `target_id` | `INTEGER` | `NOT NULL` | 指向对应实体表主键（如 [`recipes.id`](recipes.md)、[`company_crafts.id`](company_crafts.md)、[`gathering_points.id`](gathering_points.md)、[`fishing_spots.id`](fishing_spots.md)、[`retainer_tasks.id`](retainer_tasks.md)、[`leves.id`](leves.md)、[`quests.id`](quests.md)、[`shop_trades.id`](shops.md)、[`achievements.id`](achievements.md)、[`npcs.id`](npcs.md)、[`duties.id`](duties.md)、[`items.id`](items.md)）；无绑定点位的孤儿采集/钓鱼物填 `0`；`triple_triad` 的 `fate` / `tournament` 存原表 `Fate.#` / `TripleTriadCompetition.#` |
| `role` | `TEXT` | `NOT NULL` | 细分角色：配方侧 `product` / `material` / `unlock`；部队合建侧 `product` / `material` / `draft`；采集侧 `mining` / `quarrying` / `logging` / `harvesting` / `orphan`；钓鱼侧 `spot` / `spear` / `ocean`；雇员侧 `venture`；理符侧 `reward` / `turn_in`；任务侧 `fixed` / `optional` / `class_job` / `beast_rank` / `catalyst` / `currency` / `tomestone` / `turn_in` / `class_job_required` / `script_turn_in`；商店侧 `buy`（金币购买获取）/ `currency`（金币消费用途）/ `special` / `gc_scrip` / `fcc` / `disposal` / `collectables` / `anima_sand` / `hwd_inspect` / `lottery`；成就侧 `reward`；九宫幻卡侧 `duty` / `npc_duel` / `npc_buy` / `card_pack` / `treasure` / `achievement` / `fate` / `tournament` / `default` / `other`；幻化套装侧 `pack`（套装来源部件）/ `pack_material`（部件用于打包套装） |
| `qty` | `INTEGER` | `NOT NULL` | 涉及数量（声望分档奖励与收藏品分档奖励存最小正数档位，雇员筹集存最高档产出，部队合建材料存该成品总需数量，`use:leve` 按 `(leve_id, item_id)` 聚合累加同物品多槽位数量） |
| `hq` | `INTEGER` | `NOT NULL` | 是否要求或产出 HQ（`0`/`1`） |
| `group_id` | `INTEGER` | 可空 | 可选归组键（`use:recipe`、`use:recipe_book`、`use:company_craft`、`use:shop_gil` 与 `use:shop_exchange` 存主产物 `item_id`，用于按产物分页；无确定产物的 `lottery` 存 `-trade_id`；`gathering` 与 `fishing` 存 `map_id` 便于按地图聚合；`mirage_outfit` 双向存套装 `item_id`） |
| `pos` | `INTEGER` | `NOT NULL` | 实体内或同方向下的稳定顺序 |
| `meta_json` | `TEXT` | 可空 | 边独有的结构化上下文（采集边 `itemLevel` / `stars` / `hidden` / `quest` / `perception`；钓鱼边 `itemLevel` / `stars` / `folklore` / `timeRestr` / `weatherRestr` / `specCond` / `oceanStars` / `hidden`；理符边 `prob` 概率权重或 `repeats` 连交次数；任务职业类别 `classJobCategory`、交纳 NPC `npc`、声望分档 `quantities`；九宫幻卡 FATE 的 `fateName` / `dutyId` / `placeId`、大赛 `competition`、初始赠送 `note` 等） |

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
