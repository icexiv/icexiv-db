#import "notist/ssg": Page;
@!Page { title: "quest_battles 表", template: "book", description: "icexiv.sqlite 的 quest_battles 单人任务战斗表结构与上下游映射规则。" }

# `quest_battles`

记录全部国服任务中通过 `Quest.csv` 脚本槽位 `QUESTBATTLE0..N` 触发的**单人任务战斗**（Solo Duty / 任务战斗），同时覆盖新旧两套上游机制：

- **新机制（`kind = 'instance'`）**：对应 `ContentFinderCondition.csv` 中 `ContentType = 7`（任务战斗）与 `InstanceContent.csv`（`5001`–`5085`），具有独立战斗名、参与等级、等级同步与限时（`TimeLimitmin`）。
- **旧机制（`kind = 'legacy'`）**：对应 `QuestBattle.csv`（ID `1`–`200`），涵盖早期 2.0–5.0 期间主线与职业任务单人战，记录 `QuestBattleScene` 阶段序号、等级同步与限时；与 `InstanceContent` 低位 ID 段严格区分，避免碰撞。

## 表结构

```sql
CREATE TABLE quest_battles (
  quest_id INTEGER NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  battle_id INTEGER NOT NULL,
  content_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  level_req INTEGER NOT NULL DEFAULT 0,
  level_sync INTEGER NOT NULL DEFAULT 0,
  time_limit INTEGER NOT NULL DEFAULT 0,
  scene INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (quest_id, pos)
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 来源 / 约束 | 说明 |
| --- | --- | --- | --- |
| `quest_id` | `INTEGER` | 联合主键 | 所属任务 ID，关联 [`quests.id`](quests.md) |
| `pos` | `INTEGER` | 联合主键 | 同一任务内连续单人任务战斗的 0 基位次（按 `QUESTBATTLE0..N` 出现顺序） |
| `kind` | `TEXT` | `NOT NULL` | 上游机制：`instance`（`ContentType = 7` 任务战斗）或 `legacy`（`QuestBattle.csv`） |
| `battle_id` | `INTEGER` | `NOT NULL` | `kind = 'instance'` 时为 `ContentFinderCondition.#`；`kind = 'legacy'` 时为 `QuestBattle.#` |
| `content_id` | `INTEGER` | `NOT NULL` | `kind = 'instance'` 时为 `InstanceContent.#`；`kind = 'legacy'` 为 `0` |
| `name` | `TEXT` | `NOT NULL` | 独立战斗名称（`kind = 'instance'` 来自 `ContentFinderCondition.Name`；`kind = 'legacy'` 为空字符串，展示时回退为任务名） |
| `level_req` | `INTEGER` | `NOT NULL` | 参与等级要求（仅 `kind = 'instance'`） |
| `level_sync` | `INTEGER` | `NOT NULL` | 等级同步上限（`ContentFinderCondition.ClassJobLevelSync` 或 `QuestBattle.LevelSync`） |
| `time_limit` | `INTEGER` | `NOT NULL` | 战斗限时，单位为分钟（`InstanceContent.TimeLimitmin` 或 `QuestBattle.TimeLimit`） |
| `scene` | `INTEGER` | `NOT NULL` | `QuestBattle.QuestBattleScene` 场景/阶段号（`kind = 'instance'` 为 `0`） |

## 常见查询

```sql
-- 统计新旧机制收录场次与涉及任务数
SELECT kind, COUNT(*) AS battles, COUNT(DISTINCT quest_id) AS quests
FROM quest_battles
GROUP BY kind;

-- 查询某任务包含的单人任务战斗
SELECT pos, kind, battle_id, name, level_req, level_sync, time_limit, scene
FROM quest_battles
WHERE quest_id = 70057
ORDER BY pos;
```
