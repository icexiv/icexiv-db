#import "notist/ssg": Page;
@!Page { title: "模型、动作与资源引用", template: "book", description: "从 MDL、SGB 和 TMB 查看模型、材质、骨架与特效的依赖。" }
#import "pele" as pele;

# 模型、动作与资源引用

坐骑、宠物和时尚配饰的 `ModelChara` 类型决定走 `chara/monster/` 还是 `chara/demihuman/`。动作由 `ActionTimeline.Key` 定位 `chara/action/{Key}.tmb`，再从 TMB 的内容解析 PAP、道具和特效。DB 把物品配方展开为场景，renderer 接手后加载资源、逐帧求值并绘制。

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
