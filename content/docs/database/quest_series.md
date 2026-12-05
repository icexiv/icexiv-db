@!(title: "quest_series 表", template: "book", description: "icexiv.sqlite 的 quest_series 任务系列目录表结构。")

# `quest_series`

收录所有包含 **2 个及以上任务**且有明确归类（排除 `g0` / `c0`）的任务系列，对应 `/quests/series/<slug>.html` 完整系列页。

## 表结构

```sql
CREATE TABLE quest_series (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  section TEXT NOT NULL,
  total INTEGER NOT NULL,
  member_ids_json TEXT NOT NULL
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `slug` | `TEXT` | `PRIMARY KEY` | 系列唯一 URL 标识（`g<genreId>` 或 `c<categoryId>`） |
| `name` | `TEXT` | `NOT NULL` | 系列显示名称（取自对应 `JournalGenre.Name`） |
| `section` | `TEXT` | `NOT NULL` | 所属板块代码（同 [`quests.section`](quests.md)） |
| `total` | `INTEGER` | `NOT NULL` | 系列包含的任务总数（`>= 2`） |
| `member_ids_json` | `TEXT` | `NOT NULL` | 按剧情顺序排列的任务 ID JSON 数组 `[id1, id2, ...]`；SSR 渲染时按 ID 批量回查 `quests` 获取名称、等级与地点 |

## 常见查询

```sql
-- 读取某系列的有序成员 ID
SELECT name, total, member_ids_json
FROM quest_series
WHERE slug = 'g1';
```
