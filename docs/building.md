# Building FluidMusic

## The scripts

| Script | What it does |
|---|---|
| `scripts/setup.sh` | Installs the front-end dependencies and the Rust targets the apps need |
| `scripts/doctor.sh` | Checks tools, versions and the port, and says how to fix anything missing |
| `scripts/try.sh` | Builds and runs the server and web app with a demo library |
| `scripts/dev.sh` | Server on :8920 plus the front end with hot reload on :1420 |
| `scripts/format.sh` | Formats the Rust code (`--check` to only check) |
| `scripts/lint.sh` | Clippy, TypeScript and Android lint |
| `scripts/test.sh` | Every test: Rust, front end, desktop shell, Android unit tests |
| `scripts/check.sh` | Format, lint, tests and builds: what must pass before a push |
| `scripts/build.sh [target]` | `server`, `web`, `desktop`, `android`, `docker` or `all` |
| `scripts/icons.sh` | Exports the app icon for every platform from `design/icons` (see its README) |
| `scripts/mockup-status.sh` | Which design mockups are current or stale |
| `scripts/status.sh` | Local, `main` on GitHub and the latest release, side by side |
| `scripts/clean.sh` | Removes build output and the demo folder |
| `scripts/trim.sh` | Keeps build output under 20 GB (run by `check.sh` and `release.sh`) |

## Requirements

| Tool | For |
|---|---|
| Rust (stable, 2024 edition) | Everything |
| Node.js 20+ | Web and desktop app |
| ffmpeg (optional) | Transcoding and demo songs |
| [Tauri prerequisites](https://tauri.app/start/prerequisites/) | Desktop app |
| JDK 17, Android SDK (compile SDK 37.2) and NDK | Android |
| macOS, Xcode 15.4+, XcodeGen | iPhone and iPad |
| Docker (optional) | The server image |

## Each app

- **Server:** `cargo build --release -p fluidmusic-server`. See
  [self-hosting.md](self-hosting.md).
- **Web app:** `cd apps/desktop && npm ci && npm run build` (output in
  `dist/`, served by the server with `--web-dir`). The vault is prebuilt to
  WebAssembly in `src/vault-wasm/`; `npm run build:vault` rebuilds it (needs
  the `wasm32-unknown-unknown` target and `wasm-bindgen-cli` 0.2.130).
- **Desktop app:** build the web app, then `npx tauri build` in
  `apps/desktop` (or `npm run tauri dev`). See
  [apps/desktop/README.md](../apps/desktop/README.md).
- **Android:** `./gradlew :app:assembleDebug` in `apps/android`; it also
  builds the Rust library. See [apps/android/README.md](../apps/android/README.md).
- **iPhone and iPad:** on a Mac, follow
  [apps/apple/README.md](../apps/apple/README.md). This app **has not been
  compiled yet**.

## Tests

Tests make their own audio files at run time with ffmpeg (or skip a format
with a clear message when it can't be made); no audio is committed. Run all
of them with `scripts/test.sh`, or everything that must pass before a push
with `scripts/check.sh`.
