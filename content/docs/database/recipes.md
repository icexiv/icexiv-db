#import "notist/ssg": Page;
@!Page { title: "recipes 表", template: "book", description: "icexiv.sqlite 的 recipes 生产配方主表结构与索引。" }

# `recipes`

保存 `Recipe.csv` 中的全部生产配方主记录；配方产物、材料明细与秘籍解锁关系统一保存在 [`item_relations`](item_relations.md) 边表中。

## 表结构

```sql
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,
  result_item_id INTEGER NOT NULL,
  craft TEXT NOT NULL,
  yield_count INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  stars INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_recipes_result ON recipes(result_item_id, id);
```

## 字段说明

| 列名 | 类型 | 约束 | 来源 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY` | `Recipe.#` | 配方原生 ID |
| `result_item_id` | `INTEGER` | `NOT NULL` | `Recipe.ItemResult` | 成品物品 ID，关联 [`items.id`](items.md) |
| `craft` | `TEXT` | `NOT NULL` | `Recipe.CraftType` | 制作职业中文名（刻木匠、锻铁匠、炼金术士等 8 生产职业） |
| `yield_count` | `INTEGER` | `NOT NULL` | `Recipe.AmountResult` | 每次制作产出的成品数量 |
| `level` | `INTEGER` | `NOT NULL` | `RecipeLevelTable.ClassJobLevel` | 配方等级（通过 `Recipe.RecipeLevelTable` 关联） |
| `stars` | `INTEGER` | `NOT NULL` | `RecipeLevelTable.Stars` | 配方星级（0～4 星） |

## 常见查询

```sql
-- 查询某件物品的全部制作配方（按 item_relations 顺序）
SELECT r.id, r.craft, r.yield_count
FROM item_relations ir
JOIN recipes r ON r.id = ir.target_id
WHERE ir.item_id = 1602 AND ir.direction = 'source' AND ir.kind = 'recipe'
ORDER BY ir.pos, r.id;

-- 获取全部可制作物品 ID（用于前端目录「可制作」筛选标志）
SELECT DISTINCT result_item_id FROM recipes;
```
