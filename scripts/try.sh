#!/usr/bin/env bash
# Try FluidMusic on your own computer in one command.
#
#   scripts/try.sh             # server + web app on http://127.0.0.1:8920
#   scripts/try.sh --lan       # also reachable from phones/TVs on your network
#   scripts/try.sh --music DIR # use your own music folder instead of the demo
#   scripts/try.sh --desktop   # also open the desktop app (Tauri)
#   scripts/try.sh --demo-only # only make the demo library, then stop
#
# Needs Rust (cargo) and Node.js (npm). ffmpeg is optional: with it the demo
# library has real tones in several formats and transcoding works.
# Everything it creates lives in ./demo (ignored by git); delete it to start over.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
DEMO=$ROOT/demo
BIND=127.0.0.1:8920
MUSIC=""
DESKTOP=0
DEMO_ONLY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --lan) BIND=0.0.0.0:8920 ;;
    --music) MUSIC="$2"; shift ;;
    --desktop) DESKTOP=1 ;;
    --demo-only) DEMO_ONLY=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)"; exit 1 ;;
  esac
  shift
done

need() { command -v "$1" >/dev/null || { echo "Please install $1 first ($2)."; exit 1; }; }
need cargo "https://rustup.rs"
need npm "https://nodejs.org"

[ "$DEMO_ONLY" = 1 ] || { echo "==> Building the web app"
( cd apps/desktop && { [ -d node_modules ] || npm ci --silent; } && npm run build --silent >/dev/null ); }

if [ -z "$MUSIC" ]; then
  MUSIC=$DEMO/music
  if [ ! -d "$MUSIC" ] || [ -z "$(ls -A "$MUSIC" 2>/dev/null)" ]; then
    echo "==> Making a small demo library (made-up artists and songs)"
    mkdir -p "$MUSIC"
    if command -v ffmpeg >/dev/null; then
      make_album() { # artist album year genre codec ext colour1 colour2 titles...
        local ar=$1 al=$2 y=$3 g=$4 c=$5 e=$6 c1=$7 c2=$8; shift 8
        local d="$MUSIC/$ar/$al" n=1
        mkdir -p "$d"
        ffmpeg -loglevel error -y -f lavfi -i "gradients=s=600x600:c0=$c1:c1=$c2:d=1" -frames:v 1 "$d/cover.jpg"
        for t in "$@"; do
          ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=$((180 + n * 70)):duration=$((25 + n * 5))" \
            -metadata title="$t" -metadata artist="$ar" -metadata album_artist="$ar" -metadata album="$al" \
            -metadata date="$y" -metadata genre="$g" -metadata track="$n" -c:a "$c" "$d/$(printf %02d $n) $t.$e"
          n=$((n + 1))
        done
      }
      make_album "Harbor Lights" "Salt & Static" 2026 "Indie pop" flac flac 0x1d3a6b 0xf4b860 "Low Tide Letters" "Static Bloom" "Northern Pier" "Breakwater"
      make_album "Mira Okafor" "Paper Satellites" 2025 "Art pop" alac m4a 0xd98aa6 0x3b2a52 "Paper Satellites" "Orbit for Two" "Kitchen Light"
      make_album "Northbound Static" "Neon Cartography" 2026 "Synthwave" aac m4a 0x2a0f4d 0xe0408a "Neon Cartography" "Grid Lines" "Underpass Choir"
      make_album "Juniper Vale" "Juniper Hours" 2025 "Folk" libmp3lame mp3 0x6b8f3a 0xf0e2b6 "Juniper Hours" "Woodsmoke" "Three Rivers" "The Orchard Gate"
    else
      echo "    (ffmpeg not found: making silent WAV files instead)"
      python3 - "$MUSIC" <<'PY'
import os, struct, sys
root = sys.argv[1]
albums = {("Harbor Lights", "Salt & Static"): ["Low Tide Letters", "Static Bloom"],
          ("Juniper Vale", "Juniper Hours"): ["Juniper Hours", "Woodsmoke"]}
for (artist, album), titles in albums.items():
    d = os.path.join(root, artist, album); os.makedirs(d, exist_ok=True)
    for i, t in enumerate(titles, 1):
        rate, secs = 44100, 20
        data = b"\0" * (rate * 4 * secs)
        hdr = b"RIFF" + struct.pack("<I", 36 + len(data)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 2, rate, rate * 4, 4, 16) + b"data" + struct.pack("<I", len(data))
        open(os.path.join(d, f"{i:02d} {t}.wav"), "wb").write(hdr + data)
PY
    fi
  fi
fi
[ "$DEMO_ONLY" = 1 ] && { echo "Demo library: $MUSIC"; exit 0; }

echo "==> Building and starting the server (first build takes a few minutes)"
cargo build --release -q -p fluidmusic-server
mkdir -p "$DEMO/data"

if [ "$DESKTOP" = 1 ]; then
  echo "==> Building the desktop app"
  ( cd apps/desktop/src-tauri && cargo build -q --release ) && DESKTOP_BIN="$ROOT/apps/desktop/src-tauri/target/release/fluidmusic-desktop"
fi

PORT=${BIND##*:}
cat <<MSG

FluidMusic is starting.

  Open:   http://127.0.0.1:$PORT   (in your browser)
MSG
[ "$BIND" = 0.0.0.0:$PORT ] && echo "  Phones/TVs on your network: http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT   (Android emulator: 10.0.2.2:$PORT)"
cat <<MSG
  Token:  the first time, the server writes it to $DEMO/data/admin-token
          (show it with:  cat "$DEMO/data/admin-token")
  Stop:   Ctrl+C

MSG

if [ "${DESKTOP_BIN:-}" ]; then "$DESKTOP_BIN" & fi
exec "$ROOT/target/release/fluidmusic-server" --data-dir "$DEMO/data" --library "$MUSIC" \
  --web-dir "$ROOT/apps/desktop/dist" --bind "$BIND"
