#!/usr/bin/env bash
# "Connect away from home" has one source: guide/away.json holds the steps that
# the apps and the command line show, and guide/remote-access.md the rest of the
# written guide around them. Together they make docs/remote-access.md.
#   scripts/guide.sh          writes docs/remote-access.md
#   scripts/guide.sh --check  fails if docs/remote-access.md is out of date
set -euo pipefail
source "$(dirname "$0")/lib.sh"
out=docs/remote-access.md
render() { node scripts/guide.mjs; }
if [[ "${1:-}" == "--check" ]]; then
  diff -u "$out" <(render) >/dev/null || die "$out is out of date: run scripts/guide.sh"
  echo "$out matches guide/"
else
  text=$(render); echo "$text" > "$out"; echo "wrote $out"
fi
