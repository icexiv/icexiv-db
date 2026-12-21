"""Exercise the forced command locally with real tar.zst bundles."""
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "ops/deploy-db-site.sh"


@unittest.skipUnless(shutil.which("zstd") and shutil.which("flock"), "Linux deployment tools")
class DeployTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = root = Path(temp.name)
        self.base = root / "site"
        self.base.mkdir()
        self.current = self.base / "current"
        self.snap = self.base / "data/6/icexiv.sqlite"
        self.source = root / "bundle/data/icexiv.sqlite"
        for path in ("server/entry.mjs", "data/prepared.json", "data/documents.json",
                     "client/docs/renderer.html"):
            file = root / "bundle" / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()
        self.script = root / "deploy"
        script = SCRIPT.read_text()
        self.assertIn('BASE="/srv/db.icexiv.top"', script)
        self.script.write_text(script.replace("/srv/db.icexiv.top", str(self.base)))
        self.env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", ROOT=str(root))
        self.env.pop("SSH_ORIGINAL_COMMAND", None)
        for name, code in {
            "curl": 'if [[ $1 == -fsSL ]]; then cp "$ROOT/archive" "${!#}"; else [[ $FAIL != health ]]; fi',
            "sleep": "true",
            "sudo": 'echo "$@" >> "$ROOT/restarts"; [[ $FAIL != restart ]]',
            "mv": f'if [[ $FAIL == publish && ${{!#}} == */icexiv.sqlite ]]; then exit 1; fi\n'
                  f'exec {shutil.which("mv")} "$@"',
        }.items():
            command = root / name
            command.write_text("#!/usr/bin/env bash\n" + code)
            command.chmod(0o755)

    def database(self, version="6", value="a"):
        self.source.unlink(missing_ok=True)
        db = sqlite3.connect(self.source)
        db.execute("CREATE TABLE meta(key TEXT, value TEXT)")
        db.executemany("INSERT INTO meta VALUES (?, ?)", [("schema_version", version), ("id", value)])
        db.commit()
        db.close()

    def bundle(self):
        archive = self.root / "archive"
        subprocess.run(["tar", "--zstd", "-cf", archive, "-C", self.root / "bundle", "."], check=True)
        return "db-site-test.tar.zst " + hashlib.sha256(archive.read_bytes()).hexdigest() + "\n"

    def deploy(self, fail="", *, init=False, ok=True, stdin=None, **env):
        args = ["bash", self.script]
        if init:
            args.append("--init-snapshot")
        result = subprocess.run(args, input=stdin if stdin is not None else ("" if init else self.bundle()),
                                text=True, capture_output=True, timeout=20,
                                env=dict(self.env, FAIL=fail, **env))
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        self.assertFalse(list(self.base.rglob(".snapshot-*")))

    def test_replacement_and_rotation(self):
        self.database()
        self.deploy()
        inode = self.snap.stat().st_ino
        self.assertEqual(self.snap.stat().st_mode & 0o777, 0o444)
        self.assertFalse(self.snap.samefile(self.current / "data/icexiv.sqlite"))
        self.deploy()
        self.assertEqual(self.snap.stat().st_ino, inode)
        sql = "SELECT value FROM meta WHERE key='id'"
        old = sqlite3.connect(self.snap.as_uri() + "?mode=ro&immutable=1", uri=True)
        self.addCleanup(old.close)
        self.database(value="b")
        self.deploy()
        new = sqlite3.connect(self.snap.as_uri() + "?mode=ro&immutable=1", uri=True)
        self.addCleanup(new.close)
        self.assertEqual(old.execute(sql).fetchone(), ("a",))
        self.assertEqual(new.execute(sql).fetchone(), ("b",))
        saved = self.snap.read_bytes()
        previous = self.current.resolve()
        self.database("7")
        self.deploy()
        self.assertTrue(previous.exists())
        self.deploy()
        self.assertFalse(previous.exists())
        self.assertEqual(len(list((self.base / "releases").iterdir())), 2)
        self.assertEqual(self.snap.read_bytes(), saved)
        self.assertEqual((self.base / "data/7/icexiv.sqlite").read_bytes(), self.source.read_bytes())

    def test_failure(self):
        self.database()
        self.deploy()
        previous = self.current.resolve()
        saved = self.snap.read_bytes()
        self.database(value="b")
        for fail in ("restart", "health", "publish"):
            self.deploy(fail, ok=False)
            self.assertEqual(self.current.resolve(), previous)
            self.assertEqual(self.snap.read_bytes(), saved)
            self.assertEqual(list(previous.parent.iterdir()), [previous])
        self.database("7")
        self.deploy("health", ok=False)
        self.assertFalse((self.base / "data/7/icexiv.sqlite").exists())

    def test_invalid(self):
        for version in ("06", "0", " 6", "١", "../6", "6\n", None):
            self.database(version)
            self.deploy(ok=False)
        self.database()
        db = sqlite3.connect(self.source)
        db.execute("INSERT INTO meta VALUES ('schema_version', '7')")
        db.commit()
        db.close()
        self.deploy(ok=False)
        self.source.write_bytes(b"broken")
        self.deploy(ok=False)
        self.database()
        (self.root / "bundle/client/_analytics").symlink_to("missing")
        self.deploy(ok=False)
        self.deploy(stdin="--init-snapshot\n", ok=False)
        self.assertFalse((self.root / "restarts").exists())
        self.assertFalse(self.current.is_symlink())

    def test_corrupt_page(self):
        self.database()
        db = sqlite3.connect(self.source)
        page = db.execute("PRAGMA page_size").fetchone()[0]
        db.execute("CREATE TABLE damaged(id INTEGER)")
        index = db.execute("SELECT rootpage FROM sqlite_master WHERE name='damaged'").fetchone()[0]
        db.close()
        with self.source.open("r+b") as file:
            file.seek((index - 1) * page)
            file.write(b"\x00")
        self.deploy(ok=False)
        self.assertFalse(self.current.is_symlink())

    def test_aliases(self):
        self.database()
        self.deploy()
        original = self.current.resolve()
        for path in (self.snap, self.snap.parent, self.snap.parent.parent):
            real = path.rename(path.with_suffix(".saved"))
            path.symlink_to(real)
            self.deploy(ok=False)
            path.unlink()
            real.rename(path)
        self.snap.unlink()
        os.link(original / "data/icexiv.sqlite", self.snap)
        self.deploy(ok=False)
        self.assertEqual(self.current.resolve(), original)
        self.assertTrue(os.access(self.snap, os.W_OK))

    @unittest.skipIf(os.geteuid() == 0, "initialization requires non-root")
    def test_init(self):
        self.database()
        self.deploy()
        self.snap.unlink()
        self.deploy(init=True, SSH_ORIGINAL_COMMAND="--init-snapshot", ok=False)
        self.deploy("health", init=True, ok=False)
        self.assertFalse(self.snap.exists())
        self.deploy(init=True)
        self.assertEqual(self.snap.read_bytes(), self.source.read_bytes())
        self.deploy(init=True)
        self.database(value="different")
        shutil.copyfile(self.source, self.current / "data/icexiv.sqlite")
        self.deploy(init=True, ok=False)
        self.assertNotEqual(self.snap.read_bytes(), self.source.read_bytes())
        (self.current / "data/icexiv.sqlite").write_bytes(b"invalid")
        self.deploy(init=True, ok=False)
        self.assertEqual(len((self.root / "restarts").read_text().splitlines()), 1)

    def test_serialized(self):
        self.database()
        request = self.bundle()
        fd = os.open(self.base, os.O_RDONLY)
        self.addCleanup(os.close, fd)
        fcntl.flock(fd, fcntl.LOCK_EX)
        with subprocess.Popen(["bash", self.script], env=self.env, stdin=subprocess.PIPE, text=True) as p:
            p.stdin.write(request)
            p.stdin.flush()
            try:
                with self.assertRaises(subprocess.TimeoutExpired):
                    p.wait(timeout=0.2)
                self.assertFalse(self.current.is_symlink())
            finally:
                fcntl.flock(fd, fcntl.LOCK_UN)
            self.assertEqual(p.wait(timeout=10), 0)
