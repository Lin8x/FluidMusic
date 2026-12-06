#!/usr/bin/env bash
# Read-only overview: local checkout, main on GitHub, the latest release,
# what's waiting to be released, and the mockups. Changes nothing.
#   --no-fetch  work offline     --json  machine-readable output
set -uo pipefail
source "$(dirname "$0")/lib.sh"
REPO=Lin8x/FluidMusic
FETCH=1; JSON=0
for a in "$@"; do case "$a" in --no-fetch) FETCH=0 ;; --json) JSON=1 ;; esac; done
# The release files every release must have (shared with the release scripts once they exist).
EXPECTED_ASSETS_FILE=scripts/release-assets.txt

online=1
if [ $FETCH = 1 ]; then git fetch -q origin main --tags 2>/dev/null || online=0; fi
version_of() { sed -n 's/^version = "\(.*\)"/\1/p' | head -1; }
local_version=$(version_of < server/Cargo.toml)
main_version=$(git show origin/main:server/Cargo.toml 2>/dev/null | version_of)
branch=$(git branch --show-current)
commit=$(git rev-parse --short HEAD)
dirty=$([ -n "$(git status --porcelain)" ] && echo yes || echo no)
ahead=$(git rev-list --count origin/main..HEAD 2>/dev/null || echo "?")
behind=$(git rev-list --count HEAD..origin/main 2>/dev/null || echo "?")
main_commit=$(git log -1 --format='%h %s' origin/main 2>/dev/null)
tag=$(git describe --tags --abbrev=0 2>/dev/null || echo none)

release_json=""
if [ $online = 1 ]; then
  if have gh; then release_json=$(gh release list -R $REPO --limit 20 --json tagName,isPrerelease,isDraft,publishedAt 2>/dev/null)
  else release_json=$(curl -fsS "https://api.github.com/repos/$REPO/releases?per_page=20" 2>/dev/null); fi
fi
latest=$(python3 -c '
import json,sys
try: r=json.loads(sys.argv[1] or "[]")
except Exception: r=None
if r is None: print("unknown"); sys.exit()
stable=[x for x in r if not x.get("isPrerelease",x.get("prerelease")) and not x.get("isDraft",x.get("draft"))]
print((stable[0].get("tagName") or stable[0].get("tag_name")) if stable else "none")' "$release_json")
range=$([ "$tag" = none ] && echo HEAD || echo "$tag..origin/main")
waiting=$(git log --format='%s' $range 2>/dev/null | wc -l | tr -d ' ')
mockups=$("$ROOT/scripts/mockup-status.sh" | tail -1)

if [ $JSON = 1 ]; then
  python3 - "$branch" "$local_version" "$tag" "$commit" "$dirty" "$ahead" "$behind" "$main_version" "$main_commit" "$latest" "$waiting" "$mockups" "$online" <<'PY'
import json,sys
k=["branch","version","latest_tag","commit","uncommitted_changes","ahead","behind","main_version","main_commit","latest_release","commits_since_release","mockups","github_reachable"]
print(json.dumps(dict(zip(k,sys.argv[1:])),indent=2))
PY
  exit 0
fi

echo "Local:   $branch at $commit, version $local_version, latest tag $tag, uncommitted changes: $dirty, $ahead ahead / $behind behind origin/main"
echo "main:    version ${main_version:-?}, $main_commit"
[ $online = 0 ] && echo "GitHub:  couldn't reach GitHub (showing what's known locally)"
echo "Release: latest $latest"
if [ "$latest" != none ] && [ "$latest" != unknown ] && [ -f "$EXPECTED_ASSETS_FILE" ] && have gh; then
  have_assets=$(gh release view "$latest" -R $REPO --json assets -q '.assets[].name' 2>/dev/null)
  missing=$(grep -v '^#' "$EXPECTED_ASSETS_FILE" | grep -vxF -f <(echo "$have_assets") || true)
  [ -z "$missing" ] && echo "         all expected downloads attached" || echo "         missing: $(echo $missing)"
  grep -qx SHA256SUMS.asc <<<"$have_assets" && echo "         checksums and signature attached" || echo "         checksums or signature missing"
fi
echo "Waiting: $waiting commits on main since ${tag/none/the start}"
if [ "$waiting" != 0 ]; then
  git log --format='%s' $range 2>/dev/null | sed -n 's/^\([a-z]*\)\(([^)]*)\)\?!\?:.*/\1/p' | sort | uniq -c | sed 's/^/         /'
fi
if [ $online = 1 ] && have gh; then
  runs=$(gh run list -R $REPO --limit 5 --json name,status,conclusion -q '.[] | "\(.name): \(.status) \(.conclusion)"' 2>/dev/null)
  [ -n "$runs" ] && echo "Workflows:" && sed 's/^/         /' <<<"$runs"
fi
echo "$mockups"
if [ "$latest" = none ]; then echo "Summary: no releases yet; local $local_version, main ${main_version:-?}, $waiting commits since the start"
elif [ "$waiting" = 0 ]; then echo "Summary: up to date: local = main = release $latest"
else echo "Summary: main is $waiting commits ahead of release $latest"; fi
