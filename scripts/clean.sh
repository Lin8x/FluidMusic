#!/usr/bin/env bash
# Removes build output and the demo folder (your own music is never touched).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cargo clean
( cd apps/desktop/src-tauri && cargo clean )
rm -rf apps/desktop/dist demo
if [ -x apps/android/gradlew ] && android_sdk; then ( cd apps/android && ./gradlew -q clean ); fi
echo "Clean."
