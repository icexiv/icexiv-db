@!(title: "recipes 表", template: "book", description: "icexiv.sqlite 的 recipes 生产配方主表结构与索引。")

# `recipes`

保存 `Recipe.csv` 中的全部生产配方主记录（不包含配方材料明细，材料明细见 [`recipe_ingredients`](recipe_ingredients.md)）。

## 表结构

```sql
CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,
  result_item_id INTEGER NOT NULL,
  craft TEXT NOT NULL,
  yield_count INTEGER NOT NULL,
  pos INTEGER NOT NULL
);

CREATE INDEX idx_recipes_result ON recipes(result_item_id, pos, id);
```

## 字段说明

| 列名 | 类型 | 约束 | 来源 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY` | `Recipe.#` | 配方原生 ID |
| `result_item_id` | `INTEGER` | `NOT NULL` | `Recipe.Item{Result}` | 成品物品 ID，关联 [`items.id`](items.md) |
| `craft` | `TEXT` | `NOT NULL` | `Recipe.CraftType` | 制作职业中文名（刻木匠、锻铁匠、炼金术士等 8 生产职业） |
| `yield_count` | `INTEGER` | `NOT NULL` | `Recipe.Amount{Result}` | 每次制作产出的成品数量 |
| `pos` | `INTEGER` | `NOT NULL` | 构建顺序 | 同一成品下的稳定排序位次（从 `0` 开始） |

## 常见查询

```sql
-- 查询某件物品的全部制作配方
SELECT id, craft, yield_count
FROM recipes
WHERE result_item_id = 1602
ORDER BY pos, id;

-- 获取全部可制作物品 ID（用于前端目录「可制作」筛选标志）
SELECT DISTINCT result_item_id FROM recipes;
```
