#import "notist/ssg": Page;
@!Page { title: "quest_duties 表", template: "book", description: "icexiv.sqlite 的 quest_duties 任务与副本双向关系边表结构。" }

# `quest_duties`

记录任务（[`quests`](quests.md)）与副本（[`duties`](duties.md)）之间的全部有向关系，整合自四处上游来源：`Quest.csv` 脚本槽位 `INSTANCEDUNGEON0..9` / `CONTENT_START`、`Quest.InstanceContentUnlock`、`ContentFinderCondition.UnlockCriteria`（含第 2 组条件列 col 16/17，如幻巧战与初学者学堂）与 `Quest.InstanceContent0..2` / `COMPLETED_CONTENTS_01`。

## 表结构

```sql
CREATE TABLE quest_duties (
  quest_id INTEGER NOT NULL,
  duty_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (quest_id, duty_id, role)
) WITHOUT ROWID;

CREATE INDEX idx_quest_duties_duty ON quest_duties(duty_id, role, quest_id);
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `quest_id` | `INTEGER` | 联合主键 | 任务 ID，关联 [`quests.id`](quests.md) |
| `duty_id` | `INTEGER` | 联合主键 | 副本 ID，关联 [`duties.id`](duties.md) |
| `role` | `TEXT` | 联合主键 | 关系语义：`unlock_and_clear`（接取任务开启副本，通关该副本以推进/完成任务）、`unlock`（完成任务纯解锁副本入口）、`require_clear`（接取任务前须先通关该副本） |
| `pos` | `INTEGER` | `NOT NULL` | 同一任务内关联副本的顺序位次 |

## 常见查询

```sql
-- 查询某副本由哪些任务解锁、通关可推进哪些任务
SELECT qd.role, q.id, q.name, q.level
FROM quest_duties qd
JOIN quests q ON q.id = qd.quest_id
WHERE qd.duty_id = 4
ORDER BY qd.role, q.id;
```
