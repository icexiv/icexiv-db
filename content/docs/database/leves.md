#import "notist/ssg": Page;
@!Page { title: "leves 表", template: "book", description: "icexiv.sqlite 的 leves 理符任务独立实体表结构、接取/交纳 NPC 映射、4 大子类详情、奖励概率权重与制作理符交纳关系。" }

# `leves`

存放 `Leve.csv` 中全部具名理符任务（制作、采集、战斗与军队理符，共 1,757 条）的完整领域事实。包含玩家大类（`category`）与底层子类（`sub_kind`）、资料片归属、清洗后的委托正文、委托人、接取 NPC（发行官）与交纳/报告 NPC 及其精确地图坐标、野外目标点与捕鱼钓场外键、据点解锁前置任务、塔罗牌 3 层核心贴图 ID 以及 4 大子类专属详情（`detail_json`）。

理符奖励（`LeveRewardItem` → `LeveRewardItemGroup`）写入 [`item_relations`](item_relations.md) 的 `source:leve:reward` 边（含数量、HQ 标记与换算后的概率权重 `prob`）；制作与捕鱼理符交纳需求（`CraftLeve`）按 `(leve_id, item_id)` 聚合累加后写入 `use:leve:turn_in` 边（含连交次数 `repeats`）。

## 表结构

```sql
CREATE TABLE leves (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  assignment_type INTEGER NOT NULL DEFAULT 0,
  type_name TEXT NOT NULL DEFAULT '',
  job_cat INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  allowance_cost INTEGER NOT NULL DEFAULT 1,
  gil_reward INTEGER NOT NULL DEFAULT 0,
  exp_reward INTEGER NOT NULL DEFAULT 0,
  repeats INTEGER NOT NULL DEFAULT 0,
  sub_kind TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  expansion INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  client_name TEXT NOT NULL DEFAULT '',
  town_id INTEGER NOT NULL DEFAULT 0,
  issued_place_id INTEGER NOT NULL DEFAULT 0,
  time_limit INTEGER NOT NULL DEFAULT 0,
  max_difficulty INTEGER NOT NULL DEFAULT 0,
  exp_factor REAL NOT NULL DEFAULT 1.0,
  issuer_npc_id INTEGER NOT NULL DEFAULT 0,
  turnin_npc_id INTEGER NOT NULL DEFAULT 0,
  issuer_map_id INTEGER NOT NULL DEFAULT 0,
  issuer_x REAL,
  issuer_y REAL,
  turnin_map_id INTEGER NOT NULL DEFAULT 0,
  turnin_x REAL,
  turnin_y REAL,
  start_map_id INTEGER NOT NULL DEFAULT 0,
  start_x REAL,
  start_y REAL,
  fishing_spot_id INTEGER NOT NULL DEFAULT 0,
  unlock_quest_id INTEGER NOT NULL DEFAULT 0,
  vfx_icon INTEGER NOT NULL DEFAULT 0,
  frame_icon INTEGER NOT NULL DEFAULT 0,
  city_icon INTEGER NOT NULL DEFAULT 0,
  issuer_icon INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT
);
CREATE INDEX idx_leves_issuer_npc ON leves(issuer_npc_id, id);
CREATE INDEX idx_leves_turnin_npc ON leves(turnin_npc_id, id);
CREATE INDEX idx_leves_cat_lvl ON leves(category, level, id);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `Leve.#` | 理符任务主键 |
| `name` | `TEXT` | `Leve.Name` | 国服中文理符名称 |
| `level` | `INTEGER` | `Leve.ClassJobLevel` | 理符等级 |
| `assignment_type` | `INTEGER` | `Leve.LeveAssignmentType` | 理符细分类型 ID（`1` 佣兵、`2–4` 采矿/园艺/捕鱼、`5–12` 八生产、`13–15` 三大联军），关联 `lookups(kind='leve_assignment_types')` |
| `type_name` | `TEXT` | `LeveAssignmentType.Name` | 理符细分类型名称（如 `佣兵作业`、`炼金术士`、`捕鱼人`、`黑涡团`） |
| `job_cat` | `INTEGER` | `Leve.ClassJobCategory` | 职业类别 ID，关联 `lookups(kind='job_categories')` |
| `place_id` | `INTEGER` | `Leve.PlaceNameStart`（兜底 `Issued`/`Town`） | 执行/目标地点 ID，关联 `lookups(kind='places')` |
| `zone_place_id` | `INTEGER` | `Leve.PlaceNameStartZone` | 所属大区地名 ID，关联 `lookups(kind='places')` |
| `allowance_cost` | `INTEGER` | `Leve.AllowanceCost` | 消耗理符受理限额（常规为 `1`，3.0 大规模理符为 `10`） |
| `gil_reward` / `exp_reward` | `INTEGER` | `Leve.GilReward` / `ExpReward` | 基础金币与经验奖励（制作/捕鱼为精确 NQ 基础值；非制作部分为 `0`，按等级/难度/评价动态结算） |
| `repeats` | `INTEGER` | `CraftLeve.Repeats` | 交纳制理符额外连交次数（`0` 单次、`2` 最多 3 次、`5` 最多 6 次） |
| `sub_kind` | `TEXT` | `Leve.DataId >> 16` | 底层子表类型：`craft`（含 8 生产与捕鱼）、`gathering`（采矿/园艺）、`battle`（战斗）、`company`（军队） |
| `category` | `TEXT` | 由 `assignment_type` 映射 | 面向玩家的展示大类：`craft`（8 生产 1,120）、`gathering`（采矿/园艺/捕鱼 380）、`battle`（战斗 191）、`company`（军队 66） |
| `expansion` | `INTEGER` | `LevelLevemete -> TerritoryType.ExVersion` | 所属资料片编号（`0`=2.0 ~ `5`=7.0），关联 `lookups(kind='expansions')` |
| `description` | `TEXT` | `Leve.Description` | 委托正文（已剥离 `<UIForeground>`/`<UIGlow>` 标签及其内部十六进制色码） |
| `client_name` | `TEXT` | `LeveClient.Name` | 委托人名称 |
| `town_id` | `INTEGER` | `Leve.Town` | 所属主城 ID，关联 `lookups(kind='towns')` |
| `issued_place_id` | `INTEGER` | `Leve.PlaceNameIssued` | 受理发行据点 ID（27 处），关联 `lookups(kind='places')` |
| `time_limit` | `INTEGER` | `Leve.TimeLimit` | 限时（分钟；制作/捕鱼为 `0` 无限制，常规野外为 `20`，军队迎击指令为 `5`） |
| `max_difficulty` | `INTEGER` | `Leve.MaxDifficulty` | 野外理符可选难度上限（`0` 不可调、`1` `+1` 级、`4` `+4` 级） |
| `exp_factor` | `REAL` | `Leve.ExpFactor` | 经验倍率系数（制作恒为 `1.0`） |
| `issuer_npc_id` | `INTEGER` | 战斗/采集/军队取 `LevelLevemete`；制作/捕鱼经 `PlaceNameIssued -> GuildleveAssignment` 1:1 解析 | 接取 NPC（理符发行官）ID，关联 [`npcs.id`](npcs.md) |
| `turnin_npc_id` | `INTEGER` | `LevelLevemete -> Level.Object` | 交纳/报告 NPC ID，关联 [`npcs.id`](npcs.md)（非交纳制理符与 `issuer_npc_id` 相同） |
| `issuer_map_id` / `issuer_x` / `issuer_y` | `INTEGER` / `REAL` | `Level.csv`（`Type=8`）+ `Map.csv` | 接取 NPC 所在地图 ID（关联 [`maps.id`](maps.md)）与游戏内 1 位小数坐标 |
| `turnin_map_id` / `turnin_x` / `turnin_y` | `INTEGER` / `REAL` | `LevelLevemete` + `Map.csv` | 交纳/报告 NPC 所在地图 ID 与游戏内坐标 |
| `start_map_id` / `start_x` / `start_y` | `INTEGER` / `REAL` | `LevelStart`（`Type=51`）；捕鱼理符优先取 `fishing_spots` 精确坐标 | 野外目标点或钓场坐标（修复 `#1806` 上游 `LevelStart` 越界坐标） |
| `fishing_spot_id` | `INTEGER` | `Leve.FishingSpot` 或 `100000 + SpearfishingNotebook` | 捕鱼理符关联钓场/刺鱼点 ID，关联 [`fishing_spots.id`](fishing_spots.md) |
| `unlock_quest_id` | `INTEGER` | `GuildleveAssignment.Quest0` | 对应发行据点的理符开放前置任务 ID，关联 [`quests.id`](quests.md) |
| `vfx_icon` / `frame_icon` / `city_icon` / `issuer_icon` | `INTEGER` | `LeveVfx.Icon` / `IconCityState` / `IconIssuer` | 塔罗牌主画（38）、牌框（4）、城邦铭牌（8）与地区水彩横幅（190）贴图 ID |
| `detail_json` | `TEXT` | 4 大子类表（`CraftLeve` / `GatheringLeve` / `BattleLeve` / `CompanyLeve`） | 子类专属结构化 JSON（详见下文） |

