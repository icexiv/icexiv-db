@!(title: "从物品到渲染资源", template: "docs", description: "IceXIV DB 的物品模型、人物外观与动作预览加载路径。")
#import "./_components/pele/lib.not" as pele;

# 从物品到渲染资源

物品路线从 `Item` 表出发；人物路线从游戏捏脸表出发。总览只画到直接定位的一级游戏资源；文件之间的引用单独画在下方。

## 路径总览

暗橙色方框是游戏数据表，蓝色胶囊是物品类型，紫色胶囊是查资源用的值。紫色节点里用 `+` 连接的值要一起使用。小屏可点图上的「+」放大后拖动。

### 装备与家具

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
    class item,glasses,furniture,yard gameSheet
"""#)

### 解锁与动作

#pele.diagram(r#"""
---
config:
  flowchart:
    nodeSpacing: 16
    rankSpacing: 24
---
flowchart LR
    item["Item"] --> action["ItemAction"]
    action -->|"1322 · Data[0]"| mount["Mount"]
    action -->|"853 · Data[0]"| companion["Companion"]
    action -->|"20086 · Data[0]"| ornament["Ornament"]
    mount --> mountType(["坐骑"])
    companion --> companionType(["宠物"])
    ornament --> ornamentType(["时尚配饰"])
    action -->|"1013 · Data[0]"| buddy["BuddyEquip"]
    buddy --> bardingType(["陆行鸟鸟甲"])
    action -->|"2633 · Data[2]"| emote["Emote"]
    emote --> emoteType(["情感动作教材"])
    mountType --> model["ModelChara"]
    companionType --> model
    ornamentType --> model
    model --> mdl["物品模型 .mdl"]
    bardingType --> mdl
    emoteType --> timeline["ActionTimeline"]
    timeline -->|"Key"| motion["chara/action/{Key}.tmb"]

    classDef itemType fill:#e8f2fa,stroke:#6894b5,color:#1d405b,stroke-width:1.5px
    class mountType,companionType,ornamentType,bardingType,emoteType itemType
    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class item,action,mount,companion,ornament,buddy,emote,model,timeline gameSheet
"""#)

### 人物外观

发型和面妆的道具路线用 `Item` 的行号反查 `HintItem`；创建角色时，用 `InitVal` 选中 `SubMenuParam` 的一项，再把该项当作行号。两条路线共用 `CharaMakeCustomize`，但不是同一种查法。

#pele.diagram(r#"""
---
config:
  flowchart:
    nodeSpacing: 16
    rankSpacing: 16
---
flowchart LR
    item["Item"] -->|HintItem| customize["CharaMakeCustomize"]
    customize --> hairType(["发型样式"])
    customize --> paintType(["面妆样式"])
    hairType --> hairKey(["{c} + 发型 FeatureID"])
    paintType --> paintId(["面妆 FeatureID"])

    makeType["CharaMakeType"] -->|SubMenuParam| customize
    customize -.->|底模发型| hairKey
    customize -.->|底模面妆非零| paintId

    makeType -->|"种族、部族、性别"| charCode(["角色代码 {c}"])
    makeType -->|脸型默认值| faceKey(["{c} + 脸型索引"])
    makeType --> colorIndex(["肤色、发色等色号"])
    charCode --> faceKey
    charCode --> hairKey
    charCode --> body["e0001 / e0000 的 .mdl"]
    charCode --> skeleton["skl_{c}b0001.sklb"]
    charCode -->|DB 选待机| idle["idle.pap"]
    colorIndex --> palette["human.cmp"]
    faceKey --> face["{c}f####_fac.mdl"]
    faceKey --> faceEst["faceSkeletonTemplate.est"]
    hairKey --> hair["{c}h####_hir.mdl"]
    hairKey --> hairEst["hairSkeletonTemplate.est"]
    paintId --> paint["decal_face/_decal_#.tex"]
    faceEst --> faceRig["skl_{c}f####.sklb"]
    hairEst --> hairRig["skl_{c}h####.sklb"]

    classDef itemType fill:#e8f2fa,stroke:#6894b5,color:#1d405b,stroke-width:1.5px
    class hairType,paintType itemType
    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class item,customize,makeType gameSheet
    classDef lookupValue fill:#f1eaf8,stroke:#805ba2,color:#432a63,stroke-width:1.5px
    class charCode,faceKey,hairKey,paintId,colorIndex lookupValue
