@!(title: "npcs 表", template: "book", description: "icexiv.sqlite 的 npcs 与 npc_locations 交互 NPC 事实表结构、外观字段与功能扩展定义。")

# `npcs` / `npc_locations`

存放 `ENpcResident.csv` 中全部有名（`# > 0` 且 `Singular` 非空）交互 NPC（ENpc）的身份、种族/体型、外观穿搭、气泡台词、九宫幻卡、老主顾与地图坐标点位。底层严格以原生 `ENpcResident.#`（与 `ENpcBase.#` 1:1 同主键）建行，不做隐式归并；商店与任务关联直接反查 [`shops`](shops.md)（`shop_npcs`）与 [`quests`](quests.md)。

## 表结构

```sql
CREATE TABLE npcs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  map_icon INTEGER NOT NULL DEFAULT 0,
  race INTEGER NOT NULL DEFAULT 0,
  tribe INTEGER NOT NULL DEFAULT 0,
  gender INTEGER NOT NULL DEFAULT 0,
  body_type INTEGER NOT NULL DEFAULT 0,
  scale REAL NOT NULL DEFAULT 1.0,
  model_chara_json TEXT,
  customize_json TEXT,
  equip_json TEXT,
  balloon TEXT NOT NULL DEFAULT '',
  triple_triad_json TEXT,
  satisfaction_json TEXT,
  flags INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_npcs_name ON npcs(name, id);

CREATE TABLE npc_locations (
  npc_id INTEGER NOT NULL,
  map_id INTEGER NOT NULL,
  place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL NOT NULL,
  map_y REAL NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (npc_id, map_id, place_id, pos)
) WITHOUT ROWID;
CREATE INDEX idx_npc_locations_place ON npc_locations(place_id, npc_id);
```

## 字段说明

### `npcs`

| 列名 | 类型 | 可空 | 来源 | 说明 |
| --- | --- | :---: | --- | --- |
| `id` | `INTEGER` | 否 | `ENpcResident.#` / `ENpcBase.#` | 原生交互 NPC 主键 ID |
| `name` | `TEXT` | 否 | `ENpcResident.Singular` | 国服中文 NPC 名称 |
| `title` | `TEXT` | 否 | `ENpcResident.Title` | 头衔 / 称号（无称号为空串） |
| `map_icon` | `INTEGER` | 否 | `ENpcResident.Map` | 小地图标记样式编号 |
| `race` / `tribe` | `INTEGER` | 否 | `ENpcBase.Race` / `Tribe` | 种族与部族 ID，关联 `lookups(kind='races' / 'tribes')` |
| `gender` / `body_type` | `INTEGER` | 否 | `ENpcBase.Gender` / `BodyType` | 性别（`0` 男 / `1` 女）与体型编号 |
| `scale` | `REAL` | 否 | `ENpcBase.Scale` | 模型整体缩放倍率 |
| `model_chara_json` | `TEXT` | 是 | `ModelChara.csv` | `[type, model, base, variant]` 四元组（`type=1` 人形、`2` 亚人、`3` 怪物） |
| `customize_json` | `TEXT` | 是 | `ENpcBase` 26 列捏脸参数 | 仅人形且 `race > 0` 时写入 26 字节整数数组 |
| `equip_json` | `TEXT` | 是 | `ENpcBase` + `NpcEquip` | 按 `ENpcBase` 非零槽优先覆盖 `NpcEquip` 合并后的非空穿戴槽、7.0 双通道染料、`visor` 与 `glasses` |
| `balloon` | `TEXT` | 否 | `Balloon.Dialogue` | 路过时头顶常驻气泡台词 |
| `triple_triad_json` | `TEXT` | 是 | `TripleTriad` + `Card` / `Rule` | 九宫幻卡对战配置（支持直挂与经 `TopicSelect` / `PreHandler` / `CustomTalk` 间接挂载）：`id`、`fee`、`rules`、`usesRegionalRules`、`startTime`/`endTime`、`quests`、`fixedCards`、`variableCards`、`rewards`（物品 ID，并同步投影到 [`item_relations`](item_relations.md) `kind = 'triple_triad', role = 'npc_duel'`） |
| `satisfaction_json` | `TEXT` | 是 | `SatisfactionNpc.csv` | 老主顾配置：`id`、`level`、`deliveriesPerWeek`、`questRequired` |
| `flags` | `INTEGER` | 否 | 派生位掩码 | `1` 有坐标、`2` 有商店、`4` 关联任务、`8` 九宫幻卡、`16` 老主顾、`32` 人形骨架、`64` 关联理符（发行官或交纳 NPC） |

### `npc_locations`

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `npc_id` | `INTEGER` | `Level.Object`（`Type = 8`） | 所属 NPC ID，关联 `npcs.id` |
| `map_id` | `INTEGER` | `Level.Map` | 所属地图 ID，关联 [`maps.id`](maps.md) |
| `place_id` | `INTEGER` | `Map.PlaceName` | 地名 ID，关联 `lookups(kind='places')` |
| `map_x` / `map_y` | `REAL` | `Level.X/Z` + `Map` 换算 | 游戏内地图坐标（1 位小数） |
| `pos` | `INTEGER` | 去重排序位次 | 同一 NPC 在同一地图下的点位顺序 |

## 常见查询

```sql
-- 查询某 NPC 的位置、关联商店与发布/交付任务
SELECT map_id, place_id, map_x, map_y FROM npc_locations WHERE npc_id = 1000100 ORDER BY pos;
SELECT DISTINCT shop_id FROM shop_npcs WHERE actor_type = 'npc' AND actor_id = 1000100;
SELECT id, name FROM quests WHERE issuer = 1000100 OR target = 1000100 ORDER BY id;

-- 按名字查找全部同名 NPC 实例
SELECT id, title, flags FROM npcs WHERE name = '阿尔菲诺' ORDER BY id;
```
