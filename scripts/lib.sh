# Shared helpers for the scripts in this folder. Source it; don't run it.
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"
step() { echo; echo "==> $*"; }
have() { command -v "$1" >/dev/null 2>&1; }
android_sdk() { [ -n "${ANDROID_HOME:-}" ] || [ -n "${ANDROID_SDK_ROOT:-}" ] || [ -d "$HOME/Android/Sdk" ] || [ -d "$HOME/Library/Android/sdk" ]; }
npm_deps() { ( cd apps/desktop && { [ -d node_modules ] || npm ci --silent; } ); }
