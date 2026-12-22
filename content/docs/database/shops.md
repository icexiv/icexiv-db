#import "notist/ssg": Page;
@!Page { title: "shops 表", template: "book", description: "icexiv.sqlite 的 shops、shop_npcs 与 shop_trades 全量 NPC 商店与兑换规则表结构。" }

# `shops` / `shop_npcs` / `shop_trades`

统一保存国服全部 NPC 与交互物件交易数据，覆盖金币商店、特殊/货币/以物易物商店、大国防联军军票兑换、部队战绩兑换、回收置换商店、收藏品交易员、魂武水晶砂交换、云冠群岛资源检验及宝藏鉴定抽奖。所有物品维度的获取与用途索引同步写入 [`item_relations`](item_relations.md)（`kind = 'shop_gil'` / `'shop_exchange'`）。

## 表结构

```sql
CREATE TABLE shops (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  unlock_quest INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT
);

CREATE TABLE shop_npcs (
  shop_id INTEGER NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id INTEGER NOT NULL,
  map_id INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL,
  map_y REAL,
  tab_name TEXT NOT NULL DEFAULT '',
  unlock_quest INTEGER NOT NULL DEFAULT 0,
  pos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (shop_id, actor_type, actor_id, map_id, place_id, pos)
) WITHOUT ROWID;
CREATE INDEX idx_shop_npcs_actor ON shop_npcs(actor_type, actor_id, shop_id);

CREATE TABLE shop_trades (
  id INTEGER PRIMARY KEY,
  shop_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  pos INTEGER NOT NULL DEFAULT 0,
  receives_json TEXT NOT NULL,
  costs_json TEXT NOT NULL,
  req_json TEXT
);
CREATE INDEX idx_shop_trades_shop ON shop_trades(shop_id, pos, id);
```

## 字段说明

### `shops`

| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `INTEGER` | 商店主键 ID（沿用上游 EventHandler ID；无原生 ID 的魂武水晶砂与云冠检验使用虚拟高段 ID `0x7F000001` / `0x7F000002`） |
| `kind` | `TEXT` | 商店类型：`gil` / `special` / `gc_scrip` / `fcc` / `disposal` / `collectables` / `anima_sand` / `hwd_inspect` / `lottery` |
| `name` | `TEXT` | 上游商店名称（可能为空，展示端按 NPC / `tab_name` 回退） |
| `unlock_quest` | `INTEGER` | 商店级解锁任务 ID（`0` 表示无） |
| `meta_json` | `TEXT` | 可选商店扩展元数据（如 `gc_scrip` 的 `{"gc": 1}`） |

### `shop_npcs`

| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `shop_id` | `INTEGER` | 所属商店 ID，关联 `shops.id` |
| `actor_type` | `TEXT` | 实体类型：`npc`（`ENpcResident`，关联 `lookups(kind='npcs')`）或 `eobj`（`EObjName`，关联 `lookups(kind='eobjs')`） |
| `actor_id` | `INTEGER` | 对应 NPC 或交互物件 ID |
| `map_id` | `INTEGER` | 所属地图 ID（关联 [`maps.id`](maps.md)；无地图点位时为 `0`） |
| `place_id` | `INTEGER` | 所在地图地名 ID（来自 `Level.csv` + `Map.csv`，关联 `lookups(kind='places')`；无地图点位时为 `0`） |
| `map_x` / `map_y` | `REAL` | 游戏内地图坐标（1 位小数）；无点位时为 `NULL` |
| `tab_name` | `TEXT` | 经由 `TopicSelect` / `InclusionShopCategory` / `CustomTalk` 透传的商店分页标题 |
| `unlock_quest` | `INTEGER` | 经由 `PreHandler.UnlockQuest` 透传的访问前置任务 ID |
| `pos` | `INTEGER` | 商店内 NPC/点位稳定顺序 |

### `shop_trades`

