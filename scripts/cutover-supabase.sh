#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Manual, one-time cutover. The original PostgreSQL container and volume are
# retained. Never automatically switch back after requests may reach Supabase.
cd /home/manara/Manara
readonly CONFIG_DIR="$HOME/manara-migration-config"
readonly CANDIDATE_ENV="$CONFIG_DIR/supabase.env"
readonly CANDIDATE_OVERRIDE="$CONFIG_DIR/supabase.override.yml"
readonly BACKUP_DIR="$HOME/manara-migration-backups"
readonly PG_IMAGE=postgres:16-alpine

exec 9>"$HOME/.manara-deploy.lock"
flock -n 9 || { echo "BERHENTI: deployment lain sedang berjalan."; exit 1; }

for file in .env docker-compose.override.yml docker-compose.override.yaml compose.override.yml compose.override.yaml; do
  if [[ -e "$file" || -L "$file" ]]; then
    echo "BERHENTI: $file sudah ada. Perlu diperiksa sebelum cutover."
    exit 1
  fi
done
for file in .env docker-compose.override.yml; do
  git check-ignore -q -- "$file" || { echo "BERHENTI: $file belum diabaikan Git."; exit 1; }
done
[[ -s "$CANDIDATE_ENV" && -s "$CANDIDATE_OVERRIDE" ]] || { echo "BERHENTI: konfigurasi calon Supabase belum tersedia."; exit 1; }

target_info="$(python3 - "$CANDIDATE_ENV" <<'PY'
import re, sys
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

lines = Path(sys.argv[1]).read_text().splitlines()
if len(lines) != 1 or not lines[0].startswith('DATABASE_URL='):
    raise SystemExit('BERHENTI: format kandidat DATABASE_URL tidak valid.')
try:
    u = urlsplit(lines[0].partition('=')[2])
    user = unquote(u.username or '')
    match = re.fullmatch(r'manara_app\.([a-z0-9]+)', user)
    valid = (u.scheme in ('postgresql', 'postgres') and u.hostname and
             u.hostname.endswith('.pooler.supabase.com') and u.port == 5432 and
             u.path == '/postgres' and u.password and match and
             parse_qs(u.query).get('sslmode') in (['require'], ['verify-ca'], ['verify-full']))
except ValueError:
    valid = False
if not valid:
    raise SystemExit('BERHENTI: kandidat bukan Session pooler Supabase dengan role manara_app dan TLS.')
print(u.hostname)
print('postgres.' + match.group(1))
PY
)"
mapfile -t target <<< "$target_info"
readonly TARGET_HOST="${target[0]}" TARGET_ADMIN="${target[1]}"

db_state="$(docker inspect manara_db --format '{{.State.Status}}|{{.State.Health.Status}}')"
[[ "$db_state" == 'running|healthy' ]] || { echo "BERHENTI: database sumber belum healthy."; exit 1; }
docker inspect manara_api --format '{{json .Config.Env}}' | python3 -c '
import json, sys
from urllib.parse import urlsplit
urls = [v.partition("=")[2] for v in json.load(sys.stdin) if v.startswith("DATABASE_URL=")]
if len(urls) != 1:
    raise SystemExit("BERHENTI: DATABASE_URL backend aktif tidak ditemukan.")
u = urlsplit(urls[0])
if u.hostname != "postgres" or u.path != "/manara_db":
    raise SystemExit("BERHENTI: backend aktif bukan database sumber lokal.")
