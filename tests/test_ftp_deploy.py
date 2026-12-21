import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location("ftp_deploy", Path(__file__).resolve().parents[1] / "scripts" / "ftp-deploy.py")
ftp_deploy = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(ftp_deploy)


class FakeClient:
    def __init__(self, listings, manifest=None):
        self.listings = listings
        self.storage = {}
        if manifest is not None:
            self.storage["/htdocs/.ftp-manifest-app.json"] = json.dumps(manifest).encode("utf-8")
        self.uploaded = []

    def download_bytes(self, remote_path):
        return self.storage.get(remote_path)

    def upload_bytes(self, remote_path, data):
        self.storage[remote_path] = data

    def list_dir(self, remote_dir):
        return self.listings.get(remote_dir, {})

    def upload_file(self, local_path, remote_path, locked_000):
        self.uploaded.append((remote_path, locked_000))
        return local_path.stat().st_size


class FtpDeployTest(unittest.TestCase):
    def test_parse_list_line_variants(self):
        a = ftp_deploy.parse_list_line("-rw-r--r-- 43612510 43612510 612648 Dec 21 19:48 index.js")
        b = ftp_deploy.parse_list_line("---------- 1 43612510 43612510 0 Dec 21 20:18 reference.png")
        c = ftp_deploy.parse_list_line("-rw-r--r-- 1 user group 42 Jan 5 2025 note.txt")
        self.assertEqual(a, ("-rw-r--r--", 612648, "index.js"))
        self.assertEqual(b, ("----------", 0, "reference.png"))
        self.assertEqual(c, ("-rw-r--r--", 42, "note.txt"))
        self.assertIsNone(ftp_deploy.parse_list_line("drwxr-xr-x 2 user group 4096 Dec 21 19:48 ."))

    def test_should_exclude_app(self):
        self.assertTrue(ftp_deploy.should_exclude_app("vendor/laravel/foo.php", True))
        self.assertTrue(ftp_deploy.should_exclude_app(".env", True))
        self.assertFalse(ftp_deploy.should_exclude_app(".env", False))
        self.assertTrue(ftp_deploy.should_exclude_app("storage/logs/laravel.log", True))
        self.assertFalse(ftp_deploy.should_exclude_app("storage/logs/.gitkeep", True))
        self.assertFalse(ftp_deploy.should_exclude_app("storage/framework/sessions/.gitkeep", True))
        self.assertTrue(ftp_deploy.should_exclude_app("storage/framework/sessions/abc123", True))

    def test_sync_tree_unlocks_000_and_skips_matching_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "public/assets").mkdir(parents=True)
            ok = root / "public/assets/logo.png"
            ok.write_bytes(b"logo-bytes")
            locked = root / "public/assets/reference.png"
            locked.write_bytes(b"ref-bytes")

            ok_hash = ftp_deploy.sha256_file(ok)
            client = FakeClient(
                listings={
                    "/htdocs/public/assets": {
                        "logo.png": ("-rw-r--r--", 999),  # remote size altered, manifest matches
                        "reference.png": ("----------", 0),  # 000 zombie must unlock & re-upload
                    }
                },
                manifest={"public/assets/logo.png": ok_hash},
            )
            ftp_deploy.sync_tree(
                client,
                root,
                "/htdocs",
                "/htdocs/.ftp-manifest-app.json",
                [ok, locked],
                "app",
            )
            self.assertEqual(client.uploaded, [("/htdocs/public/assets/reference.png", True)])
            saved = json.loads(client.storage["/htdocs/.ftp-manifest-app.json"].decode("utf-8"))
            self.assertEqual(saved["public/assets/logo.png"], ok_hash)
            self.assertEqual(saved["public/assets/reference.png"], ftp_deploy.sha256_file(locked))


if __name__ == "__main__":
    unittest.main()
