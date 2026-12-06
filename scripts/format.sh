#!/usr/bin/env bash
# Formats the Rust code. --check only checks.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
if [ "${1:-}" = --check ]; then
  cargo fmt --all -- --check
  ( cd apps/desktop/src-tauri && cargo fmt -- --check )
else
  cargo fmt --all
  ( cd apps/desktop/src-tauri && cargo fmt )
fi
