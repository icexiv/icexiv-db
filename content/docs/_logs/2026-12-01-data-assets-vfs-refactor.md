# IceXIV DB 数据与资源管线重构设计（`db-data` / `db-assets` / B+Tree VFS）

> 日期：2026-12-01

## 1. 重构目标与职责切分

将原本分散在 `inputs/game-export/`、`sources/{datamining,quests,model-library,action-library,customize-library}.json`、`game-assets/models/{manifests,actions,customize,releases}/` 以及 30 余个脚本与三套前端 viewer 中的混乱状态，彻底收敛为**两个单一职责程序 + 两份核心契约**：

```text
datamining-cn (CSV)                        本地 FFXIV 客户端 (SqPack)
        │                                             │
        ▼                                             │
 [程序 1: db-data] (CI 定时/触发，有变才 commit)       │
        │                                             │
        ▼                                             │
     data/ (进 git，每条记录一行标准 JSON) ────────────┼─▶ [程序 2: db-assets] (仅本地)
      ├─ manifest.json  (批次元信息 + 摘要)            │         │
      ├─ items.json     (物品事实 + 媒体键 + 3D起点)   │         ├──▶ game-assets/ (同步至 TOS/CDN，完全自包含)
      ├─ recipes.json   (配方 + 秘籍)                  │         │      ├─ manifest.json             (gameVersion + vfsRoot, max-age=5m)
      └─ quests.json    (任务事实 + 字典)              │         │      ├─ icons/<id>.webp         (max-age=7d)
        │                                             │         │      ├─ portraits/<id>.webp     (max-age=7d)
        │                                             │         │      ├─ orchestrion/<id>.mp3    (max-age=7d, Range)
        │                                             │         │      ├─ index/<xx>/<sha>.json   (B+Tree 节点, immutable 1y)
        │                                             │         │      └─ blobs/<xx>/<sha>        (游戏二进制, immutable 1y)
        └──────────────────────┬──────────────────────┴──────────────────────────┘
                               ▼
                        [站点 & 浏览器运行时]
          - 静态媒体：直接按 data/ 里的 ID 拼 URL
          - 3D 预览：前端按 data/ 物品事实 + 用户选择（种族/试穿/染色/动作/骑乘）
                    自由组装通用 Scene → viewport.loadScene(scene, { source })
          - source.read(gamePath)：先拉一次 game-assets/manifest.json 拿 vfsRoot，
                    沿 B+Tree (index/) 查出 contentSha → 从 blobs/ 拉游戏字节返回 renderer
```

### 核心原则

1. **`data/` 只表达游戏表事实（100% 源自 `datamining-cn` CSV）**：不含 `scene`、不含 `.mdl`/`.tex` 路径列表、不含内容哈希。所有 CSV 内部表间关联（如 `Item → ItemAction → Mount → ModelChara`）在 `db-data` 中使用**列名**一次性解析完毕，彻底消除易碎的 EXD 列号硬编码。
2. **前端运行时自由组装通用 `Scene`**：renderer 接受任意自由的场景图（实体列表、挂载关系、动作/时间轴、染色、外观参数）。`data/` 不预定义预览模式；前端根据物品事实与用户 UI 交互实时拼出 `Scene` 交给 `viewport.loadScene(scene, { source })`。
3. **资产层是纯粹的「静态媒体 + 内容寻址只读 VFS」**：
   - `icons/`、`portraits/`、`orchestrion/` 保持按业务 ID 寻址，缓存头改为 7 天非 `immutable`（`public, max-age=604800`），MP3 原样不压缩以支持 HTTP Range。
   - `blobs/<xx>/<sha256>` 存放内容寻址的游戏二进制文件（`.shpk` 统一经 `material_package` 裁剪 DXBC 字节码、保留材质参数表，保证逻辑路径到交付字节严格 1 对 1），`immutable, 1y`，预 gzip。
   - `index/<xx>/<sha256>.json` 存放内容寻址的不可变 CoW B+Tree 节点，`immutable, 1y`，预 gzip。
   - 彻底取消 33,000+ 份 per-item manifest JSON、18 份 actor manifest JSON、三份 `*-library.json` 与 `releases/<digest>/` 全量复制冻结。