'
[[ "$(docker inspect manara_api --format '{{.State.Status}}')" == running ]] || { echo "BERHENTI: backend sumber belum berjalan."; exit 1; }
BACKEND_IMAGE="$(docker inspect manara_api --format '{{.Image}}')"
readonly BACKEND_IMAGE
[[ "$BACKEND_IMAGE" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "BERHENTI: image backend tidak dapat diverifikasi."; exit 1; }
BACKEND_REF="$(docker compose config --format json | python3 -c '
import json, sys
d = json.load(sys.stdin)
b = d["services"]["backend"]
if b.get("container_name") != "manara_api" or not d.get("name"):
    raise SystemExit("BERHENTI: identitas Compose backend tidak sesuai.")
print(b.get("image") or d["name"] + "-backend")
')"
readonly BACKEND_REF
[[ "$(docker image inspect "$BACKEND_REF" --format '{{.Id}}')" == "$BACKEND_IMAGE" ]] || {
  echo "BERHENTI: tag image backend berbeda dari container aktif. Selesaikan deployment aplikasi terlebih dahulu."; exit 1;
}

verify_compose() {
  python3 -c '
import json, sys
from pathlib import Path
d = json.load(sys.stdin)
backend = d["services"]["backend"]
expected = Path(sys.argv[1]).read_text().strip().partition("=")[2]
if backend.get("container_name") != "manara_api" or (backend.get("image") or d.get("name", "") + "-backend") != sys.argv[2]:
    raise SystemExit("BERHENTI: referensi image atau container backend berbeda.")
if backend.get("environment", {}).get("DATABASE_URL") != expected:
    raise SystemExit("BERHENTI: DATABASE_URL Compose berbeda dari kandidat.")
if "postgres" in backend.get("depends_on", {}):
    raise SystemExit("BERHENTI: backend masih bergantung pada PostgreSQL lokal.")
if d["services"]["frontend"].get("build", {}).get("args", {}).get("NEXT_PUBLIC_API_URL") != "https://api.manarainstitute.id/api":
    raise SystemExit("BERHENTI: API frontend tidak sesuai.")
print("Konfigurasi Supabase terverifikasi.")
' "$CANDIDATE_ENV" "$BACKEND_REF"
}

env -u DATABASE_URL docker compose --env-file "$CANDIDATE_ENV" \
  -f docker-compose.yml -f "$CANDIDATE_OVERRIDE" config --format json | verify_compose

readonly PRISMA_PROBE='const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const [r] = await p.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  if (r.db !== "postgres" || r.role !== "manara_app") throw Error("identity");
  console.log("Database Supabase / manara_app terverifikasi.");
  console.log("Publikasi:", await p.publication.count());
  console.log("Pengguna:", await p.user.count());
  console.log("Pengaturan:", await p.siteSetting.count());
})().catch(e => { console.error("Prisma gagal:", e.code || e.name); process.exitCode = 1; }).finally(() => p.$disconnect());'

probe_candidate() {
  timeout 60s docker run --rm --pull never --env-file "$CANDIDATE_ENV" \
    "$BACKEND_IMAGE" node -e "$PRISMA_PROBE"
}
probe_candidate

mkdir -p "$BACKUP_DIR"
TEMP_DIR="$(mktemp -d "$CONFIG_DIR/cutover.XXXXXX")"
readonly TEMP_DIR
readonly ADMIN_PASSFILE="$TEMP_DIR/admin.pgpass"
backend_stopped=false
env_installed=false
override_installed=false
activation_attempted=false
completed=false

