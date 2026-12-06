#!/usr/bin/env bash
# Builds the iPhone and iPad app on macOS (a Mac, or GitHub's macOS runner).
#
#   scripts/ios.sh build        compile for the simulator (no signing)
#   scripts/ios.sh test         run the unit tests on a simulator
#   scripts/ios.sh ipa          release/FluidMusic-iOS.ipa, unsigned, for AltStore / SideStore
#                               (they sign it with your Apple ID when installing)
#   scripts/ios.sh xcode        release/FluidMusic-iOS-Xcode.zip: the Xcode project with the
#                               Rust vault prebuilt, so it builds with Xcode alone
#   scripts/ios.sh check-xcode  unzips the Xcode zip and builds it with signing disabled
set -euo pipefail
source "$(dirname "$0")/lib.sh"
[ "$(uname)" = Darwin ] || { echo "iOS builds need macOS with Xcode (or the GitHub macOS runner)."; exit 1; }
have xcodebuild || { echo "Install Xcode from the App Store."; exit 1; }
cmd=${1:-build}
APPLE=$ROOT/apps/apple
OUT=$ROOT/release; mkdir -p "$OUT"
VERSION=$(cat "$ROOT/VERSION")
BUILD_NO=$(echo "${VERSION%%-*}" | awk -F. '{print $1*1000000 + $2*1000 + $3}')

prepare() {
  have xcodegen || brew install xcodegen
  rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios >/dev/null
  if [ ! -d "$APPLE/build/FluidVaultFFI.xcframework" ] || [ "${FRESH:-0}" = 1 ]; then
    "$APPLE/scripts/build-rust.sh"
  fi
  [ -f "$APPLE/Signing.xcconfig" ] || cp "$APPLE/Signing.xcconfig.example" "$APPLE/Signing.xcconfig"
  (cd "$APPLE" && xcodegen generate --quiet)
}

sim_dest() {
  local id
  id=$(xcrun simctl list devices available -j | python3 -c '
import json,sys
d=json.load(sys.stdin)["devices"]
for rt,devs in sorted(d.items(), reverse=True):
    if "iOS" not in rt: continue
    for x in devs:
        if x["name"].startswith("iPhone"): print(x["udid"]); sys.exit()')
  echo "id=$id"
}

case "$cmd" in
  build)
    prepare
    xcodebuild -project "$APPLE/FluidMusic.xcodeproj" -scheme FluidMusic -configuration Debug \
      -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$ROOT/build/ios-sim" \
      CODE_SIGNING_ALLOWED=NO build -quiet
    echo "Built for the simulator."
    ;;
  test)
    prepare
    xcodebuild -project "$APPLE/FluidMusic.xcodeproj" -scheme FluidMusic -destination "$(sim_dest)" \
      -derivedDataPath "$ROOT/build/ios-test" CODE_SIGNING_ALLOWED=NO test -quiet
    ;;
  ipa)
    prepare
    xcodebuild -project "$APPLE/FluidMusic.xcodeproj" -scheme FluidMusic -configuration Release \
      -sdk iphoneos -destination generic/platform=iOS -derivedDataPath "$ROOT/build/ios" \
      CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build -quiet
    app=$(find "$ROOT/build/ios/Build/Products" -name '*.app' -path '*iphoneos*' | head -1)
    [ -n "$app" ] || { echo "No .app was built"; exit 1; }
    rm -rf "$ROOT/build/ipa" && mkdir -p "$ROOT/build/ipa/Payload"
    cp -R "$app" "$ROOT/build/ipa/Payload/"
    (cd "$ROOT/build/ipa" && rm -f "$OUT/FluidMusic-iOS.ipa" && zip -qry -9 "$OUT/FluidMusic-iOS.ipa" Payload)
    echo "release/FluidMusic-iOS.ipa ($(du -h "$OUT/FluidMusic-iOS.ipa" | cut -f1))"
    ;;
  xcode)
    prepare
    stage=$ROOT/build/FluidMusic-iOS-Xcode
    rm -rf "$stage" && mkdir -p "$stage"
    rsync -a --exclude DerivedData --exclude '*.xcuserstate' --exclude xcuserdata --exclude Signing.xcconfig \
      --exclude 'build/bindings' "$APPLE/" "$stage/"
    cp "$APPLE/Signing.xcconfig.example" "$stage/Signing.xcconfig"
    cp "$ROOT/docs/BUILD-iOS.md" "$stage/BUILD-iOS.md"
    cp "$ROOT/LICENSE" "$stage/LICENSE"
    (cd "$ROOT/build" && rm -f "$OUT/FluidMusic-iOS-Xcode.zip" && zip -qry -9 "$OUT/FluidMusic-iOS-Xcode.zip" FluidMusic-iOS-Xcode)
    echo "release/FluidMusic-iOS-Xcode.zip ($(du -h "$OUT/FluidMusic-iOS-Xcode.zip" | cut -f1))"
    ;;
  check-xcode)
    tmp=$(mktemp -d)
    unzip -q "$OUT/FluidMusic-iOS-Xcode.zip" -d "$tmp"
    for sdk in iphoneos iphonesimulator; do
      xcodebuild -project "$tmp/FluidMusic-iOS-Xcode/FluidMusic.xcodeproj" -scheme FluidMusic -configuration Debug \
        -sdk "$sdk" -derivedDataPath "$tmp/dd-$sdk" CODE_SIGNING_ALLOWED=NO build -quiet
      echo "The Xcode zip builds for $sdk with signing disabled."
    done
    rm -rf "$tmp"
    ;;
  *) echo "Usage: scripts/ios.sh build|test|ipa|xcode|check-xcode"; exit 1 ;;
esac
