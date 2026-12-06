# FluidMusic

FluidMusic is a local-first, self-hostable music app. Your library lives on
your own disks and your own server; every device works offline first and
syncs when it can. Nothing depends on a third-party cloud account.

Status: early development. Milestones 1 to 8 are in place: the shared core, the server, the desktop and web app, profiles with locks and decoy mode, encrypted sync and backups, the Android phone, tablet and TV app, and discovery and Play on. Everything except the iPhone and iPad app is built and tested; the Apple app is written but has not been compiled yet. Packaging and releases (milestone 9) wait for a go-ahead.
See [docs/PLAN.md](docs/PLAN.md) for the roadmap.

## Repository layout

| Path                 | What it is                                                          |
|----------------------|---------------------------------------------------------------------|
| `ffi/`               | `fluidmusic-ffi`: UniFFI bindings of the vault for Android and Apple |
| `vault/`             | `fluidmusic-vault`: profiles, PIN/password locks, encryption and decoy mode ([README](vault/README.md)) |
| `core/`              | `fluidmusic-core`: shared Rust library (scan, tags, database, decode, profile locks) |
| `server/`            | `fluidmusic-server`: self-hosted library and streaming API ([README](server/README.md)) |
| `apps/desktop`       | Desktop (Tauri) and web app, one TypeScript front end ([README](apps/desktop/README.md)) |
| `apps/android`       | Android phone, tablet and TV app, Kotlin + Compose ([README](apps/android/README.md)) |
| `apps/apple`         | iPhone and iPad app, SwiftUI ([README](apps/apple/README.md); not compiled yet) |
| `mockups/fluidmusic` | The approved interactive design mockup (open `index.html`)          |
| `docs/`              | Plan and design notes                                               |

## Building the core

```bash
cargo test
```

Tests generate their audio fixtures at run time with `ffmpeg` when it is
installed; formats that can't be generated are skipped with a printed reason.
No audio files are committed to this repository.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
