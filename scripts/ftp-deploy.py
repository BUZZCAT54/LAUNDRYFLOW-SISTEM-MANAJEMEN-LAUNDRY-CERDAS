#!/usr/bin/env python3
"""Resilient FTP/FTPS deployer for InfinityFree shared hosting."""

from __future__ import annotations

import ftplib
import hashlib
import io
import json
import os
import posixpath
import re
import ssl
import sys
import time
from pathlib import Path

LIST_LINE_RE = re.compile(
    r"^([\-dlrwxstST]{10})\s+(?:\S+\s+){2,3}?(\d+)\s+[A-Za-z]{3}\s+\d{1,2}\s+(?:\d{1,2}:\d{2}|\d{4})\s+(.+)$"
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_list_line(line: str) -> tuple[str, int, str] | None:
    m = LIST_LINE_RE.match(line.strip())
    if not m:
        return None
    perms, size_str, name = m.group(1), m.group(2), m.group(3)
    if name in (".", ".."):
        return None
    return perms, int(size_str), name


def should_exclude_app(rel: str, preserve_env: bool) -> bool:
    if rel == "vendor" or rel.startswith("vendor/"):
        return True
    if rel.startswith(".git/") or rel == ".gitignore" or rel.startswith(".ftp-"):
        return True
    if preserve_env and rel == ".env":
        return True
    if rel.startswith("storage/logs/") and rel.endswith(".log"):
        return True
    if rel.startswith("storage/framework/sessions/") and not rel.endswith("/.gitkeep"):
        return True
    if rel.startswith("storage/framework/cache/data/") and not rel.endswith("/.gitkeep"):
        return True
    if rel.startswith("storage/framework/views/") and rel.endswith(".php"):
        return True
    if rel.startswith("storage/app/public/") and not rel.endswith("/.gitkeep"):
        return True
    return False


class FtpClient:
    """Wrapper around ftplib with reconnect, cached dirs/listings, and 000-perm unlock."""

    def __init__(self, host: str, user: str, password: str, protocol: str = "ftp") -> None:
        self.host = host
        self.user = user
        self.password = password
        self.protocol = protocol
        self.ftp: ftplib.FTP | None = None
        self.connected_at = 0.0
        self.ops_since_connect = 0
        self.known_dirs: set[str] = set()
        self.dir_listings: dict[str, dict[str, tuple[str, int]]] = {}

    def connect(self) -> ftplib.FTP:
        self.close()
        if self.protocol in ("ftps", "ftps-legacy"):
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            ftp: ftplib.FTP = ftplib.FTP_TLS(context=ctx, timeout=60)
            ftp.connect(self.host, 21)
            ftp.login(self.user, self.password)
            ftp.prot_p()
        else:
            ftp = ftplib.FTP(timeout=60)
            ftp.connect(self.host, 21)
            ftp.login(self.user, self.password)
        ftp.set_pasv(True)
        ftp.voidcmd("TYPE I")
        self.ftp = ftp
        self.connected_at = time.monotonic()
        self.ops_since_connect = 0
        return ftp

    def ensure_connected(self) -> ftplib.FTP:
        expired = (time.monotonic() - self.connected_at) > 720 or self.ops_since_connect >= 800
        if self.ftp is None or expired:
            return self.connect()
        return self.ftp

    def close(self) -> None:
        if self.ftp is not None:
            try:
                self.ftp.quit()
            except Exception:
                try:
                    self.ftp.close()
                except Exception:
                    pass
            self.ftp = None

    def _run(self, fn):
        last_err: Exception | None = None
        for attempt in range(4):
            try:
                ftp = self.ensure_connected()
                self.ops_since_connect += 1
                return fn(ftp)
            except (EOFError, OSError, TimeoutError, ftplib.error_temp) as exc:
                last_err = exc
                self.close()
                time.sleep(min(2 * (attempt + 1), 8))
        raise last_err  # type: ignore[misc]

    def ensure_dir(self, remote_dir: str) -> None:
        remote_dir = "/" + remote_dir.strip("/")
        if remote_dir in self.known_dirs or remote_dir == "/":
            return
        cur = ""
        for part in [p for p in remote_dir.split("/") if p]:
            cur += "/" + part
            if cur in self.known_dirs:
                continue

            def _mkdir(ftp: ftplib.FTP, target: str = cur) -> None:
                try:
                    ftp.cwd(target)
                except ftplib.error_perm:
                    try:
                        ftp.mkd(target)
                    except ftplib.error_perm:
                        ftp.cwd(target)

            self._run(_mkdir)
            self.known_dirs.add(cur)

    def list_dir(self, remote_dir: str) -> dict[str, tuple[str, int]]:
        remote_dir = "/" + remote_dir.strip("/")
        if remote_dir in self.dir_listings:
            return self.dir_listings[remote_dir]

        def _fetch(ftp: ftplib.FTP) -> dict[str, tuple[str, int]]:
            try:
                ftp.cwd(remote_dir)
            except ftplib.error_perm:
                return {}
            try:
                entries: dict[str, tuple[str, int]] = {}
                for name, facts in ftp.mlsd():
                    if name in (".", "..") or facts.get("type") in ("dir", "cdir", "pdir"):
                        continue
                    mode = facts.get("unix.mode", "0644")
                    perms = "----------" if mode in ("0", "000", "0000") else "-rw-r--r--"
                    size = int(facts.get("size", -1))
                    entries[name] = (perms, size)
                return entries
            except ftplib.error_perm:
                pass
            lines: list[str] = []
            try:
                ftp.retrlines("LIST -a", lines.append)
            except ftplib.error_perm:
                try:
                    ftp.retrlines("LIST", lines.append)
                except ftplib.error_perm:
                    return {}
            entries = {}
            for line in lines:
                parsed = parse_list_line(line)
                if parsed:
                    perms, size, name = parsed
                    entries[name] = (perms, size)
            return entries

        entries = self._run(_fetch)
        self.known_dirs.add(remote_dir)
        self.dir_listings[remote_dir] = entries
        return entries

    def download_bytes(self, remote_path: str) -> bytes | None:
        def _get(ftp: ftplib.FTP) -> bytes | None:
            buf = io.BytesIO()
            try:
                ftp.retrbinary(f"RETR {remote_path}", buf.write)
                return buf.getvalue()
            except ftplib.error_perm:
                return None

        return self._run(_get)

    def upload_bytes(self, remote_path: str, data: bytes) -> None:
        self.ensure_dir(posixpath.dirname(remote_path))

        def _put(ftp: ftplib.FTP) -> None:
            ftp.storbinary(f"STOR {remote_path}", io.BytesIO(data), blocksize=32768)

        self._run(_put)

    def _unlock_remote(self, ftp: ftplib.FTP, remote_path: str, delete_too: bool) -> None:
        try:
            ftp.voidcmd(f"SITE CHMOD 644 {remote_path}")
        except ftplib.error_perm as exc:
            print(f"    warn: SITE CHMOD 644 {remote_path} -> {exc}", flush=True)
            delete_too = True
        if delete_too:
            try:
                ftp.delete(remote_path)
            except ftplib.error_perm as exc:
                print(f"    warn: DELE {remote_path} -> {exc}", flush=True)

    def upload_file(self, local_path: Path, remote_path: str, locked_000: bool) -> int | None:
        self.ensure_dir(posixpath.dirname(remote_path))

        def _put(ftp: ftplib.FTP) -> int | None:
            if locked_000:
                self._unlock_remote(ftp, remote_path, delete_too=False)
            try:
                with local_path.open("rb") as f:
                    ftp.storbinary(f"STOR {remote_path}", f, blocksize=32768)
            except ftplib.error_perm as exc:
                if "553" in str(exc):
                    print(f"    553 on {remote_path}; unlocking and retrying...", flush=True)
                    self._unlock_remote(ftp, remote_path, delete_too=True)
                    with local_path.open("rb") as f:
                        ftp.storbinary(f"STOR {remote_path}", f, blocksize=32768)
                else:
                    raise
            try:
                return ftp.size(remote_path)
            except Exception:
                return None

        return self._run(_put)


def sync_tree(
    client: FtpClient,
    local_root: Path,
    remote_root: str,
    manifest_path: str,
    files: list[Path],
    label: str,
) -> None:
    raw = client.download_bytes(manifest_path)
    manifest: dict[str, str] = {}
    if raw:
        try:
            manifest = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            manifest = {}

    to_upload: list[tuple[Path, str, str, str, bool]] = []
    skipped = 0
    for f in files:
        rel = f.relative_to(local_root).as_posix()
        digest = sha256_file(f)
        remote_path = posixpath.join(remote_root, rel)
        entries = client.list_dir(posixpath.dirname(remote_path))
        info = entries.get(f.name)
        locked_000 = bool(info and info[0].startswith("---"))
        remote_size = info[1] if info else -1
        local_size = f.stat().st_size

        if info and not locked_000 and remote_size >= 0:
            if manifest.get(rel) == digest and (remote_size > 0 or local_size == 0):
                skipped += 1
                continue
            if rel not in manifest and remote_size == local_size:
                manifest[rel] = digest
                skipped += 1
                continue
        to_upload.append((f, rel, remote_path, digest, locked_000))

    print(f"==> [{label}] {len(to_upload)} to upload, {skipped} skipped (up-to-date).", flush=True)
    if not to_upload:
        client.upload_bytes(manifest_path, json.dumps(manifest).encode("utf-8"))
        return

    uploaded_since_checkpoint = 0
    try:
        for idx, (f, rel, remote_path, digest, locked_000) in enumerate(to_upload, 1):
            rsize = client.upload_file(f, remote_path, locked_000)
            manifest[rel] = digest
            uploaded_since_checkpoint += 1
            if idx <= 30 or idx % 100 == 0 or idx == len(to_upload):
                print(
                    f"    [{label} {idx}/{len(to_upload)}] {rel} (local={f.stat().st_size}, remote={rsize})",
                    flush=True,
                )
            if uploaded_since_checkpoint >= 250:
                client.upload_bytes(manifest_path, json.dumps(manifest).encode("utf-8"))
                uploaded_since_checkpoint = 0
    finally:
        if uploaded_since_checkpoint > 0:
            try:
                client.upload_bytes(manifest_path, json.dumps(manifest).encode("utf-8"))
            except Exception as exc:
                print(f"    warn: failed saving checkpoint manifest: {exc}", flush=True)


def main() -> int:
    local_root = Path(os.environ.get("LOCAL_DIR", "dist-infinityfree/htdocs")).resolve()
    server = os.environ.get("FTP_SERVER") or "ftpupload.net"
    username = os.environ["FTP_USERNAME"]
    password = os.environ["FTP_PASSWORD"]
    protocol = os.environ.get("FTP_PROTOCOL") or "ftp"
    server_dir = "/" + (os.environ.get("FTP_SERVER_DIR") or "/htdocs/").strip("/")
    preserve_env = os.environ.get("HAS_ENV", "false").lower() != "true"

    all_files = sorted(p for p in local_root.rglob("*") if p.is_file())
    app_files = [p for p in all_files if not should_exclude_app(p.relative_to(local_root).as_posix(), preserve_env)]
    vendor_files = [p for p in all_files if p.relative_to(local_root).as_posix().startswith("vendor/")]

    client = FtpClient(server, username, password, protocol)
    try:
        app_manifest = posixpath.join(server_dir, ".ftp-manifest-app.json")
        sync_tree(client, local_root, server_dir, app_manifest, app_files, "app")

        lock_hash = sha256_file(local_root / "composer.lock")
        lock_path = posixpath.join(server_dir, ".ftp-vendor-lock.sha256")
        remote_lock = (client.download_bytes(lock_path) or b"").decode("utf-8", errors="ignore").strip()
        if remote_lock == lock_hash:
            print(f"==> [vendor] already synced ({lock_hash}).", flush=True)
        else:
            vendor_manifest = posixpath.join(server_dir, ".ftp-manifest-vendor.json")
            sync_tree(client, local_root, server_dir, vendor_manifest, vendor_files, "vendor")
            client.upload_bytes(lock_path, (lock_hash + "\n").encode("utf-8"))
            print(f"==> [vendor] lock saved ({lock_hash}).", flush=True)
    finally:
        client.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
