# 源站 SQLite 快照

本机服务按支持的版本打开 `file:/srv/db.icexiv.top/data/<schema_version>/icexiv.sqlite?mode=ro&immutable=1`。版本只取库中 `meta` 表的 `schema_version`（无前导零的十进制正整数），与 manifest 的 `schemaVersion` 和 SQLite 文件头无关。同版承诺兼容，只有破坏性变更才升版。旧连接继续读原文件，重开连接才看到新内容。服务应只读访问，不能写入目录或创建 WAL 等旁文件。

[部署脚本](deploy-db-site.sh) 用站点根目录的排他 flock 串行化发布和初始化。发布在切换前只读执行 SQLite quick_check，同版同内容跳过复制。变化时先在目标目录写独立临时文件并同步到磁盘，待站点重启且健康后才原子替换。失败时保留原快照，已切换的 current 回到上一 release 并尝试重启。站点继续使用 current/data 及包内索引，保留当前与上一次 release。共享目录不经 Caddy 公开，不改变 CDN 或 market.json 发布。

## 初始化和核验

服务器需有 Python 3（含 sqlite3）和 flock。按原路径原子安装脚本，保留 SSH 强制命令、unit 和 sudoers。以站点目录所有者 deploy 本地执行，先确认 current 直指 releases 下已成功的版本。

```sh
cd /srv/db.icexiv.top
readlink -e current
/usr/local/bin/deploy-db-site --init-snapshot
python3 - <<'PY'
import re, sqlite3
from pathlib import Path

source = Path("current/data/icexiv.sqlite")
db = sqlite3.connect("file:current/data/icexiv.sqlite?mode=ro&immutable=1", uri=True)
(version,), = db.execute("SELECT value FROM meta WHERE key='schema_version'")
assert re.fullmatch("[1-9][0-9]*", version)
target = Path("data") / version / source.name
assert not target.is_symlink() and not target.samefile(source)
assert target.stat().st_mode & 0o777 == 0o444
import filecmp
assert filecmp.cmp(source, target, shallow=False)
print(target, target.stat().st_size)
PY
curl -fsS http://127.0.0.1:4321/healthz
```

初始化检查健康状态，只补当前版本，不重启。已有同版内容不同时拒绝覆盖，先排查手工回滚或中断。每版常驻一份，更新时另需一份临时空间，旧文件在最后一个读者关闭后释放。检查和比对会扫描数据库，预留磁盘 I/O。

## 回退和退役

脚本回退用安装前备份原子替换，保留共享目录，旧脚本不会刷新快照。需同时回退站点和同版数据时，通过原发布入口重发已验证的旧包。只手工切换 current 不会更新快照。强杀或断电可能中断两处切换，恢复后核验 current、健康和文件内容，必要时重发。清理残留的 .snapshot-* 前先持锁确认无发布。

跨版快照不会自动删除。确认所有消费者及回退方案均不再依赖该版后，以 deploy 在站点根目录持同一把锁退役。将 N 替换为核准的旧版正整数，核对目录为真实目录，且不是当前版本。

```sh
flock -x /srv/db.icexiv.top sh -ec 'cd /srv/db.icexiv.top; test ! -L data; test ! -L data/N; rm -- data/N/icexiv.sqlite; rmdir -- data/N'
```
