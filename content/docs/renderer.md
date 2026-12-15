#import "notist/ssg": Page;
@!Page { title: "从物品到渲染资源", template: "book", description: "IceXIV DB 的物品模型、人物外观与动作预览加载路径。" }
#import "pele" as pele;

# 从物品到渲染资源

#pele.diagram(r#"""
flowchart TB
    item["Item 与关联游戏表"] --> route["DB 分流：装备、家具、解锁物品等"]
    route -->|"有预览配方"| spec["item.preview"]
    route -->|"无预览配方"| stop["物品页不创建 3D 预览"]
    spec --> scene["DB 按预览模式构建场景"]
    appearance["人物外观与骨架预设"] -->|"角色场景"| scene
    scene --> assets["renderer 按场景读取模型、材质、骨架、动作和特效"]
    assets --> frame["逐帧求值与绘制"]

    classDef gameSheet fill:#fcf2e8,stroke:#a45a29,color:#592e17,stroke-width:1.5px
    class item gameSheet
"""#)

从物品追查时，先看 DB 将哪些物品送入各条预览路径，再按物品核对配方与资源。[查看当前分流总图](renderer/routing.md#当前预览配方分流) · [查看物品分流全表](renderer/routing.md#物品分流全表)
