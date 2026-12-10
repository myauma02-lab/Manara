#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Run from the extracted, source-only candidate bundle (NOT the production repo).
candidate_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ "$candidate_dir" == "/home/manara/Manara" || "$candidate_dir" == "/home/manara/Manara/"* ]]; then
  echo "BERHENTI: pengujian harus berada di luar repo produksi."
  exit 1
fi
config="$HOME/manara-migration-config/r2.env"
[[ -s "$config" && "$(stat -c '%a' "$config")" == 600 ]] || { echo "BERHENTI: konfigurasi R2 belum tersedia atau izin file bukan 600."; exit 1; }
[[ -f "$candidate_dir/backend/Dockerfile" && -f "$candidate_dir/backend/tests/r2Storage.live.cjs" ]] || { echo "BERHENTI: bundle kandidat tidak lengkap."; exit 1; }
[[ ! -e "$candidate_dir/backend/.env" && ! -e "$candidate_dir/backend/.env.production" ]] || { echo "BERHENTI: bundle tidak boleh membawa file environment."; exit 1; }

exec 9>"$HOME/.manara-deploy.lock"
flock -n 9 || { echo "BERHENTI: deployment sedang berlangsung."; exit 1; }
available_kb="$(df -Pk / | awk 'NR==2 {print $4}')"
[[ "$available_kb" =~ ^[0-9]+$ ]] && (( available_kb >= 2097152 )) || {
  echo "BERHENTI: diperlukan ruang disk kosong minimal 2 GiB untuk build kandidat."
  exit 1
}

image="manara-backend:r2-c05-$(date +%Y%m%d_%H%M%S)-$$"
echo "Build image kandidat: $image"
docker build --progress=plain -t "$image" "$candidate_dir/backend"

echo "Menjalankan tes unit tanpa koneksi jaringan..."
docker run --rm --pull never --network none "$image" node --test tests/r2Storage.test.cjs

echo "Menjalankan pengujian R2 dengan tiga objek dummy..."
docker run --rm --pull never --env-file "$config" -e STORAGE_PROVIDER=r2 "$image" node tests/r2Storage.live.cjs

echo "Image kandidat dipertahankan: $image"
echo "Tidak ada docker compose up, perubahan database, atau penggantian container produksi."
