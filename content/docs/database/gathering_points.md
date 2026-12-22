#import "notist/ssg": Page;
@!Page { title: "gathering_points 表", template: "book", description: "icexiv.sqlite 的 gathering_points 采矿/园艺采集点表结构、地图坐标、限时窗口与传承录关联。" }

# `gathering_points`

存放大地使者采矿/碎石/采伐/割草采集点（以 `GatheringPointBase.#` 为主键，`GatheringType ∈ {0, 1, 2, 3}`），整合区域归属、精确游戏地图坐标、限时/精选艾欧泽亚时间窗与传承录解锁物品。采集物品与采集点之间的多对多关系写入 [`item_relations`](item_relations.md)（`direction = 'source', kind = 'gathering'`）；未挂载于具体采集点的孤儿采集物（如旧版种子、宝图、色素）以 `target_id = 0, role = 'orphan'` 兜底记录。

## 表结构

```sql
CREATE TABLE gathering_points (
  id INTEGER PRIMARY KEY,
  gathering_type INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  map_id INTEGER NOT NULL DEFAULT 0,
  territory_id INTEGER NOT NULL DEFAULT 0,
  place_id INTEGER NOT NULL DEFAULT 0,
  zone_place_id INTEGER NOT NULL DEFAULT 0,
  map_x REAL,
  map_y REAL,
  radius INTEGER NOT NULL DEFAULT 0,
  folklore_item_id INTEGER NOT NULL DEFAULT 0,
  node_type INTEGER NOT NULL DEFAULT 0,
  timed_json TEXT
);

CREATE INDEX idx_gathering_points_map ON gathering_points(map_id, id);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `GatheringPointBase.#` | 采集点基础主键 |
| `gathering_type` | `INTEGER` | `GatheringPointBase.GatheringType` | 采集类型：`0` 采矿、`1` 碎石、`2` 采伐、`3` 割草 |
| `level` | `INTEGER` | `GatheringPointBase.GatheringLevel` | 采集点等级 |
| `map_id` | `INTEGER` | `TerritoryType.Map` | 关联 [`maps.id`](maps.md)（`0` 表示无地图定位） |
| `territory_id` | `INTEGER` | `GatheringPoint.TerritoryType` | 区域 ID（自动跳过 `TerritoryType <= 1` 占位行） |
| `place_id` | `INTEGER` | `GatheringPoint.PlaceName` | 细分地名 ID，关联 `lookups(kind='places')` |
| `zone_place_id` | `INTEGER` | `Map.PlaceName` | 所属大地图地名 ID，关联 `lookups(kind='places')` |
| `map_x` / `map_y` | `REAL` | `ExportedGatheringPoint.X/Y` + `Map` | 按游戏地图缩放公式换算的 `(X, Y)` 游戏坐标（无底图或越界时为 `NULL`） |
| `radius` | `INTEGER` | `ExportedGatheringPoint.Radius` | 采集圈半径 |
| `folklore_item_id` | `INTEGER` | `GatheringSubCategory.Item` | 所需传承录 [`items.id`](items.md)（`0` 表示无需传承录） |
| `node_type` | `INTEGER` | `GatheringPoint.Type` | 采集点原生类型枚举 |
| `timed_json` | `TEXT` | `GatheringPointTransient` + `GatheringRarePopTimeTable` | 限时/精选时间窗 JSON，例如 `{"kind":"rare","windows":[["02:00","04:00"],["14:00","16:00"]]}` 或 `{"kind":"ephemeral","windows":[["04:00","08:00"]]}`；常驻采集点为 `NULL` |

## 常见查询

```sql
-- 查询某件物品的全部采集点、坐标、限时窗口与传承录
SELECT gp.id, gp.gathering_type, gp.level, gp.map_id, gp.map_x, gp.map_y,
       gp.folklore_item_id, gp.timed_json, ir.meta_json
FROM item_relations ir
LEFT JOIN gathering_points gp ON gp.id = ir.target_id AND ir.target_id > 0
WHERE ir.item_id = 16724 AND ir.direction = 'source' AND ir.kind = 'gathering'
ORDER BY gp.level, gp.id;
```