"""#)

## 查找模型和动作

**装备**读取 `ModelMain`、`ModelSub` 和 `EquipSlotCategory`。防具和首饰还要结合预览种族选部件；无装备槽的 `w9901` 手持道具走单独规则。

**解锁类**按 `ItemAction.Type` 解读参数。坐骑 `1322` 查 `Mount`、宠物 `853` 查 `Companion`、时尚配饰 `20086` 查 `Ornament`，三表再查 `ModelChara`，由模型类型决定走 `chara/monster/` 还是 `chara/demihuman/`。鸟甲 `1013` 查 `BuddyEquip`。

面部配饰用 `37312` 识别，再用 `Item.AdditionalData` 查 `Glasses`。情感动作只取 `2633` 中能解析到 `Emote` 的条目；`ActionTimeline.Key` 定位入口 TMB，再从 TMB 的内容解析 PAP、道具和特效。

## 游戏资源格式之间的引用

实线表示文件里的引用（路径或名称）；虚线表示按编号或路径规则查找，或运行时绑定。每种格式只画一次。

#pele.diagram(r#"""
flowchart TB
    sgb["场景 .sgb"] -->|子场景，可递归| sgb
    sgb --> mdl["模型 .mdl"]
    sgb --> collision["碰撞文件"]

    mdl --> mtrl["材质 .mtrl"]
    mdl -.->|按模型目录| imc["变体 .imc"]
    imc -.->|材质组编号| mtrl
    imc -.->|常驻特效编号| avfx["特效 .avfx"]
    mtrl --> tex["材质贴图 .tex"]
    mtrl --> shpk["材质参数 .shpk"]

    tmb["时间轴 .tmb"] -->|子时间轴，可递归| tmb
    tmb -.->|道具模型编号| mdl
    tmb -.->|动画剪辑名| pap["动作 .pap"]
    tmb --> avfx
    tmb --> scd["声音 .scd"]
    pap -.->|动画绑定| sklb["骨架 .sklb"]
    mdl -.->|人物蒙皮绑定| sklb
    est["局部骨架映射 .est"] -.->|脸 / 发型的骨架编号| sklb
    sklb -.->|按人物基础骨架路径查找| eid["特效挂点 .eid"]
    avfx --> atex["特效贴图 .atex"]
