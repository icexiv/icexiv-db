#import "notist/ssg": Page;
@!Page { title: "fishing_spots 表", template: "book", description: "icexiv.sqlite 的 fishing_spots 钓鱼、刺鱼与海钓钓场表结构及地图坐标映射。" }

# `fishing_spots`

统一存放捕鱼人的全部常规钓场、海钓航线钓场（`FishingSpot.csv`）与刺鱼点（`SpearfishingNotebook.csv`）。为避免两张上游表的主键冲突，`FishingSpot` 保持原生 ID（`2..19999`），`SpearfishingNotebook`（含有效行 `# = 0`）按 `100000 + notebook_id` 偏移编码。水产与钓场的获取关系写入 [`item_relations`](item_relations.md)（`direction = 'source', kind = 'fishing', role ∈ {'spot','spear','ocean'}`），并在边 `meta_json` 记录 `FishingNoteInfo` 的限时/天气限制与传承录物品 ID。

## 表结构

```sql
CREATE TABLE fishing_spots (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  category INTEGER NOT NULL DEFAULT 0,
  map_id INTEGER NOT NULL DEFAULT 0,
  territory_id INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL,
  map_y REAL,
  radius INTEGER NOT NULL DEFAULT 0,
  is_shadow INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_fishing_spots_map ON fishing_spots(map_id, id);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `FishingSpot.#` / `100000 + SpearfishingNotebook.#` | 统一钓场/刺鱼点主键 |
| `kind` | `TEXT` | 派生 | `spot`（常规钓场）、`ocean`（海钓航线）、`spear`（刺鱼点） |
| `name` | `TEXT` | `PlaceName.Name` | 钓场或刺鱼点名称 |
| `level` | `INTEGER` | `GatheringLevel` | 钓场/刺鱼点等级 |
| `category` | `INTEGER` | `FishingSpot.FishingSpotCategory` | 钓场水域类型（`1` 沿岸、`2` 淡水、`3` 沙海、`4` 云海、`5` 苍天云海、`6` 熔岩、`7` 魔泉、`8` 盐湖、`9` 星空等；刺鱼为 `0`） |
| `map_id` | `INTEGER` | `TerritoryType.Map` | 关联 [`maps.id`](maps.md)（`0` 表示无地图定位，如旧空岛/云冠） |
| `territory_id` | `INTEGER` | `TerritoryType` | 区域 ID |
| `place_id` / `zone_place_id` | `INTEGER` | `PlaceName` / `Map.PlaceName` | 钓场地名与所属大地图地名 ID |
| `map_x` / `map_y` | `REAL` | `X/Z` 或 `X/Y`（2048 像素坐标） | 换算后的游戏地图坐标（无坐标或无底图时为 `NULL`） |
| `radius` | `INTEGER` | `Radius` | 钓场范围半径 |
| `is_shadow` | `INTEGER` | `SpearfishingNotebook.IsShadowNode` | 是否为刺鱼鱼影（`0`/`1`） |

## 常见查询

```sql
-- 查询某水产的全部钓场与限时/天气/传承录信息
SELECT ir.role, fs.name, fs.level, fs.map_id, fs.map_x, fs.map_y, ir.meta_json
FROM item_relations ir
LEFT JOIN fishing_spots fs ON fs.id = ir.target_id AND ir.target_id > 0
WHERE ir.item_id = 13728 AND ir.direction = 'source' AND ir.kind = 'fishing';
```
