@!(title: "gear_groups 表", template: "book", description: "icexiv.sqlite 的 gear_groups、gear_group_members 与 item_gear_groups 关联装备分组表结构。")

# `gear_groups`

由 `gear_groups`、`gear_group_members` 与 `item_gear_groups` 三张表组成，表达装备与物品之间的三种分组关系：手工归类的「同套装装备」、游戏表 `MirageStoreSetItem` 的「套装成员」、以及共享同一模型键的「同模型装备」。

## 表结构

```sql
CREATE TABLE gear_groups (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL
);

CREATE TABLE gear_group_members (
  group_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, pos)
) WITHOUT ROWID;

CREATE TABLE item_gear_groups (
  item_id INTEGER NOT NULL,
  pos INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  PRIMARY KEY (item_id, pos)
) WITHOUT ROWID;
```

## 字段说明

### `gear_groups`

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `PRIMARY KEY` | 分组自增 ID（从 `0` 开始） |
| `kind` | `TEXT` | `NOT NULL` | 分组类型：`set`（手工套装）、`outfit`（幻化套装成员）、`same_model`（同模型装备） |
| `title` | `TEXT` | `NOT NULL` | 分组标题（例如 `同套装装备 · ...`、`套装成员`、`同模型装备`） |

### `gear_group_members`

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `group_id` | `INTEGER` | 联合主键 | 关联 `gear_groups.id` |
| `pos` | `INTEGER` | 联合主键 | 成员在分组内的顺序 |
| `item_id` | `INTEGER` | `NOT NULL` | 成员物品 ID，关联 [`items.id`](items.md) |

### `item_gear_groups`

| 列名 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `item_id` | `INTEGER` | 联合主键 | 物品 ID，关联 [`items.id`](items.md) |
| `pos` | `INTEGER` | 联合主键 | 该物品详情页上各关联分组的展示顺序（`set` → `outfit` → `same_model`） |
| `group_id` | `INTEGER` | `NOT NULL` | 关联 `gear_groups.id` |

## 常见查询

```sql
-- 一次查询获取某件装备的全部关联组及其同组成员（排除当前物品自身）
SELECT g.id AS group_id, g.kind, g.title, m.item_id, i.name, i.icon, i.category, i.patch
FROM item_gear_groups ig
JOIN gear_groups g ON g.id = ig.group_id
JOIN gear_group_members m ON m.group_id = g.id
JOIN items i ON i.id = m.item_id
WHERE ig.item_id = 708 AND m.item_id != 708
ORDER BY ig.pos, m.pos;
```
