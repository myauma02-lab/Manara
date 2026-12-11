#!/usr/bin/env python3
"""Offline regression: deployment script transport and marker verification.

Only Bash and mock commands run. Never contacts GitHub, VPS or Docker.
"""
import os
from pathlib import Path
import shutil
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]
BASH = os.environ.get("MANARA_TEST_BASH") or shutil.which("bash")
TARGET = "a" * 40


@unittest.skipUnless(BASH, "Bash required")
class DeployWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        workflow = (ROOT / ".github/workflows/deploy-vps.yml").read_text()
        wrapper = workflow.split("remote_command=$(cat <<'REMOTE'\n", 1)[1].split("\n          REMOTE\n", 1)[0]
        cls.wrapper = "\n".join(line.removeprefix("          ") for line in wrapper.splitlines())
        cls.wrapper = cls.wrapper.replace("cd /home/manara/Manara", 'cd "$HOME"')

    def run_wrapper(self, scenario):
        harness = r'''
set -Eeuo pipefail
home=$(mktemp -d)
trap 'rm -f -- "$home/.manara-deployed-sha"; rmdir -- "$home"' EXIT
export HOME="$home" SCENARIO="$1"
export target_sha="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
export IMAGE_A="sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
export IMAGE_B="sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
git() {
  case "$1" in
    fetch) return 0;;
    show) cat <<'CANDIDATE'
#!/usr/bin/env bash
set -Eeuo pipefail
# Simulate a child that greedily consumes stdin, even on success.
cat >/dev/null
if [[ "$SCENARIO" == stale ]]; then exit 75; fi
if [[ "$SCENARIO" == missing ]]; then exit 0; fi
printf '%s\n' "$1" "$IMAGE_A" "$IMAGE_B" > "$HOME/.manara-deployed-sha"
echo 'candidate reached final marker'
CANDIDATE
      ;;
    rev-parse) printf '%s\n' 'dddddddddddddddddddddddddddddddddddddddd';;
    *) return 99;;
  esac
}
docker() {
  [[ "$1" == inspect ]] || return 99
  if [[ "$SCENARIO" == mismatch ]]; then printf '%s\n' "running|$IMAGE_B"; return; fi
  case "$2" in
    manara_api) printf '%s\n' "running|$IMAGE_A";;
    manara_web) printf '%s\n' "running|$IMAGE_B";;
    *) return 99;;
  esac
}
export -f git docker
bash -c "$2"
'''
        return subprocess.run([BASH, "-c", harness, "--", scenario, self.wrapper],
                              capture_output=True, text=True, timeout=25)

    def test_file_transport_survives_child_reading_stdin(self):
        result = self.run_wrapper("success")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("candidate reached final marker", result.stdout)
        self.assertIn("PENANDA DEPLOYMENT DAN IMAGE AKTIF TERVERIFIKASI", result.stdout)

    def test_zero_exit_without_marker_is_failure(self):
        self.assertNotEqual(self.run_wrapper("missing").returncode, 0)

    def test_marker_with_different_active_image_is_failure(self):
        result = self.run_wrapper("mismatch")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("image container aktif tidak cocok", result.stdout)

    def test_stale_target_can_skip_explicitly(self):
        result = self.run_wrapper("stale")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("tidak ada deployment", result.stdout)
        self.assertNotIn("PENANDA DEPLOYMENT", result.stdout)

    def test_real_script_rejects_streamed_invocation(self):
        result = subprocess.run([BASH, "-s", "--", TARGET],
                                input=(ROOT / "scripts/deploy-vps.sh").read_text(),
                                capture_output=True, text=True, timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("bukan dari pipe/stdin", result.stdout)


if __name__ == "__main__":
    unittest.main(verbosity=2)
