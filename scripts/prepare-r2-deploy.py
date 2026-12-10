#!/usr/bin/env python3
"""C07.2: prepare the VPS override before the R2-compatible application deploy.

No container restart, build, git pull/push, database query or media migration.
"""
import copy
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime
from urllib.parse import urlsplit, unquote
from uuid import uuid4

HOME = Path.home()
REPO = HOME / "Manara"
OVERRIDE = REPO / "docker-compose.override.yml"
DB_ENV = REPO / ".env"
R2_ENV = HOME / "manara-migration-config" / "r2.env"
LOCK_FILE = REPO / "backend/package-lock.json"
R2_KEYS = {
    "R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_REGION",
    "R2_PUBLIC_BUCKET", "R2_PRIVATE_BUCKET", "R2_PUBLIC_BASE_URL",
}
OLD_LINES = ["services:", "backend:", "environment:", "DATABASE_URL: ${DATABASE_URL}", "depends_on: !reset {}"]


def stop(reason):
    raise SystemExit("BERHENTI: " + reason)


def run(args):
    result = subprocess.run(args, cwd=REPO, capture_output=True, check=False)
    if result.returncode:
        # The resolved Compose output and its error may contain secrets.
        stop("pemeriksaan " + " ".join(args[:2]) + " gagal")
    return result.stdout


def ensure_private_file(path):
    if not path.is_file() or path.is_symlink() or path.stat().st_mode & 0o777 != 0o600:
        stop("file konfigurasi tidak ada atau bukan mode 600: " + path.name)


def env_values(path):
    result = {}
    for line in path.read_text().splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        key, sep, value = line.partition("=")
        if not sep or key in result:
            stop("format konfigurasi tidak sesuai: " + path.name)
        result[key] = value
    return result


def normalized_lines(content):
    return [s.strip() for s in content.splitlines() if s.strip() and not s.lstrip().startswith("#")]


def json_diffs(before, after, prefix=()):
    if isinstance(before, dict) and isinstance(after, dict):
        changes = []
        for key in sorted(before.keys() | after.keys()):
            if key not in before:
                changes.append(("added", prefix + (key,)))
            elif key not in after:
                changes.append(("removed", prefix + (key,)))
            else:
                changes.extend(json_diffs(before[key], after[key], prefix + (key,)))
        return changes
    return [] if before == after else [("changed", prefix)]


def safe_lock_metadata_diff(before, after):
    changes = json_diffs(before, after)
    # npm can introduce license/funding metadata when the VPS lock was touched.
    # A real dependency, script, integrity or resolution change is not discarded.
    return not changes or (
        len(changes) == 1 and changes[0][0] == "added"
        and changes[0][1][-1] in ("license", "funding")
    )


