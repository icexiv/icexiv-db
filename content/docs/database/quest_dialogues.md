#import "notist/ssg": Page;
@!Page { title: "quest_dialogues 表", template: "book", description: "icexiv.sqlite 的 quest_dialogues 任务对话剧本独立分表结构与查询示例。" }

# `quest_dialogues`

按任务主键独立分表保存 `quest/*/*.csv` 中除 `SEQ_*`（任务日志）与 `TODO_*`（完成目标）以外的全部 NPC 对话、系统提示、气泡台词与对话选项文本。与 [`quests`](quests.md) 分表存放，使目录扫描与星图构建无需触碰大段对话文本，同时在任务详情页仍可 `O(1)` 按主键直取。

## 表结构

```sql
CREATE TABLE quest_dialogues (
  quest_id INTEGER PRIMARY KEY,
  lines_json TEXT NOT NULL
);
```

## 字段说明

| 列名 | 类型 | 来源 / 关联 | 说明 |
| --- | --- | --- | --- |
| `quest_id` | `INTEGER` | `PRIMARY KEY`，关联 [`quests.id`](quests.md) | 任务主键 ID |
| `lines_json` | `TEXT` | JSON 数组 `[[speaker, text], ...]` | 按文本表原顺序排列的对话行；`speaker` 为说话人标识（`SYSTEM`→`系统`、`POP`→`气泡`、`Q*`→`选项提示`、`A*`→`对话选项`，其余保留原角色代号），`text` 已解析 `<Sheet(...)/>` 与 `<If(...)>...<Else/>...</If>` 分支标记 |

## 常见查询

```sql
-- 按任务主键读取完整对话剧本
SELECT lines_json
FROM quest_dialogues
WHERE quest_id = 67140;
```
