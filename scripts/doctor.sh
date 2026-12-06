#!/usr/bin/env bash
# Checks the tools FluidMusic needs, their versions and the server's port,
# and says how to fix anything missing. Changes nothing. Exits 1 if
# something required is missing.
source "$(dirname "$0")/lib.sh"
fail=0
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
bad() { printf '  \033[31m✗\033[0m %s\n' "$*"; fail=1; }

echo "Required"
if have cargo; then ok "Rust $(rustc --version | awk '{print $2}')"; else bad "Rust: install from https://rustup.rs"; fi
if have node; then
  v=$(node --version); major=${v#v}; major=${major%%.*}
  if [ "$major" -ge 20 ]; then ok "Node.js $v"; else bad "Node.js $v is too old: install 20 or newer"; fi
else bad "Node.js: install 20 or newer from https://nodejs.org"; fi
[ -d apps/desktop/node_modules ] && ok "Front-end packages installed" || warn "Front-end packages not installed: run scripts/setup.sh"

echo "Optional"
have ffmpeg && ok "ffmpeg (transcoding, demo songs)" || warn "ffmpeg not found: no transcoding, and the demo library is silent WAV files"
have docker && ok "Docker" || warn "Docker not found: needed only for the server image"
if android_sdk; then ok "Android SDK"; else warn "Android SDK not found: needed only for the Android app (set ANDROID_HOME)"; fi
if have java; then ok "Java $(java -version 2>&1 | awk -F'"' '/version/ {print $2}')"; else warn "JDK 17 not found: needed only for the Android app"; fi
if [ "$(uname)" = Darwin ]; then
  have xcodebuild && ok "Xcode" || warn "Xcode not found: needed for the iPhone and iPad app"
  have xcodegen && ok "XcodeGen" || warn "XcodeGen not found: brew install xcodegen"
else
  warn "Not a Mac: the iPhone and iPad app can't be built here"
fi
if have rustup; then
  t=$(rustup target list --installed)
  grep -q wasm32-unknown-unknown <<<"$t" && ok "Rust target wasm32 (rebuilding the web vault)" || warn "rustup target add wasm32-unknown-unknown (only to rebuild the web vault)"
fi

echo "Port"
if (exec 3<>/dev/tcp/127.0.0.1/8920) 2>/dev/null; then warn "Port 8920 is in use (a server may already be running)"; else ok "Port 8920 is free"; fi

echo "Signing"
ok "Nothing to set up: there are no releases or signing keys yet"

echo
[ $fail = 0 ] && echo "Ready." || echo "Fix the items marked ✗, then run this again."
exit $fail
