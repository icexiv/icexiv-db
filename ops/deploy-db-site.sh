#!/usr/bin/env bash
# Restricted SSH forced-command receiver for db.icexiv.top (Astro SSR + SQLite).
# Reads `<filename> <sha256>` from stdin, fetches the zstd tarball from TOS,
# verifies SHA-256, extracts locally, atomically swaps /srv/db.icexiv.top/current,
# restarts the icexiv-db systemd service, and verifies /healthz (rolling back on failure).
set -euo pipefail

BASE="/srv/db.icexiv.top"
RELEASES="$BASE/releases"
TOS_BASE="https://cdn.icexiv.top/_deploy"
SERVICE="${ICEXIV_SERVICE:-icexiv-db}"
HEALTH_URL="${ICEXIV_HEALTH_URL:-http://127.0.0.1:4321/healthz}"

# Stage a private copy beside its destination. Never link to a writable release.
prepare_snapshot() {
  PENDING="$(python3 -I - "$BASE" "$1" <<'PY'
import filecmp
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile

base, release = map(Path, sys.argv[1:])
source = release / "data" / "icexiv.sqlite"
if source.parent.is_symlink() or source.is_symlink() or not source.is_file():
    sys.exit("Expected a regular release database")
if source.stat().st_nlink != 1:
    sys.exit("Aliased release database")

def reject_sidecars(path):
    for suffix in ("-wal", "-shm", "-journal"):
        if os.path.lexists(str(path) + suffix):
            sys.exit("Expected a standalone database")

reject_sidecars(source)
db = sqlite3.connect(source.as_uri() + "?mode=ro&immutable=1", uri=True)
rows = db.execute("SELECT value FROM meta WHERE key='schema_version' LIMIT 2").fetchall()
if len(rows) != 1 or not re.fullmatch(r"[1-9][0-9]*", str(rows[0][0])):
    sys.exit("Invalid meta.schema_version")
version = str(rows[0][0])
if db.execute("PRAGMA quick_check(1)").fetchall() != [("ok",)]:
    sys.exit("SQLite quick_check failed")
db.close()

directory = base / "data"
for folder in (directory, directory / version):
    if folder.is_symlink():
        sys.exit("Refusing snapshot directory symlink")
    if not folder.exists():
        folder.mkdir()
        folder.chmod(0o755)
target = directory / version / source.name
reject_sidecars(target)
if target.is_symlink():
    sys.exit("Refusing snapshot symlink")
if target.exists():
    if not target.is_file() or target.stat().st_nlink != 1:
        sys.exit("Invalid or aliased snapshot")
    if filecmp.cmp(source, target, shallow=False):
        if target.stat().st_mode & 0o777 != 0o444:
            sys.exit("Expected a read-only snapshot")
        sys.exit(0)
    if release.name == "current":
        sys.exit("Initialization cannot replace a different snapshot")

with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".snapshot-", delete=False) as tmp:
    try:
        with source.open("rb") as data:
            shutil.copyfileobj(data, tmp)
        tmp.flush()
        os.fchmod(tmp.fileno(), 0o444)
        os.fsync(tmp.fileno())
    except BaseException:
        os.unlink(tmp.name)
        raise
print(tmp.name)
PY
)"
}

publish_snapshot() {
  if [[ -n "$PENDING" ]]; then
    mv -Tf "$PENDING" "${PENDING%/*}/icexiv.sqlite"
  fi
}

lock_site() {
  exec 9<"$BASE"
  flock -x 9
  test ! -L "$BASE"
  test ! -L "$RELEASES"
}

