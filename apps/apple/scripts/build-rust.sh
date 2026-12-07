#!/usr/bin/env bash
# Builds the Rust vault (fluidmusic-ffi) as an XCFramework for iOS and iPadOS
# (device and simulator) and generates the Swift bindings. Run on a Mac with
# Xcode and these Rust targets:
#   rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
set -euo pipefail
cd "$(dirname "$0")/../../.."   # repository root
OUT=apps/apple/build
PKG=apps/apple/FluidVault
mkdir -p "$OUT"

# Build C dependencies (SQLite, the TLS library) and link for the app's
# deployment target, or the linker misses symbols such as ___chkstk_darwin.
export IPHONEOS_DEPLOYMENT_TARGET=17.0
for t in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
  cargo build -p fluidmusic-ffi --lib --release --target "$t"
done

# One simulator library for both Apple silicon and Intel Macs.
mkdir -p target/ios-sim-universal/release
lipo -create \
  target/aarch64-apple-ios-sim/release/libfluidmusic_ffi.a \
  target/x86_64-apple-ios/release/libfluidmusic_ffi.a \
  -output target/ios-sim-universal/release/libfluidmusic_ffi.a

# Swift bindings + C header (from a host build, which keeps UniFFI's metadata).
cargo build -p fluidmusic-ffi --lib
HOSTLIB=$(ls target/debug/libfluidmusic_ffi.dylib target/debug/libfluidmusic_ffi.so 2>/dev/null | head -1 || true)
rm -rf "$OUT/bindings" && mkdir -p "$OUT/bindings/include"
cargo run -q -p fluidmusic-ffi --bin uniffi-bindgen -- generate \
  --library "$HOSTLIB" --language swift --out-dir "$OUT/bindings"
cp "$OUT/bindings/FluidVault.swift" "$PKG/Sources/FluidVault/FluidVault.swift"
cp "$OUT/bindings/FluidVaultFFI.h" "$OUT/bindings/include/"
cp "$OUT/bindings/FluidVaultFFI.modulemap" "$OUT/bindings/include/module.modulemap"

rm -rf "$OUT/FluidVaultFFI.xcframework"
xcodebuild -create-xcframework \
  -library target/aarch64-apple-ios/release/libfluidmusic_ffi.a -headers "$OUT/bindings/include" \
  -library target/ios-sim-universal/release/libfluidmusic_ffi.a -headers "$OUT/bindings/include" \
  -output "$OUT/FluidVaultFFI.xcframework"
echo "Built $OUT/FluidVaultFFI.xcframework and $PKG/Sources/FluidVault/FluidVault.swift"
