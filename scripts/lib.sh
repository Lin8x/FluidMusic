# Shared helpers for the scripts in this folder. Source it; don't run it.
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"
step() { echo; echo "==> $*"; }
have() { command -v "$1" >/dev/null 2>&1; }
android_sdk() { [ -n "${ANDROID_HOME:-}" ] || [ -n "${ANDROID_SDK_ROOT:-}" ] || [ -d "$HOME/Android/Sdk" ] || [ -d "$HOME/Library/Android/sdk" ]; }
npm_deps() { ( cd apps/desktop && { [ -d node_modules ] || npm ci --silent; } ); }
say() { printf '\033[1m›\033[0m %s\n' "$*"; }
ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*"; }
die() { printf '\033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
run() { printf '\033[2m$ %s\033[0m\n' "$*"; "$@"; }
version() { cat "$ROOT/VERSION"; }