# Local argv only. Never interpret SSH_ORIGINAL_COMMAND or stdin as options.
if (( $# )); then
  [[ $# == 1 && $1 == --init-snapshot && -z ${SSH_ORIGINAL_COMMAND+x} && $EUID != 0 ]]
  lock_site
  test -O "$BASE"
  test -L "$BASE/current"
  test "$(dirname "$(realpath -e "$BASE/current")")" = "$RELEASES"
  curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null
  prepare_snapshot "$BASE/current"
  trap 'if [[ -n "$PENDING" ]]; then rm -f "$PENDING"; fi' EXIT
  publish_snapshot
  exit 0
fi

read -r FILENAME EXPECTED_SHA256 || { echo "Expected '<filename> <sha256>' on stdin" >&2; exit 1; }

if [[ ! "$FILENAME" =~ ^db-site-[A-Za-z0-9._-]+\.tar\.zst$ ]]; then
  echo "Invalid bundle filename: $FILENAME" >&2
  exit 1
fi
if [[ ! "$EXPECTED_SHA256" =~ ^[a-f0-9]{64}$ ]]; then
  echo "Invalid sha256: $EXPECTED_SHA256" >&2
  exit 1
fi

lock_site
TS="$(date -u +%Y%m%dT%H%M%SZ)-$$"
STAGE="$RELEASES/$TS"
PREV_TARGET=""
PREV_RELEASE=""
if [ -L "$BASE/current" ]; then
  PREV_TARGET="$(readlink "$BASE/current")"
  PREV_RELEASE="$(realpath -e "$BASE/current")"
fi

swap_current() {
  local target="$1"
  ln -sfnT "$target" "$BASE/current.next"
  mv -Tf "$BASE/current.next" "$BASE/current"
}

wait_healthy() {
  for _ in $(seq 1 50); do
    if curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.2
  done
  return 1
}

PENDING=""
COMMITTED=false
cleanup() {
  rm -f "$TMP_ARCHIVE" "$BASE/current.next" || true
  if [[ "$COMMITTED" == false ]]; then
    if [[ -n "$PENDING" ]]; then rm -f "$PENDING" || true; fi
    if [[ ! -e "$BASE/current" && "$PREV_TARGET" == "current.legacy-$TS" ]]; then
      mv -T "$BASE/$PREV_TARGET" "$BASE/current"
    elif [[ "$(readlink "$BASE/current" || true)" == "releases/$TS" ]]; then
      echo "Rolling back $TS" >&2
      if [[ -n "$PREV_TARGET" ]]; then
        swap_current "$PREV_TARGET"
        if ! sudo -n systemctl restart "$SERVICE" || ! wait_healthy; then
          echo "Rollback failed health check, inspect $SERVICE" >&2
        fi
      else
        rm "$BASE/current"
      fi
    fi
    rm -rf "$STAGE"
  fi
}
mkdir -p "$RELEASES"
mkdir "$STAGE"
TMP_ARCHIVE="$(mktemp "$BASE/.deploy-${TS}.XXXXXX.tar.zst")"
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

curl -fsSL --retry 3 --retry-delay 2 "$TOS_BASE/$FILENAME" -o "$TMP_ARCHIVE"

ACTUAL_SHA256="$(sha256sum "$TMP_ARCHIVE" | awk '{print $1}')"
if [ "$ACTUAL_SHA256" != "$EXPECTED_SHA256" ]; then
  echo "SHA-256 mismatch: expected $EXPECTED_SHA256, got $ACTUAL_SHA256" >&2
  exit 1
fi

zstd -d --long=27 --stdout "$TMP_ARCHIVE" | tar -xf - -C "$STAGE" --no-same-owner --no-same-permissions
chmod -R u+rwX,go+rX,go-w "$STAGE"

test -f "$STAGE/server/entry.mjs"
test -f "$STAGE/data/icexiv.sqlite"
test -f "$STAGE/data/prepared.json"
test -f "$STAGE/data/documents.json"
test -f "$STAGE/client/docs/renderer.html"
if [ -e "$STAGE/client/_analytics" ] || [ -L "$STAGE/client/_analytics" ]; then
  echo "Release contains origin-managed /_analytics assets" >&2
  exit 1
fi

prepare_snapshot "$STAGE"
if [ -d "$BASE/current" ] && [ ! -L "$BASE/current" ]; then
  PREV_TARGET="current.legacy-$TS"
  mv "$BASE/current" "$BASE/$PREV_TARGET"
fi

swap_current "releases/$TS"
if ! sudo -n systemctl restart "$SERVICE" || ! wait_healthy; then
  echo "Service $SERVICE failed health check after deploying $TS" >&2
  exit 1
fi

# Commit last. An error here still rolls back current. Never undo a live
# release because pruning or logging failed.
trap '' HUP INT TERM
publish_snapshot
COMMITTED=true

# Keep the active and previous releases even if mtimes are out of order.
for old in "$RELEASES"/*; do
  if [[ ! "$old" -ef "$BASE/current" && ! "$old" -ef "$PREV_RELEASE" ]]; then
    rm -rf "$old" || echo "Could not prune $old" >&2
  fi
done
echo "Deployed $TS ($FILENAME) to $BASE/current and verified $HEALTH_URL"
