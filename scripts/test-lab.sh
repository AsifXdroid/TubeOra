#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Checking TypeScript..."
if [ -x "./node_modules/.bin/tsc" ]; then
  ./node_modules/.bin/tsc --noEmit
else
  echo "Skipping tsc (node_modules not installed)"
fi

echo "==> Checking Rust workspace (default features, bridge bin, + examples)..."
cargo check --workspace --bins --examples

echo "==> Checking Android/NewPipe-only build (--no-default-features)..."
cargo check --manifest-path src-tauri/Cargo.toml --no-default-features

echo "==> Running youtube-core & tubeora unit/integration tests..."
cargo test -p youtube-core -p tubeora

echo "All TubeOra core checks passed."
