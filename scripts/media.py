"""Game-assets logical-path resolver and renderer SDK installation.

Configure asset resolution with ``GAME_ASSETS_SOURCE`` (or legacy ``GAME_ASSET_CDN_ROOT``):

* ``disabled`` / ``none`` / ``off`` — disable all game assets (placeholders only).
* ``local`` — point to an external local asset server at ``http://127.0.0.1:8015`` (e.g. ``just serve-assets``, or override via ``GAME_ASSETS_LOCAL_URL``).
* ``https://...`` — remote base URL; all assets are requested by logical path under ``game-assets/``.

When unset, defaults to ``disabled`` in CI, ``local`` if ``game-assets/`` exists, else ``disabled``.
"""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
PORT = 8015
ASSET_KINDS = ("icons", "portraits", "maps", "orchestrion", "index", "blobs", "manifest")

CDN_ORIGIN = "https://cdn.icexiv.top"

# Named asset profiles selectable via `GAME_ASSETS_SOURCE=<name>` (or pass an `https://...` URL directly).
# Any individual kind can also be overridden via `GAME_ASSETS_{ICONS,PORTRAITS,MAPS,ORCHESTRION,INDEX,BLOBS,MANIFEST}_BASE`.
PROFILES = {
    "disabled": {
        "icons": "",
        "portraits": "",
        "maps": "",
        "orchestrion": "",
        "index": "",
        "blobs": "",
        "manifest": "",
    },
    "local": {
        "icons": f"http://127.0.0.1:{PORT}/assets/icons",
        "portraits": f"http://127.0.0.1:{PORT}/assets/portraits",
        "maps": f"http://127.0.0.1:{PORT}/assets/maps",
        "orchestrion": f"http://127.0.0.1:{PORT}/assets/orchestrion",
        "index": f"http://127.0.0.1:{PORT}/assets/index",
        "blobs": f"http://127.0.0.1:{PORT}/assets/blobs",
        "manifest": f"http://127.0.0.1:{PORT}/assets/manifest.json",
    },
    "prod": {
        "icons": f"{CDN_ORIGIN}/assets/icons",
        "portraits": f"{CDN_ORIGIN}/assets/portraits",
        "maps": f"{CDN_ORIGIN}/assets/maps",
        "orchestrion": f"{CDN_ORIGIN}/assets/orchestrion",
        "index": f"{CDN_ORIGIN}/assets/index",
        "blobs": f"{CDN_ORIGIN}/assets/blobs",
        "manifest": f"{CDN_ORIGIN}/assets/manifest.json",
    },
}

SDK_FILES = (
    "icexiv-viewport.js",
    "scene-recipes.js",
    "icexiv-controls.js",
    "icexiv-timeline.js",
    "icexiv_renderer.js",
    "icexiv_renderer_bg.wasm",
)
EFFECT_SDK = ("effect-worker.js",)
DISABLED_VALUES = {"disabled", "none", "off", "false", "0"}
KEY_PATTERN = re.compile(r"(icons|portraits|maps|orchestrion|index|blobs)/[A-Za-z0-9_./-]+")


def sync_sdk(source=None, dest=None):
    """Install the lockfile-pinned renderer package as the same-origin Web SDK."""
    source = source or (ROOT / "node_modules/@icexiv/renderer/pkg")
    dest = dest or (ROOT / "static/model-sdk")
    package_path = source.parent / "package.json"
    package = json.loads(package_path.read_text(encoding="utf-8"))
    if package.get("name") != "@icexiv/renderer":
        raise ValueError("Expected the installed @icexiv/renderer package")
    version = package.get("version")
    if not version:
        raise ValueError("Renderer package is missing its version")
    preview_sdk(source)

    # Stage the complete package, then swap directories so removed files from an
    # older SDK cannot survive an upgrade (for example the legacy scene-graph).
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        staged = Path(tmp) / "model-sdk"
        shutil.copytree(source, staged)
        previous = Path(tmp) / "previous"
        if dest.exists():
            dest.replace(previous)
        try:
            staged.replace(dest)
        except Exception:
            if previous.exists():
                previous.replace(dest)
            raise
    return version


def preview_sdk(directory):
    if not directory.exists():
        return False
    missing = [name for name in SDK_FILES + EFFECT_SDK if not (directory / name).is_file()]
    if missing:
        raise ValueError(f"Incomplete renderer SDK: {', '.join(missing)}")
    viewport = (directory / "icexiv-viewport.js").read_bytes()
    required = (b"loadScene(", b"sceneControls", b"getRenderCapabilities", b"setRenderSetting")
    if any(token not in viewport for token in required):
        raise ValueError("Renderer SDK must implement loadScene, sceneControls, and render capabilities")
    return True


