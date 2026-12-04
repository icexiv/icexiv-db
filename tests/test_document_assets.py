import json
import os
from pathlib import Path
import tempfile
import unittest

from scripts.prepare_documents import publish_documents


class DocumentAssetTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.output = root / "notist-output"
        self.assets = root / "static/docs"
        self.target = root / "content/.data/documents.json"

        (self.output / "_notist").mkdir(parents=True)
        self.chapter = self.output / "renderer.html"
        self.document = {"layout": "book", "title": "装配总览", "meta": "", "html": "<h1>装配总览</h1>"}
        self.chapter.write_text(json.dumps(self.document), encoding="utf-8")
        (self.output / "book.css").write_text("body { color: black; }", encoding="utf-8")
        (self.output / "_notist/components.js").write_text("export const revision = 1;", encoding="utf-8")

    def test_refresh_preserves_watched_directories_and_unchanged_assets(self):
        obsolete = self.output / "_notist/old.js"
        obsolete.write_text("export default 1;", encoding="utf-8")
        publish_documents(self.output, self.assets, self.target)

        # Hold the old inodes open just as a file watcher does. A filesystem
        # cannot recycle them and make a deleted and recreated path look stable.
        watched = [self.assets, self.assets / "_notist", self.assets / "book.css"]
        descriptors = [os.open(path, os.O_RDONLY) for path in watched]
        for fd in descriptors:
            self.addCleanup(os.close, fd)
        css_mtime = watched[-1].stat().st_mtime_ns

        obsolete.unlink()
        (self.output / "_notist/components.js").write_text("export const revision = 2;", encoding="utf-8")
        (self.output / "status.css").write_text(".status { display: block; }", encoding="utf-8")
        self.document["html"] = "<h1>更新后的装配总览</h1>"
        self.chapter.write_text(json.dumps(self.document), encoding="utf-8")
        publish_documents(self.output, self.assets, self.target)

        for path, fd in zip(watched, descriptors):
            self.assertTrue(os.path.samestat(os.fstat(fd), path.stat()), str(path))
        self.assertEqual(watched[-1].stat().st_mtime_ns, css_mtime)
        self.assertEqual((self.assets / "_notist/components.js").read_text(), "export const revision = 2;")
        self.assertTrue((self.assets / "status.css").is_file())
        self.assertFalse((self.assets / "_notist/old.js").exists())
        self.assertEqual(json.loads(self.target.read_bytes()), {"renderer": self.document})

    def test_invalid_chapter_preserves_last_successful_publication(self):
        publish_documents(self.output, self.assets, self.target)
        (self.output / "book.css").unlink()
        self.chapter.write_text("{", encoding="utf-8")
        with self.assertRaises(ValueError):
            publish_documents(self.output, self.assets, self.target)
        self.assertTrue((self.assets / "book.css").is_file())
        self.assertEqual(json.loads(self.target.read_bytes()), {"renderer": self.document})
