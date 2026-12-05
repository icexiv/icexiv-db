# sync-tos

将 `cdn/assets/{blobs,index,icons,portraits,orchestrion,manifest.json}` 增量同步到火山引擎 TOS（默认前缀 `assets/`），使用 S3 Signature V4。在仓库根目录执行：

```sh
just sync-tos
just sync-tos --jobs 32
just sync-tos --dry-run
just sync-tos --offline-dry-run --limit 1000
just sync-tos --kinds icons portraits
just sync-tos --only icons/44259.webp
```

`just sync-tos` 使用 workspace 的 release 构建；也可 `cargo build --release --locked -p sync-tos` 后直接运行 `target/release/sync-tos`。默认从当前目录读取 `.env` 和 `cdn/assets/`，可用 `--assets-dir` 指定资源目录。环境中已有的变量优先于 `.env`。

## 配置

| 环境变量 | 用途 |
| --- | --- |
| `TOS_BUCKET` | 桶名，必填 |
| `TOS_REGION` | 区域，如 `cn-beijing`，必填 |
| `TOS_ACCESS_KEY` | 访问密钥 ID，回退到 `AWS_ACCESS_KEY_ID` |
| `TOS_SECRET_KEY` | 访问密钥，回退到 `AWS_SECRET_ACCESS_KEY` |
| `TOS_ENDPOINT` | 默认 `tos-s3-{TOS_REGION}.volces.com`；接受带桶名前缀的域名、HTTP(S) origin 和端口 |
| `TOS_PREFIX` | 普通同步的远端路径前缀，默认 `assets`（设为空字符串可同步至桶根目录） |
| `RUST_LOG` | 日志过滤，默认 `info`；例如 `sync_tos=debug` 查看逐文件准备与上传耗时 |

`--dry-run` 列举远端并计算差异，不执行写操作。`--offline-dry-run` 完全不连接网络，也不需要凭据；此时无法判断远端跳过情况。`--only` 强制上传指定的相对路径，不列举远端。

`--limit N` 在本地路径排序后取前 N 个文件，适合抽样。它和 `--only` 都可能只选择某个索引的部分依赖；完整发布应同步所有种类，并先运行 `just verify-assets` 校验本地发布资产。

## 存储与发布规则

| 路径 | 传输编码 | Content-Type | Cache-Control | 跳过条件 |
| --- | --- | --- | --- | --- |
| `blobs/*` | gzip，level 6，mtime 0 | `application/octet-stream` | `public, max-age=31536000, immutable` | 远端 key 已存在 |
| `index/*.json`（含子目录） | gzip，level 6，mtime 0 | `application/json; charset=utf-8` | `public, max-age=31536000, immutable` | 远端 key 已存在 |
| `icons/*.webp`、`portraits/*.webp` | 原始字节 | `image/webp` | `public, max-age=604800` | ETag 为传输字节的 MD5，且长度相同 |
| `orchestrion/*.mp3` | 原始字节，保留 HTTP Range | `audio/mpeg` | `public, max-age=604800` | ETag 为传输字节的 MD5，且长度相同 |
| `manifest.json` | gzip，level 6，mtime 0 | `application/json; charset=utf-8` | `no-cache` | ETag 为传输字节的 MD5，且长度相同 |

默认 gzip 前缀是 `blobs/`、`index/` 与 `manifest.json`。可用重复的 `--gzip-prefix PREFIX` 覆盖，或用 `--no-gzip` 全部关闭。已有不可变对象仍会按 key 跳过；切换压缩设置不会重写它们，必要时用 `--only` 显式重传。

上传按 **blobs → 索引各层（从叶子向根）→ 静态媒体 → `manifest.json`** 分批进行。上传索引前读取待传节点的 `children` 构建依赖顺序，拒绝循环、非法子节点摘要和超过 64 层的树。任一批失败就返回非零退出码，不进入后续批次；同步不会删除远端其他对象。对于局部同步，未选中的依赖必须已存在于远端。

临时部署包使用独立的原始上传与删除入口，直接操作指定 key，**不应用 `TOS_PREFIX`**：

```sh
just sync-tos --put domestic.tar.zst _deploy/site.tar.zst
just sync-tos --delete _deploy/site.tar.zst
```

原始上传设置 `application/octet-stream`、`Cache-Control: no-store`，不压缩。两个入口都遵守 `--dry-run` 和 `--offline-dry-run`。

## 并发与可观测性

共享 `reqwest` 连接池处理异步请求。`--jobs` 默认 16，同时限制上传流水线与列举请求数；读文件、gzip（`zlib-rs` 后端）和哈希使用 Tokio 阻塞线程池。每条流水线最多持有一个完整载荷，内存主要取决于并发数和文件大小。已有不可变对象在创建上传任务前直接跳过。

只列举本次涉及的远端目录。一个 CAS 目录超过 1000 个本地文件且路径均有两位十六进制分片时，根据本地数量和并发数估算请求轮数，分片并行更少时才采用分片列举，避免小样本制造大量请求；每个分片内部仍遵循 continuation token 顺序。429、5xx 和连接等传输错误最多尝试三次，间隔为 0.5s、1s；每次尝试重新签名。连接超时 15s，列举请求总超时 60s，PUT 总超时 15 分钟。

终端使用 `indicatif` 展示扫描、远端列举、对象完成数、跳过数、ETA 与发送速度。发送字节数按 HTTP body 被网络客户端消费时累计，包含重试，可能领先于服务端确认；汇总的 `wire_bytes` 只计算成功上传的唯一载荷，dry-run 时表示计划载荷。`tracing` 日志通过共享的进度条 writer 输出，避免打断进度条；非终端环境自动隐藏进度条，保留阶段耗时、每千对象统计、重试与完成日志。`--no-progress` 可手动关闭进度条。

```sh
cargo test --locked -p sync-tos
cargo clippy --locked -p sync-tos --all-targets -- -D warnings
```

测试包含 AWS 官方 SigV4 向量及本地 HTTP 模拟服务，不使用真实 TOS 凭据，也不会写入远端桶。

## 本机离线抽样

2026-12-01，以迁移前 git HEAD 中的 Python 实现对比 Rust release 构建，相同输入、16 并发、每种资源取路径排序前 5000 个文件，运行两轮，下面记录第二轮的进程总耗时（文件缓存已热）：

| 输入 | Python | Rust |
| --- | --- | --- |
| WebP，8,579,056 原始字节 | 0.458s | 0.026s |
| blobs，652,745,649 原始字节，gzip level 6 | 1.960s | 0.462s |

这项对比覆盖本地扫描、读取、压缩和哈希，不包含网络列举和上传。不同 gzip 后端的输出不逐字节相同：这批 blobs 的传输载荷为 Python 262,370,051 字节、Rust 266,886,585 字节（约增加 1.7%）。线上速度仍取决于带宽、请求延迟、远端库存大小和命中跳过的比例。
