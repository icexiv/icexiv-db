#import "notist/ssg": Page;
@!Page { title: "achievements 表", template: "book", description: "icexiv.sqlite 的 achievements 成就实体表结构、分类字典与物品奖励关系。" }

# `achievements`

存放 `Achievement.csv` 中全部有名成就（`# > 0` 且 `Name` 非空）的基础元数据，包括名称、描述、成就点数、分类、大类与称号引用。成就物品奖励（`Achievement.Item`）同步投影到 [`item_relations`](item_relations.md)（`direction = 'source', kind = 'achievement', role = 'reward'`）。

## 表结构

```sql
CREATE TABLE achievements (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  category_id INTEGER NOT NULL DEFAULT 0,
  kind_id INTEGER NOT NULL DEFAULT 0,
  title_id INTEGER NOT NULL DEFAULT 0
);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `Achievement.#` | 原生成就主键 ID |
| `name` | `TEXT` | `Achievement.Name` | 国服中文成就名称 |
| `description` | `TEXT` | `Achievement.Description` | 成就达成条件说明 |
| `points` | `INTEGER` | `Achievement.Points` | 成就点数 |
| `category_id` | `INTEGER` | `Achievement.AchievementCategory` | 成就细分类 ID，关联 `lookups(kind='achievement_categories')` |
| `kind_id` | `INTEGER` | `AchievementCategory.AchievementKind` | 成就大类 ID，关联 `lookups(kind='achievement_kinds')` |
| `title_id` | `INTEGER` | `Achievement.Title` | 奖励称号 ID（`0` 表示无），关联 `lookups(kind='titles')` |

## 常见查询

```sql
-- 查询某件物品对应的奖励成就详情
SELECT a.id, a.name, a.description, a.points, a.category_id, a.title_id
FROM item_relations ir
JOIN achievements a ON a.id = ir.target_id
WHERE ir.item_id = 7848 AND ir.direction = 'source' AND ir.kind = 'achievement';

-- 统计各成就大类下的成就数量
SELECT kind_id, COUNT(*) AS cnt
FROM achievements
GROUP BY kind_id
ORDER BY kind_id;
```
