#!/usr/bin/env bash
# Ships a release.
#
#   scripts/release.sh                 the next version from the commits (git-cliff --bumped-version)
#   scripts/release.sh --bump minor    or patch / major, or an exact version: scripts/release.sh 1.2.0
#   scripts/release.sh 1.3.0-beta.1    a beta (a GitHub pre-release, for the beta update channel)
#   scripts/release.sh --dry-run       show every step and change nothing
#
# 1. checks the working tree is clean and you're on main
# 2. git pull --ff-only (stops if main has diverged; never merges or overwrites)
# 3. runs every check (scripts/check.sh)
# 4. sets the version everywhere (scripts/version.sh)
# 5. writes CHANGELOG.md from the commit messages (git-cliff, Conventional Commits)
# 6. commits, makes an SSH-signed tag vX.Y.Z and pushes main and the tag
# 7. GitHub Actions (release.yml) then builds every platform, signs everything, writes SHA256SUMS
#    and the update metadata, publishes the release, the container image and package manifests
# 8. runs scripts/status.sh
# 9. trims local build output (scripts/trim.sh) so the disk doesn't fill up
set -euo pipefail
source "$(dirname "$0")/lib.sh"

target=""; bump=""; dry=0; checks=1
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run|--dry) dry=1 ;;
    --bump) bump="$2"; shift ;;
    --skip-checks) checks=0 ;;
    -h|--help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) die "Unknown option: $1" ;;
    *) target="$1" ;;
  esac
  shift
done
do_() { if (( dry )); then printf '\033[2m(dry run) $ %s\033[0m\n' "$*"; else run "$@"; fi; }

say "Checking the working tree"
[[ "$(git branch --show-current)" == main ]] || die "Releases are made from main. Run: git checkout main"
[[ -z "$(git status --porcelain)" ]] || die "There are uncommitted changes. Commit or stash them first."
have git-cliff || die "Install git-cliff (https://git-cliff.org): cargo install git-cliff, or brew install git-cliff"

say "Updating main"
git fetch --quiet --tags origin main
if ! git merge-base --is-ancestor origin/main HEAD; then
  git pull --ff-only --quiet origin main || die "main has diverged from GitHub. Sort that out first; nothing was changed."
fi

if [[ -z "$target" ]]; then
  if [[ -n "$bump" ]]; then
    target="$(git-cliff --bump "$bump" --bumped-version 2>/dev/null)"
  else
    target="$(git-cliff --bumped-version 2>/dev/null)"
  fi
  target="${target#v}"
fi
[[ "$target" =~ ^(patch|minor|major)$ ]] && target="$(git-cliff --bump "$target" --bumped-version 2>/dev/null)" && target="${target#v}"
[[ "$target" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "Not a version: $target"
git rev-parse -q --verify "refs/tags/v$target" >/dev/null && die "v$target already exists."
say "Releasing $(version) → $target"

[[ -s docs/release-key.fingerprint ]] || warn "No release key yet (docs/release-key.fingerprint). Run scripts/keys.sh first, or the release workflow will stop."

if (( checks )); then
  say "Running every check"
  if (( dry )); then echo "(dry run) would run scripts/check.sh"; else "$ROOT/scripts/check.sh"; fi
fi

say "Setting the version and writing the changelog"
do_ scripts/version.sh "$target"
do_ git-cliff --tag "v$target" -o CHANGELOG.md
do_ git add -A
do_ git commit -q -m "chore(release): v$target"
signing="$(git config --get user.signingkey || true)"
if [[ -n "$signing" ]]; then
  do_ git tag -s "v$target" -m "FluidMusic v$target"
else
  warn "No signing key set (git config user.signingkey); making an unsigned tag."
  do_ git tag -a "v$target" -m "FluidMusic v$target"
fi
do_ git push origin main "v$target"

if (( dry )); then
  ok "Dry run: nothing was changed."
else
  ok "Pushed v$target. GitHub Actions is building and publishing it:"
  echo "  https://github.com/Lin8x/FluidMusic/actions/workflows/release.yml"
fi
"$ROOT/scripts/status.sh" ${dry:+--no-fetch} || true
if (( ! dry )); then "$ROOT/scripts/trim.sh" || true; fi