| 列名 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `INTEGER` | 原子交易规则自增主键（供 `item_relations.target_id` 引用） |
| `shop_id` | `INTEGER` | 所属商店 ID，关联 `shops.id` |
| `kind` | `TEXT` | 交易类型（同 `shops.kind`） |
| `pos` | `INTEGER` | 商店内交易顺序 |
| `receives_json` | `TEXT` | 获得物品数组：`[{"itemId": 8876, "qty": 1, "hq"?: true, "tiers"?: [low, mid, high]}]`；`lottery` 随机鉴定为空数组 `[]` |
| `costs_json` | `TEXT` | 消耗数组：`[{"itemId"?: 28, "currency"?: "fc_credits", "qty": 345, "hq"?: true, "collectability"?: 500, "collectabilityTiers"?: [low, mid, high]}]`；`SpecialShop` 免费领取（`UseCurrencyType = 8` 且 `Count = 0`）为空数组 `[]` |
| `req_json` | `TEXT` | 可选单条交易前置条件：`{"quests"?: [id], "achievement"?: id, "gc"?: 1, "gcRank"?: 5, "fcRank"?: 6, "group"?: "50～60级", "levelMin"?: 80, "levelMax"?: 90}` |

## 上游映射与过滤规则

- **NPC / 物件图谱追踪**：从 `ENpcBase.ENpcData0..31`、`EObj.Data`、`FateShop`、`ArrayEventHandler` 与 `WKSTreasure` 出发，沿 `TopicSelect.Shop0..9`、`PreHandler.Target`、`CustomTalk`（`Script0..29ScriptArg` / `SpecialLinks` / `CustomTalkNestHandlers` / `CustomTalkSimpleNest`）以及 `InclusionShop` → `InclusionShopCategory` → `InclusionShopSeries` 递归追踪到具体商店。存在 `ENpcBase.csv` 时，`GilShop`、`SpecialShop`、`FccShop`、`DisposalShop` 与 `CollectablesShop` 保留挂载到有效 NPC/物件、由 `ArrayEventHandler` / `WKSTreasure` 直接引用的商店，以及配置表显式声明的活跃脚本直开商店（5.0 双色宝石商人、优雷卡盖罗尔特/工匠/研究员、无人岛系列商店、宇宙探索工具复制品、幻巧叶宗长、PvP 表彰水晶与牙狼联动、魂武流光水晶、15 个住宅区房产证书、多玛町人地重建、永结同心典礼商店等），同时严格排除测试商店（`1769474`）与退役天文神典石商店（`1770437`/`1770438`/`1770446`）。
- **`SpecialShop` 货币分派**：`Item*CostType*` 为 4 态枚举：`0` 直指物品 ID、`1` 要求 HQ 物品、`2` 按 `TomestonesItem.csv` 解析神典石、`3` 按 `Item.csv`（`FilterGroup = 29, ItemUICategory = 100`）动态映射当前巧手/大地紫票与橙票（槽位 `2/4/6/7`）。自动跳过退役占位项（`恢复药 4551 ×999`）。
- **军票与工票**：`GCShop` / `GCScripShopCategory` 按大国防联军 `1/2/3` 分别映射到黑涡/双蛇/恒辉军票（`20`/`21`/`22`）；`CollectablesShop` 依据 `RewardType`（`1` 票据 / `2` 物品）分别关联 `CollectablesShopRewardScrip` 或 `CollectablesShopRewardItem` 与 `CollectablesShopRefine` 三档收藏价值。
- **脚本驱动交易**：`AnimaWeapon5TradeItem` 归入虚拟商店 `0x7F000001`（绑定 NPC `1017108` 乌兰）；`HWDGathererInspection` 通过 `GatheringItem.csv` / `FishParameter.csv` 还原采集/钓鱼原物品并附带 `HWDGathererInspectionReward.Scrips` 对应天穹街振兴票（`28063`），归入虚拟商店 `0x7F000002`（绑定 NPC `1031693` 弗洛帕桑）。

## 常见查询

```sql
-- 查询某件物品全部 NPC 兑换与对应商店 NPC
SELECT st.id, st.kind, s.name, st.receives_json, st.costs_json, st.req_json
FROM item_relations ir
JOIN shop_trades st ON st.id = ir.target_id
JOIN shops s ON s.id = st.shop_id
WHERE ir.item_id = 8876 AND ir.direction = 'source' AND ir.kind = 'shop_exchange';

-- 查询某商店的全部 NPC 位置
SELECT actor_type, actor_id, place_id, map_x, map_y, tab_name
FROM shop_npcs
WHERE shop_id = 1769533
ORDER BY pos;
```
