#!/usr/bin/env bash
set -Eeuo pipefail

readonly REPO_DIR="/home/manara/Manara"
readonly DEPLOY_MARKER="${HOME}/.manara-deployed-sha"

target_sha="${1:-}"
if [[ ! "$target_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "BERHENTI: SHA deployment tidak valid."
  exit 1
fi

cd "$REPO_DIR"
if [[ "$(git branch --show-current)" != "main" ]]; then
  echo "BERHENTI: checkout VPS harus berada di branch main."
  exit 1
fi

git fetch origin main --quiet
origin_sha="$(git rev-parse origin/main)"
if [[ "$target_sha" != "$origin_sha" ]]; then
  echo "Lewati $target_sha: main sudah bergerak ke $origin_sha; workflow terbaru yang akan deploy."
  exit 0
fi

current_sha="$(git rev-parse HEAD)"
if ! git merge-base --is-ancestor "$current_sha" "$target_sha"; then
  echo "BERHENTI: VPS tidak berada pada riwayat fast-forward menuju commit target."
  exit 1
fi

if [[ -f "$DEPLOY_MARKER" ]]; then
  base_sha="$(tr -d '\r\n' < "$DEPLOY_MARKER")"
  if [[ ! "$base_sha" =~ ^[0-9a-f]{40}$ ]] || ! git cat-file -e "${base_sha}^{commit}" 2>/dev/null; then
    echo "BERHENTI: penanda deployment tersimpan tidak valid. Periksa $DEPLOY_MARKER."
    exit 1
  fi
  if ! git merge-base --is-ancestor "$base_sha" "$target_sha"; then
    echo "BERHENTI: commit penanda deployment tidak termasuk riwayat target."
    exit 1
  fi
else
  base_sha="$current_sha"
  echo "Deployment pertama: membandingkan mulai dari HEAD VPS $base_sha."
fi

mapfile -d '' -t changed_paths < <(git diff --name-only -z "$base_sha" "$target_sha")
services=()
has_backend=false
has_frontend=false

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

  if [[ "$path" == backend/* ]]; then has_backend=true; fi
  if [[ "$path" == frontend/* ]]; then has_frontend=true; fi
done

if [[ "$has_backend" == true ]]; then services+=(backend); fi
if [[ "$has_frontend" == true ]]; then services+=(frontend); fi

assert_database_unchanged() {
  local expected_volume="$1"
  local db_state db_volume
  db_state="$(docker inspect manara_db --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')"
  [[ "$db_state" == "running|healthy" ]] || {
    echo "BERHENTI: status database bukan running|healthy ($db_state)."; return 1;
  }
  db_volume="$(docker inspect manara_db --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')"
  [[ -n "$db_volume" && "$db_volume" == "$expected_volume" ]] || {
    echo "BERHENTI: volume database berubah atau tidak terdeteksi (sebelum=$expected_volume, sekarang=$db_volume)."; return 1;
  }
}

if [[ "${#services[@]}" -eq 0 ]]; then
  echo "Tidak ada perubahan backend/frontend yang perlu dibangun. Memajukan checkout dan penanda deployment."
  if [[ "$current_sha" != "$target_sha" ]]; then git merge --ff-only "$target_sha"; fi
  printf '%s\n' "$target_sha" > "${DEPLOY_MARKER}.tmp"
  mv "${DEPLOY_MARKER}.tmp" "$DEPLOY_MARKER"
  exit 0
fi

db_state="$(docker inspect manara_db --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')"
[[ "$db_state" == "running|healthy" ]] || {
  echo "BERHENTI: database harus running dan healthy sebelum deploy ($db_state)."; exit 1;
}
db_volume_before="$(docker inspect manara_db --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}')"
[[ -n "$db_volume_before" ]] || { echo "BERHENTI: volume PostgreSQL aktif tidak ditemukan."; exit 1; }

compose_json="$(docker compose config --format json)"
printf '%s' "$compose_json" | python3 -c '
import json, sys
data = json.load(sys.stdin)
active = sys.argv[1]
frontend = data.get("services", {}).get("frontend", {})
api = frontend.get("build", {}).get("args", {}).get("NEXT_PUBLIC_API_URL")
if api != "https://api.manarainstitute.id/api":
    raise SystemExit(f"BERHENTI: NEXT_PUBLIC_API_URL VPS tidak sesuai: {api!r}")
postgres = data.get("services", {}).get("postgres", {})
volumes = [v for v in postgres.get("volumes", []) if v.get("target") == "/var/lib/postgresql/data"]
if len(volumes) != 1 or volumes[0].get("type") != "volume":
    raise SystemExit("BERHENTI: mapping volume PostgreSQL pada Compose tidak tunggal/bernama.")
source = volumes[0].get("source")
configured = data.get("volumes", {}).get(source, {}).get("name", source)
if configured != active:
    raise SystemExit(f"BERHENTI: Compose menunjuk volume {configured!r}, tetapi database aktif memakai {active!r}.")
print(f"Compose terverifikasi: API={api}; volume DB={active}")
' "$db_volume_before"

old_backend_id=""
old_backend_tag=""
old_frontend_id=""
old_frontend_tag=""
if [[ "$has_backend" == true ]]; then
  old_backend_id="$(docker inspect manara_api --format '{{.Image}}')"
  old_backend_tag="$(docker inspect manara_api --format '{{.Config.Image}}')"
fi
if [[ "$has_frontend" == true ]]; then
  old_frontend_id="$(docker inspect manara_web --format '{{.Image}}')"
  old_frontend_tag="$(docker inspect manara_web --format '{{.Config.Image}}')"
fi

rollback_application() {
  echo "Pemeriksaan aplikasi gagal; mencoba mengembalikan image aplikasi sebelumnya."
  if [[ "$has_backend" == true && -n "$old_backend_id" && -n "$old_backend_tag" ]]; then
    docker image tag "$old_backend_id" "$old_backend_tag" || true
  fi
  if [[ "$has_frontend" == true && -n "$old_frontend_id" && -n "$old_frontend_tag" ]]; then
    docker image tag "$old_frontend_id" "$old_frontend_tag" || true
  fi
  docker compose up -d --no-deps --no-build --force-recreate "${services[@]}" || true
}

if [[ "$current_sha" != "$target_sha" ]]; then
  git merge --ff-only "$target_sha"
fi

echo "Membangun layanan: ${services[*]}"
docker compose --parallel 1 build "${services[@]}"

echo "Memperbarui container aplikasi tanpa dependency/database..."
if ! docker compose up -d --no-deps --no-build --force-recreate "${services[@]}"; then
  rollback_application
  exit 1
fi

for service in "${services[@]}"; do
  container_id="$(docker compose ps -q "$service")"
  if [[ -z "$container_id" ]] || [[ "$(docker inspect "$container_id" --format '{{.State.Status}}')" != "running" ]]; then
    echo "BERHENTI: container $service tidak berstatus running."
    rollback_application
    exit 1
  fi
done

wait_for_http() {
  local url="$1"
  for attempt in {1..12}; do
    if curl -fsS --max-time 10 "$url" -o /dev/null; then return 0; fi
    sleep 5
  done
  return 1
}

if [[ "$has_backend" == true ]] && ! wait_for_http http://127.0.0.1:5000/api/settings; then
  echo "BERHENTI: pemeriksaan API gagal setelah menunggu 60 detik."
  rollback_application
  exit 1
fi
if [[ "$has_frontend" == true ]] && ! wait_for_http http://127.0.0.1:3000/; then
  echo "BERHENTI: pemeriksaan homepage gagal setelah menunggu 60 detik."
  rollback_application
  exit 1
fi

if ! assert_database_unchanged "$db_volume_before"; then
  rollback_application
  exit 1
fi
docker compose ps backend frontend
printf '%s\n' "$target_sha" > "${DEPLOY_MARKER}.tmp"
mv "${DEPLOY_MARKER}.tmp" "$DEPLOY_MARKER"
echo "DEPLOY BERHASIL: $target_sha. Database dan volume PostgreSQL tetap tidak disentuh."
