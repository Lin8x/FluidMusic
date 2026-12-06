#!/usr/bin/env bash
# Builds one target, or all of them:
#   scripts/build.sh server|web|desktop|android|docker|all
# Release packages (installers, .ipa, signed builds) aren't set up yet.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
target=${1:-all}
web() { step "Web app"; npm_deps; ( cd apps/desktop && npm run build ); }
server() { step "Server"; cargo build --release -p fluidmusic-server; echo "  target/release/fluidmusic-server"; }
desktop() { web; step "Desktop app"; ( cd apps/desktop/src-tauri && cargo build --release ); echo "  apps/desktop/src-tauri/target/release/fluidmusic-desktop"; }
android() {
  android_sdk || { echo "Android SDK not found (set ANDROID_HOME)"; return 1; }
  step "Android app"; ( cd apps/android && ./gradlew -q :app:assembleDebug ); echo "  apps/android/app/build/outputs/apk/debug/"
}
docker_image() { step "Docker image"; docker build -f server/Dockerfile -t fluidmusic-server .; }
case "$target" in
  server) server ;;
  web) web ;;
  desktop) desktop ;;
  android) android ;;
  docker) docker_image ;;
  ios|ios-xcode) echo "The iPhone and iPad app is built on a Mac with Xcode: see apps/apple/README.md. Release packaging isn't set up yet."; exit 1 ;;
  all) server; desktop; if android_sdk; then android; else echo "(Android SDK not found: skipping Android)"; fi ;;
  *) echo "Usage: scripts/build.sh server|web|desktop|android|docker|all"; exit 1 ;;
esac
