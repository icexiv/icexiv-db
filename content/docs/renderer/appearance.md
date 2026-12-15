#import "notist/ssg": Page;
@!Page { title: "人物外观", template: "book", description: "从角色创建菜单与外观道具定位模型、骨架、贴花和染色值。" }
#import "pele" as pele;

# 人物外观

发型和面妆的道具路线用 `Item` 的行号反查 `HintItem`；创建角色时，用 `InitVal` 选中 `SubMenuParam` 的一项，再把该项当作行号。两条路线共用 `CharaMakeCustomize`。图中紫色节点给出资源定位值，`+` 连接的值需一起使用。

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

本版从原始 EXD 的菜单值导出 18 种人物骨架的角色预设，包括高地男女。中原男的 `InitVal=51` 导出为发型 `161`，精灵男的 `InitVal=26` 导出为发型 `122`。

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
