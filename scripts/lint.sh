#!/usr/bin/env bash
# Lints everything: Clippy (warnings are errors), TypeScript, and Android lint
# when the Android SDK is installed.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
step "Layout breakpoints"
python3 scripts/layout.py --check
step "Rust (Clippy)"
cargo clippy --all-targets -- -D warnings
( cd apps/desktop/src-tauri && cargo clippy --all-targets -q -- -D warnings )
step "TypeScript"
npm_deps
( cd apps/desktop && npx tsc --noEmit )
if android_sdk; then
  step "Android lint"
  ( cd apps/android && ./gradlew -q :app:lintDebug )
else
  echo "(Android SDK not found: skipping Android lint)"
fi