finish() {
  local status=$?
  trap - EXIT HUP INT TERM
  rm -f -- "$ADMIN_PASSFILE"
  rmdir -- "$TEMP_DIR" 2>/dev/null || true
  if [[ "$status" -ne 0 && "$backend_stopped" == true && "$completed" != true ]]; then
    if [[ "$activation_attempted" == false ]]; then
      [[ "$env_installed" != true ]] || rm -f -- .env
      [[ "$override_installed" != true ]] || rm -f -- docker-compose.override.yml
      echo "Cutover gagal sebelum aktivasi Supabase; mengaktifkan backend dengan database lokal."
      docker compose up -d --no-deps --no-build --pull never --force-recreate backend ||
        echo "PERINGATAN: pemulihan backend lokal perlu diperiksa."
    else
      echo "PERINGATAN: aktivasi Supabase sudah dicoba. Database Supabase mungkin telah menerima penulisan baru."
      echo "Pertahankan kedua database dan konfigurasi Supabase; periksa backend sebelum memutuskan pemulihan."
    fi
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

python3 - "$ADMIN_PASSFILE" "$TARGET_HOST" "$TARGET_ADMIN" <<'PY'
from getpass import getpass
from pathlib import Path
import sys

password = getpass('Password akun postgres Supabase (untuk restore final): ')
if not password or '\n' in password or '\r' in password:
    raise SystemExit('BERHENTI: password kosong atau tidak valid.')
escape = lambda value: value.replace('\\', '\\\\').replace(':', '\\:')
Path(sys.argv[1]).write_text(':'.join(map(escape, [sys.argv[2], '5432', 'postgres', sys.argv[3], password])) + '\n')
Path(sys.argv[1]).chmod(0o600)
PY

source_psql() {
  docker exec manara_db psql -X -U manara_app -d manara_db -At -v ON_ERROR_STOP=1 "$@"
}
admin_psql() {
  docker run --rm --pull never -i \
    -e PGSSLMODE=require -e PGCONNECT_TIMEOUT=10 -e PGPASSFILE=/migration/admin.pgpass \
    --mount "type=bind,source=$ADMIN_PASSFILE,target=/migration/admin.pgpass,readonly" \
    "$PG_IMAGE" psql -X -h "$TARGET_HOST" -p 5432 -U "$TARGET_ADMIN" -d postgres \
    -w -At -v ON_ERROR_STOP=1 "$@"
}

# Check the exact application schema/sequence/migration inventory before any
# target objects are replaced. The public schema itself is never dropped.
readonly INVENTORY_SQL="SELECT 'table|' || tablename FROM pg_tables WHERE schemaname = 'public'
UNION ALL SELECT 'sequence|' || sequencename FROM pg_sequences WHERE schemaname = 'public'
UNION ALL SELECT 'migration|' || migration_name || '|' || checksum || '|' || (finished_at IS NOT NULL AND rolled_back_at IS NULL)::text FROM public._prisma_migrations
ORDER BY 1;"
source_inventory="$(source_psql -c "$INVENTORY_SQL")"
target_inventory="$(admin_psql -c "$INVENTORY_SQL")"
[[ -n "$source_inventory" && "$source_inventory" == "$target_inventory" ]] || {
  echo "BERHENTI: inventaris skema/sequence/migrasi Supabase berbeda dari sumber."; exit 1;
}
access="$(admin_psql -c "SELECT NOT has_schema_privilege('anon', 'public', 'USAGE') AND NOT has_schema_privilege('authenticated', 'public', 'USAGE') AND NOT has_schema_privilege('service_role', 'public', 'USAGE') AND has_schema_privilege('manara_app', 'public', 'USAGE');")"
[[ "$access" == t ]] || { echo "BERHENTI: hak akses schema Supabase belum sesuai."; exit 1; }

echo "Persiapan terverifikasi. Backend akan berhenti sementara, dan data uji coba di Supabase akan diganti dengan snapshot terbaru dari VPS."
echo "Pastikan Data API Supabase nonaktif dan belum ada data independen yang perlu dipertahankan di proyek Supabase."
read -r -p 'Ketik MIGRASI untuk melanjutkan: ' confirm
[[ "$confirm" == MIGRASI ]] || { echo "Cutover dibatalkan."; exit 0; }

backend_stopped=true
docker compose stop backend
[[ "$(docker inspect manara_api --format '{{.State.Running}}')" == false ]] || { echo "BERHENTI: backend sumber belum berhenti."; exit 1; }
writers="$(source_psql -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend';")"
[[ "$writers" == 0 ]] || { echo "BERHENTI: masih ada koneksi klien lain ke database sumber ($writers)."; exit 1; }

readonly FINAL_BACKUP="$BACKUP_DIR/manara_final_$(date +%Y%m%d_%H%M%S).dump"
readonly FINAL_TOC="$FINAL_BACKUP.list"
docker exec manara_db pg_dump -U manara_app -d manara_db -Fc > "$FINAL_BACKUP.tmp"
test -s "$FINAL_BACKUP.tmp"
docker exec -i manara_db pg_restore --list < "$FINAL_BACKUP.tmp" |
  awk '!/^[0-9]+;.*SCHEMA - public / && !/^[0-9]+;.*COMMENT - SCHEMA public /' > "$FINAL_TOC"
test -s "$FINAL_TOC"
mv -- "$FINAL_BACKUP.tmp" "$FINAL_BACKUP"
echo "Backup final tervalidasi: $FINAL_BACKUP"
sha256sum "$FINAL_BACKUP"

