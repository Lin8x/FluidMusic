#!/usr/bin/env bash
# Runs every check that has to pass before a push: Rust (fmt, clippy, tests),
# the desktop/web front end (types, tests, build), the Tauri shell and, if the
# Android SDK is installed, the Android app (build, unit tests, lint).
set -euo pipefail
cd "$(dirname "$0")/.."
step() { echo; echo "==> $*"; }

step "Rust: format, lint, tests"
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test -q

step "Desktop and web app"
( cd apps/desktop && { [ -d node_modules ] || npm ci --silent; } && npx vitest run && npm run build )

step "Desktop shell (Tauri)"
( cd apps/desktop/src-tauri && cargo clippy --all-targets -q -- -D warnings && cargo test -q )

if [ -n "${ANDROID_HOME:-}" ] || [ -d "$HOME/Android/Sdk" ]; then
  step "Android app"
  ( cd apps/android && ./gradlew -q :app:assembleDebug :app:testDebugUnitTest :app:lintDebug )
else
  echo; echo "(Android SDK not found: skipping the Android app)"
fi

echo; echo "All checks passed. (The iPhone and iPad app needs a Mac with Xcode; see apps/apple/README.md.)"
