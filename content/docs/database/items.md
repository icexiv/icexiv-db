#import "notist/ssg": Page;
@!Page { title: "items 表", template: "book", description: "icexiv.sqlite 的 items 物品主表结构、字段来源与 JSON 载荷定义。" }

# `items`

存放 `Item.csv` 中所有有效（`# > 0` 且 `Name` 非空）国服物品的完整基础属性、装备元数据、版本归档、消耗品效果、肖像套件与 3D 预览配方。

## 表结构

```sql
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  icon INTEGER NOT NULL,
  category INTEGER NOT NULL,
  search_category INTEGER NOT NULL,
  equip_level INTEGER NOT NULL,
  rarity INTEGER NOT NULL,
  stack_size INTEGER NOT NULL,
  is_unique INTEGER NOT NULL,
  untradable INTEGER NOT NULL,
  hq INTEGER NOT NULL,
  price_mid INTEGER NOT NULL DEFAULT 0,
  price_low INTEGER NOT NULL DEFAULT 0,
  dye_count INTEGER NOT NULL DEFAULT 0,
  item_level INTEGER,
  equip_slot INTEGER,
  job_category INTEGER,
  patch TEXT NOT NULL DEFAULT '未归档',
  unlock TEXT,
  orchestrion TEXT,
  consumable_json TEXT,
  portrait_json TEXT,
  preview_json TEXT
);
```

## 字段说明

| 列名 | 类型 | 可空 | 来源 | 说明 |
| --- | --- | :---: | --- | --- |
| `id` | `INTEGER` | 否 | `Item.#` | 物品主键 ID |
| `name` | `TEXT` | 否 | `Item.Name` | 国服中文物品名 |
| `description` | `TEXT` | 否 | `Item.Description` | 原始游戏描述文本 |
| `icon` | `INTEGER` | 否 | `Item.Icon` | 图标资源 ID（`0` 表示无图标） |
| `category` | `INTEGER` | 否 | `Item.ItemUICategory` | 物品分类 ID，关联 `lookups(kind='categories')` |
| `search_category` | `INTEGER` | 否 | `Item.ItemSearchCategory` | 市场板搜索分类 ID（`0` 表示不可上板搜索） |
| `equip_level` | `INTEGER` | 否 | `Item.LevelEquip` | 装备 / 使用等级 |
| `rarity` | `INTEGER` | 否 | `Item.Rarity` | 稀有度枚举值 |
| `stack_size` | `INTEGER` | 否 | `Item.StackSize` | 单格堆叠上限 |
| `is_unique` | `INTEGER` | 否 | `Item.IsUnique` | 是否独占（`0`/`1`） |
| `untradable` | `INTEGER` | 否 | `Item.IsUntradable` | 是否不可交易（`0`/`1`） |
| `hq` | `INTEGER` | 否 | `Item.CanBeHq` | 是否存在 HQ 品质（`0`/`1`） |
| `price_mid` | `INTEGER` | 否 | `Item.PriceMid` | 金币商店买入基准价（`0` 表示无买入价） |
| `price_low` | `INTEGER` | 否 | `Item.PriceLow` | 售予 NPC 价格（`0` 表示不可出售） |
| `dye_count` | `INTEGER` | 否 | `Item.DyeCount` | 可染色通道数（`0`/`1`/`2`） |
| `item_level` | `INTEGER` | 是 | `Item.LevelItem` | 装备品级；非装备为 `NULL` |
| `equip_slot` | `INTEGER` | 是 | `Item.EquipSlotCategory` | 装备部位 ID，关联 `lookups(kind='equip_slots')` |
| `job_category` | `INTEGER` | 是 | `Item.ClassJobCategory` | 适用职业组 ID，关联 `lookups(kind='job_categories')` |
| `patch` | `TEXT` | 否 | `sources/reference.json` | 首次收录版本号标签（默认 `"未归档"`） |
| `unlock` | `TEXT` | 是 | `db_data/routes.py` | 解锁物类型标签（如 `坐骑`、`宠物`、`情感动作`、`肖像教材` 等） |
| `orchestrion` | `TEXT` | 是 | `OrchestrionPath.File` | 管弦乐琴乐谱对应的游戏内 `.scd` 音频路径 |
| `consumable_json` | `TEXT` | 是 | `ItemAction` + `ItemFood` + `BaseParam` + `Status` | 结构化消耗品效果 JSON（见下） |
| `portrait_json` | `TEXT` | 是 | `Banner*` + `CharaCard*` | 肖像 / 冒险者铭牌教材组件清单 JSON |
| `preview_json` | `TEXT` | 是 | `db_data/routes.py` | 3D 预览配方 JSON（详细分流规则见 [物品分流与核验](../renderer/routing.md)） |

## 特殊 JSON 载荷

- **`consumable_json`**：`{"type": 846, "duration": 1800, "exp": 3, "stats": [{"name":"力量","relative":true,"value":8,"max":280,"hqValue":10,"hqMax":351}], "restore": [...], "cures": [...]}`。
- **`portrait_json`**：`{"肖像": [["背景", "名称", 190301], ...], "冒险者铭牌": [...]}`，每条记录的第三项为贴图资源 ID。
- **`preview_json`**：包含 `kind`（`equipment` / `weapon` / `heldProp` / `facewear` / `mount` / `companion` / `ornament` / `barding` / `indoor` / `outdoor` / `customize` / `emote` / `outfit`）与对应模型键；其中 `outfit` 只存成员 `itemIds`，SSR 渲染时动态回查成员装备的 `preview_json`。

## 主要消费者

- **Astro SSR**：物品目录分页（`ORDER BY id LIMIT ? OFFSET ?`）、物品详情页与幻化套装成员拼装。
- **`prepare.py`**：生成浏览器目录搜索 `index.json` 与 `filters.json`。
- **`tools/db-assets`**：读取 `icon`、`portrait_json`、`orchestrion`、`preview_json` 决定从客户端提取哪些二进制资产。
- **`profiles/market.json`**：由 `id`、`name`、`icon`、`hq` 及可交易物品的 `search_category`（`c`）、`item_level`（`il`）、`rarity`（`ra`，> 1 时输出）与可穿戴装备的 `equip_level`（`el`）、`job_category`（`jc`），并结合配方（`r`）与获取来源（`s`）投影导出给 `market.icexiv.top`。
