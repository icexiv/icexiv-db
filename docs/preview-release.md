# 预览资源交付

站点有三份独立输入：Git 中的游戏事实 `data/`、浏览器读取的 `game-assets/`、与站点一同发布的 renderer Web SDK。构站不扫描游戏文件；[预览组件](../src/client/elements/preview.js)在用户打开预览时使用 SDK 与资源索引。

**媒体来源。** `GAME_ASSETS_SOURCE=disabled` 使用占位图；`local` 使用 `just serve-assets` 提供的 localhost 源；`prod` 或干净的 HTTPS URL 使用远程媒体。各类来源也可通过 `GAME_ASSETS_{ICONS,PORTRAITS,ORCHESTRION,INDEX,BLOBS,MANIFEST}_BASE` 配置。站点内相对根路径会跟随 Pages 或国内站的部署前缀。发布目标拒绝开发机的 HTTP 地址。

**SDK。** 通过 `python3 scripts/media.py install-sdk <archive.tgz> --sha256 <digest>` 安装到 `static/model-sdk/`；必须提供 `viewport.loadScene`、`sceneControls` 和同一发行包内的 JS、`effect-worker.js`、WASM。普通页面不会预加载 SDK。未安装时不显示 3D 入口，图标、肖像、音频和资料页可独立工作。CI 默认使用 `dev-build` 和工作流中固定的 SHA-256，可用 `RENDERER_RELEASE_TAG`、`RENDERER_SDK_SHA256` 覆盖；包的哈希不符或接口不兼容时，构建失败。国内站通过 Caddy 的 `/_report/renderer` 转发预览反馈；静态 Pages 镜像不显示反馈入口。

**媒体发布。** `just db-assets` 从 `data/` 和本地 SqPack 提取资源，`just verify-assets` 校验。`just sync-tos` 先传不可变 blob、再从叶到根上传索引节点、再传按 ID 的媒体，最后更新 `manifest.json`。浏览器以其中的 `vfsRoot` 为入口读取 B+Tree。完整参数和缓存策略见 [sync-tos](../tools/sync-tos/README.md)。

**回滚边界。** 国内站的发布包包含 HTML、分片和已安装的 SDK，原子切回保留版本会一起恢复它们；CDN 的 `manifest.json` 是独立的可变入口。若发布还涉及游戏资源，应记录并保留匹配的清单和可达的索引、blob；仅回滚站点并不会回滚媒体。

**本地场景验收。** 使用 `GAME_ASSETS_SOURCE=prod npm run build:sites` 和兼容 SDK，在有 WebGPU 的 X11 显示上运行 `TEST_WEBGPU=1 GAME_ASSETS_DIR=/path/to/game-assets npm run test:browser -- --project=pages`。测试将 CDN 请求映射到本地 VFS，必须实际收到 `708` 的场景加载完成事件。该物品的表槽为 15；[SDK 适配器](../src/client/equipment-model.js)按上衣模型槽 4 解析字节，不改写物品事实。
