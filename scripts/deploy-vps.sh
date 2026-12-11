#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# `bash -s` shares the script stream with child processes. A Docker command
# that reads stdin can silently swallow the remaining health/commit steps.
# Execute from a real file and give all ordinary child processes empty stdin.
if [[ ! -f "${BASH_SOURCE[0]:-}" ]]; then
  echo "BERHENTI: jalankan deploy-vps.sh dari file, bukan dari pipe/stdin."
  exit 1
fi
exec </dev/null

readonly REPO_DIR="/home/manara/Manara"
readonly DEPLOY_MARKER="${HOME}/.manara-deployed-sha"
readonly DEPLOY_PENDING="${HOME}/.manara-deploy-pending"
readonly DEPLOY_LOCK="${HOME}/.manara-deploy.lock"
readonly APP_SERVICES=(backend frontend)

target_sha="${1:-}"
if [[ ! "$target_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "BERHENTI: SHA deployment tidak valid."
  exit 1
fi

# Serialize runs on the VPS as well as in GitHub Actions.
exec 9>"$DEPLOY_LOCK"
flock -n 9 || { echo "BERHENTI: deployment lain sedang berjalan di VPS."; exit 1; }

cd "$REPO_DIR"
if [[ "$(git branch --show-current)" != "main" ]]; then
  echo "BERHENTI: checkout VPS harus berada di branch main."
  exit 1
fi

git fetch origin main --quiet
origin_sha="$(git rev-parse origin/main)"
if [[ "$target_sha" != "$origin_sha" ]]; then
  echo "LEWATI (tidak deploy) $target_sha: main sudah bergerak ke $origin_sha; workflow terbaru yang akan deploy."
  exit 75
fi

current_sha="$(git rev-parse HEAD)"
if ! git merge-base --is-ancestor "$current_sha" "$target_sha"; then
  echo "BERHENTI: VPS tidak berada pada riwayat fast-forward menuju commit target."
  exit 1
fi

valid_commit() {
  [[ "$1" =~ ^[0-9a-f]{40}$ ]] && git cat-file -e "${1}^{commit}" 2>/dev/null
}
valid_image_id() {
  [[ "$1" =~ ^sha256:[0-9a-f]{64}$ ]]
}
write_state() {
  local destination="$1" temporary
  shift
  temporary="$(mktemp "${destination}.tmp.XXXXXX")" || return 1
  if ! printf '%s\n' "$@" > "$temporary" || ! mv -f -- "$temporary" "$destination"; then
    rm -f -- "$temporary"
    return 1
  fi
}

# A legacy one-line marker is useful for checking migration/Compose changes,
# but cannot prove what was built. The new marker binds the last successful
# target to the actual immutable image IDs for both services.
declare -A deployed_images=() expected_images=() previous_images=() image_refs=()
verified_marker=false
if [[ -f "$DEPLOY_MARKER" ]]; then
  mapfile -t marker < "$DEPLOY_MARKER"
  base_sha="${marker[0]:-}"
  if ! valid_commit "$base_sha"; then
    echo "BERHENTI: penanda deployment tersimpan tidak valid. Periksa $DEPLOY_MARKER."
    exit 1
  fi
  if [[ "${#marker[@]}" -eq 3 ]] && valid_image_id "${marker[1]}" && valid_image_id "${marker[2]}"; then
    deployed_images[backend]="${marker[1]}"
    deployed_images[frontend]="${marker[2]}"
    verified_marker=true
  elif [[ "${#marker[@]}" -eq 1 ]]; then
    echo "Penanda lama tanpa identitas image; kedua aplikasi akan dibangun ulang untuk verifikasi."
  else
    echo "BERHENTI: format penanda deployment tidak valid. Periksa $DEPLOY_MARKER."
    exit 1
  fi
elif [[ -f "$DEPLOY_PENDING" ]]; then
  mapfile -t pending < "$DEPLOY_PENDING"
  base_sha="${pending[0]:-}"
  pending_target="${pending[1]:-}"
  if [[ "${#pending[@]}" -ne 2 ]] || ! valid_commit "$base_sha" || ! valid_commit "$pending_target" ||
    ! git merge-base --is-ancestor "$base_sha" "$pending_target" ||
    ! git merge-base --is-ancestor "$pending_target" "$target_sha"; then
    echo "BERHENTI: penanda percobaan deployment tidak valid. Periksa $DEPLOY_PENDING."
    exit 1
  fi
  echo "Melanjutkan deployment belum berhasil dari dasar $base_sha; kedua aplikasi akan dibangun ulang."
else
  base_sha="$current_sha"
  echo "Belum ada deployment terverifikasi; kedua aplikasi akan dibangun ulang (dasar pemeriksaan $base_sha)."
fi
if ! git merge-base --is-ancestor "$base_sha" "$target_sha"; then
  echo "BERHENTI: commit penanda deployment tidak termasuk riwayat target."
  exit 1
fi

# Compare against the last successful deploy (or the persisted first-attempt
# base), not just HEAD, which may already have advanced during a failed run.
# Also inspect the actual incoming checkout delta before the fast-forward.
changed_paths=()
diff_file="$(mktemp)"
trap 'rm -f -- "$diff_file"' EXIT
git diff --name-only -z "$base_sha" "$target_sha" > "$diff_file"
if [[ "$base_sha" != "$current_sha" ]]; then
  git diff --name-only -z "$current_sha" "$target_sha" >> "$diff_file"
fi
mapfile -d '' -t changed_paths < "$diff_file"
rm -f -- "$diff_file"
trap - EXIT

declare -A needs_build=([backend]=false [frontend]=false)
for path in "${changed_paths[@]}"; do
  if [[ "$path" == "docker-compose.yml" || "$path" == backend/prisma/* ]]; then
    echo "BERHENTI: perubahan $path perlu ditinjau dan diterapkan manual; deploy otomatis tidak mengubah Compose atau database."
    exit 1
  fi

  local_changes="$(git status --porcelain --untracked-files=all -- "$path")"
  if [[ -n "$local_changes" ]]; then
    echo "BERHENTI: ada perubahan lokal VPS pada file yang akan diperbarui: $path"
    exit 1
  fi

  if [[ "$path" == backend/* ]]; then needs_build[backend]=true; fi
  if [[ "$path" == frontend/* ]]; then needs_build[frontend]=true; fi
done

# Use the existing production Compose configuration, including local overrides.
# Capture only the database mode, rollback volume, URL fingerprint and image
# references. Never print or persist the resolved database credentials.
configured_state="$(docker compose config --format json | python3 -c '
import hashlib, json, sys
from urllib.parse import parse_qs, unquote, urlsplit
data = json.load(sys.stdin)
services = data.get("services", {})
frontend = services.get("frontend", {})
api = frontend.get("build", {}).get("args", {}).get("NEXT_PUBLIC_API_URL")
if api != "https://api.manarainstitute.id/api":
    raise SystemExit("BERHENTI: NEXT_PUBLIC_API_URL VPS tidak sesuai.")
backend = services.get("backend", {})
url = backend.get("environment", {}).get("DATABASE_URL")
try:
    parsed = urlsplit(url or "")
    host, port = parsed.hostname, parsed.port or 5432
except ValueError:
    raise SystemExit("BERHENTI: DATABASE_URL tidak valid.")
if not url or parsed.scheme not in ("postgres", "postgresql") or not parsed.username or not parsed.password:
    raise SystemExit("BERHENTI: DATABASE_URL backend tidak lengkap.")
if host == "postgres":
    mode = "local"
    postgres = services.get("postgres", {})
    volumes = [v for v in postgres.get("volumes", []) if v.get("target") == "/var/lib/postgresql/data"]
    if len(volumes) != 1 or volumes[0].get("type") != "volume":
        raise SystemExit("BERHENTI: mapping volume PostgreSQL pada Compose tidak tunggal/bernama.")
    source = volumes[0].get("source")
    volume = data.get("volumes", {}).get(source, {}).get("name", source)
    if not volume or parsed.path != "/manara_db" or port != 5432:
        raise SystemExit("BERHENTI: konfigurasi PostgreSQL lokal tidak sesuai.")
elif host and host.endswith(".pooler.supabase.com"):
    mode = "supabase"
    volume = "-"
    if port != 5432 or parsed.path != "/postgres" or not unquote(parsed.username).startswith("manara_app."):
        raise SystemExit("BERHENTI: Supabase harus memakai akun aplikasi manara_app dan Session pooler port 5432.")
    if parse_qs(parsed.query).get("sslmode") not in (["require"], ["verify-ca"], ["verify-full"]):
        raise SystemExit("BERHENTI: koneksi Supabase harus memakai TLS.")
    if "postgres" in backend.get("depends_on", {}):
        raise SystemExit("BERHENTI: backend Supabase masih bergantung pada PostgreSQL lokal.")
else:
    raise SystemExit("BERHENTI: host database belum didukung oleh deployment Manara.")
print(mode)
print(volume)
print(hashlib.sha256(url.encode()).hexdigest())
project = data.get("name")
for service, container in (("backend", "manara_api"), ("frontend", "manara_web")):
    config = services.get(service, {})
    if not config.get("build") or config.get("container_name") != container:
        raise SystemExit(f"BERHENTI: konfigurasi build/container {service} tidak sesuai.")
    image = config.get("image") or (f"{project}-{service}" if project else None)
    if not isinstance(image, str) or not image or "@" in image or any(c.isspace() for c in image):
        raise SystemExit(f"BERHENTI: referensi image build {service} tidak valid.")
    print(image)
')"
mapfile -t refs <<< "$configured_state"
[[ "${#refs[@]}" -eq 5 && -n "${refs[3]}" && -n "${refs[4]}" && "${refs[3]}" != "${refs[4]}" ]] || {
  echo "BERHENTI: referensi kedua image aplikasi tidak dapat dipastikan."; exit 1;
}
db_mode="${refs[0]}"
configured_volume="${refs[1]}"
configured_db_fingerprint="${refs[2]}"
image_refs[backend]="${refs[3]}"
image_refs[frontend]="${refs[4]}"

database_state() {
  if [[ "$db_mode" == local ]]; then
    docker inspect manara_db --format '{{.Id}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}'
  else
    # The old PostgreSQL container may be stopped or absent after cutover.
    # A deployment must preserve its identity, status and volume if present.
    local rollback_container
    rollback_container="$(docker ps -a --filter 'name=^/manara_db$' --format '{{.ID}}')" || return 1
    if [[ -z "$rollback_container" ]]; then
      printf '%s\n' absent
    else
      docker inspect manara_db --format '{{.Id}}|{{.State.Status}}|{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}'
    fi
  fi
}

db_before="$(database_state)"
if [[ "$db_mode" == local ]]; then
  IFS='|' read -r db_id_before db_status_before db_health_before db_volume_before <<< "$db_before"
  if [[ -z "$db_id_before" || "$db_status_before" != "running" || "$db_health_before" != "healthy" || -z "$db_volume_before" || "$db_volume_before" != "$configured_volume" ]]; then
    echo "BERHENTI: PostgreSQL lokal harus running, healthy, dan memakai volume Compose yang benar."
    exit 1
  fi
fi

assert_database_unchanged() {
  local db_now
  db_now="$(database_state)" || return 1
  if [[ "$db_now" != "$db_before" ]]; then
    echo "BERHENTI: identitas container, status, atau volume PostgreSQL lokal berubah."
    return 1
  fi
}

assert_backend_database_config() {
  local active_fingerprint
  active_fingerprint="$(docker inspect manara_api --format '{{json .Config.Env}}' | python3 -c '
import hashlib, json, sys
urls = [v.partition("=")[2] for v in json.load(sys.stdin) if v.startswith("DATABASE_URL=")]
if len(urls) != 1 or not urls[0]:
    raise SystemExit("BERHENTI: konfigurasi database container backend tidak lengkap.")
print(hashlib.sha256(urls[0].encode()).hexdigest())
')" || return 1
  if [[ "$active_fingerprint" != "$configured_db_fingerprint" ]]; then
    echo "BERHENTI: koneksi database backend aktif berbeda dari Compose. Terapkan perpindahan database secara manual terlebih dahulu."
    return 1
  fi
}

assert_external_database_connection() {
  [[ "$db_mode" == supabase ]] || return 0
  if ! timeout 30s docker exec manara_api node -e '
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
(async () => {
  const [identity] = await prisma.$queryRaw`SELECT current_database() AS database, current_user AS role`;
  if (identity.database !== "postgres" || identity.role !== "manara_app") process.exitCode = 1;
  else await prisma.siteSetting.count();
})().catch(() => { process.exitCode = 1; }).finally(() => prisma.$disconnect());
' >/dev/null 2>&1; then
    echo "BERHENTI: Prisma backend tidak dapat memverifikasi koneksi Supabase sebagai manara_app."
    return 1
  fi
}

# Changing DATABASE_URL is a manual cutover, not an application deployment.
assert_backend_database_config
echo "Compose terverifikasi: API produksi dan mode database $db_mode."

tagged_image() {
  local image_id
  image_id="$(docker image inspect "${image_refs[$1]}" --format '{{.Id}}')" || return 1
  valid_image_id "$image_id" || return 1
  printf '%s\n' "$image_id"
}
running_image() {
  local container_id status image_id
  container_id="$(docker compose ps -q "$1")" || return 1
  [[ -n "$container_id" && "$container_id" != *$'\n'* ]] || return 1
  IFS='|' read -r status image_id <<< "$(docker inspect "$container_id" --format '{{.State.Status}}|{{.Image}}')" || return 1
  [[ "$status" == "running" ]] && valid_image_id "$image_id" || return 1
  printf '%s\n' "$image_id"
}
assert_application_image() {
  local service="$1" expected="$2" running tagged
  running="$(running_image "$service")" || return 1
  tagged="$(tagged_image "$service")" || return 1
  [[ "$running" == "$expected" && "$tagged" == "$expected" ]]
}

# Probe newly built images before replacing the live containers. This keeps
# a runtime upgrade failure (including Prisma's native engine) out of the
# activation phase. The database probe only performs reads, and run containers
# do not publish service ports or start their dependencies.
preflight_built_image() {
  local service="$1" image="${expected_images[$1]}"
  if ! docker run --rm --pull never --network none "$image" node -e '
const major = Number(process.versions.node.split(".")[0]);
if (major < 24 || major % 2 !== 0) process.exit(1);
if (process.argv[1] === "frontend" && !require("node:fs").existsSync("/app/server.js")) process.exit(1);
console.log("Runtime kandidat:", process.version);
' "$service"; then
    echo "BERHENTI: runtime kandidat $service belum sesuai."
    return 1
  fi
  if [[ "$service" == backend ]]; then
    if ! timeout 60s docker run --rm --pull never --network none "$image" node --test tests/r2Storage.test.cjs tests/r2MigrationCopy.test.cjs; then
      echo "BERHENTI: pengujian storage kandidat backend gagal."
      return 1
    fi
    if ! timeout 60s docker compose run --rm --no-deps --pull never -T backend node -e '
const { createHash } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const fingerprint = createHash("sha256").update(process.env.DATABASE_URL || "").digest("hex");
  if (fingerprint !== process.argv[2]) throw Error("database-config");
  const [r] = await p.$queryRaw`SELECT current_database() AS db, current_user AS role`;
  const expectedDb = process.argv[1] === "supabase" ? "postgres" : "manara_db";
  if (r.db !== expectedDb || r.role !== "manara_app") throw Error("database-identity");
  await p.siteSetting.count();
  if (process.env.STORAGE_PROVIDER === "r2") require("./dist/src/services/r2Storage").assertR2Configuration();
})().catch(() => { process.exitCode = 1; }).finally(() => p.$disconnect());
' "$db_mode" "$configured_db_fingerprint" >/dev/null 2>&1; then
      echo "BERHENTI: kandidat backend gagal memverifikasi Prisma atau konfigurasi storage; container produksi belum diganti."
      return 1
    fi
    echo "Kandidat backend: koneksi database read-only dan konfigurasi storage terverifikasi."
  fi
}

# Snapshot previous application images for rollback, without modifying the DB.
previous_images[backend]="$(docker inspect manara_api --format '{{.Image}}')"
previous_images[frontend]="$(docker inspect manara_web --format '{{.Image}}')"
services=()
for service in "${APP_SERVICES[@]}"; do
  if ! valid_image_id "${previous_images[$service]}" ||
    ! docker image inspect "${previous_images[$service]}" --format '{{.Id}}' >/dev/null; then
    echo "BERHENTI: image sebelumnya untuk $service tidak dapat dipastikan."
    exit 1
  fi

  if [[ "$verified_marker" != true || "${needs_build[$service]}" == true ]] ||
    ! assert_application_image "$service" "${deployed_images[$service]:-}"; then
    services+=("$service")
  else
    expected_images[$service]="${deployed_images[$service]}"
  fi
done

build_started=false
activation_started=false
committed=false
rollback_application() {
  local service failed=false
  echo "Deployment gagal; mengembalikan tag image aplikasi sebelumnya."
  for service in "${services[@]}"; do
    if ! docker image tag "${previous_images[$service]}" "${image_refs[$service]}"; then
      failed=true
      echo "PERINGATAN: tag image $service tidak berhasil dikembalikan."
    fi
  done
  if [[ "$activation_started" == true ]]; then
    if [[ "$failed" == true ]]; then
      echo "PERINGATAN: rollback membutuhkan pemeriksaan manual; tidak merecreate dengan tag yang belum pulih."
      return 1
    fi
    docker compose up -d --no-deps --no-build --pull never --force-recreate "${services[@]}" || return 1
    for service in "${services[@]}"; do
      assert_application_image "$service" "${previous_images[$service]}" || return 1
    done
    assert_database_unchanged || return 1
    assert_backend_database_config || return 1
    assert_external_database_connection || return 1
    echo "Image aplikasi sebelumnya kembali aktif; penanda sukses tidak dimajukan."
  fi
  [[ "$failed" == false ]]
}
finish() {
  local status=$?
  trap - EXIT HUP INT TERM
  # A successful shell exit is not a successful deployment until the
  # immutable-image marker has been written after all health checks.
  if [[ "$status" -eq 0 && "$committed" != true ]]; then
    echo "BERHENTI: script berakhir sebelum penanda deployment terverifikasi ditulis."
    status=1
  fi
  if [[ "$status" -ne 0 && "$build_started" == true && "$committed" != true ]]; then
    rollback_application || echo "PERINGATAN: rollback belum terverifikasi. Periksa container secara manual."
  fi
  exit "$status"
}
trap finish EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Persist the starting commit before advancing HEAD. A failed first deploy can
# therefore be retried even when HEAD already equals the target.
write_state "$DEPLOY_PENDING" "$base_sha" "$target_sha"
if [[ "$current_sha" != "$target_sha" ]]; then
  git merge --ff-only "$target_sha"
fi

if [[ "${#services[@]}" -gt 0 ]]; then
  echo "Membangun layanan: ${services[*]}"
  build_started=true
  docker compose --parallel 1 build "${services[@]}"
  for service in "${services[@]}"; do
    expected_images[$service]="$(tagged_image "$service")" || {
      echo "BERHENTI: image hasil build $service tidak dapat diverifikasi."; exit 1;
    }
  done
  for service in "${services[@]}"; do
    preflight_built_image "$service"
  done

  assert_database_unchanged
  echo "Memperbarui container aplikasi tanpa dependency/database..."
  activation_started=true
  docker compose up -d --no-deps --no-build --pull never --force-recreate "${services[@]}"
else
  echo "Tidak ada image yang perlu dibangun; memverifikasi image aktif dan kesehatan aplikasi."
fi

wait_for_http() {
  local url="$1" status
  for attempt in {1..12}; do
    if status="$(curl -fsS --max-time 10 "$url" -o /dev/null -w '%{http_code}')" && [[ "$status" =~ ^2[0-9]{2}$ ]]; then return 0; fi
    sleep 5
  done
  return 1
}

# Check both application services even for a no-build or single-service run.
# This also prevents writing success just because the source checkout is current.
if ! wait_for_http http://127.0.0.1:5000/api/settings; then
  echo "BERHENTI: pemeriksaan API gagal."
  exit 1
fi
if ! wait_for_http http://127.0.0.1:3000/; then
  echo "BERHENTI: pemeriksaan homepage gagal."
  exit 1
fi
if ! wait_for_http http://127.0.0.1:3000/dashboard/publikasi/editorial ||
   ! wait_for_http http://127.0.0.1:3000/ruang-editorial/editorial.js ||
   [[ "$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1:5000/api/editorial)" != "401" ]]; then
  echo "BERHENTI: halaman, aset, atau autentikasi API Ruang Editorial belum siap."
  exit 1
fi
echo "Ruang Editorial terverifikasi: halaman dan aset tersedia, API mewajibkan login."
for service in "${APP_SERVICES[@]}"; do
  if ! assert_application_image "$service" "${expected_images[$service]}"; then
    echo "BERHENTI: container $service tidak menjalankan image yang diharapkan."
    exit 1
  fi
  echo "Image $service terverifikasi: ${expected_images[$service]}"
done

assert_database_unchanged
assert_backend_database_config
assert_external_database_connection
docker compose ps backend frontend
write_state "$DEPLOY_MARKER" "$target_sha" "${expected_images[backend]}" "${expected_images[frontend]}"
committed=true
rm -f -- "$DEPLOY_PENDING" || echo "PERINGATAN: penanda percobaan lama belum dapat dibersihkan."
echo "DEPLOY BERHASIL: $target_sha. Kedua image aplikasi dan mode database $db_mode terverifikasi; container dan volume PostgreSQL lokal tetap sama."
