@!(title: "recipe_books 表", template: "book", description: "icexiv.sqlite 的 recipe_books 秘籍解锁配方表结构。")

# `recipe_books`

记录生产秘籍物品（`ItemAction.Type = 2136`）与其所解锁配方之间的关系，用于秘籍详情页展示「解锁配方」列表及服务端分页。

## 表结构

```sql
CREATE TABLE recipe_books (
  book_item_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  recipe_id INTEGER NOT NULL,
  product_item_id INTEGER NOT NULL,
  yield_count INTEGER NOT NULL,
  PRIMARY KEY (book_item_id, pos)
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 约束 | 来源 | 说明 |
| --- | --- | --- | --- | --- |
| `book_item_id` | `INTEGER` | 联合主键 | `Item.#`（`ItemAction.Type=2136`） | 秘籍物品 ID，关联 [`items.id`](items.md) |
| `pos` | `INTEGER` | 联合主键 | `Recipe.csv` 扫描顺序 | 秘籍内解锁配方的顺序位次（从 `0` 开始） |
| `recipe_id` | `INTEGER` | `NOT NULL` | `Recipe.#` | 解锁的配方 ID，关联 [`recipes.id`](recipes.md) |
| `product_item_id` | `INTEGER` | `NOT NULL` | `Recipe.Item{Result}` | 对应成品物品 ID，关联 [`items.id`](items.md) |
| `yield_count` | `INTEGER` | `NOT NULL` | `Recipe.Amount{Result}` | 每次制作产量 |

## 常见查询

```sql
-- 分页读取某本秘籍解锁的配方列表
SELECT rb.recipe_id, rb.product_item_id, rb.yield_count, i.name, i.icon, i.category
FROM recipe_books rb
LEFT JOIN items i ON i.id = rb.product_item_id
WHERE rb.book_item_id = ?
ORDER BY rb.pos
LIMIT 48 OFFSET 0;
```
