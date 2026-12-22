#import "notist/ssg": Page;
@!Page { title: "emotes 表", template: "book", description: "icexiv.sqlite 的 emotes 与 emote_sources 情感动作事实表结构、标志位与原生获取途径定义。" }

# `emotes` / `emote_sources`

存放国服 `Emote.csv` 中全部有效玩家情感动作（过滤条件：`Order > 0 AND TextCommand > 0 AND EmoteCategory IN (1, 2, 3)`）的分类、斜杠指令、清洗后的说明与聊天演出文本、时间轴、伴随变体，以及纯游戏原生 EXD 解析得到的获取途径边表 `emote_sources`。

## 表结构

```sql
CREATE TABLE emotes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  icon INTEGER NOT NULL,
  patch INTEGER NOT NULL DEFAULT 1,
  emote_mode INTEGER NOT NULL DEFAULT 0,
  unlock_link INTEGER NOT NULL DEFAULT 0,
  flags INTEGER NOT NULL DEFAULT 0,
  text_command_id INTEGER NOT NULL DEFAULT 0,
  cmd_zh TEXT NOT NULL DEFAULT '',
  cmd_zh_short TEXT NOT NULL DEFAULT '',
  cmd_en TEXT NOT NULL DEFAULT '',
  cmd_en_short TEXT NOT NULL DEFAULT '',
  cmd_desc TEXT NOT NULL DEFAULT '',
  log_targeted TEXT NOT NULL DEFAULT '',
  log_untargeted TEXT NOT NULL DEFAULT '',
  timelines_json TEXT NOT NULL DEFAULT '[]',
  variants_json TEXT
);
CREATE INDEX idx_emotes_order ON emotes(category, sort_order, id);
CREATE INDEX idx_emotes_unlock ON emotes(unlock_link) WHERE unlock_link > 0;

CREATE TABLE emote_sources (
  emote_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  target_id INTEGER NOT NULL DEFAULT 0,
  pos INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT,
  PRIMARY KEY (emote_id, kind, target_id)
) WITHOUT ROWID;
CREATE INDEX idx_emote_sources_target ON emote_sources(kind, target_id, emote_id);
```

## 字段说明

### `emotes`

| 列名 | 类型 | 可空 | 来源 | 说明 |
| --- | --- | :---: | --- | --- |
| `id` | `INTEGER` | 否 | `Emote.#` | 原生情感动作主键 ID |
| `name` | `TEXT` | 否 | `Emote.Name` | 国服中文情感动作名称 |
| `category` | `INTEGER` | 否 | `Emote.EmoteCategory` | 分类 ID（`1` 通常、`2` 特别、`3` 表情），关联 `lookups(kind='emote_categories')` |
| `sort_order` | `INTEGER` | 否 | `Emote.Order` | 游戏内情感动作菜单排序值 |
| `icon` | `INTEGER` | 否 | `Emote.Icon` | 动作图标 ID（`246xxx`，供 `db-assets` 导出 WebP） |
| `patch` | `INTEGER` | 否 | `Emote.Patch` | 原生版本整数（`1` 表示 5.5 以前基准值，其余如 `550`/`640`/`755`） |
| `emote_mode` | `INTEGER` | 否 | `Emote.EmoteMode` | 持续/循环姿态配置 ID（`> 0` 指向 `EmoteMode.#`） |
| `unlock_link` | `INTEGER` | 否 | `Emote.UnlockLink` | 解锁键值（`0` 为初始自带，`> 0` 用于匹配 `ItemAction(2633)` 或任务/变体） |
| `flags` | `INTEGER` | 否 | 派生位掩码 | `1` 坐椅可用、`2` 席地可用、`4` 骑乘可用、`8` 坐姿动作、`16` 亮出武器、`32` 收回武器、`64` 循环/持续姿态、`128` 水面可用、`256` 潜水可用、`512` 纯表情 |
| `text_command_id` | `INTEGER` | 否 | `Emote.TextCommand` | 关联 `TextCommand.#` |
| `cmd_zh` / `cmd_zh_short` | `TEXT` | 否 | `TextCommand.Alias` / `ShortAlias` | 中文主斜杠指令与中文简写（若简写与主指令相同则置空） |
| `cmd_en` / `cmd_en_short` | `TEXT` | 否 | `TextCommand.Command` / `ShortCommand` | 英文主斜杠指令与英文简写（若简写与主指令相同则置空） |
| `cmd_desc` | `TEXT` | 否 | `TextCommand.Description` | 清洗 `<UIForeground>` / `<UIGlow>` 标签后的命令帮助说明 |
| `log_targeted` | `TEXT` | 否 | `LogMessage`（`LogMessageTargeted`） | 选中目标时的聊天演出文本（占位符规范化为 `〈玩家〉` / `〈目标〉`） |
| `log_untargeted` | `TEXT` | 否 | `LogMessage`（`LogMessageUntargeted`） | 无目标时的聊天演出文本 |
| `timelines_json` | `TEXT` | 否 | `Emote.ActionTimeline0..6` + `ActionTimeline` | `[[timelineId, key, slot], ...]` 数组 |
| `variants_json` | `TEXT` | 是 | 同 `UnlockLink` 且 `Order = 0` 的 `Emote` 行 | 伴随条件变体（如投雪球、无目标版）：`[{"emote": id, "name": "...", "timelines": [...]}]` |

