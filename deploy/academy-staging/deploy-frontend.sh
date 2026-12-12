#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

revision=${1:?Commit Academy diperlukan}
registry_user=${2:?Akun GitHub diperlukan}
[[ $revision =~ ^[0-9a-f]{40}$ && $registry_user =~ ^[A-Za-z0-9_-]+$ ]] || exit 1
read -r registry_token
[[ -n $registry_token ]] || exit 1
exec </dev/null

stage=/home/manara/manara-academy-staging
host=academy.manarainstitute.id
repository=ghcr.io/myauma02-lab/manara-academy-staging-frontend
env_file="$stage/deploy/academy-staging/.env.local"
compose=(docker compose -p manara-academy-staging --env-file "$env_file" -f "$stage/deploy/academy-staging/compose.yml")

exec 9>"$HOME/.manara-academy-frontend.lock"
flock -w 30 9
cd "$stage"
[[ $(git rev-parse --show-toplevel) == "$stage" && -f $env_file ]]
git fetch --quiet origin refs/heads/codex/academy-mvp
[[ $(git rev-parse FETCH_HEAD) == "$revision" ]] || { echo 'Commit Academy bukan ujung branch terbaru.'; exit 1; }
git diff --quiet HEAD "$revision" -- backend deploy/academy-staging/compose.yml || {
  echo 'Rilis frontend memerlukan backend dan Compose yang kompatibel dengan versi di VPS.'
  exit 1
}

old_id=$("${compose[@]}" ps -q frontend)
old_image=$(docker inspect --format '{{.Image}}' "$old_id")
[[ $old_image =~ ^sha256:[a-f0-9]{64}$ ]]
work=$(mktemp -d)
pending=$(mktemp "$env_file.XXXXXXXX")
backup_dir="$HOME/manara-academy-release-backups"
install -d -m 700 -- "$backup_dir"
backup=$(mktemp "$backup_dir/academy-env.XXXXXXXX")
cp -- "$env_file" "$backup"
activated=false

start_frontend() {
  "${compose[@]}" up -d --no-deps --force-recreate --no-build --pull never frontend
}

cleanup() {
  local result=$?
  trap - EXIT
  if (( result != 0 )) && $activated; then
    cp -- "$backup" "$pending"
    mv -- "$pending" "$env_file"
    if start_frontend && [[ $(docker inspect --format '{{.Image}}' "$("${compose[@]}" ps -q frontend)") == "$old_image" ]]; then
      echo 'Frontend Academy dipulihkan ke image sebelumnya.'
    else
      printf 'Pemulihan perlu diperiksa. Backup konfigurasi: %s\n' "$backup" >&2
    fi
  fi
  rm -f -- "$work/config.json" "$pending"
  rmdir -- "$work"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

printf '%s' "$registry_token" | docker --config "$work" login ghcr.io --username "$registry_user" --password-stdin
unset registry_token
image="$repository:$revision"
docker --config "$work" pull "$image"
[[ $(docker image inspect --format '{{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "linux/amd64 $revision" ]]
new_image=$(docker image inspect --format '{{.Id}}' "$image")
digest=$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$image" | awk -v prefix="$repository@sha256:" 'index($0,prefix)==1 {print; exit}')
[[ $digest == "$repository"@sha256:* && ${digest##*@sha256:} =~ ^[a-f0-9]{64}$ ]]

[[ $(grep -c '^MA05_FRONTEND_IMAGE=' "$backup") == 1 ]] && cmp -s -- "$env_file" "$backup"
sed "s|^MA05_FRONTEND_IMAGE=.*|MA05_FRONTEND_IMAGE=$digest|" "$backup" > "$pending"
mv -- "$pending" "$env_file"
activated=true
"${compose[@]}" config --quiet
start_frontend

expect_http() {
  local path=$1 expected=$2 code
  for attempt in 1 2 3 4 5 6; do
    code=$(curl -sS --noproxy '*' --max-time 8 --resolve "$host:443:127.0.0.1" \
      -o /dev/null -w '%{http_code}' "https://$host$path") || code=000
    if [[ $code == "$expected" ]]; then
      printf '%s HTTP %s\n' "$path" "$code"
      return 0
    fi
    sleep 2
  done
  printf '%s merespons HTTP %s, diharapkan %s\n' "$path" "$code" "$expected" >&2
  return 1
}

expect_http /academy 200
expect_http /academy/masuk 200
expect_http /api/academy/catalog 200
expect_http /academy/cms 403
current_id=$("${compose[@]}" ps -q frontend)
[[ $(docker inspect --format '{{.State.Status}}|{{.Image}}' "$current_id") == "running|$new_image" ]]
printf 'FRONTEND ACADEMY TERVERIFIKASI: %s\n' "$revision"
