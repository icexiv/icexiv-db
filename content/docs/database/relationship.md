#import "notist/ssg": Page;
@!Page { title: "上游 CSV 实体关系", template: "book", description: "按站内各 Tab 梳理上游 EXDSchema CSV 表之间的主键/外键关联与 SQLite 落表映射。" }
#import "pele" as pele;

# 上游 CSV 实体关系（按 Tab 梳理）

本文档按站点导航中的各个功能板块（Tab），梳理上游 `ffxiv-datamining-cn`（`exd-schema` 分支）游戏原表之间的实体关联，以及它们在 `icexiv.sqlite` 中的落表路径。

图中节点颜色约定：

- **橙色方框**：上游 EXDSchema 游戏原表（`.csv`）
- **蓝色圆角框**：`icexiv.sqlite` 规范化事实表

---

## 全局跨 Tab 核心实体枢纽

全站数据围绕七个核心游戏主键互相咬合：**物品（`Item.#`）**、**任务（`Quest.#`）**、**理符（`Leve.#`）**、**副本（`ContentFinderCondition.#` / `InstanceContent.#`）**、**地图与点位（`Map.#` / `Level.#`）**、**NPC（`ENpcResident.#` / `ENpcBase.#`）**、以及 **情感动作（`Emote.#`）**。

#pele.diagram(r#"""
flowchart LR
    item["Item.csv"]
    recipe["Recipe.csv"]
    shop["GilShop / SpecialShop / ..."]
    quest["Quest.csv"]
    leve["Leve.csv"]
    duty["ContentFinderCondition / InstanceContent"]
    npc["ENpcResident / ENpcBase"]
    map["Level / Map / MapMarker"]
    emote["Emote / TextCommand"]

    item ---|"成品 / 材料 / 秘籍"| recipe
    item ---|"商品 / 货币 / 消耗"| shop
    item ---|"奖励 / 交纳 / 剧情引用"| quest
    item ---|"理符奖励 / 制作交纳"| leve
    item ---|"演技教材 (ItemAction=2633)"| emote
    quest ---|"EmoteReward / BannerCondition"| emote
    quest ---|"开启 / 解锁 / 前置 / 单人战"| duty
    quest ---|"发布 / 交付 / 交纳"| npc
    leve ---|"发行官 / 交纳 NPC"| npc
    leve ---|"据点解锁前置任务"| quest
    leve ---|"接取 / 交纳 / 目标点坐标"| map
    npc ---|"ENpcData0..31 商店图谱"| shop
    npc ---|"Level.Object 坐标"| map
    quest ---|"IssuerLocation / ToDoLocation"| map
    npc -.->|"穿戴装备同款反查"| item

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class item,recipe,shop,quest,leve,duty,npc,map,emote gameSheet
"""#)

---

## 一、物品图鉴（`/items/`）

物品图鉴展示物品基础属性、装备与消耗品效果、肖像套件、3D 预览、制作配方、NPC 商店/兑换与任务来源用途。上游 CSV 按职责分为四条子图：**主体与效果**、**3D 预览分流**、**生产配方**、**商店与地图坐标**。

### 1. 物品主体、装备、消耗品与肖像教材

#pele.diagram(r#"""
flowchart LR
    item["Item"]
    uic["ItemUICategory"]
    slot["EquipSlotCategory"]
    jobcat["ClassJobCategory"]
    job["ClassJob"]
    stain["Stain"]
    action["ItemAction"]
    food["ItemFood"]
    bp["BaseParam"]
    status["Status"]
    orch["OrchestrionPath"]
    bcond["BannerCondition"]
    gcva["GameConditionValueArray"]
    banner["BannerBg / Frame / Decoration / Timeline"]
    card["CharaCardBase / Decoration / Header"]
    act["Action"]

    item -->|ItemUICategory| uic
    item -->|EquipSlotCategory| slot
    item -->|ClassJobCategory| jobcat
    jobcat -->|职业位掩码| job
    item -->|AdditionalData| orch
    item -->|ItemAction| action
    action -->|"844/845/846 · Data1"| food
    food -->|"BaseParam0..2"| bp
    action -->|"842 · Data0..1"| status
    action -->|"29459 / 2633"| bcond
    bcond -->|"UnlockType1=11 · UnlockCriteria10"| gcva
    banner -->|UnlockCondition| bcond
    card -->|UnlockCondition| bcond
    banner -->|"BannerTimeline.AdditionalData"| act

    item --> tItems(["items"])
    uic --> tLookups(["lookups"])
    slot --> tLookups
    jobcat --> tLookups
    stain --> tLookups

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class item,uic,slot,jobcat,job,stain,action,food,bp,status,orch,bcond,gcva,banner,card,act gameSheet
    class tItems,tLookups dbTable