def atomic_write(path, content):
    fd, name = tempfile.mkstemp(prefix="." + path.name + ".", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(content)
            file.flush()
            os.fsync(file.fileno())
        os.chmod(name, 0o600)
        os.replace(name, path)
    finally:
        if os.path.exists(name):
            os.unlink(name)


def compose(override=None):
    args = ["docker", "compose", "--env-file", str(DB_ENV)]
    if override is not None:
        args.extend(["-f", "docker-compose.yml", "-f", str(override)])
    args.extend(["config", "--format", "json"])
    try:
        return json.loads(run(args))
    except (ValueError, TypeError):
        stop("konfigurasi Compose tidak dapat dibaca")


def unchanged_except_r2(config):
    simplified = copy.deepcopy(config)
    backend = simplified["services"]["backend"]
    for key in R2_KEYS | {"STORAGE_PROVIDER"}:
        backend.get("environment", {}).pop(key, None)
    backend.pop("env_file", None)
    return simplified


def main():
    os.umask(0o077)
    if HOME != Path("/home/manara") or not REPO.is_dir():
        stop("jalankan sebagai pengguna manara di VPS")
    with (HOME / ".manara-deploy.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            stop("deployment atau migrasi lain sedang berjalan")
        if run(["git", "branch", "--show-current"]).decode().strip() != "main":
            stop("repo bukan branch main")
        ensure_private_file(DB_ENV)
        ensure_private_file(OVERRIDE)
        ensure_private_file(R2_ENV)
        for name in [".env", "docker-compose.override.yml"]:
            run(["git", "check-ignore", "-q", "--", name])
        for name in ["docker-compose.override.yaml", "compose.override.yml", "compose.override.yaml"]:
            if (REPO / name).exists():
                stop("terdapat override Compose tambahan")

        db_vars, r2_vars = env_values(DB_ENV), env_values(R2_ENV)
        if set(db_vars) != {"DATABASE_URL"} or set(r2_vars) != R2_KEYS:
            stop("konfigurasi DB atau R2 memiliki variabel yang belum ditinjau")
        db = urlsplit(db_vars["DATABASE_URL"])
        if not db.hostname or not db.hostname.endswith(".pooler.supabase.com") or db.path != "/postgres" or not unquote(db.username or "").startswith("manara_app."):
            stop("konfigurasi DB Supabase tidak sesuai")
        if (r2_vars["R2_PUBLIC_BUCKET"], r2_vars["R2_PRIVATE_BUCKET"], r2_vars["R2_PUBLIC_BASE_URL"]) != (
            "manara-public-media", "manara-private-documents", "https://media.manarainstitute.id"
        ) or not all(r2_vars.values()):
            stop("konfigurasi bucket R2 tidak sesuai")
        candidate = (
            "services:\n"
            "  backend:\n"
            "    env_file:\n"
            f"      - {R2_ENV}\n"
            "    environment:\n"
            "      DATABASE_URL: ${DATABASE_URL}\n"
            "      STORAGE_PROVIDER: cloudinary\n"
            "    depends_on: !reset {}\n"
        )
        original = OVERRIDE.read_bytes()
        if normalized_lines(original.decode()) not in (OLD_LINES, normalized_lines(candidate)):
            stop("override lama berbeda dari konfigurasi Supabase yang diketahui; tidak ditimpa")

        run(["git", "diff", "--cached", "--quiet", "--", "backend/package-lock.json"])
        current_lock = LOCK_FILE.read_bytes()
        head_lock = run(["git", "show", "HEAD:backend/package-lock.json"])
        if current_lock != head_lock and not safe_lock_metadata_diff(json.loads(head_lock), json.loads(current_lock)):
            stop("lockfile VPS memiliki perubahan dependency yang perlu ditinjau")
        changes = run(["git", "status", "--porcelain", "--", "backend/package-lock.json"]).decode().strip()
        if changes and changes != "M backend/package-lock.json":
            stop("status lockfile VPS tidak sesuai")

        old = compose()
        old_backend = old["services"]["backend"]
        if old_backend["environment"]["DATABASE_URL"] != db_vars["DATABASE_URL"] or "postgres" in old_backend.get("depends_on", {}):
            stop("Compose aktif tidak menggunakan koneksi Supabase yang diharapkan")
        if old["services"]["frontend"]["build"]["args"]["NEXT_PUBLIC_API_URL"] != "https://api.manarainstitute.id/api":
            stop("API frontend tidak sesuai")
        active_env = json.loads(run(["docker", "inspect", "manara_api", "--format", "{{json .Config.Env}}"]))
        active_urls = [entry.partition("=")[2] for entry in active_env if entry.startswith("DATABASE_URL=")]
        if active_urls != [db_vars["DATABASE_URL"]]:
            stop("DATABASE_URL container aktif berbeda dari konfigurasi Supabase")

        backups = HOME / "manara-migration-backups"
        backups.mkdir(mode=0o700, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S") + "_" + uuid4().hex[:6]
        old_override_backup = backups / f"docker-compose.override.before_r2_{stamp}.yml"
        lock_backup = backups / f"package-lock.before_r2_{stamp}.json"
        for source, dest in [(OVERRIDE, old_override_backup), (LOCK_FILE, lock_backup)]:
            shutil.copyfile(source, dest)
            dest.chmod(0o600)

        fd, candidate_path = tempfile.mkstemp(prefix="r2-compose-", suffix=".yml", dir=backups)
        try:
            with os.fdopen(fd, "wb") as file:
                file.write(candidate.encode())
            proposed = compose(candidate_path)
            env = proposed["services"]["backend"]["environment"]
            if any(env.get(k) != v for k, v in r2_vars.items()) or env.get("STORAGE_PROVIDER") != "cloudinary":
                stop("variabel R2 tidak terpasang dengan benar")
            if unchanged_except_r2(old) != unchanged_except_r2(proposed):
                stop("kandidat mengubah konfigurasi selain R2")
            atomic_write(OVERRIDE, candidate.encode())
            try:
                if compose() != proposed:
                    stop("Compose default tidak sama dengan kandidat terverifikasi")
            except BaseException:
                atomic_write(OVERRIDE, original)
                raise
        finally:
            os.unlink(candidate_path)

        if changes:
            run(["git", "restore", "--source=HEAD", "--worktree", "--", "backend/package-lock.json"])
        run(["git", "diff", "--quiet", "--", "backend/package-lock.json"])
        print("Backup override:", old_override_backup)
        print("Backup lockfile:", lock_backup)
        print("DATABASE_URL aktif tetap sama; R2 credentials tersedia; provider kompatibilitas: cloudinary")
        print("Lockfile VPS bersih; Dockerfile dan Compose utama tidak diubah.")
        print("PERSIAPAN C07 BERHASIL — belum ada container yang di-restart.")


if __name__ == "__main__":
    main()
