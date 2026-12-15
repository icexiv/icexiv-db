#import "notist/ssg": Page;
@!Page { title: "quest_series 表", template: "book", description: "icexiv.sqlite 的 quest_series 任务系列目录表结构。" }

# `quest_series`

收录所有包含 **2 个及以上任务**且有明确归类（排除 `g0` / `c0`）的任务系列，对应 `/quests/series/<slug>.html` 完整系列页。成员列表直接按 [`quests.series_slug`](quests.md) 与 `series_index` 索引读取，不冗余存储成员 ID 数组。

## 表结构

```sql
CREATE TABLE quest_series (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  section TEXT NOT NULL,
  total INTEGER NOT NULL
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `slug` | `TEXT` | `PRIMARY KEY` | 系列唯一 URL 标识（`g<genreId>` 或 `c<categoryId>`） |
| `name` | `TEXT` | `NOT NULL` | 系列显示名称（取自对应 `JournalGenre.Name`） |
| `section` | `TEXT` | `NOT NULL` | 所属板块代码（同 [`quests.section`](quests.md)） |
| `total` | `INTEGER` | `NOT NULL` | 系列包含的任务总数（`>= 2`） |

## 常见查询

```sql
-- 读取系列元数据并按剧情顺序获取成员任务
SELECT name, total FROM quest_series WHERE slug = 'g1';
SELECT id, name, level, place, sort, category
FROM quests
WHERE series_slug = 'g1'
ORDER BY series_index;
```
