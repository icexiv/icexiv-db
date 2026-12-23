#import "notist/ssg": Page;
@!Page { title: "quests 表", template: "book", description: "icexiv.sqlite 的 quests 国服任务主表结构、非物品奖励与剧情排序索引。" }

# `quests`

保存 `Quest.csv` 与 `quest/*.csv` 流程文本合并后的全部国服任务记录。任务之间的前置/锁定关系保存在 [`quest_links`](quest_links.md)，内置单人任务战斗保存在 [`quest_battles`](quest_battles.md)，所有物品奖励与任务交纳物品统一保存在 [`item_relations`](item_relations.md)。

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
  redo_chapter INTEGER NOT NULL DEFAULT 0,
  prev_join INTEGER NOT NULL DEFAULT 0,
  series_slug TEXT NOT NULL,
  series_index INTEGER NOT NULL DEFAULT 0,
  series_total INTEGER NOT NULL DEFAULT 1,
  rewards_json TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  todos_json TEXT NOT NULL DEFAULT '[]',
  requirements_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX idx_quests_series ON quests(series_slug, series_index);
```

## 字段说明

| 列名 | 类型 | 来源 / 关联 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `Quest.#` | 任务主键 ID |
| `story_rank` | `INTEGER` | 唯一索引 | 按 `section -> categoryName -> sort -> id` 预排的 0 基序号，用于目录分页 `WHERE story_rank >= ? AND story_rank < ?` |
| `name` | `TEXT` | `Quest.Name` | 国服中文任务名（已剥离 FFXIV 私有区 PUA 前缀如 `U+E0BE` 等级调整 / `U+E0BF` 及紧随空白） |
| `level` / `level2` | `INTEGER` | `Quest.ClassJobLevel0..1` | 接取等级与第二职业等级要求 |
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
| `redo_chapter` | `INTEGER` | `lookups(kind='quest_redo_chapters')` | 所属官方昔日重现章节 ID（`QuestChapter.csv` + `QuestRedoChapterUI.csv`） |
| `prev_join` | `INTEGER` | `Quest.PreviousQuestJoin` | 多前置任务逻辑（`2` 表示任一满足 `or`，否则需全部满足 `and`） |
| `series_slug` | `TEXT` | 关联 [`quest_series.slug`](quest_series.md) | 所属系列标识（如 `g1`、`c0`） |
| `series_index` / `series_total` | `INTEGER` | 派生 | 在所属系列中的 0 基位次与总任务数 |
| `rewards_json` | `TEXT` | JSON 对象 | 非物品/解锁奖励：`gil`、`exp`（原始系数）、`expValue` / `expMaxValue`（结合 `ParamGrow.csv` 按 `floor(ExpFactor * ScaledQuestXP * QuestExpModifier / 100)` 换算的真实经验值及动态等级同步上限）、`emote`、`action`、`other`（`QuestRewardOther` ID，已过滤占位项），以及按需写入的 `generalActions`、`instanceUnlock`、`dutyUnlocks`（`ContentFinderCondition.UnlockCriteria` 反向归集）、`mountSpeedZones`（`MountSpeed.csv` + `TerritoryType.csv` 坐骑提速地区）、`shopUnlocks`（`GilShop.Quest` 解锁商店）、`classJobUnlock`、`reputation`、`currency`/`currencyCount`、`tomestone`/`tomestoneCount`（由 `TomestonesItem.csv` 映射到物品 ID）；装备/道具/碎晶奖励与交纳见 [`item_relations`](item_relations.md) |
| `steps_json` | `TEXT` | JSON 数组 `[str, ...]` | `quest/*/*.csv` 中的 `SEQ_00..23` 任务摘要（索引 `0`）与分步流程日志（索引 `1..`）；已解析 `<Sheet(Item/ItemHQ/ItemMP/EventItem/EObj/BNpcName,...)/>` 与 `<If(...)>` 引用，并过滤 `"无"` / `"空"` / `"空栏"` 等占位项 |
| `todos_json` | `TEXT` | JSON 数组 `[{"text": str, "qty": int, "loc"?: [placeId, x, y, mapId]}, ...]` | `quest/*/*.csv` 中的 `TODO_00..23` 完成目标清单（同样已解析文本引用并过滤占位项），按索引配对 `Quest.csv` 的 `TodoParams0..23ToDoQty` 数量与 `TodoParams0..23ToDoLocation0` 地图坐标（`mapId` 关联 [`maps.id`](maps.md)） |
| `requirements_json` | `TEXT` | JSON 对象 | 结构化接取条件与坐标（仅写入非默认值）：`jobCategory`（`ClassJobCategory0 > 1`）、`jobRequired`、`levelMax`、`grandCompany`、`grandCompanyRank`、`beastRank`、`instances`（前置副本 ID 列表）、`repeatInterval`（`1` 每日/`2` 每周）、`bell`（`[start, end]` 艾欧泽亚时间）、`satisfactionNpc` / `satisfactionLevel`（老主顾 NPC 与信赖等级）、`mountRequired`（前置坐骑 ID）、`houseRequired`（需拥有房屋）、`deliveryQuest`（莫古力邮差前置任务 ID）、`issuerCoord`（`[placeId, x, y, mapId]`，由 `IssuerLocation` 经 `Level.csv` 与 `Map.csv` 换算） |

## 常见查询

```sql
-- 任务目录第 2 页（按剧情顺序）
SELECT id, name, category, level, place
FROM quests
WHERE story_rank >= 100 AND story_rank < 200
ORDER BY story_rank;

-- 查同系列任务（构建任务关系图窗口与系列页）
SELECT id, name, level, place, sort, category
FROM quests
WHERE series_slug = 'g1'
ORDER BY series_index;
```
