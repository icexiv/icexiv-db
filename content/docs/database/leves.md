#import "notist/ssg": Page;
@!Page { title: "leves 表", template: "book", description: "icexiv.sqlite 的 leves 理符任务表结构、理符奖励概率权重与制作理符交纳关系。" }

# `leves`

存放 `Leve.csv` 中全部具名理符任务（战斗、制作、采集与军队理符）的基础元数据。理符奖励（`LeveRewardItem` → `LeveRewardItemGroup`）写入 [`item_relations`](item_relations.md) 的 `source:leve:reward` 边（含数量、HQ 标记与换算后的概率权重 `prob`），制作理符交纳需求（`CraftLeve`）写入 `use:leve:turn_in` 边（含连交次数 `repeats`）。

## 表结构

```sql
CREATE TABLE leves (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  assignment_type INTEGER NOT NULL DEFAULT 0,
  type_name TEXT NOT NULL DEFAULT '',
  job_cat INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  allowance_cost INTEGER NOT NULL DEFAULT 1,
  gil_reward INTEGER NOT NULL DEFAULT 0,
  exp_reward INTEGER NOT NULL DEFAULT 0,
  repeats INTEGER NOT NULL DEFAULT 0
);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `Leve.#` | 理符任务主键 |
| `name` | `TEXT` | `Leve.Name` | 国服中文理符名称 |
| `level` | `INTEGER` | `Leve.ClassJobLevel` | 理符等级 |
| `assignment_type` | `INTEGER` | `Leve.LeveAssignmentType` | 理符类型 ID（`1` 佣兵、`2–4` 采集、`5–12` 制作、`13–15` 军队） |
| `type_name` | `TEXT` | `LeveAssignmentType.Name` | 理符细分类型名称（如 `佣兵作业`、`刻木匠`、`采矿工`） |
| `job_cat` | `INTEGER` | `Leve.ClassJobCategory` | 职业类别 ID，关联 `lookups(kind='job_categories')` |
| `place_id` | `INTEGER` | `Leve.PlaceNameStart`（兜底 `Issued`/`Town`） | 起始地点 ID，关联 `lookups(kind='places')` |
| `zone_place_id` | `INTEGER` | `Leve.PlaceNameStartZone` | 所属大区地名 ID，关联 `lookups(kind='places')` |
| `allowance_cost` | `INTEGER` | `Leve.AllowanceCost` | 消耗理符受理限额（通常为 `1`，大规模理符为 `10`） |
| `gil_reward` / `exp_reward` | `INTEGER` | `Leve.GilReward` / `ExpReward` | 基础金币与经验奖励 |
| `repeats` | `INTEGER` | `CraftLeve.Repeats` | 制作理符额外连交次数（`0` 表示单次，`2` 表示最多连交 3 次） |

## 常见查询

```sql
-- 查询某物品作为理符奖励的全部理符与概率权重
SELECT l.id, l.level, l.name, l.type_name, ir.qty, ir.hq, ir.meta_json
FROM item_relations ir
JOIN leves l ON l.id = ir.target_id
WHERE ir.item_id = 6141 AND ir.direction = 'source' AND ir.kind = 'leve'
ORDER BY l.level, l.id
LIMIT 10;
```
