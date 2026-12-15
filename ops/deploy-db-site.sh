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

read -r FILENAME EXPECTED_SHA256 || { echo "Expected '<filename> <sha256>' on stdin" >&2; exit 1; }

if [[ ! "$FILENAME" =~ ^db-site-[A-Za-z0-9._-]+\.tar\.zst$ ]]; then
  echo "Invalid bundle filename: $FILENAME" >&2
  exit 1
fi
if [[ ! "$EXPECTED_SHA256" =~ ^[a-f0-9]{64}$ ]]; then
  echo "Invalid sha256: $EXPECTED_SHA256" >&2
  exit 1
fi

TS="$(date -u +%Y%m%dT%H%M%SZ)-$$"
STAGE="$RELEASES/$TS"
TMP_ARCHIVE="$(mktemp "$BASE/.deploy-${TS}.XXXXXX.tar.zst")"
PREV_TARGET=""
if [ -L "$BASE/current" ]; then
  PREV_TARGET="$(readlink "$BASE/current")"
fi

cleanup() {
  rm -f "$TMP_ARCHIVE"
}
cleanup_err() {
  rm -rf "$STAGE"
  rm -f "$TMP_ARCHIVE"
}
trap cleanup EXIT
trap cleanup_err ERR

mkdir -p "$RELEASES" "$STAGE"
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

if [ -d "$BASE/current" ] && [ ! -L "$BASE/current" ]; then
  mv "$BASE/current" "$BASE/current.legacy-$TS"
fi

swap_current() {
  local target="$1"
  ln -sfn "$target" "$BASE/current.next"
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

swap_current "releases/$TS"

if ! sudo -n systemctl restart "$SERVICE" || ! wait_healthy; then
  echo "Service $SERVICE failed health check after deploying $TS; rolling back" >&2
  if [ -n "$PREV_TARGET" ]; then
    swap_current "$PREV_TARGET"
    sudo -n systemctl restart "$SERVICE" || true
  fi
  exit 1
fi

# Keep only the 2 most recent releases.
ls -1dt "$RELEASES"/* 2>/dev/null | tail -n +3 | xargs -r rm -rf
echo "Deployed $TS ($FILENAME) to $BASE/current and verified $HEALTH_URL"
