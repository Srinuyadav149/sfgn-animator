#!/usr/bin/env bash
set -euo pipefail

# Builds the zero-dependency anim-wasm crate into web/pkg/anim_wasm.wasm.
# First-time setup (requires internet):
#   rustup target add wasm32-unknown-unknown

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

rustup target list --installed | grep -q '^wasm32-unknown-unknown$' || {
  echo "Missing target wasm32-unknown-unknown. Run:"
  echo "  rustup target add wasm32-unknown-unknown"
  exit 1
}

cargo build --release --target wasm32-unknown-unknown -p anim-wasm
mkdir -p web/pkg
cp target/wasm32-unknown-unknown/release/anim_wasm.wasm web/pkg/anim_wasm.wasm
ls -lh web/pkg/anim_wasm.wasm