4. **搜索与目录分片与 3D 资产彻底解耦**：`asset-release.json` 不参与目录/搜索分片摘要计算，更新 3D 资源绝不会使静态目录与搜索分片失效。

---

## 2. 契约一：`data/` 输出规范（Python `scripts/db_data/`）

所有文件均为标准 JSON；长数组（`items`、`quests` 等）采用**每条记录一行**、按 `id` 严格排序的格式，使 `git diff` 精准到新增/修改行且 delta 压缩率极高。

### 2.1 `data/manifest.json`

```json
{
  "schemaVersion": 1,
  "source": {
    "kind": "datamining-cn",
    "commit": "ae29be8b...",
    "gameVersion": "datamining-cn@ae29be8",
    "language": "chs",
    "files": { "Item.csv": "<sha256>" }
  },
  "files": {
    "items":   { "path": "items.json",   "sha256": "<sha256>", "count": 51225 },
    "recipes": { "path": "recipes.json", "sha256": "<sha256>", "count": 12345 },
    "quests":  { "path": "quests.json",  "sha256": "<sha256>", "count": 5378 }
  }
}
```

### 2.2 `data/items.json`

顶层包含枚举字典 `categories`、`equipSlots`、`jobCategories` 与有序 `items` 数组。每条 item 自包含，可选子字段缺省时省略：

- 基础字段：`id`, `name`, `description`, `icon`, `category`, `searchCategory`, `equipLevel`, `rarity`, `stackSize`, `unique`, `untradable`, `hq`
- `equip?`: `{ itemLevel, slot, jobCategory }`
- `consumable?`: `{ type, duration?, stats?, restore?, cures? }`
- `unlock?`: 解锁分类字符串（如 `"坐骑"`、`"情感动作"`）
- `orchestrion?`: `.scd` 游戏路径（如 `"music/ffxiv/Orchestrion/BGM_ORCH_001.scd"`）
- `portrait?`: 肖像/铭牌套件部件表 `{ "肖像": [{ slot, name, image }, ...] }`
- `preview?`: 纯 CSV 推导的 3D 语义起点规格：
  - `equipment`: `{ kind: "equipment", slot, modelMain, modelSub? }`
  - `weapon`: `{ kind: "weapon", slot, modelMain, modelSub? }`
  - `mount` / `companion` / `ornament`: `{ kind, target, modelChara: [type, model, base, variant], forms? }`
  - `barding`: `{ kind: "barding", target, parts: [met, top, sho] }`
  - `facewear`: `{ kind: "facewear", glasses, model, style }`
  - `indoor` / `outdoor`: `{ kind, housingKey }`
  - `emote`: `{ kind: "emote", emote, timelines: [[id, key], ...] }`
  - `customize`: `{ kind: "customize", customize, featureKind: "hairstyle"|"facepaint", featureId }`
  - `heldProp`: `{ kind: "heldProp", modelMain }`

### 2.3 `data/recipes.json` & `data/quests.json`

- `data/recipes.json`: `{ books: { "<bookItemId>": [[recipeId, resultId, amount], ...] }, byResult: { "<resultItemId>": [[recipeId, craftType, amount, [[ingId, qty], ...]], ...] } }`
- `data/quests.json`: `{ expansions, categories, genres, places, npcs, beastTribes, festivals, quests }`（`quests` 每条一行）。

> 外部参考数据 `sources/reference.json`（上线版本历史与套装分组）与 `sources/build-patches.json` 不属于单批次 CSV，继续作为独立静态参考文件保留。

---

## 3. 契约二：`game-assets/manifest.json` 与内容寻址 CoW B+Tree VFS（Rust `tools/db-assets/`）

### 3.1 `game-assets/manifest.json`（资产侧唯一可变入口，不进 git、不耦合 renderer SDK）

```json
{
  "schemaVersion": 1,
  "gameVersion": "2026.11.03.0000.0000",
  "updatedAt": "2026-12-01T03:06:00Z",
  "vfsRoot": "<B+Tree 根节点 sha256>"
}
```

