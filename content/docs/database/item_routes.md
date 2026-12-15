#import "notist/ssg": Page;
@!Page { title: "item_routes 表", template: "book", description: "icexiv.sqlite 的 item_routes 物品 3D 预览分流核验表结构。" }

# `item_routes`

由 `scripts/audit_item_routes.py` 针对全量有名物品独立重放分流规则并交叉核验原表语义证据后写入，用于支撑 [物品分流与核验](../renderer/routing.md) 章节的桑基图统计与可搜索全量分流核验表。

## 表结构

```sql
CREATE TABLE item_routes (
  item_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  input_json TEXT NOT NULL,
  preview_json TEXT,
  check_status TEXT NOT NULL,
  semantic_json TEXT,
  review TEXT,
  issue TEXT,
  expected_json TEXT,
  expected_unlock TEXT
);
```

## 字段说明

| 列名 | 类型 | 可空 | 说明 |
| --- | --- | :---: | --- |
| `item_id` | `INTEGER` | 否 | 物品主键 ID，关联 [`items.id`](items.md) |
| `name` | `TEXT` | 否 | 物品名称 |
| `input_json` | `TEXT` | 否 | 参与分流判定的原表输入字段快照（`slot`、`additional`、`main`、`sub`、`actionId`、`actionType`、`data0..2`、`unlock`） |
| `preview_json` | `TEXT` | 是 | 当前发布的 3D 预览配方 JSON；无预览配方时为 `NULL` |
| `check_status` | `TEXT` | 否 | 规则重放一致性状态：`match` 或 `mismatch` |
| `semantic_json` | `TEXT` | 是 | 独立游戏表语义证据核验结果（`target`、`status`、`evidence` 等） |
| `review` | `TEXT` | 是 | 当语义核验非 `match` 时的中文复核提示 |
| `issue` | `TEXT` | 是 | 当 `items` 与 `Item.csv` 存在缺失/多余 ID 时的差异说明 |
| `expected_json` | `TEXT` | 是 | 仅在 `check_status = 'mismatch'` 时记录期望的预览配方 JSON |
| `expected_unlock` | `TEXT` | 是 | 仅在 `check_status = 'mismatch'` 时记录期望的解锁分类 |

## 主要消费者

- **`scripts/item_preview_flow.py`**（Notist 扩展）：读取 `input_json` 与 `preview_json` 统计各分支条目数，生成桑基图数据 `_data/item-preview.sankey`。
- **`scripts/prepare_documents.py`**：与 `meta['item_routes_source_json']` 一起打包为 `static/docs/item-routes.json.gz`，供文档页前端分流核验表按需加载。
