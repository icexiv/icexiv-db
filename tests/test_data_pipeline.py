import gzip
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import tempfile
import threading
import unittest

from scripts.fetch_data import is_local_intact, sync_from_cdn
from scripts.publish_data import collect_entries


class DataPipelineTests(unittest.TestCase):
    def _make_dataset(self, root: Path) -> dict[str, bytes]:
        files_content = {
            "icexiv.sqlite": b"SQLite format 3\x00synthetic-payload",
            "profiles/market.json": b'{"1":{"name":"Test","icon":1}}\n',
        }
        manifest = {
            "schemaVersion": 3,
            "source": {"kind": "datamining-cn", "commit": "abc123", "gameVersion": "datamining-cn@abc123"},
            "files": {
                "database": {"path": "icexiv.sqlite"},
                "market": {"path": "profiles/market.json"},
            },
        }
        for meta in manifest["files"].values():
            raw = files_content[meta["path"]]
            meta["sha256"] = hashlib.sha256(raw).hexdigest()
            meta["bytes"] = len(raw)
            dest = root / meta["path"]
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw)
        manifest_raw = (json.dumps(manifest, indent=2) + "\n").encode("utf-8")
        (root / "manifest.json").write_bytes(manifest_raw)
        files_content["manifest.json"] = manifest_raw
        return files_content

    def test_collect_entries_orders_manifest_last_and_verifies_hashes(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary) / "data"
            self._make_dataset(data_dir)
            entries = collect_entries(data_dir)
            self.assertEqual(entries[-1][0], "manifest.json")
            self.assertEqual(
                {rel for rel, _ in entries},
                {"icexiv.sqlite", "profiles/market.json", "manifest.json"},
            )
            (data_dir / "icexiv.sqlite").write_bytes(b"corrupted")
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                collect_entries(data_dir)

    def test_is_local_intact_checks_every_listed_file(self):
        with tempfile.TemporaryDirectory() as temporary:
            data_dir = Path(temporary) / "data"
            self._make_dataset(data_dir)
            self.assertTrue(is_local_intact(data_dir))
            (data_dir / "icexiv.sqlite").unlink()
            self.assertFalse(is_local_intact(data_dir))

    def test_sync_from_cdn_decompresses_gzip_and_skips_unchanged(self):
        with tempfile.TemporaryDirectory() as temporary:
            origin = Path(temporary) / "origin"
            local = Path(temporary) / "local"
            files = self._make_dataset(origin)
            hits: list[str] = []

            class Handler(BaseHTTPRequestHandler):
                def do_GET(self):
                    rel = self.path.lstrip("/")
                    hits.append(rel)
                    raw = files.get(rel)
                    if raw is None:
                        self.send_response(404)
                        self.end_headers()
                        return
                    gz = gzip.compress(raw, compresslevel=9, mtime=0)
                    ctype = "application/vnd.sqlite3" if rel.endswith(".sqlite") else "application/json; charset=utf-8"
                    self.send_response(200)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Content-Length", str(len(gz)))
                    self.end_headers()
                    self.wfile.write(gz)

                def log_message(self, format, *args):
                    return

            server = HTTPServer(("127.0.0.1", 0), Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base_url = f"http://127.0.0.1:{server.server_address[1]}"
                downloaded = sync_from_cdn(local, base_url)
                self.assertEqual(downloaded, 2)
                self.assertTrue(is_local_intact(local))

                hits.clear()
                downloaded_again = sync_from_cdn(local, base_url)
                self.assertEqual(downloaded_again, 0)
                self.assertEqual(hits, ["manifest.json"])
            finally:
                server.shutdown()
                server.server_close()


if __name__ == "__main__":
    unittest.main()