- 纯粹描述游戏资产镜像本身的版本与 B+Tree 根指针，与站点代码和 `icexiv-renderer` Web SDK 版本完全解耦。
- `icexiv-renderer` SDK 版本属于前端依赖，由站点/CI 自行锁定；更新游戏资产只需本地跑完 `db-assets` + `sync-tos`（最后覆盖 `manifest.json`），无需重新构站。
- 若某物品在 VFS 中不存在对应入口文件，浏览器查表得到 `NotFoundError` 后优雅隐藏或提示「暂无 3D 资源」。

### 3.2 CoW B+Tree 节点格式（`game-assets/index/<xx>/<sha256>.json`）

- 阶数上限 `B = 512`，批量构造（Bottom-Up Bulk Loading）按 ~75% 填充率（`384` 条/叶）切分；8.4 万条路径树高仅 2 层（1 个根节点 + ~220 个叶子节点，每叶 gzip ~3–4 KB）。
- 增量更新采用 Copy-on-Write：仅沿变更路径更新受影响叶子，超过 `B` 时一分为二、低于 `B/2` 时合并或借位，未改动子树哈希与缓存 100% 复用。
- **内部节点**：`{"kind":"node","keys":[...],"children":[...]}`，满足 `children.length === keys.length + 1`，`children[i]` 包含区间 `[keys[i-1], keys[i])`。
- **叶子节点**：`{"kind":"leaf","entries":{"<normalized_game_path>":"<content_sha256>",...}}`。

### 3.3 缓存与同步顺序（`tools/sync-tos`）

| 路径前缀 | Gzip | Content-Type | Cache-Control | 跳过策略 |
| --- | --- | --- | --- | --- |
| `blobs/*` | 是（`mtime=0`） | `application/octet-stream` | `public, max-age=31536000, immutable` | 远端存在即跳过 |
| `index/*` | 是（`mtime=0`） | `application/json; charset=utf-8` | `public, max-age=31536000, immutable` | 远端存在即跳过 |
| `icons/*.webp`, `portraits/*.webp` | 否 | `image/webp` | `public, max-age=604800` | ETag + 大小匹配则跳过 |
| `orchestrion/*.mp3` | 否（保留 HTTP Range） | `audio/mpeg` | `public, max-age=604800` | ETag + 大小匹配则跳过 |
| `manifest.json` | 是（`mtime=0`） | `application/json; charset=utf-8` | `public, max-age=300` | ETag + 大小匹配则跳过 |

上传顺序严格遵循：**`blobs/` → `index/`（按依赖从叶子逐层向根）→ 静态媒体 → `manifest.json`（最后发布）**，确保完整同步中任何可见的清单和索引节点引用的子节点与二进制都已就绪。Rust 工具通过 `just sync-tos` 执行，提供有界异步上传、并行远端列举和 tracing / indicatif 进度；用法见 `tools/sync-tos/README.md`。

---

## 4. 浏览器运行时（`static/vfs-source.js` + `static/preview-viewer.js`）

1. **`static/vfs-source.js`**：实现 `source.read(path, { signal })`，规范化路径（小写、`\` → `/`），从 `vfsRoot` 沿 B+Tree 二分查找，按需拉取并缓存 `index/` 节点与 `blobs/` 二进制（带 SRI `sha256-...` 校验），缺失抛出 `NotFoundError`。
2. **`static/game-tables.js`**：直接通过 `vfsSource.read()` 解析原生二进制 `chara/xls/weapontype/attach.wtd` 与 `chara/xls/attachoffset/<clade>.atch`，实时计算武器握持挂点。
3. **`static/preview-viewer.js`**：合并原 `model-viewer.js`、`action-viewer.js`、`customize-viewer.js` 为单一统一预览组件 `<notist-modules-game-preview>`，读取 `data/items.json` 透传的 `preview` 事实规格，实时组装自由的 `Scene`（支持单件、装备试穿、武器手持试穿、染色、陆行鸟试装、坐骑多座骑乘、发型/面妆外观、情感动作与时间轴）喂给 `viewport.loadScene(scene, { source })`。
