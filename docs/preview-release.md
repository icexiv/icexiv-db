# 预览资产发布与回滚

模型、动作、演员、外观共用 `models/objects/sha256/`。页面通过 `game.preview(model, action, customize)` 打开对应预览。场景负责选择，站点 reader 负责把游戏路径映射为当前清单的 blob；客户端不枚举文件库存。

- `just check-previews`：从三套索引的实际入口和陆行鸟演员出发，验证清单、间接资源的对象登记、磁盘文件及 SHA-256。
- `python3 -m scripts.pipeline.preview_inventory --verify --repair`：在所有依赖验证成功后重建库存的对象列表，不删除共享 blob。
- `python3 -m scripts.pipeline.preview_inventory --freeze`：生成不可变的本地 `game-assets/models/releases/<摘要>/`。物品、动作、演员和外观清单都固定到这棵树；blob 仍引用公共对象库，无需复制。若提供了匹配游戏版本的审计，试穿配方采用原始装备槽和型号。
- 完整模型上传通过校验后先传 blob，再传清单，最后传发布索引。确认静态资源可访问后，将站点构建变量 `GAME_PREVIEW_RELEASE` 指向该摘要；回滚时改回保留的旧摘要并重新构建站点。发布根和与其匹配的 SDK 包应一起记录。不设置变量时本地服务器继续读取活动清单。

`--only` 是定点维护，不是完整发布验证。单库刷新不执行 blob GC；保留旧发布期间，不能只按当前活动库存回收对象。
