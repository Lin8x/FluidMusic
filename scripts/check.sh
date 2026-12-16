#!/usr/bin/env bash
# Every check that has to pass before a push: formatting, lint, every test,
# and the builds (web app, and the Android app when its SDK is installed).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
step "Format";  scripts/format.sh --check
scripts/lint.sh
scripts/test.sh
scripts/build.sh web
if android_sdk; then scripts/build.sh android; fi
scripts/mockup-status.sh >/dev/null || echo "(warning: a mockup is stale; run scripts/mockup-status.sh)"
scripts/trim.sh || true
echo; echo "All checks passed. (The iPhone and iPad app needs a Mac with Xcode; see apps/apple/README.md.)"
