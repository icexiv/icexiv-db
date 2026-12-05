@!(title: "quests 表", template: "book", description: "icexiv.sqlite 的 quests 国服任务主表结构、关系字段与剧情排序索引。")

# `quests`

保存 `Quest.csv` 与 `quest/*.csv` 流程文本合并后的全部国服任务记录。只保留规范化事实与关系 ID；任务关系图 SVG 坐标由站点 SSR 在请求时按窗口动态计算。

## 表结构

```sql
CREATE TABLE quests (
  id INTEGER PRIMARY KEY,
  story_rank INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  level2 INTEGER NOT NULL DEFAULT 0,
  expansion INTEGER NOT NULL DEFAULT 0,
  section TEXT NOT NULL,
  category INTEGER NOT NULL DEFAULT 0,
  genre INTEGER NOT NULL DEFAULT 0,
  place INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  event_icon INTEGER NOT NULL DEFAULT 0,
  icon INTEGER NOT NULL DEFAULT 0,
  repeatable INTEGER NOT NULL DEFAULT 0,
  issuer INTEGER NOT NULL DEFAULT 0,
  target INTEGER NOT NULL DEFAULT 0,
  beast INTEGER NOT NULL DEFAULT 0,
  festival INTEGER NOT NULL DEFAULT 0,
  prev_join INTEGER NOT NULL DEFAULT 0,
  series_slug TEXT NOT NULL,
  series_index INTEGER NOT NULL DEFAULT 0,
  series_total INTEGER NOT NULL DEFAULT 1,
  prev_json TEXT NOT NULL,
  next_json TEXT NOT NULL,
  lock_json TEXT NOT NULL,
  rewards_json TEXT NOT NULL,
  steps_json TEXT NOT NULL
);

CREATE INDEX idx_quests_series ON quests(series_slug, series_index);
```

## 字段说明

| 列名 | 类型 | 来源 / 关联 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `Quest.#` | 任务主键 ID |
| `story_rank` | `INTEGER` | 唯一索引 | 按 `section -> categoryName -> sort -> id` 预排的 0 基序号，用于目录分页 `WHERE story_rank >= ? AND story_rank < ?` |
| `name` | `TEXT` | `Quest.Name` | 国服中文任务名 |
| `level` / `level2` | `INTEGER` | `Quest.ClassJobLevel[0..1]` | 接取等级与第二职业等级要求 |
| `expansion` | `INTEGER` | `lookups(kind='expansions')` | 所属资料片 ID |
| `section` | `TEXT` | 由 `JournalCategory.section` 归类 | 板块代码：`main` / `chronicle` / `side` / `job` / `beast` / `season` / `other` / `unknown` |
| `category` | `INTEGER` | `lookups(kind='quest_categories')` | 任务大类 ID |
| `genre` | `INTEGER` | `lookups(kind='quest_genres')` | 任务细分类型 ID |
| `place` | `INTEGER` | `lookups(kind='places')` | 地点 ID |
| `sort` | `INTEGER` | `Quest.SortKey` | 章节内排序键 |
| `event_icon` / `icon` | `INTEGER` | `Quest.EventIconType` / `Quest.Icon` | 图标 ID（`db-assets` 据 `icon` 提取任务图标） |
| `repeatable` | `INTEGER` | `Quest.IsRepeatable` | 是否可重复（`0`/`1`） |
| `issuer` / `target` | `INTEGER` | `lookups(kind='npcs')` | 起始 NPC 与目标 NPC ID |
| `beast` / `festival` | `INTEGER` | `lookups(kind='beast_tribes' / 'festivals')` | 关联友好部族与季节活动 ID |
| `prev_join` | `INTEGER` | `Quest.PreviousQuestJoin` | 多前置任务逻辑（`2` 表示任一满足 `or`，否则需全部满足 `and`） |
| `series_slug` | `TEXT` | 关联 [`quest_series.slug`](quest_series.md) | 所属系列标识（如 `g1`、`c0`） |
| `series_index` / `series_total` | `INTEGER` | 派生 | 在所属系列中的 0 基位次与总任务数 |
| `prev_json` / `next_json` | `TEXT` | JSON 数组 `[id, ...]` | 前置任务 ID 列表与反向计算的后续任务 ID 列表 |
| `lock_json` | `TEXT` | JSON 数组 `[id, ...]` | 其他锁定前置任务 ID 列表 |
| `rewards_json` | `TEXT` | JSON 对象 | 奖励结构：`{"gil":753,"exp":...,"items":[[itemId,count],...],"optional":[...],"emote":0,"action":0,"other":0}` |
| `steps_json` | `TEXT` | JSON 数组 `[str, ...]` | 任务摘要（索引 `0`）与分步流程日志（索引 `1..`） |

## 常见查询

```sql
-- 任务目录第 2 页（按剧情顺序）
SELECT id, name, category, level, place
FROM quests
WHERE story_rank >= 100 AND story_rank < 200
ORDER BY story_rank;

-- 查同系列任务（构建任务关系图窗口）
SELECT id, name, level
FROM quests
WHERE series_slug = 'g1'
ORDER BY series_index;
```
