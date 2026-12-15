#import "notist/ssg": Page;
@!Page { title: "物品分流与核验", template: "book", description: "按原表核对每件物品的预览配方和解锁目标。" }
#import "pele" as pele;
#import "../_components/item-routes/lib.not" as item_routes;

# 物品分流与核验

## 当前预览配方分流

流宽表示物品数。一件 `Item` 只计一次。一本教材关联的多个动作、一套幻化装备里的多个部件都归在同一件物品下。

#pele.diagram(read_text(p"../_data/item-preview.sankey"))

本图按 DB 导出的配方计数。[物品分流全表](#物品分流全表)列出每件物品的导出目标和原表核对结果。

## 装备与家具

橙色方框是游戏表，蓝色胶囊是物品类型。

#pele.diagram(r#"""
---
config:
  flowchart:
    nodeSpacing: 16
    rankSpacing: 24
---
flowchart LR
    item["Item"]
    item --> gear["装备模型字段"]
    item -->|"套装 Item ID"| setTable["MirageStoreSetItem"]
    setTable -->|"MainHand…Ring 非零成员"| member["装备 Item"] --> gear
    item -->|AdditionalData| glasses["Glasses"]
    item -->|反查| furniture["HousingFurniture"] --> indoorType(["室内家具"])
    item -->|反查| yard["HousingYardObject"] --> outdoorType(["室外庭具"])

    gear ---> weaponType(["武器 / 盾牌"])
    gear ---> armorType(["防具"])
    gear ---> accessoryType(["首饰"])
    gear ---> propType(["手持道具"])
    glasses ---> glassesType(["面部配饰"])

    weaponType --> mdl["物品模型 .mdl"]
    armorType --> mdl
    accessoryType --> mdl
    propType --> mdl
    glassesType --> mdl
    indoorType --> sgb["家具场景 .sgb"]
    outdoorType --> sgb

    classDef itemType fill:#e8f2fa,stroke:#6894b5,color:#1d405b,stroke-width:1.5px
    class weaponType,armorType,accessoryType,propType,glassesType,indoorType,outdoorType itemType
    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class item,member,setTable,glasses,furniture,yard gameSheet
"""#)

**装备**读取 `ModelMain`、`ModelSub` 和 `EquipSlotCategory`。防具和首饰还要结合预览种族选部件；无装备槽的 `w9901` 手持道具走单独规则。

**幻化套装**按套装物品 ID 查 `MirageStoreSetItem`。本版 1,145 套，每套 2～9 件，共 6,683 条成员引用。例如 `#45094 梦幻套装` 引用 `#2642 梦幻帽`、`#2965 梦幻装`、`#3747 梦幻靴`。[套装原表](https://github.com/thewakingsands/ffxiv-datamining-cn/blob/ae29be8b21a32329e3356709422427540bf7e364/MirageStoreSetItem.csv#L18)

## 解锁与动作

以下按国服 CSV `ae29be8` 中物品**使用后实际解锁的目标**画线。DB 当前导出的配方可在下方全表逐件对照。

#pele.diagram(r#"""
---
config:
  flowchart:
    nodeSpacing: 16
    rankSpacing: 24
---
flowchart LR
    item["Item"] --> action["ItemAction"]
    action -->|"1322 · Data0"| mount["Mount"] --> mountType(["坐骑 · 356 件"])
    action -->|"853 · Data0"| companion["Companion"] --> companionType(["宠物 · 584 件"])
    action -->|"1013 · Data0"| buddy["BuddyEquip"] --> bardingType(["鸟甲 · 104 件"])
    action -->|"20086 · Data0"| ornament["Ornament"]
    ornament --> ornamentType(["时尚配饰 · 52 件"])
    ornament -.->|"4 款旧眼镜 · 客户端迁移配对"| glasses["Glasses"]
    action -->|"37312 · Item.AdditionalData · 61 件"| glasses
    glasses --> facewear(["面部配饰 · 65 件"])
    mountType --> model["ModelChara"]
    companionType --> model
    ornamentType --> model
    model --> mdl["物品模型 .mdl"]
    bardingType -->|"头、身、腿的有效部件"| mdl
    facewear -->|"眼镜款式与模型"| mdl

    classDef itemType fill:#e8f2fa,stroke:#6894b5,color:#1d405b,stroke-width:1.5px
    class mountType,companionType,ornamentType,bardingType,facewear itemType
    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class item,action,mount,companion,ornament,buddy,model,glasses gameSheet
"""#)

其中 2 个宠物主记录的模型号为零，DB 为光之战偶和袖珍领袖各展开 3 种外形。104 件鸟甲对应 101 套部件，普通版和特制版可以共用一套。

**虚线表示四款旧眼镜的迁移配对。** 旧道具的 `ItemAction.Action=20086` 仍引用 `Ornament`。DB 把这四个旧配饰编号映射到对应的 `Glasses` 基础色记录。核验另读取同款新道具的 `Item.AdditionalData`，对照两件物品的目标是否一致。

| 眼镜 | 旧 Item → Ornament | 新 Item → Glasses（基础色） |
|---|---|---|
| 椭圆眼镜 | 36345 → 22 | 44259 → 1 |
| 金边墨镜 | 37486 → 25 | 44260 → 13 |
| 经典眼镜 | 37487 → 26 | 44261 → 25 |
| 玫瑰色眼镜 | 40364 → 32 | 44262 → 37 |

国服客户端 `2026.11.25.0000.0000` 在时尚配饰列表里跳过这四个旧编号。它检查新道具能否使用时，会同时对照旧配饰和新款式的解锁状态。已有旧配饰且尚无新款式时，提示去失物管理人免费领取。[游戏提示 #10598](https://github.com/thewakingsands/ffxiv-datamining-cn/blob/ae29be8b21a32329e3356709422427540bf7e364/LogMessage.csv#L10999-L11001)

对于**背包里尚未使用的旧道具**，官方说明确认使用后可获得同款面部配饰。本次只做了客户端静态核对，服务器处理这次使用时具体写入哪些解锁标记，仍未验证。[官方 7.0 更新说明](https://na.finalfantasyxiv.com/lodestone/topics/detail/d7db61f938f9cea65e4c5cd261918edb036b3004/)

### 2633 的共用解锁动作

#pele.diagram(r#"""
---
config:
  flowchart:
    nodeSpacing: 16
    rankSpacing: 24
---
flowchart LR
    action["ItemAction 2633<br/>289 件"] -->|"Data0 = UnlockLink"| emote["Emote"]
    emote --> emoteType(["动作教材 · 147 本"])
    emoteType --> timeline["ActionTimeline.Key"] --> tmb["入口 TMB"]
    action -->|"Data0 = 解锁条件"| speedTable["MountSpeed"] --> speed(["详细地图 · 51 张"])
    action -->|"Data0 = UnlockLink"| voiceTable["EmjVoiceNpc"] --> voice(["方城金句集 · 14 本"])
    action -->|"Item.ID = HintItem"| customize["CharaMakeCustomize"] --> appearance(["发型、面妆 · 53 件"])
    action -->|"其余用途"| other(["其他 · 24 件"])

    classDef itemType fill:#e8f2fa,stroke:#6894b5,color:#1d405b,stroke-width:1.5px
    class emoteType,speed,voice,appearance,other itemType
    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class action,emote,speedTable,voiceTable,customize,timeline gameSheet
"""#)

四个具名分支在本版两两互斥。147 本教材关联 172 条 Emote，其中 168 条有玩家指令，另 4 条是无独立指令的关联变体。一本教材可以解锁多个动作，例如「看书」的解锁键 `70` 同时关联 `#207 看书` 和 `#296 认真看书`。

DB 按 `Emote.UnlockLink = ItemAction.Data0` 找到该教材解锁的全部动作。`Data1` 指向使用物品的提示模板，由模板解释 `Data2`。例如同一个 `63`，在「练武」提示中查 `Emote`，在「库尔札斯中央高地详细地图」提示中查 `PlaceName`。[动作提示](https://github.com/thewakingsands/ffxiv-datamining-cn/blob/ae29be8b21a32329e3356709422427540bf7e364/LogMessage.csv#L5418) · [地图提示](https://github.com/thewakingsands/ffxiv-datamining-cn/blob/ae29be8b21a32329e3356709422427540bf7e364/LogMessage.csv#L1348)

## 物品分流全表

取 `Item.csv` 中 ID 非零且有名称的全部物品。**规则重算**比对 DB 构建代码生成的预览配方、解锁分类与 `icexiv.sqlite`（`items` 表）。**原表目标核对**按上述游戏表关联和迁移配对，逐件比对预览分支和目标。教材分别核对可选动作与附属变体，套装核对全部成员 ID。点开物品可查看依据。模型、材质和动作播放另按场景实测。

#item_routes.table("../item-routes.json.gz")

复测时，在 DB 仓库运行 `python3 scripts/audit_item_routes.py --csv-dir /path/to/datamining-cn --data-dir cdn/data`。核验结果直接写入 `icexiv.sqlite` 的 [`item_routes`](../database/item_routes.md) 表与 `meta['item_routes_source_json']`；编译文档时，[`scripts/prepare_documents.py`](../database/item_routes.md) 导出 `static/docs/item-routes.json.gz`，Notist 扩展 `item-preview-flow` 则读取同一表将桑基图源码注入虚拟文件 `_data/item-preview.sankey`。