"""#)

### 2. 3D 预览与外观分流

完整分流计数与语义核验见 [物品分流与核验](../renderer/routing.md)，此处仅列出参与 `items.preview_json`、`gear_groups` 与 `item_routes` 的上游表关联：

#pele.diagram(r#"""
flowchart LR
    item["Item"]
    mset["MirageStoreSetItem"]
    hf["HousingFurniture"]
    hy["HousingYardObject"]
    cmc["CharaMakeCustomize"]
    action["ItemAction"]
    mount["Mount"]
    comp["Companion"]
    orn["Ornament"]
    mc["ModelChara"]
    buddy["BuddyEquip"]
    glasses["Glasses"]
    emote["Emote"]
    atl["ActionTimeline"]
    ms["MountSpeed"]
    emj["EmjVoiceNpc"]
    tt["TerritoryType"]

    item -->|"套装 ID"| mset
    mset -->|"MainHand..Ring"| item
    item -->|"反查 Item"| hf
    item -->|"反查 Item"| hy
    item -->|"反查 HintItem"| cmc
    item -->|"ItemAction"| action
    item -->|"37312 · AdditionalData"| glasses
    action -->|"1322 · Data0"| mount --> mc
    action -->|"853 · Data0"| comp --> mc
    action -->|"20086 · Data0"| orn --> mc
    orn -.->|"4 款旧眼镜迁移"| glasses
    action -->|"1013 · Data0"| buddy
    action -->|"2633 · Data0 = UnlockLink"| emote -->|"ActionTimeline0..*"| atl
    action -->|"2633 · Data0"| ms
    ms -.->|"核验地名"| tt
    action -->|"2633 · Data0"| emj

    item --> tItems(["items.preview_json"])
    mset --> tGear(["gear_groups / gear_group_members"])
    item --> tRoutes(["item_routes"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class item,mset,hf,hy,cmc,action,mount,comp,orn,mc,buddy,glasses,emote,atl,ms,emj,tt gameSheet
    class tItems,tGear,tRoutes dbTable
"""#)

### 3. 生产配方与秘籍

#pele.diagram(r#"""
flowchart LR
    recipe["Recipe"]
    rlt["RecipeLevelTable"]
    item["Item"]
    action["ItemAction"]

    recipe -->|"ItemResult / Ingredient0..7"| item
    recipe -->|"RecipeLevelTable"| rlt
    item -->|"ItemAction"| action
    action -->|"2136 · Data0 = SecretRecipeBook"| recipe

    recipe --> tRecipes(["recipes"])
    recipe --> tRel(["item_relations (recipe / recipe_book)"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class recipe,rlt,item,action gameSheet
    class tRecipes,tRel dbTable
"""#)

### 4. NPC 商店、兑换与地图点位

商店链路先从 `ENpcBase` / `EObj` / `FateShop` 出发，经由多层交互路由表递归定位到具体商店表，再关联 `Level` + `Map` + `MapMarker` + `Aetheryte` 生成交互地图点位：

#pele.diagram(r#"""
flowchart LR
    enpcBase["ENpcBase"]
    enpcRes["ENpcResident"]
    eobj["EObj / EObjName"]
    fate["FateShop"]

    router["TopicSelect / PreHandler / CustomTalk*"]
    incl["InclusionShop -> Category -> Series"]

    gil["GilShop + GilShopItem"]
    spec["SpecialShop + TomestonesItem"]
    gc["GCShop + GCScripShopCategory + GCScripShopItem"]
    fcc["FccShop"]
    disp["DisposalShop + DisposalShopItem"]
    coll["CollectablesShop* (Item / Group / Refine / Reward*)"]
    scriptShop["AnimaWeapon5TradeItem / HWDGathererInspection* / LotteryExchangeShop"]
    gather["GatheringItem / FishParameter"]
    ach["Achievement"]

    level["Level"]
    map["Map"]
    marker["MapMarker + Aetheryte + PlaceName"]

    enpcBase -->|"同主键 #"| enpcRes
    enpcBase -->|"ENpcData0..31"| router
    eobj -->|"EObj.Data"| router
    enpcBase -->|"同主键 #"| fate
    router --> incl
    router --> gil
    router --> spec
    router --> gc
    router --> fcc
    router --> disp
    router --> coll
    incl --> spec
    fate --> spec
    scriptShop -->|"HWD 原料映射"| gather
    gil -->|"AchievementRequired"| ach
    spec -->|"Item*AchievementUnlock"| ach

    enpcBase -->|"Level.Object"| level -->|"Level.Map"| map
    eobj -->|"Level.Object"| level
    map -->|"MapMarkerRange / PlaceName"| marker

    gil --> tShops(["shops / shop_npcs / shop_trades"])
    spec --> tShops
    gc --> tShops
    fcc --> tShops
    disp --> tShops
    coll --> tShops
    scriptShop --> tShops
    tShops --> tRel(["item_relations (shop_gil / shop_exchange)"])
    map --> tMaps(["maps"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class enpcBase,enpcRes,eobj,fate,router,incl,gil,spec,gc,fcc,disp,coll,scriptShop,gather,ach,level,map,marker gameSheet
    class tShops,tRel,tMaps dbTable
"""#)

### 物品 Tab 上游 CSV 速查

| 子模块 | 涉及 CSV | 核心连接键 | SQLite 落表 |
| --- | --- | --- | --- |
| 物品基础与字典 | `Item`、`ItemUICategory`、`ClassJob`、`ClassJobCategory`、`EquipSlotCategory`、`Stain`、`OrchestrionPath` | `Item.#`、`ItemUICategory`、`EquipSlotCategory`、`ClassJobCategory`、`AdditionalData` | [`items`](items.md)、[`lookups`](lookups.md) |
| 消耗品与肖像 | `ItemAction`、`ItemFood`、`BaseParam`、`Status`、`BannerCondition`、`GameConditionValueArray`、`Banner*`、`CharaCard*`、`Action` | `Item.ItemAction`、`ItemAction.Data0/1`、`BannerCondition.UnlockCriteria10` | [`items`](items.md)（`consumable_json` / `portrait_json`） |
| 3D 预览与分组 | `MirageStoreSetItem`、`Mount`、`Companion`、`Ornament`、`ModelChara`、`BuddyEquip`、`Glasses`、`HousingFurniture`、`HousingYardObject`、`CharaMakeCustomize`、`Emote`、`ActionTimeline`、`MountSpeed`、`EmjVoiceNpc`、`TerritoryType`、`LogMessage` | `ModelMain/Sub`、`ItemAction.Data0`、`HintItem`、`UnlockLink` | [`items`](items.md)（`preview_json`）、[`gear_groups`](gear_groups.md)、[`item_relations`](item_relations.md)（`mirage_outfit`）、[`item_routes`](item_routes.md) |
| 制作配方 | `Recipe`、`RecipeLevelTable`、`ItemAction`（`2136`） | `Recipe.ItemResult`、`Ingredient0..7`、`RecipeLevelTable`、`SecretRecipeBook` | [`recipes`](recipes.md)、[`item_relations`](item_relations.md) |
| 部队合建 | `CompanyCraftSequence`、`CompanyCraftPart`、`CompanyCraftProcess`、`CompanyCraftSupplyItem`、`CompanyCraftDraft`、`CompanyCraftDraftCategory`、`CompanyCraftType` | `ResultItem`、`CompanyCraftPart0..7`、`CompanyCraftProcess0..2`、`SupplyItem0..11`、`CompanyCraftDraft` | [`company_crafts`](company_crafts.md)、[`item_relations`](item_relations.md)（`company_craft`） |
| 采矿与园艺采集 | `GatheringItem`、`GatheringItemLevelConvertTable`、`GatheringPointBase`、`GatheringPoint`、`GatheringPointTransient`、`GatheringRarePopTimeTable`、`ExportedGatheringPoint`、`GatheringSubCategory` | `GatheringItem.Item`、`GatheringPointBase.Item0..7`、`GatheringPoint.GatheringPointBase`、`ExportedGatheringPoint.#`、`GatheringSubCategory.Item` | [`gathering_points`](gathering_points.md)、[`item_relations`](item_relations.md)（`gathering`）、[`maps`](maps.md) |
| 钓鱼、刺鱼与海钓 | `FishParameter`、`FishingSpot`、`SpearfishingItem`、`SpearfishingNotebook`、`IKDFishParam`、`FishingNoteInfo`、`GatheringPointBase`、`GatheringSubCategory` | `FishParameter.Item/FishingSpot`、`FishingSpot.Item0..9`、`SpearfishingItem.Item/SpearfishingNotebook`、`IKDFishParam.Fish`、`FishingNoteInfo.Item` | [`fishing_spots`](fishing_spots.md)、[`item_relations`](item_relations.md)（`fishing`）、[`maps`](maps.md) |
| 雇员筹集委托 | `RetainerTask`、`RetainerTaskNormal`、`RetainerTaskParameter` | `RetainerTask.Task`、`RetainerTaskNormal.Item`、`RetainerTask.RetainerTaskParameter` | [`retainer_tasks`](retainer_tasks.md)、[`item_relations`](item_relations.md)（`retainer`） |
| 理符奖励与交纳 | `Leve`、`LeveRewardItem`、`LeveRewardItemGroup`、`CraftLeve`、`LeveAssignmentType`、`LeveClient`、`LeveVfx`、`LeveString`、`GuildleveAssignment`、`Town`、`GatheringLeve*`、`BattleLeve*`、`CompanyLeve*` | `Leve.LeveRewardItem`、`LeveRewardItemGroup.Item0..8`、`CraftLeve.Leve/Item0..3`、`Leve.DataId`、`Leve.LevelLevemete`、`GuildleveAssignment` | [`leves`](leves.md)、[`item_relations`](item_relations.md)（`leve`）、[`lookups`](lookups.md)（`leve_assignment_types` / `towns`） |
| 商店与兑换 | `ENpcBase`、`ENpcResident`、`EObj`、`EObjName`、`TopicSelect`、`PreHandler`、`CustomTalk*`、`ArrayEventHandler`、`WKSTreasure`、`InclusionShop*`、`FateShop`、`GilShop*`、`SpecialShop`、`TomestonesItem`、`GCShop`、`GCScripShop*`、`FccShop`、`DisposalShop*`、`CollectablesShop*`、`AnimaWeapon5TradeItem`、`HWDGathererInspection*`、`GatheringItem`、`FishParameter`、`LotteryExchangeShop`、`Achievement` | `ENpcData0..31`、`Item*Item*`、`Item*ItemCost*`、`Item*CostType*` | [`shops`](shops.md)、[`item_relations`](item_relations.md)、[`lookups`](lookups.md) |
| 成就奖励与九宫幻卡 | `Achievement`、`AchievementCategory`、`AchievementKind`、`Title`、`TripleTriad`、`TripleTriadCardResident`、`TripleTriadCompetition`、`Fate`、`ItemAction`（`3357`） | `Achievement.Item`、`TripleTriad.ItemPossibleReward0..3`、`TripleTriadCardResident.AcquisitionType/Acquisition` | [`achievements`](achievements.md)、[`item_relations`](item_relations.md)（`achievement` / `triple_triad`）、[`lookups`](lookups.md) |
| 地图与坐标 | `Level`、`Map`、`MapMarker`、`Aetheryte`、`PlaceName`、`TerritoryType`、`ExportedGatheringPoint`、`FishingSpot`、`SpearfishingNotebook` | `Level.Object`、`Level.Map`、`TerritoryType.Map`、`Map.MapMarkerRange`、`MapMarker.DataType/DataKey` | [`maps`](maps.md)、[`shops`](shops.md)（`shop_npcs`）、[`gathering_points`](gathering_points.md)、[`fishing_spots`](fishing_spots.md) |

---

## 二、任务图鉴（`/quests/`）

任务图鉴以 `Quest.csv` 为中心，融合任务剧情树、星图依赖边、步骤与剧本对话、多态物品奖惩、非物品解锁、关联副本与单人任务战斗。

### 1. 任务主体、分类树、前置链与步骤对话

#pele.diagram(r#"""
flowchart LR
    quest["Quest"]
    genre["JournalGenre"]
    cat["JournalCategory"]
    exp["ExVersion"]
    place["PlaceName"]
    fest["Festival"]
    stree["ScenarioTree"]
    qch["QuestChapter -> QuestRedoChapterUI"]
    addc["QuestAcceptAdditionCondition"]
    qtext["quest/*/*.csv"]
    refs["Item / EventItem / EObjName / BNpcName"]
    npc["ENpcResident"]
    lvl["Level -> Map"]

    quest -->|JournalGenre| genre -->|JournalCategory| cat
    quest -->|Expansion| exp
    quest -->|PlaceName| place
    quest -->|Festival| fest
    quest -->|"同主键 #"| stree
    quest -->|"反查 Quest"| qch
    quest -->|"PreviousQuest0..2 / QuestLock0..1"| quest
    addc -->|"额外前置任务"| quest
    quest -->|"后缀 5 位编号 + 65536"| qtext
    qtext -.->|"Sheet(...) 文本内联引用"| refs
    quest -->|"IssuerStart / TargetEnd"| npc
    quest -->|"IssuerLocation / TodoParams*ToDoLocation0"| lvl

    quest --> tQuests(["quests / quest_series"])
    qtext --> tDlg(["quest_dialogues"])
    addc --> tLinks(["quest_links"])
    quest --> tLinks

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class quest,genre,cat,exp,place,fest,stree,qch,addc,qtext,refs,npc,lvl gameSheet
    class tQuests,tDlg,tLinks dbTable
"""#)

### 2. 接取条件、多态奖励与交纳物品

`Quest.ItemRewardType` 决定 `Reward0..6` 槽位的含义：`1/3/5` 直指 `Item.#`，`6` 指向 `QuestClassJobReward`（按职业发奖/换装），`7` 指向 `BeastRankBonus`（按部族声望分档发货币）。

#pele.diagram(r#"""
flowchart LR
    quest["Quest"]
    item["Item"]
    cjr["QuestClassJobReward"]
    brb["BeastRankBonus"]
    cjs["QuestClassJobSupply"]
    pg["ParamGrow"]
    tome["TomestonesItem"]
    other["QuestRewardOther / Emote / Action / GeneralAction"]
    unlocks["MountSpeed + TerritoryType / GilShop"]
    conds["ClassJob / GrandCompany + GCRank* / BeastTribe + Rank / SatisfactionNpc / DeliveryQuest / Mount"]

    quest -->|"ItemRewardType 1/3/5 · Reward0..6 / Catalyst / Optional"| item
    quest -->|"ItemRewardType 6 · Reward0..6"| cjr --> item
    quest -->|"ItemRewardType 7 · Reward0..6"| brb --> item
    quest -->|"QuestClassJobSupply"| cjs --> item
    quest -->|"QuestParams*ScriptInstruction = RITEM*"| item
    quest -->|"ClassJobLevel0 / LevelMax + ExpFactor"| pg
    quest -->|"TomestoneReward"| tome --> item
    quest -->|"Emote / Action / GeneralAction / OtherReward"| other
    quest -->|"反查 Quest 解锁"| unlocks
    quest -->|"接取条件字段"| conds

    item --> tRel(["item_relations (quest)"])
    pg --> tQuests(["quests.rewards_json / requirements_json"])
    other --> tQuests
    unlocks --> tQuests
    conds --> tLookups(["lookups"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class quest,item,cjr,brb,cjs,pg,tome,other,unlocks,conds gameSheet
    class tRel,tQuests,tLookups dbTable
"""#)

### 3. 关联副本与单人任务战斗

#pele.diagram(r#"""
flowchart LR
    quest["Quest"]
    cfc["ContentFinderCondition"]
    ctype["ContentType"]
    tt["TerritoryType"]
    ic["InstanceContent"]
    qb["QuestBattle"]

    cfc -->|"ContentLinkType=1 · Content"| ic
    cfc -->|ContentType| ctype
    cfc -->|TerritoryType| tt
    ic -->|"ReqInstance 前置副本"| ic

    quest -->|"InstanceContentUnlock / 反查 CFC.UnlockCriteria"| cfc
    quest -->|"InstanceContent0..2 / COMPLETED_CONTENTS_01"| ic
    quest -->|"INSTANCEDUNGEON* / CONTENT_START"| ic
    quest -->|"QUESTBATTLE* -> ContentType=7"| ic
    quest -->|"QUESTBATTLE* -> 1..200 旧架构"| qb

    cfc --> tDuties(["duties"])
    ic --> tDuties
    quest --> tQD(["quest_duties"])
    quest --> tQB(["quest_battles"])
    qb --> tQB

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class quest,cfc,ctype,tt,ic,qb gameSheet
    class tDuties,tQD,tQB dbTable
"""#)

### 任务 Tab 上游 CSV 速查

| 子模块 | 涉及 CSV | 核心连接键 | SQLite 落表 |
| --- | --- | --- | --- |
| 主体、分类与剧本 | `Quest`、`quest/*/*.csv`、`JournalGenre`、`JournalCategory`、`ExVersion`、`PlaceName`、`Festival`、`ScenarioTree`、`QuestChapter`、`QuestRedoChapterUI`、`EventItem`、`EObjName`、`BNpcName`、`ENpcResident` | `Quest.#`、`JournalGenre`、`ScenarioTree.#`、`QuestChapter.Quest` | [`quests`](quests.md)、[`quest_dialogues`](quest_dialogues.md)、[`quest_series`](quest_series.md) |
| 前置与锁定边 | `Quest`（`PreviousQuest0..2`、`Unknown7`、`QuestLock0..1`）、`QuestAcceptAdditionCondition` | `PreviousQuest0..2`、`QuestAcceptAdditionCondition.#` | [`quest_links`](quest_links.md) |
| 奖励与交纳 | `QuestClassJobReward`、`QuestClassJobSupply`、`BeastRankBonus`、`ParamGrow`、`TomestonesItem`、`QuestRewardOther`、`Emote`、`Action`、`GeneralAction`、`MountSpeed`、`TerritoryType`、`GilShop` | `ItemRewardType`、`QuestClassJobSupply`、`RITEM*`、`ExpFactor` | [`item_relations`](item_relations.md)、[`quests`](quests.md) |
| 接取条件与坐标 | `ClassJob`、`GrandCompany`、`GCRank*MaleText`、`BeastTribe`、`BeastReputationRank`、`SatisfactionNpc`、`DeliveryQuest`、`Mount`、`Level`、`Map` | `IssuerLocation`、`TodoParams*ToDoLocation0`、`SatisfactionNpc`、`DeliveryQuest` | [`quests`](quests.md)、[`lookups`](lookups.md)、[`maps`](maps.md) |
| 副本与任务战斗 | `ContentFinderCondition`、`ContentType`、`TerritoryType`、`InstanceContent`、`QuestBattle` | `CFC.Content`、`CFC.UnlockCriteria`、`IC.ReqInstance`、`QUESTBATTLE*`、`INSTANCEDUNGEON*` | [`duties`](duties.md)、[`quest_duties`](quest_duties.md)、[`quest_battles`](quest_battles.md) |

---

## 三、NPC 图鉴（`/npcs/`）

NPC 图鉴严格以 `ENpcResident.#`（与 `ENpcBase.#` 1:1 同主键）收录全部有名交互 NPC（ENpc），不做隐式归并；同时复用现有商店、任务与地图关系，并补齐 NPC 外观穿搭、气泡台词、九宫幻卡与老主顾。

#pele.diagram(r#"""
flowchart LR
    enpcRes["ENpcResident"]
    enpcBase["ENpcBase"]
    npcEq["NpcEquip"]
    mc["ModelChara"]
    race["Race / Tribe"]
    stain["Stain"]
    balloon["Balloon"]
    item["Item"]
    level["Level -> Map"]
    tt["TripleTriad -> TripleTriadCard / Rule"]
    sat["SatisfactionNpc"]

    enpcRes <-->|"同主键 # (1:1)"| enpcBase
    enpcBase -->|ModelChara| mc
    enpcBase -->|"Race / Tribe / 26 字节 Customize"| race
    enpcBase -->|"NpcEquip 回退穿搭 + Glasses0..1"| npcEq
    enpcBase -->|"Dye / Dye2 (7.0 双染)"| stain
    npcEq -->|"Dye / Dye2"| stain
    enpcBase -->|"Balloon"| balloon
    enpcBase -.->|"Model* 反查玩家同款"| item
    npcEq -.->|"Model* 反查玩家同款"| item
    enpcBase -->|"Level.Object (Type=8)"| level
    enpcBase -->|"ENpcData0..31"| tt
    tt -->|"掉落卡牌 ItemPossibleReward0..3"| item
    sat -->|"SatisfactionNpc.Npc"| enpcRes

    enpcRes --> tNpcs(["npcs"])
    enpcBase --> tNpcs
    level --> tNpcLoc(["npc_locations"])
    tNpcs <-->|"actor_type='npc'"| tShops(["shops / shop_npcs"])
    tNpcs <-->|"issuer / target / turn_in"| tQuests(["quests"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class enpcRes,enpcBase,npcEq,mc,race,stain,balloon,item,level,tt,sat gameSheet
    class tNpcs,tNpcLoc,tShops,tQuests dbTable
"""#)

### NPC Tab 上游 CSV 速查

| 子模块 | 涉及 CSV | 核心连接键 | SQLite 落表 / 复用 |
| --- | --- | --- | --- |
| 身份与台词 | `ENpcResident`、`Balloon` | `ENpcResident.#`、`ENpcBase.Balloon` | [`npcs`](npcs.md) |
| 外观与穿搭 | `ENpcBase`、`NpcEquip`、`ModelChara`、`Race`、`Tribe`、`Stain` | `ENpcBase.ModelChara`、`NpcEquip`、26 字节 `Customize`、`Model*` + `Dye`/`Dye2`、`NpcEquip.Glasses0..1` | [`npcs`](npcs.md)、[`lookups`](lookups.md)（`races` / `tribes`） |
| 点位、商店、任务与理符 | `Level`（`Type=8`）、`Map`、`PlaceName` | `Level.Object = ENpcBase.#`、`shop_npcs.actor_id`、`quests.issuer / target`、`leves.issuer_npc_id / turnin_npc_id` | [`npcs`](npcs.md)（`npc_locations`）+ 直接反查 [`shops`](shops.md) / [`quests`](quests.md) / [`leves`](leves.md) / [`maps`](maps.md) |
| 九宫幻卡与老主顾 | `TripleTriad`、`TripleTriadCard`、`TripleTriadCardResident`、`TripleTriadCompetition`、`TripleTriadRule`、`Fate`、`SatisfactionNpc` | `ENpcBase.ENpcData0..31 -> TripleTriad.#`（含间接处理器）、`TripleTriadCardResident.Acquisition`、`SatisfactionNpc.Npc` | [`npcs`](npcs.md)（`triple_triad_json` / `satisfaction_json`）、[`item_relations`](item_relations.md)（`triple_triad`） |

---

## 四、情感动作图鉴（`/emotes/`）

情感动作图鉴以 `Emote.csv` 中满足 `Order > 0 AND TextCommand > 0 AND EmoteCategory IN (1, 2, 3)` 的有效玩家情感动作建立独立实体表 `emotes`，并通过 `emote_sources` 聚合纯游戏原生获取途径（初始自带、演技教材道具、任务直接奖励、肖像条件表 `BannerCondition` 解析出的成就与任务解锁，以及官方获取提示），同时支持与物品页和任务页双向互链。

#pele.diagram(r#"""
flowchart LR
    emote["Emote"]
    ecat["EmoteCategory"]
    emode["EmoteMode"]
    tc["TextCommand"]
    log["LogMessage"]
    atl["ActionTimeline"]
    item["Item + ItemAction (2633)"]
    quest["Quest (EmoteReward)"]
    bcond["BannerCondition (UnlockType1=5)"]
    bhint["BannerObtainHintType"]
    ach["Achievement"]
    cfc["ContentFinderCondition"]

    emote -->|EmoteCategory| ecat
    emote -->|EmoteMode| emode
    emote -->|TextCommand| tc
    emote -->|"LogMessageTargeted / Untargeted"| log
    emote -->|"ActionTimeline0..6"| atl
    item -->|"Data0 = UnlockLink"| emote
    quest -->|EmoteReward| emote
    bcond -->|"UnlockCriteria10 = Emote.#"| emote
    bcond -->|UnlockHint| bhint
    bcond -->|"UnlockType2=11"| ach
    bcond -->|"UnlockType2=2"| quest
    bcond -->|"UnlockType2=32"| cfc

    emote --> tEmotes(["emotes"])
    ecat --> tLookups(["lookups (emote_categories)"])
    item --> tSources(["emote_sources"])
    quest --> tSources
    bcond --> tSources
    tSources <-->|"kind='item' 穿透商店/NPC/任务"| tRel(["item_relations"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class emote,ecat,emode,tc,log,atl,item,quest,bcond,bhint,ach,cfc gameSheet
    class tEmotes,tLookups,tSources,tRel dbTable
"""#)

### 情感动作 Tab 上游 CSV 速查

| 子模块 | 涉及 CSV | 核心连接键 | SQLite 落表 / 复用 |
| --- | --- | --- | --- |
| 动作主体与指令 | `Emote`、`EmoteCategory`、`EmoteMode`、`TextCommand`、`LogMessage`、`ActionTimeline` | `Emote.#`、`EmoteCategory`、`TextCommand`、`LogMessage*`、`ActionTimeline0..6` | [`emotes`](emotes.md)、[`lookups`](lookups.md)（`emote_categories`） |
| 原生获取途径 | `Item`、`ItemAction`（`2633`）、`Quest`、`BannerCondition`（`UnlockType1=5`）、`BannerObtainHintType`、`Achievement`、`ContentFinderCondition` | `Emote.UnlockLink`、`Quest.EmoteReward`、`BannerCondition.UnlockCriteria10/UnlockType2/UnlockCriteria2` | [`emotes`](emotes.md)（`emote_sources`）+ 穿透反查 [`item_relations`](item_relations.md) / [`quests`](quests.md) / [`achievements`](achievements.md) |

---

## 五、理符图鉴（`/leves/`）

理符图鉴以 `Leve.csv` 全部具名理符（1,757 条）为核心，打通 4 大子表（`CraftLeve` / `GatheringLeve` / `BattleLeve` / `CompanyLeve`）、发行官（`GuildleveAssignment` × `PlaceNameIssued`）与交纳 NPC（`LevelLevemete`）、野外执行坐标（`LevelStart`）及捕鱼钓场（`FishingSpot` / `SpearfishingNotebook`）、塔罗牌三层视觉贴图（`LeveVfx` / `LeveVfxFrame` / `IconCityState`），并复用 [`item_relations`](item_relations.md) 承载完整奖池与制作交纳边。

#pele.diagram(r#"""
flowchart LR
    leve["Leve"]
    lat["LeveAssignmentType / Town"]
    client["LeveClient / LeveVfx / LeveString"]
    gla["GuildleveAssignment + ENpcBase"]
    lvl["Level (Type=8/51) -> Map / TerritoryType"]
    sub["CraftLeve / GatheringLeve* / BattleLeve* / CompanyLeve*"]
    rew["LeveRewardItem -> LeveRewardItemGroup"]
    fish["FishingSpot / SpearfishingNotebook"]
    refs["Item / EventItem / BNpcName / Quest"]

    leve -->|"LeveAssignmentType / Town"| lat
    leve -->|"LeveClient / LeveVfx / LeveVfxFrame"| client
    leve -->|"LevelLevemete / LevelStart"| lvl
    leve -->|"PlaceNameIssued -> 发行官"| gla
    gla -->|"Quest0 据点解锁"| refs
    leve -->|"DataId (高 16 位分派)"| sub
    sub -->|"目标怪物 / 任务道具 / 交纳物"| refs
    leve -->|"FishingSpot / SpearfishingNotebook"| fish
    leve -->|"LeveRewardItem"| rew --> refs

    leve --> tLeves(["leves"])
    lat --> tLookups(["lookups (leve_assignment_types / towns)"])
    rew --> tRel(["item_relations (source:leve / use:leve)"])
    gla -.->|"FLAG_HAS_LEVE = 64"| tNpcs(["npcs"])

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    classDef dbTable fill:#e8f2fa,stroke:#2b6cb0,color:#1a365d,stroke-width:1.5px
    class leve,lat,client,gla,lvl,sub,rew,fish,refs gameSheet
    class tLeves,tLookups,tRel,tNpcs dbTable
"""#)

### 理符 Tab 上游 CSV 速查

| 子模块 | 涉及 CSV | 核心连接键 | SQLite 落表 / 复用 |
| --- | --- | --- | --- |
| 理符主体与视觉 | `Leve`、`LeveClient`、`LeveVfx`、`LeveAssignmentType`、`Town`、`PlaceName` | `Leve.#`、`LeveClient`、`LeveVfx`、`LeveVfxFrame`、`IconCityState`、`LeveAssignmentType`、`Town` | [`leves`](leves.md)、[`lookups`](lookups.md)（`leve_assignment_types` / `towns` / `places`） |
| 发行官、交纳 NPC 与坐标 | `GuildleveAssignment`、`ENpcBase`、`Level`（`Type=8/51`）、`TerritoryType`、`Map`、`FishingSpot`、`SpearfishingNotebook` | `LevelLevemete`、`PlaceNameIssued`、`LevelStart`、`FishingSpot`、`SpearfishingNotebook`、`GuildleveAssignment.Quest0` | [`leves`](leves.md)、[`npcs`](npcs.md)（`flags & 64`）、[`maps`](maps.md)、[`fishing_spots`](fishing_spots.md) |
| 4 大子类详情 | `CraftLeve`、`GatheringLeve`、`GatheringLeveRule`、`GatheringLeveRoute`、`BattleLeve`、`BattleLeveRule`、`CompanyLeve`、`CompanyLeveRule`、`LeveString`、`EventItem`、`BNpcName` | `Leve.DataId`（`0x01`/`0x02`/`0x03`/`0x0E`） | [`leves`](leves.md)（`detail_json`） |
| 奖池与交纳边 | `LeveRewardItem`、`LeveRewardItemGroup`、`CraftLeve` | `Leve.LeveRewardItem`、`CraftLeve.Item0..3`（按 `(leve_id, item_id)` 聚合累加） | [`item_relations`](item_relations.md)（`source:leve` / `use:leve`） |
