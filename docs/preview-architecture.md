# DB 的两条准备管线与 renderer 的场景输入

本文讨论预览配方、资源集和 renderer 的接口设计。运行站点请使用 [Astro 构建说明](../README.md)，当前 B+Tree VFS 与 SDK 的交付边界见[预览资源交付](preview-release.md)。

**结论：站点数据和游戏媒体应独立生产；同一预览的装配配方与资源集合应一起生产。** 物品 ID 回答“用户在看什么”，场景实体 ID 回答“这次控制哪一个实例”，游戏路径回答“加载器要读什么”，内容摘要回答“交付哪一份字节”。四者不能互相代替。

## 图一：DB 怎样准备数据

```mermaid
flowchart TB
    csv["国服 datamining CSV"] --> facts["items.json + 批次 manifest.json<br/>sources/datamining.json 等表快照"]
    game["本地客户端：EXD + SqPack"] --> export["审计、提取、转码<br/>模型探针 / renderer 导出器"]
    facts -->|物品、动作、乐谱等候选| export
    export --> libs["sources 下的 model / action / customize 库索引"]
    export --> previews["game-assets/models<br/>预览清单 + 共享 SHA-256 对象"]
    export --> media["game-assets 下的 icons / portraits / orchestrion<br/>按 ID 的 WebP / MP3"]
    facts --> site["items.py prepare + Notist<br/>页面与搜索等分片"]
    libs -->|可用入口、同模型关系| site
    site -.->|用户打开预览| previews
    site -.->|图片或音频 URL| media
```

- **站点 manifest** 是 `inputs/game-export/manifest.json`：记录 Item 数据批次、来源、摘要、条数；`items.json` 才是行数据。CI 从 CSV 重建；本地也可接受 `game-export` 的客户端导出。`prepare` 合并表快照、`sources/reference.json` 等参考数据及三个库索引，写 `content/.data/` 和 `static/generated/<摘要>/`；不需要扫描客户端或 CDN。
- **预览 manifest** 是 `models/manifests/<item>.json`、`actions/<item>.json`、`customize/<item>.json` 和共享 `actions/actors/`。模型经 `model_audit → model_library → weapon_effects` 等处理；动作按演员解析 PAP，外观是对共享人物的增量。每条路线既产生描述也产生或复用字节。图标键是 icon ID，肖像键是 image ID，乐谱 MP3 键是 item ID；这三者直接由浏览器消费。
- 站点构建时才选择媒体来源（禁用 / 本地 / CDN）和同源 SDK。3D 可读活动清单，也可由 `GAME_PREVIEW_RELEASE` 选冻结的 `models/releases/<摘要>/`；两者都读同一对象库。完整模型同步按 **字节 → 清单 → 发布索引** 上传。具体见[发布与回滚](preview-release.md)。

## 图二：实际送进 renderer 的是什么

```mermaid
flowchart TB
    pick["DB：物品清单 + 所选模式、部件、演员"] --> scene["PreviewScene<br/>entities · attachments · actions · initial"]
    maps["清单的 files / bundle.files 等资源组"] --> source["SceneSource<br/>read(gamePath, {root, signal})"]
    cas["本地或 CDN 的 SHA-256 对象"] -->|按需返回并校验字节| source
    scene --> load["viewport.loadScene(scene, {source, signal})"]
    source --> load
    load --> state["sceneControls：实际播放能力、选项、警告<br/>宿主按实例切换、播放或换挂"]
```

依据是 renderer `30cebd0` 的 `web/icexiv-viewport.d.ts`、`web/scene-graph.js`、`web/icexiv-viewport.js` 与 `effects/src/entities.rs`。DB 本地安装的 viewport 和 scene-graph JS 与该源码逐字节一致；CI 的 SDK 另按发行包摘要安装。

- **实体是实例。** 每个 `entity` 有唯一 ID、一个 `asset` 或一组互斥 `variants`，可有根变换和 `motion`。asset 可是精确的 `mesh`、类型化 `object`、人物、装备、武器或道具。两只手用相同模型，仍是两个实例。
- **挂载是关系。** 边形成单父、无环的森林；声明顺序无关。`origin` 跟随父原点，`bone` 跟随当帧父骨及局部偏移，`wear` 把装备槽合入人物蒙皮。例：坐骑用座位骨挂骑手，骑手用手骨挂武器、用 `wear` 穿衣；指定座位不会自动选骑姿。
- **动作是绑定到实例的程序。** `motion` 可采样一个 PAP 片段；`actions` 可含骨骼、特效端点和限时道具，`initial` 选变体和起始动作。骑手、乘客可各播各的动作。`selectEntityAction`、`seekEntityAction`、`selectVariant`、`setAttachment` 已可用；`pause()` 冻结场景，与隐藏常驻光效不同。
- **字节从另一侧输入。** SDK 用模型路径、演员骨架或动作入口作 `root`，用游戏 loader 探测依赖；DB 的 reader 把该作用域内的逻辑路径转成摘要和 URL。已知不存在的候选返回 `NotFoundError`；清单承诺存在但下载或校验失败应报错。`loadScene` 返回 `SceneControls`。DB 对旧清单通过 adapter 组图，部分页面仍保留旧 SDK 分支。

