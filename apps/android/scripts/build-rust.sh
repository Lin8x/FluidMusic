#!/usr/bin/env bash
# Builds the Rust vault (fluidmusic-ffi) for Android and generates the
# Kotlin bindings. Needs the Android NDK and the Rust Android targets:
#   rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
set -euo pipefail
cd "$(dirname "$0")/../../.."   # repository root
APP=apps/android/app/src/main
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
NDK="${ANDROID_NDK_HOME:-$(ls -d "$SDK"/ndk/* | sort -V | tail -1)}"
HOST="$(uname -s | tr '[:upper:]' '[:lower:]')-x86_64"
TOOLS="$NDK/toolchains/llvm/prebuilt/$HOST/bin"
API=28

build() { # rust-target abi clang-prefix
  local target=$1 abi=$2 clang="$TOOLS/$3$API-clang"
  local var
  var="CARGO_TARGET_$(echo "$target" | tr '[:lower:]-' '[:upper:]_')_LINKER"
  env "$var=$clang" "CC_${target//-/_}=$clang" "AR_${target//-/_}=$TOOLS/llvm-ar" \
    cargo build -p fluidmusic-ffi --lib --release --target "$target"
  mkdir -p "$APP/jniLibs/$abi"
  "$TOOLS/llvm-strip" -o "$APP/jniLibs/$abi/libfluidmusic_ffi.so" "target/$target/release/libfluidmusic_ffi.so"
}

build aarch64-linux-android arm64-v8a aarch64-linux-android
build armv7-linux-androideabi armeabi-v7a armv7a-linux-androideabi
build x86_64-linux-android x86_64 x86_64-linux-android

# Bindings come from a host build, which keeps the metadata UniFFI reads.
cargo build -p fluidmusic-ffi --lib
cargo run -q -p fluidmusic-ffi --bin uniffi-bindgen -- generate --config ffi/uniffi.toml \
  --library target/debug/libfluidmusic_ffi.so --language kotlin --out-dir "$APP/java" --no-format
echo "Rust libraries and Kotlin bindings are in $APP"
