#!/usr/bin/env bash
# Builds the Rust core to wasm and generates JS bindings into web/src/wasm.
# Requires: rustup target add wasm32-unknown-unknown; cargo install wasm-bindgen-cli --version 0.2.130
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p umlaut-wasm --target wasm32-unknown-unknown --release
wasm-bindgen --target web --out-dir web/src/wasm target/wasm32-unknown-unknown/release/umlaut_wasm.wasm
