#import "notist/ssg": Page;
@!Page { title: "maps 表", template: "book", description: "icexiv.sqlite 的 maps 地图元数据、底图纹理标识与以太之光传送点标注表结构。" }

# `maps`

存放所有被任务、商店 NPC 引用或包含以太之光传送点的游戏地图元数据与标注，用于支撑站内可复用地图弹窗控件及 `tools/db-assets` 地图底图提取。

## 表结构

```sql
CREATE TABLE maps (
  id INTEGER PRIMARY KEY,
  tex_id TEXT NOT NULL,
  place_id INTEGER NOT NULL DEFAULT 0,
  sub_place_id INTEGER NOT NULL DEFAULT 0,
  region_id INTEGER NOT NULL DEFAULT 0,
  size_factor INTEGER NOT NULL DEFAULT 100,
  offset_x INTEGER NOT NULL DEFAULT 0,
  offset_y INTEGER NOT NULL DEFAULT 0,
  markers_json TEXT NOT NULL DEFAULT '[]'
);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `Map.#` | 地图主键 ID（供 `shop_npcs.map_id` 及任务坐标 `loc[3]` / `issuerCoord[3]` 引用） |
| `tex_id` | `TEXT` | `Map.Id` | 游戏内地图纹理目录标识（如 `f1t1/00`；CDN 扁平文件名为 `maps/f1t1_00.webp`；占位 `default/00` 归一为空串） |
| `place_id` | `INTEGER` | `Map.PlaceName` | 地图主地名 ID，关联 `lookups(kind='places')` |
| `sub_place_id` | `INTEGER` | `Map.PlaceNameSub` | 子区域/楼层地名 ID（`0` 表示无） |
| `region_id` | `INTEGER` | `Map.PlaceNameRegion` | 所属大区地名 ID |
| `size_factor` | `INTEGER` | `Map.SizeFactor` | 地图缩放系数（用于游戏内 `(X, Y)` 与纹理归一化坐标互相换算：`u = (x - 1) * (size_factor / 100) / 41`） |
| `offset_x` / `offset_y` | `INTEGER` | `Map.OffsetX` / `OffsetY` | 地图中心世界坐标偏移量 |
| `markers_json` | `TEXT` | `MapMarker.csv` + `Aetheryte.csv` | 当前地图的以太之光与都市传送网数组：`[[kind, name, mapX, mapY, icon], ...]`，其中 `kind` 为 `"aetheryte"`（`DataType=3`，`Icon=60453`）或 `"aethernet"`（`DataType=4`，`Icon=60430`） |

## 常见查询

```sql
-- 读取某地图元数据及以太之光列表
SELECT id, tex_id, place_id, size_factor, markers_json
FROM maps
WHERE id = 2;

-- 供 tools/db-assets 收集全部待提取地图纹理标识
SELECT DISTINCT tex_id
FROM maps
WHERE tex_id != ''
ORDER BY tex_id;
```