echo "Memperbarui salinan uji coba Supabase dengan backup final..."
docker run --rm --pull never \
  -e PGSSLMODE=require -e PGCONNECT_TIMEOUT=10 -e PGPASSFILE=/migration/admin.pgpass \
  --mount "type=bind,source=$ADMIN_PASSFILE,target=/migration/admin.pgpass,readonly" \
  --mount "type=bind,source=$FINAL_BACKUP,target=/migration/source.dump,readonly" \
  --mount "type=bind,source=$FINAL_TOC,target=/migration/restore.list,readonly" \
  "$PG_IMAGE" pg_restore -h "$TARGET_HOST" -p 5432 -U "$TARGET_ADMIN" -d postgres -w \
  --schema=public --use-list=/migration/restore.list --no-owner --no-privileges \
  --clean --if-exists --single-transaction --exit-on-error /migration/source.dump

admin_psql -c 'BEGIN;
  GRANT USAGE ON SCHEMA public TO manara_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO manara_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO manara_app;
  REVOKE INSERT, UPDATE, DELETE ON public._prisma_migrations FROM manara_app;
  REVOKE ALL ON SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
  REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
  COMMIT;'

access="$(admin_psql -c "SELECT NOT has_schema_privilege('anon', 'public', 'USAGE') AND NOT has_schema_privilege('authenticated', 'public', 'USAGE') AND NOT has_schema_privilege('service_role', 'public', 'USAGE') AND has_schema_privilege('manara_app', 'public', 'USAGE');")"
[[ "$access" == t ]] || { echo "BERHENTI: hak akses schema Supabase setelah restore belum sesuai."; exit 1; }

count_sql="$(source_psql -c "SELECT string_agg(format('SELECT %L AS name, count(*) AS rows FROM %I.%I', tablename, schemaname, tablename), ' UNION ALL ' ORDER BY tablename) FROM pg_tables WHERE schemaname = 'public';")"
sequence_sql="$(source_psql -c "SELECT string_agg(format('SELECT %L AS name, last_value, is_called FROM %I.%I', sequencename, schemaname, sequencename), ' UNION ALL ' ORDER BY sequencename) FROM pg_sequences WHERE schemaname = 'public';")"
[[ -n "$count_sql" && -n "$sequence_sql" ]] || { echo "BERHENTI: query verifikasi tidak dapat dibuat."; exit 1; }
source_counts="$(source_psql -c "$count_sql")"
target_counts="$(admin_psql -c "$count_sql")"
source_sequences="$(source_psql -c "$sequence_sql")"
target_sequences="$(admin_psql -c "$sequence_sql")"
target_inventory="$(admin_psql -c "$INVENTORY_SQL")"
[[ "$source_counts" == "$target_counts" && "$source_sequences" == "$target_sequences" && "$source_inventory" == "$target_inventory" ]] || {
  echo "BERHENTI: jumlah record, sequence, atau migrasi final berbeda."; exit 1;
}
echo "Jumlah record seluruh tabel, nilai sequence, dan migrasi final cocok."
probe_candidate

# Install only files that were proven absent before the cutover. The tracked
# base Compose file and its VPS-specific PostgreSQL volume are left intact.
env_installed=true
install -m 600 "$CANDIDATE_ENV" .env
override_installed=true
install -m 600 "$CANDIDATE_OVERRIDE" docker-compose.override.yml
unset DATABASE_URL
docker compose config --format json | verify_compose

activation_attempted=true
docker compose up -d --no-deps --no-build --pull never --force-recreate backend
ready=false
for attempt in {1..12}; do
  if curl -fsS --max-time 10 http://127.0.0.1:5000/api/settings -o /dev/null; then ready=true; break; fi
  sleep 5
done
[[ "$ready" == true ]] || { echo "BERHENTI: API belum siap setelah cutover."; exit 1; }
timeout 60s docker exec manara_api node -e "$PRISMA_PROBE"
docker compose ps backend postgres frontend
completed=true
echo "CUTOVER SUPABASE BERHASIL. PostgreSQL lokal dan backup final tetap tersedia."
