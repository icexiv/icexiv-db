# `issue-reporter`

轻量级 3D 渲染问题代提服务：接收浏览器预览器（`preview-viewer.js` / `preview-debug.js`）采集的 `DiagnosticReport` JSON 快照，进行体积/格式校验、反刷限流与安全转义，并以 GitHub App（或 Fine-grained Token）身份在 `icexiv/icexiv-db` 自动创建结构化 GitHub Issue。

## 本地开发与联调

无需任何 GitHub 凭据即可使用 `--dry-run` 模式在本地验证上报链路：

```bash
just issue-reporter --dry-run --listen 127.0.0.1:18182
```

健康检查：

```bash
curl http://127.0.0.1:18182/healthz
```

## 生产部署环境变量

推荐使用仅授予 `icexiv/icexiv-db` 仓库 **`Issues: Read and write`** 权限的 GitHub App：

```env
REPORT_LISTEN=100.119.68.25:18182
REPORT_REPO=icexiv/icexiv-db
REPORT_LABELS=renderer-report
REPORT_ALLOWED_ORIGIN=https://db.icexiv.top
REPORT_IP_LIMIT_10M=5
REPORT_GLOBAL_LIMIT_1H=60

# 方式一（推荐）：GitHub App Bot 身份提单
GITHUB_APP_ID=123456
GITHUB_INSTALLATION_ID=78901234
GITHUB_PRIVATE_KEY_PATH=/etc/icexiv/github-app.pem

# 方式二（后备）：Fine-grained Personal Access Token (Issues: write)
# GITHUB_TOKEN=github_pat_...

# 附图存储（可选，与 sync-tos 共用同一组火山引擎 TOS 环境变量，上传至 _reports/<YYYY-MM>/<sha256>.<ext>）
TOS_BUCKET=...
TOS_REGION=...
TOS_ACCESS_KEY=...
TOS_SECRET_KEY=...
REPORT_IMAGE_BASE_URL=https://cdn.icexiv.top
```

网关层路由配置见 [`ops/db.caddy`](../../ops/db.caddy) 中的 `(db_issue_reporter)` 片段（`POST /_report/renderer` → `/api/report/renderer`）。
