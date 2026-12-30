#!/usr/bin/env bash
# Runs every test: Rust (core, vault including sync and backup crypto,
# server), the front end, the desktop shell, and the Android unit tests when
# the Android SDK is installed.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
step "Guide"
scripts/guide.sh --check
step "Rust"
cargo test -q
step "Front end"
npm_deps
( cd apps/desktop && npx vitest run )
step "Desktop shell"
( cd apps/desktop/src-tauri && cargo test -q )
if android_sdk; then
  step "Android unit tests"
  ( cd apps/android && ./gradlew -q :app:testDebugUnitTest )
else
  echo "(Android SDK not found: skipping Android tests)"
fi
echo; echo "All tests passed."
