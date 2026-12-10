#!/usr/bin/env bash
# The in-app "Reach from anywhere" guide has one source, guide/remote-access.md,
# published as docs/remote-access.md so the two never drift apart.
#   scripts/guide.sh          writes docs/remote-access.md
#   scripts/guide.sh --check  fails if docs/remote-access.md is out of date
set -euo pipefail
source "$(dirname "$0")/lib.sh"
src=guide/remote-access.md; out=docs/remote-access.md
render() {
  echo "<!-- Generated from $src by scripts/guide.sh. Edit that file, not this one. -->"
  echo
  # guide/ and docs/ sit at the same depth, so relative links work in both.
  cat "$src"
}
if [[ "${1:-}" == "--check" ]]; then
  diff -u "$out" <(render) >/dev/null || die "$out is out of date: run scripts/guide.sh"
  echo "$out matches $src"
else
  render > "$out"; echo "wrote $out"
fi
