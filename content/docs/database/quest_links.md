@!(title: "quest_links 表", template: "book", description: "icexiv.sqlite 的 quest_links 任务前置与锁定关系边表结构。")

# `quest_links`

存放任务之间的有向依赖关系（前置任务 `prev` 与其他锁定条件 `lock`），替代旧版冗余的 `prev_json` / `next_json` / `lock_json` 列。通过正反向两个索引，既能查某任务的前置条件，也能直接反查它的全部后续任务。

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
| `kind` | `TEXT` | 联合主键 | 关系类型：`prev`（前置任务）或 `lock`（其他前置锁定条件） |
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

-- 反查某任务的全部后续任务
SELECT q.id, q.name, q.level
FROM quest_links ql
JOIN quests q ON q.id = ql.quest_id
WHERE ql.kind = 'prev' AND ql.target_quest_id = 65537
ORDER BY q.sort, q.id;
```
