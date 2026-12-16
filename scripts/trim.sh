#!/usr/bin/env bash
# Keeps local build output from filling the disk. Safe to run any time; release.sh and check.sh
# run it at the end.
#
#   scripts/trim.sh            drop incremental caches; if the Rust build folders are still over
#                              the limit, clean them completely (the next build recompiles)
#   scripts/trim.sh --max 30   limit in GB (default 20, or FLUID_TARGET_MAX_GB)
#
# Only touches target/ and apps/desktop/src-tauri/target. Releases are built in CI, so nothing
# here is needed to ship.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

max="${FLUID_TARGET_MAX_GB:-20}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --max) max="$2"; shift ;;
    -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "Unknown option: $1" ;;
  esac
  shift
done
[[ "$max" =~ ^[0-9]+$ ]] || die "Not a number of GB: $max"

dirs=()
for d in target apps/desktop/src-tauri/target; do [[ -d "$d" ]] && dirs+=("$d"); done
(( ${#dirs[@]} )) || { ok "No build output to trim."; exit 0; }

gb() { du -sk "$@" 2>/dev/null | awk '{s+=$1} END {printf "%d", s/1048576}'; }

before="$(gb "${dirs[@]}")"
# Incremental caches are the fastest-growing part and only speed up rebuilds of edited crates.
find "${dirs[@]}" -maxdepth 3 -type d -name incremental -prune -exec rm -rf {} + 2>/dev/null || true
after="$(gb "${dirs[@]}")"

if (( after > max )); then
  say "Build output is ${after} GB (limit ${max} GB); cleaning it"
  for d in "${dirs[@]}"; do rm -rf "$d"; done
  after=0
fi
ok "Build output: ${before} GB → ${after} GB"
