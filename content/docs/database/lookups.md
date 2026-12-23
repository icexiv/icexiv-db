#import "notist/ssg": Page;
@!Page { title: "lookups 表", template: "book", description: "icexiv.sqlite 的 lookups 游戏参考字典表结构与分类清单。" }

# `lookups`

统一存放所有小体量游戏枚举与名称字典表，避免为大量只有 `id -> name` 的辅助表维护零散 DDL。

## 表结构

```sql
CREATE TABLE lookups (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  value_json TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
```

## 字段说明

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `kind` | `TEXT` | 联合主键 | 字典类别名 |
| `id` | `TEXT` | 联合主键 | 原表键值（通常为十进制整数的字符串形式） |
| `value_json` | `TEXT` | `NOT NULL` | 紧凑 JSON 载荷 |

## 字典类别（`kind`）

| `kind` | 来源 CSV | `value_json` 结构 | 说明 |
| --- | --- | --- | --- |
| `categories` | `ItemUICategory.csv` + `scripts/categories.json` | `[name, group]` | 物品 UI 分类名称与大类分组（如 `["双手剑", "武器"]`） |
| `equip_slots` | `EquipSlotCategory.csv` | `["头部", "身体", ...]` | 装备部位组合名称列表 |
| `job_categories` | `ClassJobCategory.csv` + `ClassJob.csv` | `{"label": "所有职业", "members": ["骑士", ...]}` | 职业组显示标签与成员职业列表 |
| `stains` | `Stain.csv` | `{"name": "素雪白", "color": "#...", "shade": 1}` | 染料名称、十六进制色值与色系分组 |
| `races` | `Race.csv` | `{"m": "人族", "f": "人族"}` | NPC / 角色种族名称（男女词形） |
| `tribes` | `Tribe.csv` | `{"m": "中原之民", "f": "中原之民"}` | NPC / 角色部族名称（男女词形） |
| `quest_genres` | `JournalGenre.csv` | `{"name": "...", "category": 1, "icon": 61412}` | 任务细分类型、所属章节与图标 ID |
| `quest_categories` | `JournalCategory.csv` | `{"name": "...", "section": "0"}` | 任务大类与板块编号 |
| `places` | `PlaceName.csv` | `"格里达尼亚新街"` | 地名字符串（任务与商店 NPC 共用） |
| `npcs` | `ENpcResident.csv` | `"缪恩"` | NPC 名称字符串（任务与商店 NPC 共用） |
| `eobjs` | `EObjName.csv` | `"熔炉"` | 商店交互物件名称字符串 |
| `achievements` | `Achievement.csv` | `"胜利的荣光1"` | 被商店解锁条件引用的成就名称字符串（与 [`achievements`](achievements.md) 实体表兼容共存） |
| `achievement_categories` | `AchievementCategory.csv` | `{"name": "迷宫探险", "kind": 1}` | 成就细分类名称与所属大类 ID |
| `achievement_kinds` | `AchievementKind.csv` | `"战斗"` | 成就大类名称字符串 |
| `titles` | `Title.csv` | `{"m": "永无止境", "f": "永无止境"}` | 被成就引用的称号名称（男女词形） |
| `expansions` | `ExVersion.csv` | `"重生之境"` | 资料片名称字符串 |
| `beast_tribes` | `BeastTribe.csv` | `"蜥蜴人族：灰党"` | 友好部族名称字符串（`BeastTribe.Name`） |
| `festivals` | `Festival.csv` | `"红莲节"` | 季节活动名称字符串 |
| `class_jobs` | `ClassJob.csv` | `"园艺工"` | 被任务要求或解锁引用的单个职业名称 |
| `grand_companies` | `GrandCompany.csv` | `"双蛇党"` | 被任务引用的大国防联军名称 |
| `gc_ranks` | `GCRank*MaleText.csv` | `"正牙士"` | 大国防联军军衔称号（按 `"{gc_id}:{rank_id}"` 索引） |
| `beast_ranks` | `BeastReputationRank.csv` | `"友好"` | 被任务引用的友好部族声望等级名称 |
| `mounts` | `Mount.csv` | `"魔导装甲"` | 被任务前置条件引用的坐骑名称 |
| `quest_reward_others` | `QuestRewardOther.csv` | `{"name": "风脉泉", "icon": 60033}` | 任务特殊解锁奖励名称与图标（已过滤占位词条） |
| `emotes` | `Emote.csv` | `"惊讶"` | 被任务奖励引用的情感动作名称 |
| `emote_categories` | `EmoteCategory.csv` | `"通常"` | 情感动作分类名称（`1` 通常、`2` 特别、`3` 表情） |
| `leve_assignment_types` | `LeveAssignmentType.csv` | `{"name": "炼金术士", "icon": 62508, "category": "craft"}` | 15 类理符细分职业/联军名称、类别徽章图标 ID 与玩家展示大类 |
| `towns` | `Town.csv` | `{"name": "旧萨雷安", "icon": 60887}` | 8 大主城名称与城徽图标 ID（供理符与主城筛选使用） |
| `actions` | `Action.csv` | `"采伐"` | 被任务奖励引用的技能名称 |
| `general_actions` | `GeneralAction.csv` | `"魔晶石镶嵌"` | 被任务奖励引用的共通技能名称 |
| `instances` | `ContentFinderCondition.csv` | `"巴哈姆特大迷宫 真源之章4"` | 被任务前置或解锁引用的副本名称（`ContentLinkType = 1`，按 `Content` ID 索引） |
| `quest_redo_chapters` | `QuestChapter.csv` + `QuestRedoChapterUI.csv` | `"重生之境1"` | 官方昔日重现章节名称（按章节 ID 索引） |
| `quest_scenario_tree` | `ScenarioTree.csv` | `{"type": 2, "chapter": 1, "order": 10}` | 官方主线任务树元数据（按任务 ID 索引，含三主城开场任务及 `0=C/1=L/2=G/3=U` 路线类型） |

## 常见查询

```sql
-- 读取全部染料表
SELECT id, value_json FROM lookups WHERE kind = 'stains';

-- 提取任务细分类型的图标 ID（供 db-assets 批量导出图标）
SELECT id, json_extract(value_json, '$.icon') AS icon_id
FROM lookups
WHERE kind = 'quest_genres';
```
