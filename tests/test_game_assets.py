import json
from pathlib import Path
import tempfile
import unittest

from scripts.media import EFFECT_SDK, SDK_FILES, Media, preview_sdk, sync_sdk


class MediaTests(unittest.TestCase):
    def test_site_resolves_media_without_reading_the_game_or_contacting_an_origin(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.assertFalse(Media(root, "disabled").enabled)
            for source, base in [
                ("local", "http://127.0.0.1:8015/assets"),
                ("prod", "https://cdn.icexiv.top/assets"),
                ("https://cdn.example/db", "https://cdn.example/db"),
            ]:
                media = Media(root, source)
                self.assertEqual(media.bases["manifest"], base + "/manifest.json")
                for kind in ("icons", "portraits", "orchestrion", "index", "blobs"):
                    self.assertEqual(media.bases[kind], f"{base}/{kind}")
            media = Media(root, "prod", overrides={"portraits": "disabled", "icons": "/custom/icons"})
            self.assertEqual(media.resolve("icons/12.webp"), "/custom/icons/12.webp")
            self.assertEqual(media.resolve("portraits/42.webp"), "")

    def test_sync_sdk_installs_the_pinned_package_and_removes_stale_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package_root = root / "node_modules/@icexiv/renderer"
            source = package_root / "pkg"
            source.mkdir(parents=True)
            (package_root / "package.json").write_text(json.dumps({
                "name": "@icexiv/renderer",
                "version": "0.1.0",
            }))

            def content(name):
                if name == "icexiv-viewport.js":
                    return b"class Viewport { loadScene() {} get sceneControls() {} getRenderCapabilities() {} setRenderSetting() {} }"
                return f"content:{name}".encode()

            for name in (*SDK_FILES, *EFFECT_SDK, "scene-protocol.d.ts"):
                (source / name).write_bytes(content(name))
            dest = root / "model-sdk"
            dest.mkdir()
            (dest / "scene-graph.js").write_text("obsolete")
            self.assertEqual(sync_sdk(source, dest), "0.1.0")
            for name in (*SDK_FILES, *EFFECT_SDK, "scene-protocol.d.ts"):
                self.assertEqual((dest / name).read_bytes(), content(name))
            self.assertFalse((dest / "scene-graph.js").exists())
            self.assertTrue(preview_sdk(dest))

            (dest / "icexiv-viewport.js").write_text("class IncompatibleViewport {}")
            with self.assertRaisesRegex(ValueError, "render capabilities"):
                preview_sdk(dest)

    def test_sync_sdk_rejects_an_incomplete_or_misnamed_package(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            package_root = root / "node_modules/@icexiv/renderer"
            source = package_root / "pkg"
            source.mkdir(parents=True)
            (package_root / "package.json").write_text(json.dumps({
                "name": "another-package",
                "version": "0.1.0",
            }))
            with self.assertRaisesRegex(ValueError, "@icexiv/renderer"):
                sync_sdk(source, root / "model-sdk")
            (package_root / "package.json").write_text(json.dumps({
                "name": "@icexiv/renderer",
                "version": "0.1.0",
            }))
            with self.assertRaisesRegex(ValueError, "Incomplete renderer SDK"):
                sync_sdk(source, root / "model-sdk")