### `emote_sources`

支持单个情感动作对应多条获取途径（例如季节活动任务奖励 + 往期复刻演技教材），并通过 `idx_emote_sources_target` 支持物品页（演技教材）与任务页的反向查询。

| `kind` | `target_id` 含义 | 上游来源 | `meta_json` 结构 |
| --- | --- | --- | --- |
| `default` | `0` | `Emote.UnlockLink = 0` | `NULL`（初始自带或版本自动习得） |
| `item` | `Item.#`（演技教材） | `ItemAction.Action = 2633` 且 `Data0 = UnlockLink` | `NULL`（具体商店/NPC/任务来源经 `item_relations` 穿透查询） |
| `quest` | `Quest.#` | `Quest.EmoteReward` 或 `BannerCondition`（`UnlockType1=5, UnlockType2=2`） | 来自 `BannerCondition` 时写入 `{"via":"banner_condition","prereqQuest"?:id,"hintText"?:str}` |
| `achievement` | `Achievement.#` | `BannerCondition`（`UnlockType1=5, UnlockType2=11`）+ `Achievement.csv` | `{"name":"...","description":"...","prereqQuest"?:id,"hintText"?:str}`（运行时优先联合 [`achievements`](achievements.md) 表补全成就点数、分类与称号） |
| `banner_hint` | `BannerCondition.UnlockType2` | `BannerCondition`（`UnlockType1=5`）+ `BannerObtainHintType.csv` + `ContentFinderCondition.csv` | `{"label":"...","dutyId"?:id,"dutyName"?:str,"prereqQuest"?:id,"hintText"?:str}` |

## 3D 动作预览清单（VFS）

`icexiv.sqlite` 仅保存情感动作的规范化时间轴（`timelines_json`）与伴随变体（`variants_json`），不混入渲染管线产物；具体的 3D 动作程序清单由 `scripts/export_action_assets.py` 结合 `icexiv-action`、`paploadtable.plt` 与 `faceSkeletonTemplate.est` 导出，并经 `db-assets import-actions` 写入本地资产 VFS 的 `_emotes/<emoteId>.json`：

- 覆盖全部 **293** 条带时间轴的有效玩家情感动作与 **6** 条伴随条件变体（仅 `#60 头部装备操作` 与 `#90 改变姿势` 无独立时间轴，前端不展示 3D 预览卡片）；
- 全部 **147** 本演技教材物品页统一按解锁的 `emoteId` 加载 `_emotes/<emoteId>.json`（1:N 教材支持下拉切换全部对应动作）；
- 29 个纯面部表情（`category = 3`）携带 `recommendedPreset: "head"` 并在预览器自动切换头部特写视角；9 个武器姿态动作（`#110`、`#121`、`#122`、`#138`、`#237`、`#238`、`#318`–`#320`）携带默认 `bt_swd_sld` 代表武器配置，在 3D 预览场景中挂载对应武器模型。

## 常见查询

```sql
-- 查询某情感动作的全部原生获取途径（例：#158 深呼吸）
SELECT kind, target_id, meta_json
FROM emote_sources
WHERE emote_id = 158
ORDER BY pos;

-- 反查某本演技教材解锁的全部情感动作（例：#30111 演技教材·看书）
SELECT e.id, e.name, e.cmd_zh, e.cmd_en
FROM emote_sources es
JOIN emotes e ON e.id = es.emote_id
WHERE es.kind = 'item' AND es.target_id = 30111
ORDER BY e.category, e.sort_order, e.id;
```