def _validate_remote_url(raw):
    url = raw.rstrip("/")
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:
        raise ValueError(f"Remote game-assets root must be a clean HTTPS URL: {raw}")
    return url


def _validate_base_url(raw):
    url = raw.rstrip("/")
    if url.startswith("/") and not url.startswith("//"):
        if ".." in url.split("/") or "?" in url or "#" in url or "\\" in url:
            raise ValueError(f"Invalid site-relative game-assets base: {raw}")
        return url
    parsed = urlsplit(url)
    is_local_http = parsed.scheme == "http" and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
    if (parsed.scheme != "https" and not is_local_http) or not parsed.hostname or parsed.username or parsed.query or parsed.fragment:
        raise ValueError(f"Game-assets base must be a clean HTTPS, localhost HTTP, or site-relative `/` URL: {raw}")
    return url


class Media:
    def __init__(self, root, source=None, *, overrides=None):
        self.root = Path(root)
        self.files = self.root / "cdn/assets"

        raw_source = source if source is not None else os.getenv("GAME_ASSETS_SOURCE")
        if raw_source is None or raw_source == "":
            raw_source = os.getenv("GAME_ASSET_CDN_ROOT", "")
        raw_source = raw_source.strip()

        if not raw_source:
            if not os.getenv("CI") and self.files.is_dir():
                raw_source = "local"
            else:
                raw_source = "disabled"

        lowered = raw_source.lower()
        if lowered in DISABLED_VALUES:
            self.mode = "disabled"
            self.base = ""
            defaults = dict(PROFILES["disabled"])
        elif lowered == "local":
            self.mode = "local"
            local_url = os.getenv("GAME_ASSETS_LOCAL_URL", "").strip().rstrip("/")
            if local_url:
                self.base = _validate_base_url(local_url)
                defaults = {
                    kind: (f"{self.base}/manifest.json" if kind == "manifest" else f"{self.base}/{kind}")
                    for kind in ASSET_KINDS
                }
            else:
                self.base = f"http://127.0.0.1:{PORT}/assets"
                defaults = dict(PROFILES["local"])
        elif lowered in PROFILES:
            self.mode = lowered
            self.base = ""
            defaults = {
                kind: (_validate_base_url(val) if val else "")
                for kind, val in PROFILES[lowered].items()
            }
        else:
            self.mode = "remote"
            self.base = _validate_remote_url(raw_source)
            defaults = {
                kind: (f"{self.base}/manifest.json" if kind == "manifest" else f"{self.base}/{kind}")
                for kind in ASSET_KINDS
            }

        self.bases = {}
        for kind in ASSET_KINDS:
            if overrides is not None and kind in overrides:
                raw_override = overrides[kind]
            else:
                raw_override = os.getenv(f"GAME_ASSETS_{kind.upper()}_BASE")
            if raw_override is not None and raw_override.strip() != "":
                val = raw_override.strip()
                self.bases[kind] = "" if val.lower() in DISABLED_VALUES else _validate_base_url(val)
            else:
                self.bases[kind] = defaults.get(kind, "")

    @property
    def enabled(self):
        return any(self.bases.values())

    def resolve(self, key):
        if not KEY_PATTERN.fullmatch(key) or ".." in key:
            raise ValueError(f"Invalid media key: {key}")
        kind, rest = key.split("/", 1)
        base = self.bases.get(kind, "")
        if not base:
            return ""
        return f"{base}/{rest}"


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(required=True, dest="command")
    commands.add_parser("config", help="Print the per-kind public media bases for this site build")
    sdk = commands.add_parser("sync-sdk", help="Install the lockfile-pinned renderer package into static/model-sdk/")
    sdk.add_argument("--source", type=Path, default=ROOT / "node_modules/@icexiv/renderer/pkg")
    sdk.add_argument("--dest", type=Path, default=ROOT / "static/model-sdk")
    args = parser.parse_args()
    if args.command == "config":
        print(json.dumps({"bases": Media(ROOT).bases, "previewSdk": preview_sdk(ROOT / "static/model-sdk")}))
    else:
        version = sync_sdk(args.source, args.dest)
        print(f"Installed @icexiv/renderer v{version} into {args.dest}")


if __name__ == "__main__":
    main()