## 哪些边界现在会出错

| 边界 | 本地工作树可复核的例子 | 设计含义 |
| --- | --- | --- |
| 物品语义与网格外形 | `708` 过期草布僧袍的原表槽是 `15`。活动清单只有 `…_top.mdl`；网页兼容逻辑会还原成槽 `4`。两份本地冻结清单用匹配的审计补上了 `15`。 | 导出原始型号、槽、绑定及其来源；单件网格仍有用，但不能从网格反推穿戴。 |
| 替代形态、同时存在的部件、渲染表示 | 33,027 份活动模型清单中，30,809 份只有基础部件，502 份混合基础和丰富表示。`51778` 群星手锯的一个部件有 `effect`，另一个只有网格。 | 不能由物品顶层 `kind` 挑一个后端；明确“二选一”“同时装配”和“丰富表示失败后退到 mesh”。 |
| 游戏路径与交付字节 | 活动清单中有 4 条规范化后的 SHPK 路径各对应两份内容。`characterlegacy.shpk` 在动作 `23363` 是 39,030,446 字节，在模型 `10054` 是 2,938 字节；对前者运行导出器的 `material_package`，摘要恰等于后者。 | 资源索引必须限定表示，或先统一转换策略；把所有 `files` 平铺成 `path → hash` 并取最后一个，会悄悄改变输入。 |
| 预览发布与目录 | 本地冻结根 `36fff7c01c84…` 有 13 个人形演员（另有陆行鸟）；用当前站点代码选该根，演员菜单仍从活动的 `sources/action-library.json` 取 18 项，含该根没有的 `1h-0` 等 5 项。 | 回滚必须同时固定菜单、物品入口、公共演员与配方。固定清单的 URL 前缀还不够。 |
| 站点索引与对象库存 | `catalog_metadata` 把整份 `*-library.json` 计入搜索分片目录摘要；仅 `model-library.json` 约 5.3 MB。改一个模型对象，即使可预览项与同模型关系不变，也会改变搜索资源地址。 | 让站点只消费可见的目录投影；部署、校验与回收才消费对象库存。 |

`python3 -m scripts.pipeline.preview_inventory --verify` 对这份活动库的三域均报 `missing=extra=0`，并校验了被引用对象的磁盘内容；跨三域合计 71,730 个不同摘要。这个结果证明**已登记的引用**在本地是好的，不证明每个组合在运行时发现的依赖都已登记，也不证明线上部署状态。

## 重新设计：两种生产者，明确的交付契约

| 产物 | 内容与所有者 |
| --- | --- |
| **站点数据快照 `Facts`** | 数据管线从固定 CSV 批次或等价表源产出物品、配方、关系、逻辑媒体键；记录地区、语言、表修订。CI 可独立重建。 |
| **预览入口 `PreviewEntry`** | 媒体管线产出 `item ID → 可展示模式、共享配方引用、兼容演员/形态` 的小目录。站点选择标题、默认模式和镜头。按物品直接取入口，不向浏览器发整库库存。 |
| **装配配方 `Recipe`** | 可复用的人物、物件、外观修改、动作程序和绑定规则；区分游戏事实、预览策略和有证据的回退。例：`708` 的试穿是“所选人物 + 槽 15 的装备”，不是为每个人物复制一份场景。 |
| **资源索引 `ResourceSet` 与 blob** | 媒体管线按发布及表示分组，记录 `游戏路径 → 交付摘要、长度`。作用域用不可变资源集引用标识，不借用 MDL/SKLB 路径作身份；同一作用域内不能静默覆盖同路径的不同内容。跨作用域相同字节共用 CAS。转换器修订、原始摘要进入构建记录。 |
| **发布记录 `SiteRelease`** | 绑定 `factsRoot + mediaRoot + sdkDigest`；`mediaRoot` 固定入口、演员目录、配方和资源索引。记录客户端 build、声明的 schema/所需能力及生产工具修订。构站只读固定目录的一份小投影，页面直接携带对应入口。 |

