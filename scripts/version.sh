#!/usr/bin/env bash
# Prints the version, or sets it everywhere it's needed:
#   scripts/version.sh            print it (from VERSION)
#   scripts/version.sh 1.2.3      set it (also 1.3.0-beta.1)
# VERSION is the one source; this copies it into the Rust workspace, the
# front end (which the desktop app reads), and the iOS project. Android reads
# VERSION directly.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[ $# = 0 ] && { cat VERSION; exit 0; }
v=$1
[[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "Not a version: $v"; exit 1; }
echo "$v" > VERSION
sed -i.bak "/^\[workspace.package\]/,/^\[/ s/^version = \".*\"/version = \"$v\"/" Cargo.toml && rm Cargo.toml.bak
( cd apps/desktop && npm version --no-git-tag-version --allow-same-version "$v" >/dev/null )
build_no=$(echo "${v%%-*}" | awk -F. '{print $1*1000000 + $2*1000 + $3}')
sed -i.bak -e "s/MARKETING_VERSION: \".*\"/MARKETING_VERSION: \"${v%%-*}\"/" \
  -e "s/CURRENT_PROJECT_VERSION: \".*\"/CURRENT_PROJECT_VERSION: \"$build_no\"/" apps/apple/project.yml && rm apps/apple/project.yml.bak
cargo update -q --workspace 2>/dev/null || true
# The desktop shell has its own lock file that pins the workspace crates' versions.
( cd apps/desktop/src-tauri && cargo metadata -q --format-version 1 >/dev/null 2>&1 ) || true
echo "Version is now $v"