## `detail_json` 结构

- **`sub_kind = 'craft'`**（8 生产 + 捕鱼）：`{"turnIns":[{"itemId":36115,"qty":3}],"canHq":true,"canAcceptInTown":true?,"townIssuerNpcId":1000101?}`；`canHq` 仅 8 生产为 `true`，捕鱼恒为 `false`；2.0 野外筹集委托（`LeveVfx = 19` 且发行据点非主城）附带 `canAcceptInTown` 与对应主城发行官 `townIssuerNpcId`。
- **`sub_kind = 'gathering'`**（采矿/园艺）：`{"ruleId":3,"ruleKey":"GatheringLeveSearchProcurance","ruleName":"大量采集","requiredItems":[{"name":"奶茶用的桂皮","qty":35}],"objectives":["..."],"useSecondaryTool":false}`。
- **`sub_kind = 'battle'`**（战斗）：`{"ruleId":1,"ruleKey":"BattleLeveSweep","ruleName":"讨伐","targets":["叶脉妖红花"],"eventItems":[{"name":"...","qty":3}],"objectives":["讨伐敌人"],"helps":[]}`。
- **`sub_kind = 'company'`**（军队）：`{"grandCompany":1,"grandCompanyName":"黑涡团","requiredGcRank":1,"ruleId":1,"ruleKey":"CompanyLeveProtection","ruleName":"防卫","targets":[...],"eventItems":[...],"objectives":[...],"helps":[...]}`。

## 常见查询

```sql
-- 1. 查询某物品作为理符奖励的全部理符与概率权重
SELECT l.id, l.level, l.name, l.type_name, ir.qty, ir.hq, ir.meta_json
FROM item_relations ir
JOIN leves l ON l.id = ir.target_id
WHERE ir.item_id = 6141 AND ir.direction = 'source' AND ir.kind = 'leve'
ORDER BY l.level, l.id
LIMIT 10;

-- 2. 查询某 NPC 作为发行官或交纳 NPC 关联的全部理符
SELECT id, level, name, category, type_name,
       (issuer_npc_id = 1037263) AS is_issuer,
       (turnin_npc_id = 1037263) AS is_turnin
FROM leves
WHERE issuer_npc_id = 1037263 OR turnin_npc_id = 1037263
ORDER BY level, id;
```
