import hashlib
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

from scripts.media import EFFECT_SDK, SDK_FILES, Media, install_sdk, preview_sdk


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

    def test_install_sdk_verifies_digest_and_extracts_runtime_files_only(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive = root / "sdk.tgz"
            def content(name):
                return b"class Viewport { loadScene() {} get sceneControls() {} }" if name == "icexiv-viewport.js" else f"content:{name}".encode()
            with tarfile.open(archive, "w:gz") as tar:
                for name in (*SDK_FILES, *EFFECT_SDK, "effects/icexiv_effects.d.ts"):
                    payload = content(name)
                    info = tarfile.TarInfo("package/pkg/" + name)
                    info.size = len(payload)
                    tar.addfile(info, io.BytesIO(payload))
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            dest = root / "model-sdk"
            self.assertFalse(preview_sdk(dest))
            install_sdk(archive, digest, dest)
            for name in (*SDK_FILES, *EFFECT_SDK):
                self.assertEqual((dest / name).read_bytes(), content(name))
            self.assertFalse((dest / "effects/icexiv_effects.d.ts").exists())
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                install_sdk(archive, "0" * 64, dest)
            (dest / "icexiv-viewport.js").write_text("class IncompatibleViewport {}")
            with self.assertRaisesRegex(ValueError, "loadScene"):
                preview_sdk(dest)
