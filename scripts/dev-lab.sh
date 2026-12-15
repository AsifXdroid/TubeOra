#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

cargo run --manifest-path src-tauri/Cargo.toml --bin bridge &
BRIDGE_PID=$!

cleanup() {
  kill "$BRIDGE_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:1421/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

VITE_TUBEORA_DEV_BRIDGE="http://127.0.0.1:1421" ./node_modules/.bin/vite --host 127.0.0.1 --port 1420
