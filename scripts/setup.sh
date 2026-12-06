#!/usr/bin/env bash
# Sets up a development environment: Rust components and targets, and the
# front end's npm packages. Installs nothing system-wide; it says what's
# missing instead (run scripts/doctor.sh for the full list).
set -euo pipefail
source "$(dirname "$0")/lib.sh"

have cargo || { echo "Install Rust first: https://rustup.rs"; exit 1; }
have npm || { echo "Install Node.js 20 or newer first: https://nodejs.org"; exit 1; }

step "Rust components and targets"
rustup component add rustfmt clippy
rustup target add wasm32-unknown-unknown
if android_sdk; then
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
fi
if [ "$(uname)" = Darwin ]; then
  rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
fi

step "Front-end packages"
( cd apps/desktop && npm ci )

step "Done"
"$ROOT/scripts/doctor.sh" || true