"""#)

家具预览不加载场景碰撞；情感动作的声音只记录引用。AVFX 的粒子模型可内嵌，不另读 MDL。人物的色板 `.cmp` 和装备显示规则 `.eqp` 由加载器另查，不是 MDL 的内嵌路径。

## 共享人物的资源路径

### 游戏表如何决定可选值

`Customize` 是选定后的 26 个值，不是选项表。要还原游戏捏脸菜单，先按 **种族、部族和性别** 找 `CharaMakeType` 的对应行，再按字段类型读实际选项：

| 要知道什么 | 数据来源 |
| --- | --- |
| 有哪些菜单、写到哪个字节、选项数量和默认值 | `CharaMakeType` 的 `Menu`、`Customize`、`SubMenuType` / `SubMenuNum`、`InitVal` |
| 该人物有哪些发型和面妆、选项对应哪个 ID | `CharaMakeType.SubMenuParam[菜单槽][选项位置]` 对发型和面妆指向 `CharaMakeCustomize` 的行号，再取该行的 `FeatureID`；不要把行号或菜单位置当成 ID |
| 肤色、发色、眼色等编号代表什么颜色 | `chara/xls/charamake/human.cmp` 的对应色板；写入的是颜色索引，不是 RGB |

这里只讨论角色创建时的默认值。`HairMakeType` 也有一套发型和面妆菜单，选项更多；例如同是中原人男，`CharaMakeType` 的 53 条发型选项不含马尾辫，`HairMakeType` 的发型列表则包含它。文件存在、菜单列出、玩家已解锁是三件不同的事。

### 一个完整实例：原表的中原人男默认发型

#pele.diagram(r#"""
flowchart TB
    group["CharaMakeType #0：种族 1 · 部族 1 · 性别 0"]
    group -->|"发型槽 4：InitVal = 51；SubMenuParam[4][51] = 68"| row["CharaMakeCustomize #68"]
    row -->|"FeatureID = 161；写入 Customize[6]"| mdl["chara/human/c0101/obj/hair/h0161/model/c0101h0161_hir.mdl"]

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class group,row gameSheet
"""#)

用国服 `2026.11.03.0000.0000` 客户端的原始 EXD 核对过这条链。32 组发型菜单里，**32 组**的 `InitVal` 都能通过选项位置找到无需解锁的 `FeatureID`；反过来直接把 `InitVal` 当 ID，**12 组**的值根本不在同组发型选项里。

### DB 实际预览用哪套值

`scripts/pipeline/attachments.py` 从同版本原始 EXD 解析上述菜单；`action_preview.py` 导出 18 种人物骨架的角色预设，包括高地男女。中原男的 `InitVal=51` 导出为发型 `161`，精灵男的 `InitVal=26` 导出为发型 `122`。

下表是 DB 中原人男的组成。种族、部族、性别确定 `c0101`；脸型索引 `4` 对应 `f0005`。身体使用小衣 `e0001` 和裸手 `e0000`。

| 部件 | 实际游戏资源路径 |
| --- | --- |
| 身体 | `chara/equipment/e0001/model/c0101e0001_top.mdl`；下身和鞋为同目录的 `_dwn`、`_sho`，手使用 `e0000` 的 `_glv` |
| 脸 | `chara/human/c0101/obj/face/f0005/model/c0101f0005_fac.mdl` |
| 头发 | `chara/human/c0101/obj/hair/h0161/model/c0101h0161_hir.mdl` |
| 基础骨架 | `chara/human/c0101/skeleton/base/b0001/skl_c0101b0001.sklb` |
| 待机动作 | `chara/human/c0101/animation/a0001/bt_common/resident/idle.pap` |

脸和头发的局部骨架另查 `chara/xls/charadb/` 下的 `faceSkeletonTemplate.est`、`hairSkeletonTemplate.est`，骨架文件号不一定和 MDL 一样。有尾巴或兔耳的种族还会追加对应部件；部分装备部件和待机 PAP 可走种族回退。

人物外观图中的 `{c}` 是模型族编码（如 `c0101`）。表里不存这些 MDL、SKLB 或 PAP 的路径，加载器按 `{c}` 和部件号构造它们。色板是 `chara/xls/charamake/human.cmp`；待机 PAP 是 DB 为预览选的，不是 `CharaMakeType` 的文件引用。

### 发型道具：只改底模的一项

以 `Item 10084`「发型样式：马尾辫」为例：用道具 ID 反查 `CharaMakeCustomize.HintItem`，中原人男匹配到 `#28`，得到 `FeatureID=112`。预览仍用 `c0101` 和 `f0005`，只把底模的发型从 `161` 改为 `112`，于是要找的头发变成：

```text
chara/human/c0101/obj/hair/h0112/model/c0101h0112_hir.mdl
```

面妆同理，只替换脸上的贴花，不换脸的 MDL。情感动作不改捏脸值：物品那条线提供 TMB 和 PAP，让同一套底模的骨架播放动作。
