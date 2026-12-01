import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from scripts.media import EFFECT_SDK, SDK_FILES, install_sdk
from test_items import data_fixture, item_fixture, items


class MediaTests(unittest.TestCase):
    def test_extension_switches_asset_sources_without_reading_any_local_asset_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            data_dir, _ = data_fixture(root, [
                item_fixture(
                    708,
                    orchestrion="music/test.scd",
                    portrait={"肖像": [["背景", "样例", 42]]},
                    preview={"kind": "equipment", "slot": 15, "modelMain": "65565"},
                ),
            ])

            with patch.object(items, "ROOT", root):
                items.prepare(data_dir)
                req = {"version": 2, "event": "before_compile", "documents": {"index.md": "# Home"}}
                tpl = {"version": 2, "event": "before_template", "pages": [], "data": {}}

                # 1. Disabled mode
                state = {}
                with patch.dict(os.environ, GAME_ASSETS_SOURCE="disabled"):
                    comp = items.extend(req, data_dir, state=state)
                    out = items.extend(tpl, data_dir, state=state)
                self.assertEqual(
                    json.loads(comp["data_files"][".data/runtime-assets.json"]),
                    {"icons": "", "portraits": "", "orchestrion": "", "index": "", "blobs": "", "manifest": ""},
                )
                self.assertNotIn("assets", out["data"])

                # 2. Local mode
                state = {}
                with patch.dict(os.environ, GAME_ASSETS_SOURCE="local"):
                    comp = items.extend(req, data_dir, state=state)
                    out = items.extend(tpl, data_dir, state=state)
                expected_local = {
                    "icons": "http://127.0.0.1:8015/icons",
                    "portraits": "http://127.0.0.1:8015/portraits",
                    "orchestrion": "http://127.0.0.1:8015/orchestrion",
                    "index": "http://127.0.0.1:8015/index",
                    "blobs": "http://127.0.0.1:8015/blobs",
                    "manifest": "http://127.0.0.1:8015/manifest.json",
                }
                self.assertEqual(json.loads(comp["data_files"][".data/runtime-assets.json"]), expected_local)
                self.assertEqual(out["data"]["assets"], expected_local)

                # 3. Remote HTTPS mode
                tos = "https://cdn.example/icexiv-db"
                state = {}
                with patch.dict(os.environ, GAME_ASSETS_SOURCE=tos):
                    comp = items.extend(req, data_dir, state=state)
                    out = items.extend(tpl, data_dir, state=state)
                expected_remote = {
                    "icons": f"{tos}/icons",
                    "portraits": f"{tos}/portraits",
                    "orchestrion": f"{tos}/orchestrion",
                    "index": f"{tos}/index",
                    "blobs": f"{tos}/blobs",
                    "manifest": f"{tos}/manifest.json",
                }
                self.assertEqual(json.loads(comp["data_files"][".data/runtime-assets.json"]), expected_remote)
                self.assertEqual(out["data"]["assets"], expected_remote)

    def test_install_sdk_verifies_digest_and_extracts_runtime_files_only(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / "sdk.tgz"
            with tarfile.open(archive, "w:gz") as tar:
                for name in (*SDK_FILES, *EFFECT_SDK, "effects/icexiv_effects.d.ts"):
                    payload = f"content:{name}".encode()
                    info = tarfile.TarInfo("package/pkg/" + name)
                    info.size = len(payload)
                    tar.addfile(info, io.BytesIO(payload))
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            dest = root / "model-sdk"
            install_sdk(archive, digest, dest)
            for name in (*SDK_FILES, *EFFECT_SDK):
                self.assertEqual((dest / name).read_bytes(), f"content:{name}".encode())
            self.assertFalse((dest / "effects/icexiv_effects.d.ts").exists())
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                install_sdk(archive, "0" * 64, dest)
