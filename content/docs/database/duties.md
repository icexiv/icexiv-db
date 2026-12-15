#import "notist/ssg": Page;
@!Page { title: "duties 表", template: "book", description: "icexiv.sqlite 的 duties 副本主表结构与字段说明。" }

# `duties`

保存 `ContentFinderCondition.csv`、`ContentType.csv`、`TerritoryType.csv` 与 `InstanceContent.csv` 合并后的核心 PVE 副本（迷宫挑战、讨伐歼灭战、大型任务、深层迷宫、绝境战、特殊迷宫探索）及所有与任务存在关联的副本记录。任务与副本之间的解锁/通关关系保存在 [`quest_duties`](quest_duties.md)。

## 表结构

```sql
CREATE TABLE duties (
  id INTEGER PRIMARY KEY,
  content_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  content_type INTEGER NOT NULL DEFAULT 0,
  type_name TEXT NOT NULL DEFAULT '',
  expansion INTEGER NOT NULL DEFAULT 0,
  level_req INTEGER NOT NULL DEFAULT 0,
  level_sync INTEGER NOT NULL DEFAULT 0,
  ilvl_req INTEGER NOT NULL DEFAULT 0,
  ilvl_sync INTEGER NOT NULL DEFAULT 0,
  image INTEGER NOT NULL DEFAULT 0,
  req_duty_id INTEGER NOT NULL DEFAULT 0
);
```

## 字段说明

| 列名 | 类型 | 来源 / 关联 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `ContentFinderCondition.#` | 副本主键 ID |
| `content_id` | `INTEGER` | `ContentFinderCondition.Content`（`ContentLinkType = 1`） | 对应的 `InstanceContent` ID，非实例内容为 `0` |
| `name` | `TEXT` | `ContentFinderCondition.Name` | 国服中文副本名 |
| `content_type` / `type_name` | `INTEGER` / `TEXT` | `ContentType.csv` | 副本类型 ID 与名称（如 `2` 迷宫挑战、`4` 讨伐歼灭战、`5` 大型任务、`21` 深层迷宫） |
| `expansion` | `INTEGER` | `TerritoryType.ExVersion` | 所属资料片 ID |
| `level_req` / `level_sync` | `INTEGER` | `ClassJobLevelRequired` / `ClassJobLevelSync` | 参与等级与等级同步上限 |
| `ilvl_req` / `ilvl_sync` | `INTEGER` | `ItemLevelRequired` / `ItemLevelSync` | 装等要求与装等同步上限 |
| `image` | `INTEGER` | `ContentFinderCondition.Image` | 副本封面横幅图标 ID |
| `req_duty_id` | `INTEGER` | `InstanceContent.ReqInstance` | 前置副本 ID（如零式 2～4 层指向对应第 1 层 `duties.id`），无前置为 `0` |

## 常见查询

```sql
-- 按副本类型统计收录数量
SELECT type_name, COUNT(*) AS cnt
FROM duties
GROUP BY type_name
ORDER BY cnt DESC;
```
