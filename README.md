# FluidMusic

**A local-first, self-hostable music app.** Your music lives on your own disks
and your own server. The desktop, web, Android (phone, tablet, TV) and
iPhone/iPad apps talk to that server and nothing else you didn't choose.
No accounts with us, no analytics, no ads.

> [!WARNING]
> **Early development.** Milestones 1 to 8 of the [plan](docs/PLAN.md) are
> built. The iPhone and iPad app is written but **has not been compiled
> yet**. There are no installers or signed releases yet. See the
> [Roadmap](#roadmap).

## Contents

- [Features](#features)
- [Platforms](#platforms)
- [Getting started](#getting-started)
- [Usage](#usage)
- [Development](#development)
- [Project structure](#project-structure)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## Features

### Your library
- Scans your music folders: FLAC, ALAC and AAC (`.m4a`), MP3, Ogg Vorbis,
  Opus and WAV. Reads and writes tags; finds covers in the files or in
  `cover.jpg` and `folder.jpg`.
- Home, Search, Albums, Artists, Songs, Liked songs, playlists and the queue,
  following the [approved mockup](mockups/fluidmusic) (open its `index.html`).
- Streams the original files with seeking, or transcodes to Opus, MP3 or
  AAC on the server (with `ffmpeg`) for slow connections, and automatically
  for formats a device can't play.

### Profiles, locks and decoy mode
- Everyone who listens gets their own profile with their own likes,
  playlists and settings. First-run setup asks for a name, a colour and an
  optional photo.
- Lock a profile with a PIN (1 to 12 digits) or a password (8 to 64
  characters). After five wrong tries, each further try makes you wait:
  30 seconds, doubling up to an hour.
- **Decoy mode**: a second PIN or password opens FluidMusic showing only
  the music you chose. Nothing on screen, in the stored files or in how long
  unlocking takes reveals that decoy mode exists. You can preview it and
  choose what it shows.
- Profile data is encrypted (Argon2id and XChaCha20-Poly1305) and, where
  the device has secure storage (OS keychain, Android Keystore, iOS
  Keychain), tied to that device. Details: [vault/README.md](vault/README.md).

### Sync, backups and your servers
- Sync likes, playlists and settings between devices, end-to-end encrypted
  (X25519 and ML-KEM-768): your server stores them but can't read them.
  Link a device with a code, and check that both screens show the same
  verification code. Revoking a device replaces the key.
- Changes made on two devices while offline combine instead of
  overwriting each other.
- Encrypted backups (with a backup password) to your server or a file, on a
  schedule, keeping as many as you choose. Restoring shows a dry run first
  and never deletes anything.
- Mirror your server to other FluidMusic servers; the apps switch to a
  mirror while the main one is away. Servers can be reached over Tor
  (`.onion`) with your own Tor setup.

### Discovery and Play on
- **Made for you** mixes from your library and what you play, and **New to
  you**: free and Creative Commons songs from Openverse, through your
  server. Only genre and artist names are sent; every lookup is listed under
  Settings › Privacy; nothing is looked up in decoy mode. Discovery shuffle
  mixes a few of them into your queue; "Mix from this song" builds a mix
  around any song.
- **Play on**: choose where music plays: this device's speakers,
  headphones or Bluetooth, AirPlay or Cast where the system offers them, or
  another FluidMusic device on your server, which you then control from
  here.

### Looks
- The mockup's six themes, light, dark or matching the system, and custom
  colours (with hue, saturation and lightness controls and a contrast
  warning). Android TV stays dark, like Android TV itself.
- Desktop: command palette (Ctrl/⌘ K) and keyboard shortcuts. Layouts for
  tablets, narrow windows and short windows. Android TV: remote-friendly
  focus and an on-screen QWERTY keyboard.
## Platforms

| App | Source | Status |
|---|---|---|
| Server (Rust, Docker image) | [`server/`](server/README.md) | Built and tested |
| Web app | served by the server | Built and tested |
| Desktop (Tauri 2): Linux, macOS, Windows | [`apps/desktop`](apps/desktop/README.md) | Built and tested on Linux; macOS and Windows not tried |
| Android phone, tablet and TV (Kotlin, Compose) | [`apps/android`](apps/android/README.md) | Built and tested on emulators |
| iPhone and iPad (SwiftUI) | [`apps/apple`](apps/apple/README.md) | **Not compiled yet** (needs a Mac with Xcode) |

## Getting started

### Prerequisites

| Tool | Needed for |
|---|---|
| [Rust](https://rustup.rs) (stable, 2024 edition) | Server and shared core |
| [Node.js](https://nodejs.org) 20 or newer | Web and desktop app |
| `ffmpeg` (optional) | Transcoding, and demo songs in several formats |
| Android SDK and JDK 17+ (optional) | Android app |
| Xcode and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (optional) | iPhone and iPad app |

### Quick start

```bash
git clone https://github.com/Lin8x/FluidMusic.git
cd FluidMusic
scripts/try.sh
```

The script builds the server and the web app, creates a small demo library
of made-up artists in `demo/music`, and starts everything on
<http://127.0.0.1:8920>.

1. Open <http://127.0.0.1:8920> in your browser.
2. Set up your profile (name, colour, optional photo and lock).
3. Connect with the address shown and the token in `demo/data/admin-token`.

Everything the script creates is in `demo/` (ignored by git). Delete that
folder to start over.

## Usage

### `scripts/try.sh` options

| Option | Effect |
|---|---|
| `--music <dir>` | Use your own music folder (read only; nothing is moved or changed) |
| `--lan` | Listen on your network so phones and TVs can connect |
| `--desktop` | Also build and open the desktop app (Tauri) |

### Android

```bash
scripts/try.sh --lan
cd apps/android && ./gradlew installDebug
```

With a phone, tablet or TV (or an emulator) connected. In the app, use your
computer's address, or `10.0.2.2:8920` from an emulator. See
[apps/android/README.md](apps/android/README.md).

### Running the server yourself

```bash
cargo run --release -p fluidmusic-server -- --library /path/to/music
```

Configuration (TOML file or environment variables), Docker, Tor and the full
HTTP API are documented in [server/README.md](server/README.md).

## Development

Run every check that must pass before a change is pushed:

```bash
scripts/check.sh
```

| Step | Command |
|---|---|
| Format | `cargo fmt --all --check` |
| Lint | `cargo clippy --all-targets -- -D warnings` |
| Rust tests | `cargo test` |
| Front-end tests and build | `npm test` and `npm run build` in `apps/desktop` |
| Desktop shell | `cargo clippy` and `cargo test` in `apps/desktop/src-tauri` |
| Android (if the SDK is installed) | `./gradlew assembleDebug testDebugUnitTest lintDebug` |

Tests generate their own audio at run time; no audio files are committed.

## Project structure

```
core/                fluidmusic-core: scanning, tags, library database, decoding
vault/               fluidmusic-vault: profiles, locks, decoy mode, sync and backup crypto
ffi/                 fluidmusic-ffi: the vault for Kotlin and Swift (UniFFI)
server/              fluidmusic-server: library, streaming, sync, backups, discovery, Play on
apps/desktop/        desktop (Tauri) and web app: one TypeScript front end
apps/android/        Android phone, tablet and TV app
apps/apple/          iPhone and iPad app
mockups/fluidmusic/  the approved design mockup (open index.html)
scripts/             try.sh and check.sh
docs/                the plan
```

Crypto design details: [vault/README.md](vault/README.md).

## Roadmap

Built: milestones 1 to 8 (core, server, desktop and web, profiles and locks,
sync and backups, Android, Apple, discovery and Play on). Still to do, from
the approved mockup and the plan:

**Not compiled or not tried**
- [ ] Compile and run the iPhone and iPad app (no Mac here; expect compiler fixes)
- [ ] Build and test the desktop app on macOS and Windows

**Listening**
- [ ] Radio (internet stations, Radio Browser) and podcasts (RSS)
- [ ] Downloads for offline listening on phones, tablets and laptops
- [ ] Lyrics (LRCLIB), metadata lookups and tag editing in the apps (MusicBrainz, AcoustID, Cover Art Archive, Discogs)
- [ ] Rewind (your year in music) and full play history
- [ ] Gapless playback, crossfade, loudness normalisation, playback speed (some are settings that don't do anything yet)
- [ ] The mockup's now-playing visualisers (Waves, Bars, Pulse, Orbit); today it's a simple animation
- [ ] Importing playlists and likes from Spotify, Apple Music, YouTube Music, Tidal and Deezer
- [ ] More sources: Jamendo, Bandcamp, Internet Archive, Free Music Archive, Navidrome/Subsonic, ListenBrainz
- [ ] Music videos

**Profiles and privacy**
- [ ] Face ID, Touch ID and fingerprint unlock
- [ ] Sample profile pictures on Android TV
- [ ] Built-in VPN and proxy settings (WireGuard, OpenVPN, Mullvad, Proton, Tailscale)
- [ ] Private session, "Export everything" and "Delete history everywhere"

**Sync, backups and servers**
- [ ] Music files in backups (today: likes, playlists and settings)
- [ ] More backup destinations: S3, MinIO, Backblaze B2, Cloudflare R2, Wasabi, WebDAV/Nextcloud, SFTP, USB drives, folders picked in the app
- [ ] Custom (cron) backup schedules; daily, weekly and monthly retention
- [ ] Decoy mode syncing between devices (set it up per device for now)
- [ ] Managing music folders and watched folders from the apps (server config for now)
- [ ] Finding servers on your network automatically
- [ ] Mirroring music files between servers (today: sync data and backups)

**Play on and discovery**
- [ ] Instant control between FluidMusic devices (today it updates every few seconds), and sending songs that aren't in your library
- [ ] Pairing Bluetooth devices from inside the app
- [ ] CarPlay, Android Auto, widgets and lock-screen extras
- [ ] Discovery sources beyond Openverse, discovery levels ("Balanced" and so on), store previews

**Releases (milestone 9, waiting for a go-ahead)**
- [ ] Installers and app store builds
- [ ] Signed releases and automatic updates with signature checks
- [ ] CI
- [ ] Translations

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). In short: run `scripts/check.sh`
before pushing, keep tests passing, and use only made-up sample data.

## Security

Please don't report security problems in public issues. See
[SECURITY.md](SECURITY.md).

## License

Licensed under the [Apache License 2.0](LICENSE). See also [NOTICE](NOTICE).