**准备方式。** 数据管线独立产出事实；媒体管线从匹配的客户端表和 SqPack 解释型号、槽位、外观特征、座位、握持与按骨架选动作的规则。由同一份解析结果产生配方，并用与 SDK 共用的 CPU loader 记录它实际需要的资源。按对外支持的组合收集必需、可选和候选依赖，区分“试过但不存在”与“必须交付”；再只用待发布索引和 blob 离线加载验证。可独立更新某个人物或动作，但每次发布从完整的保留根计算可达性。物品正文可以先于媒体更新：兼容性有依据的沿用，未验证的模式不开放。本地审计的 Item 批次为 `2026.10.06.0000.0000`、资源为 `2026.11.03.0000.0000`，单靠 `itemsSha256` 无法证明二者的装配语义一致。

**装配 API。** 保留 `loadScene` 这个公共入口和按实体控制的模型。DB/Lab 共用把用户选择变成具体场景的适配器；游戏专用辅助库可解释 ATCH/EID/PLT，核心渲染只执行已确定的绑定、蒙皮、时钟和绘制。材质与纹理的常规依赖由 loader 解释；有证据的材质替换、缺少家具布局时的单部件预览要显式声明。无需为模型、试穿、动作各建一个 viewport。

以 `708` 为例，目录和 SDK 输入的边界如下（目录引用名为示意，型号和槽位来自审计）：

```js
// 发布目录的一项：可单看，也可选兼容人物试穿。
const entry = { item: 708, modes: {
  model: { recipe: "mesh/708" },
  tryOn: { recipe: "wear/708", actors: "compatible/708" },
} };
// 选择试穿后交给 SDK 的 scene。actor 是已解析的人物配方，不含 files。
const scene = {
  entities: [
    { id: "wearer", asset: { ...actor, kind: "actor" } },
    { id: "coat", asset: { kind: "equipment", piece: {
      itemId: 708, modelMain: "65565", equipSlotCategory: 15, stainIds: [0, 0],
    } } },
  ],
  attachments: [{ kind: "wear", parent: "wearer", child: "coat" }],
};
```

```ts
// 建议的 DB 接口。也可由 Lab 使用；原生工具可直接构造 scene、从 SqPack 读。
const { scene, source } = await previews.resolve(entry, { mode: "tryOn", actor: "1-0" }, { release, signal });
// 现有 SDK 签名。scene 是实例，source 是这次选择固定的资源视图。
const caps = await viewport.loadScene(scene, { source, signal });
```

我会补两项运行保证：① `loadScene` 内部先准备并验证，再提交；取消或失败保留上一幅成功画面。当前实现会在装配全部实体前 `#release()`。② 保留已支持的原地换挂和按实体动作，把换外观、染色、常驻开关也做成有目标的操作；返回按实例的能力和降级原因。当前 `selectVariant` 会重新 `loadScene`，`setEffectEnabled` 是全景开关。缓存共享下载和解析后的资产，不共享两个实例的姿势或播放时间。

## 哪些地址应该是内容寻址

- **共享二进制用 CAS。** 模型、材质、纹理、骨架、动作和特效以交付字节的 SHA-256 去重、验真；HTTP gzip 是传输编码。相同逻辑路径可以有不同表示，相同 blob 可以用于不同实例。
- **目录保留业务 ID，但固定发布。** `releases/<摘要>/items/708.json` 即使叶子叫 `708.json` 也可永久缓存。图标、肖像和乐谱同理：`media/<不可变发布>/icons/<iconId>.webp`，或构站内联带内容指纹的 URL。无需为了显示一张 `<img>` 先下载全库哈希表；MP3 继续支持 Range。是否在存储端进一步跨 ID 去重，是独立的成本选择。
- **可覆写的裸 ID 不能承诺永久不变。** `tools/sync-tos` 对按 ID 的 WebP/MP3 设置七天缓存，ETag 或大小变化时重新上传；内容寻址的 blobs / index 使用一年 `immutable`。源站上传成功不会让已缓存的浏览器立刻重验。需要即时更新时应换不可变 URL。发布先传不可变对象、最后切根；回收从所有仍服务的站点与回滚根标记，不能按单库做差集删除。

**落地顺序。** 先用既有对象库双读/双写 `708`（多槽装备）、`51778`（混合部件）、`10084`（发型增量）、`23363`（动作与道具）、`32838`（多座挂载）。第一道验收是新目录能单独重建菜单，离线 loader 无需回读客户端，切回旧发布也不会引用新演员。第二道验收是同帧画面、挂点、回退及资源请求与所声明的模式一致。再按域推广、去掉网页猜路径及旧 SDK 分支；已有 blob 不必为换 schema 而重抽。

**当前实现入口：** [站点数据快照](../data/manifest.json) · [站点 prepare](../scripts/prepare.py) · [页面与部署目标](../README.md) · [预览资产提取与校验](../tools/db-assets/) · [站点媒体配置](../scripts/media.py) · [场景装配](../src/client/preview-viewer.js) · [浏览器 VFS](../src/client/vfs-source.js) · [媒体发布与回滚边界](preview-release.md)。
