#!/usr/bin/env bash
# Runs the server (with the demo library, or --music DIR) on :8920 and the
# front end with hot reload on http://localhost:1420. Ctrl+C stops both.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
MUSIC=""
[ "${1:-}" = --music ] && MUSIC=$2
if [ -z "$MUSIC" ]; then "$ROOT/scripts/try.sh" --demo-only >/dev/null; MUSIC=$ROOT/demo/music; fi
mkdir -p demo/data
npm_deps
cargo build -q -p fluidmusic-server
target/debug/fluidmusic-server --data-dir demo/data --library "$MUSIC" --bind 127.0.0.1:8920 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
echo
echo "  Front end: http://localhost:1420 (connect to http://127.0.0.1:8920)"
echo "  Token:     cat demo/data/admin-token"
echo
( cd apps/desktop && npm run dev )
