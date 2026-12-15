#import "notist/ssg": Page;
@!Page { title: "quest_links 表", template: "book", description: "icexiv.sqlite 的 quest_links 任务前置与锁定关系边表结构。" }

# `quest_links`

存放任务之间的有向依赖与互斥关系（常规前置 `prev`、附加前置条件 `add_prev` 与互斥锁定 `lock`），替代旧版冗余的 `prev_json` / `next_json` / `lock_json` 列。通过正反向两个索引，既能查某任务的前置与互斥条件，也能直接反查它的全部后续任务。

> **EXDSchema `Quest.csv` 解析说明**：`PreviousQuest0..2` 保存常规前置任务 ID（`>= 65536`），`Unknown7` 保存 `PreviousQuest0` 的进度步骤要求（`1..7` 或 `255`，写入 `quests.prev0_seq`）。超出 3 个前置槽位或后期追加的跨系列前置（如 5 线职能总纲、水晶塔主线门槛、塔塔露大繁荣）来自 `QuestAcceptAdditionCondition.csv`，写入 `add_prev`。

## 表结构

```sql
CREATE TABLE quest_links (
  quest_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  pos INTEGER NOT NULL,
  target_quest_id INTEGER NOT NULL,
  PRIMARY KEY (quest_id, kind, pos)
) WITHOUT ROWID;

CREATE INDEX idx_quest_links_target
  ON quest_links(kind, target_quest_id, quest_id);
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `quest_id` | `INTEGER` | 联合主键 | 当前任务 ID，关联 [`quests.id`](quests.md) |
| `kind` | `TEXT` | 联合主键 | 关系类型：`prev`（`Quest.PreviousQuest` 常规前置，配合 `quests.prev_join` 决定 AND/OR）、`add_prev`（`QuestAcceptAdditionCondition` 附加前置，均为 AND）、`lock`（`Quest.QuestLock` 互斥锁定分支，XOR） |
| `pos` | `INTEGER` | 联合主键 | 原表中的顺序位次 |
| `target_quest_id` | `INTEGER` | `NOT NULL` | 指向的前置/锁定任务 ID，关联 [`quests.id`](quests.md) |

## 常见查询

```sql
-- 查某任务的前置与锁定条件
SELECT ql.kind, q.id, q.name, q.level
FROM quest_links ql
JOIN quests q ON q.id = ql.target_quest_id
WHERE ql.quest_id = 65575
ORDER BY ql.kind, ql.pos;

-- 反查某任务的全部后续任务（含常规前置与附加前置）
SELECT q.id, q.name, q.level
FROM quest_links ql
JOIN quests q ON q.id = ql.quest_id
WHERE ql.kind IN ('prev', 'add_prev') AND ql.target_quest_id = 65537
ORDER BY q.sort, q.id;
```
