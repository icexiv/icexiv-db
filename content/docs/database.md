#import "notist/ssg": Page;
@!Page { title: "数据库总览", template: "book", description: "IceXIV DB 单一权威只读 SQLite 数据库 icexiv.sqlite 的总体架构、设计原则与表索引。" }
#import "pele" as pele;

# 数据库总览

`icexiv.sqlite` 是 IceXIV 生态中游戏结构化数据的**单一权威事实源**（Single Source of Truth）。由阶段 1（`scripts/db_data/` 与 `scripts/audit_item_routes.py`）从国服解包表 `ffxiv-datamining-cn`（`exd-schema` 分支）构建并发布至 CDN `/data/icexiv.sqlite`，随 `manifest.json` 校验分发。各页面 Tab 与上游 EXDSchema CSV 表之间的完整实体关联见 [上游 CSV 实体关系](database/relationship.md)。

#pele.diagram(r#"""
flowchart TB
    csv["datamining-cn CSVs + sources/reference.json"] --> build["阶段 1：scripts/db_data + audit_item_routes"]
    build --> sqlite["TOS /data/icexiv.sqlite（唯一权威库）"]
    build --> market["TOS /data/profiles/market.json（市场子站轻量导出）"]
    sqlite --> ssr["Astro SSR 运行时直读（物品/配方/任务/分页 API）"]
    sqlite --> prepare["阶段 2：prepare.py（派生前端目录搜索索引）"]
    sqlite --> docs["Notist 文档（渲染分流桑基图与核验表）"]
    sqlite --> assets["tools/db-assets（提取游戏图标/肖像/乐谱/3D VFS）"]

    classDef db fill:#e8f3fc,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class sqlite db
"""#)

## 设计原则

1. **事实与视图分离**：`icexiv.sqlite` 只保存规范化的游戏领域事实与稳定索引，不混入特定前端框架的 HTML 片段、SVG 坐标或 UI 卡片文案。目录搜索索引（`index.json` / `filters.json`）、任务图布局坐标、消耗品详情文案均在消费端按需派生。
2. **只读发布优化**：构建完成前执行 `ANALYZE`、`PRAGMA journal_mode = DELETE` 与 `VACUUM`，保证文件紧凑、单文件无 WAL 伴生文件、任意消费端可直接以只读模式打开。
3. **主键与索引友好**：核心实体表以游戏原生整型 ID 作为 `INTEGER PRIMARY KEY`（rowid 别名，零额外索引开销）；字典与关联表使用 `WITHOUT ROWID` 降低页占用并提升主键前缀扫描性能。
4. **跨端复用**：Python 构站脚本（`sqlite3`）、Bun/Node Astro SSR（`bun:sqlite` / `node:sqlite`）、Rust 资产提取工具（`rusqlite`）以及外部工具均直接读取同一份文件。

## 表清单

| 分类 | 表名 | 说明 | 文档 |
| --- | --- | --- | --- |
| 元数据与字典 | `meta` | 数据集版本号、上游 commit、各领域来源摘要 | [meta](database/meta.md) |
| 元数据与字典 | `lookups` | 游戏枚举与名称字典（分类、部位、职业、染料、地点、NPC 等） | [lookups](database/lookups.md) |
| 物品 | `items` | 全部国服有名物品的基础属性、装备字段、消耗品、肖像与 3D 预览配方 | [items](database/items.md) |
| 制作与配方 | `recipes` | 生产配方主表（成品、生产职业、产量） | [recipes](database/recipes.md) |
| 部队合建 | `company_crafts` | 部队工坊合建序列（分阶段材料清单与解锁设计图） | [company_crafts](database/company_crafts.md) |
| 采集与钓鱼 | `gathering_points` / `fishing_spots` | 采矿/园艺采集点（坐标、限时窗与传承录）及常规/刺鱼/海钓钓场 | [gathering_points](database/gathering_points.md)、[fishing_spots](database/fishing_spots.md) |
| 雇员与理符 | `retainer_tasks` / `leves` | 雇员筹集委托（5 档产出与属性阈值）及完整理符实体（接取/交纳 NPC、野外坐标、钓场、前置解锁任务、塔罗牌贴图、4 大子类详情、奖励池与制作交纳） | [retainer_tasks](database/retainer_tasks.md)、[leves](database/leves.md) |
| 商店与兑换 | `shops` / `shop_npcs` / `shop_trades` | 全量 NPC 商店、交互点位坐标与原子兑换规则（金币/神典石/工票/军票/收藏品/回收/鉴定等） | [shops](database/shops.md) |
| NPC | `npcs` / `npc_locations` | 全部有名交互 NPC（ENpc）的身份、种族体型、外观穿搭、气泡台词、九宫幻卡、老主顾与地图坐标 | [npcs](database/npcs.md) |
| 情感动作 | `emotes` / `emote_sources` | 全部有效玩家情感动作的分类、中英文斜杠指令、演出日志、时间轴变体与原生获取途径（初始/演技教材/任务/成就/提示） | [emotes](database/emotes.md) |
| 地图 | `maps` | 游戏地图缩放参数、底图纹理标识与以太之光/都市传送网标注 | [maps](database/maps.md) |
| 物品关系 | `item_relations` | 统一双向关系边表（配方产物/材料、秘籍解锁、部队合建、采集、钓鱼/刺鱼、雇员筹集、理符奖励/交纳、商店购买、NPC 兑换、任务奖励/货币/神典石/交纳、成就奖励、九宫幻卡、幻化套装打包） | [item_relations](database/item_relations.md) |
| 成就 | `achievements` | 全量有名成就基础元数据（名称、描述、点数、分类、大类与称号引用） | [achievements](database/achievements.md) |
| 关联装备 | `gear_groups` / `gear_group_members` | 同套装、幻化套装成员、同模型装备分组 | [gear_groups](database/gear_groups.md) |
| 任务 | `quests` | 国服任务主表（完成目标与每步坐标、接取条件、昔日重现、非物品/解锁奖励、流程文本与剧情排序） | [quests](database/quests.md) |
| 任务 | `quest_dialogues` | 按任务主键分表存储的 NPC 对话、系统提示与选项剧本 | [quest_dialogues](database/quest_dialogues.md) |
| 任务 | `quest_links` | 任务前置与锁定条件关系边表（支持正反向查询后续任务） | [quest_links](database/quest_links.md) |
| 任务 | `quest_series` | 含 2 个及以上任务的任务系列目录 | [quest_series](database/quest_series.md) |
| 副本 | `duties` | 核心 PVE 副本与任务关联副本目录（类型、等级、装等、资料片、前置副本与封面图） | [duties](database/duties.md) |
| 副本 | `quest_duties` | 任务与副本的多对多有向关系边表（开启并通关 / 完成解锁 / 前置通关） | [quest_duties](database/quest_duties.md) |
| 任务 | `quest_battles` | 任务内置单人任务战斗表（整合 `ContentType = 7` 任务战斗与 `QuestBattle.csv`） | [quest_battles](database/quest_battles.md) |
| 核验审计 | `item_routes` | 全量物品 3D 预览分流回放与独立证据核验结果 | [item_routes](database/item_routes.md) |
