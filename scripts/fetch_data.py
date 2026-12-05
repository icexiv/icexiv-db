#!/usr/bin/env python3
"""Ensure or sync cdn/data/* from the public /data CDN endpoint."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import sys
import time
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BASE_URL = "https://cdn.icexiv.top/data"
REQUIRED_KEYS = ("items", "recipes", "quests", "itemRoutes")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "cdn/data")
    parser.add_argument(
        "--url",
        default=os.environ.get("CDN_DATA_URL", DEFAULT_BASE_URL),
        help=f"Base URL for the /data prefix (default: {DEFAULT_BASE_URL})",
    )
    parser.add_argument(
        "--sync",
        action="store_true",
        help="Check remote manifest.json and download any missing or updated files",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=3,
        help="Retry attempts if CDN updates mid-sync and a hash mismatches",
    )
    return parser.parse_args(argv)


def _sha256_file(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def _matches_entry(path: Path, meta: dict) -> bool:
    if not path.is_file():
        return False
    expected_bytes = meta.get("bytes")
    if expected_bytes is not None and path.stat().st_size != expected_bytes:
        return False
    expected_sha = meta.get("sha256")
    if expected_sha and _sha256_file(path) != expected_sha:
        return False
    return True


def is_local_intact(data_dir: Path) -> bool:
    manifest_path = data_dir / "manifest.json"
    if not manifest_path.is_file():
        return False
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    files = manifest.get("files")
    if not isinstance(files, dict):
        return False
    if any(key not in files for key in REQUIRED_KEYS):
        return False
    for meta in files.values():
        if not isinstance(meta, dict) or not isinstance(meta.get("path"), str):
            return False
        rel = meta["path"].lstrip("/")
        if ".." in Path(rel).parts:
            return False
        if not _matches_entry(data_dir / rel, meta):
            return False
    return True


def _fetch_bytes(url: str, timeout: int = 120) -> bytes:
    request = Request(url, headers={"Accept-Encoding": "gzip", "Cache-Control": "no-cache"})
    with urlopen(request, timeout=timeout) as response:
        payload = response.read()
        encoding = (response.headers.get("Content-Encoding") or "").lower()
    if encoding == "gzip" or payload[:2] == b"\x1f\x8b":
        payload = gzip.decompress(payload)
    return payload


def _write_atomic(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(payload)
    temporary.replace(path)


def sync_from_cdn(data_dir: Path, base_url: str, *, retries: int = 3) -> int:
    base = base_url.rstrip("/")
    last_error: Exception | None = None
    for attempt in range(1, max(1, retries) + 1):
        try:
            manifest_raw = _fetch_bytes(f"{base}/manifest.json")
            manifest = json.loads(manifest_raw)
            files = manifest.get("files")
            if not isinstance(files, dict) or not files:
                raise ValueError("Remote manifest.json is missing files")

            downloaded = 0
            for name, meta in files.items():
                if not isinstance(meta, dict) or not isinstance(meta.get("path"), str):
                    raise ValueError(f"Invalid manifest entry: {name!r}")
                rel = meta["path"].lstrip("/")
                if ".." in Path(rel).parts:
                    raise ValueError(f"Unsafe manifest path: {rel!r}")
                target = data_dir / rel
                if _matches_entry(target, meta):
                    continue
                url = f"{base}/{rel}"
                print(f"Downloading {url}", flush=True)
                payload = _fetch_bytes(url)
                expected_sha = meta.get("sha256")
                if expected_sha and hashlib.sha256(payload).hexdigest() != expected_sha:
                    raise ValueError(f"SHA-256 mismatch for {rel}")
                expected_bytes = meta.get("bytes")
                if expected_bytes is not None and len(payload) != expected_bytes:
                    raise ValueError(f"Size mismatch for {rel}")
                _write_atomic(target, payload)
                downloaded += 1

            manifest_path = data_dir / "manifest.json"
            if not manifest_path.is_file() or manifest_path.read_bytes() != manifest_raw:
                _write_atomic(manifest_path, manifest_raw)
            print(f"Synced cdn/data ({downloaded} downloaded, {len(files) - downloaded} up to date)", flush=True)
            return downloaded
        except Exception as error:
            last_error = error
            if attempt < retries:
                print(f"Sync attempt {attempt} failed ({error}); retrying...", file=sys.stderr, flush=True)
                time.sleep(min(2 * attempt, 5))
    assert last_error is not None
    raise last_error


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.sync and is_local_intact(args.data_dir):
        print("Dataset is already intact locally", flush=True)
        return 0
    sync_from_cdn(args.data_dir, args.url, retries=args.retries)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("Interrupted", file=sys.stderr)
        raise SystemExit(130)
    except Exception as error:
        print(f"fetch_data: {error}", file=sys.stderr)
        raise SystemExit(1)
