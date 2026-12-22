#import "notist/ssg": Page;
@!Page { title: "retainer_tasks 表", template: "book", description: "icexiv.sqlite 的 retainer_tasks 雇员筹集委托表结构、5 档产出数量与属性阈值说明。" }

# `retainer_tasks`

存放 `RetainerTask.csv` 中全部确定产出的雇员筹集委托（`IsRandom = False`），关联 `RetainerTaskNormal.csv` 的 5 档产出数量与 `RetainerTaskParameter.csv` 的装等/鉴别力分档阈值（探索委托与自由探索为服务端随机池，不入库）。委托与产出物品的获取关系同步写入 [`item_relations`](item_relations.md)（`direction = 'source', kind = 'retainer', role = 'venture'`）。

## 表结构

```sql
CREATE TABLE retainer_tasks (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  job_cat INTEGER NOT NULL DEFAULT 0,
  venture_cost INTEGER NOT NULL DEFAULT 0,
  duration_min INTEGER NOT NULL DEFAULT 0,
  experience INTEGER NOT NULL DEFAULT 0,
  req_ilvl INTEGER NOT NULL DEFAULT 0,
  req_gathering INTEGER NOT NULL DEFAULT 0,
  qtys_json TEXT NOT NULL,
  thresholds_json TEXT
);

CREATE INDEX idx_retainer_tasks_item ON retainer_tasks(item_id, id);
```

## 字段说明

| 列名 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `RetainerTask.#` | 雇员委托主键 |
| `item_id` | `INTEGER` | `RetainerTaskNormal.Item` | 产出 [`items.id`](items.md) |
| `level` | `INTEGER` | `RetainerTask.RetainerLevel` | 要求雇员等级 |
| `job_cat` | `INTEGER` | `RetainerTask.ClassJobCategory` | 雇员职业类别 ID，关联 `lookups(kind='job_categories')`（如 `34` 战斗精英/魔法导师、`17` 采矿工、`18` 园艺工、`19` 捕鱼人） |
| `venture_cost` | `INTEGER` | `RetainerTask.VentureCost` | 消耗探险币数量 |
| `duration_min` | `INTEGER` | `RetainerTask.MaxTimemin` | 委托耗时（分钟） |
| `experience` | `INTEGER` | `RetainerTask.Experience` | 完成奖励经验值 |
| `req_ilvl` | `INTEGER` | `RetainerTask.RequiredItemLevel` | 战斗雇员最低装等要求（`0` 表示无） |
| `req_gathering` | `INTEGER` | `RetainerTask.RequiredGathering` | 采集/捕鱼雇员最低获得力要求（`0` 表示无） |
| `qtys_json` | `TEXT` | `RetainerTaskNormal.Quantity0..4` | 5 档产出数量数组，例如 `[5,7,10,12,15]` |
| `thresholds_json` | `TEXT` | `RetainerTaskParameter` | 第 2–5 档所需属性阈值 JSON，例如 `{"stat":"ilvl","values":[285,300,305,310]}` 或 `{"stat":"perception","values":[1458,2083,2291,2500]}` |

## 常见查询

```sql
-- 查询某件野怪素材的雇员筹集委托详情
SELECT id, level, job_cat, venture_cost, duration_min, req_ilvl, qtys_json, thresholds_json
FROM retainer_tasks
WHERE item_id = 20003;
```
