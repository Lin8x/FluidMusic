<div align="center">

<img src="docs/images/logo.svg" width="112" height="112" alt="FluidMusic logo">

# FluidMusic

**Your music, on your terms.**

A free music player for the music you own, served from your own computer or server.<br>No account, no ads, no tracking. Your library and your listening stay with you.

**FLAC · ALAC · AAC · MP3 · Ogg · Opus · WAV, with profiles, locks, decoy mode, encrypted sync and backups, and Play on between your devices**

<a href="https://github.com/Lin8x/FluidMusic/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Lin8x/FluidMusic?label=release&color=3bb85f&style=for-the-badge"></a> <a href="LICENSE"><img alt="Free and open source" src="https://img.shields.io/badge/free-open%20source-7b4fe0?style=for-the-badge"></a> <img alt="No account, no tracking" src="https://img.shields.io/badge/no%20account-no%20tracking-ff2d55?style=for-the-badge"><br><a href="https://github.com/Lin8x/FluidMusic/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/Lin8x/FluidMusic/total?label=downloads&style=flat-square"></a> <img alt="Tests: run locally with scripts/test.sh" src="https://img.shields.io/badge/tests-scripts%2Ftest.sh-555?style=flat-square"> <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/github/license/Lin8x/FluidMusic?style=flat-square"></a>

<br>

<a href="#windows"><img src="docs/images/get-windows.svg" height="56" alt="Get it for Windows"></a> <a href="#mac"><img src="docs/images/get-mac.svg" height="56" alt="Get it for macOS"></a> <a href="#linux"><img src="docs/images/get-linux.svg" height="56" alt="Get it for Linux"></a><br><a href="#android"><img src="docs/images/get-android.svg" height="56" alt="Get it for Android"></a> <a href="#iphone-and-ipad"><img src="docs/images/get-iphone.svg" height="56" alt="Use it on iPhone or iPad"></a> <a href="#in-your-browser"><img src="docs/images/get-web.svg" height="56" alt="Open it in your browser"></a> <a href="#docker-and-self-hosting"><img src="docs/images/get-docker.svg" height="56" alt="Run it with Docker"></a><br><a href="https://github.com/Lin8x/FluidMusic/releases"><img src="docs/images/get-releases.svg" height="56" alt="All releases and downloads"></a>

</div>

<br>

> [!WARNING]
> **Early development.** Milestones 1 to 8 of the [plan](docs/PLAN.md) are built and tested, except the iPhone and iPad app, which is written but **has not been compiled yet**. There are no releases yet, so for now every app is built from source. See the [Roadmap](#roadmap).

**Contents:** [Overview](#what-is-fluidmusic) · [Features](#features) · [Installation](#installation) ([Windows](#windows) · [Mac](#mac) · [Linux](#linux) · [Android](#android) · [iPhone and iPad](#iphone-and-ipad) · [Web](#in-your-browser) · [Docker](#docker-and-self-hosting)) · [Updating](#updating-and-uninstalling) · [Verifying downloads](#verifying-downloads) · [Sync](#sync-between-your-devices) · [Backups](#backups) · [Encryption and privacy](#encryption-and-privacy) · [Building from source](#building-from-source) · [Documentation](#documentation) · [Roadmap](#roadmap) · [Contributing](#contributing) · [Security](#security) · [License](#license)

<br>

# What is FluidMusic?

A music app for **the music you already own**.

- **Your files, your server.** Point FluidMusic at your music folders. It runs on your own computer, home server or NAS, and streams to your devices. Nothing is uploaded anywhere else.
- **Every device.** Desktop (Windows, macOS, Linux), the browser, Android phones, tablets and TV, and iPhone and iPad.
- **Everyone gets their own profile.** Each with its own likes, playlists and settings, locked with a PIN or a password if they want, and a decoy mode that shows only what you choose.
- **Private by design.** Sync and backups are end-to-end encrypted: your server stores them but can't read them. No accounts with us, no analytics, no ads.

The design follows the [approved mockup](mockups/fluidmusic) (open its `index.html` to click through it).

<br>

# Features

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

<br>

# Installation

Free. No account. No ads. Pick your device to see the ways to install it.

<p align="center">
  <a href="#windows"><img src="docs/images/get-windows.svg" height="60" alt="Get it for Windows"></a>
  <a href="#mac"><img src="docs/images/get-mac.svg" height="60" alt="Get it for macOS"></a>
  <a href="#linux"><img src="docs/images/get-linux.svg" height="60" alt="Get it for Linux"></a>
  <a href="#android"><img src="docs/images/get-android.svg" height="60" alt="Get it for Android"></a>
  <a href="#iphone-and-ipad"><img src="docs/images/get-iphone.svg" height="60" alt="Use it on iPhone or iPad"></a>
  <a href="#in-your-browser"><img src="docs/images/get-web.svg" height="60" alt="Open it in your browser"></a>
  <a href="#docker-and-self-hosting"><img src="docs/images/get-docker.svg" height="60" alt="Run it with Docker"></a>
</p>

<p align="center">
  <a href="https://github.com/Lin8x/FluidMusic/releases"><img src="docs/images/get-releases.svg" height="60" alt="All releases and downloads"></a>
</p>

<p align="center">
  <a href="#mac"><img src="docs/images/get-homebrew.svg" height="60" alt="Homebrew: coming soon"></a>
  <a href="#windows"><img src="docs/images/get-scoop.svg" height="60" alt="Scoop: coming soon"></a>
  <a href="#windows"><img src="docs/images/store-winget.svg" height="60" alt="Coming soon to winget"></a>
  <a href="#windows"><img src="docs/images/store-chocolatey.svg" height="60" alt="Coming soon to Chocolatey"></a>
  <a href="#linux"><img src="docs/images/store-flathub.svg" height="60" alt="Coming soon to Flathub"></a>
  <a href="#linux"><img src="docs/images/store-snap.svg" height="60" alt="Coming soon to the Snap Store"></a>
  <a href="#linux"><img src="docs/images/store-aur.svg" height="60" alt="Coming soon to the AUR (Arch Linux)"></a>
  <a href="#android"><img src="docs/images/store-fdroid.svg" height="60" alt="Coming soon to F-Droid"></a>
  <a href="#iphone-and-ipad"><img src="docs/images/get-altstore.svg" height="60" alt="AltStore and SideStore: coming soon"></a>
</p>

Every app connects to a FluidMusic server, which holds your music. The quickest way to try everything on one computer:

```bash
git clone https://github.com/Lin8x/FluidMusic.git
cd FluidMusic
scripts/try.sh
```

This builds the server and the web app, makes a small demo library of made-up artists, and opens everything on <http://127.0.0.1:8920>. Set up a profile, then connect with the address shown and the token in `demo/data/admin-token`. Add `--music ~/Music` to use your own music (read only), `--lan` to reach it from phones and TVs, or `--desktop` to open the desktop app too. Everything it makes is in `demo/`; delete that folder to start over.

## Windows

<p align="center">
  <a href="#building-from-source"><img src="docs/images/get-github.svg" height="60" alt="Build it from source (downloads coming soon)"></a>
  <a href="#windows"><img src="docs/images/get-command.svg" height="60" alt="One-command install: coming soon"></a>
</p>

> [!NOTE]
> **No releases yet.** Downloads, package managers and stores come with the first release. Until then, build the desktop app yourself.

- **Build it yourself:** install Rust, Node.js and the [Tauri prerequisites](https://tauri.app/start/prerequisites/), then in `apps/desktop` run `npm ci`, `npm run build` and `npx tauri build`. The desktop app hasn't been tried on Windows yet.
- **Coming with releases:** an `.exe` and `.msi` installer (x64 and ARM64), a portable `.zip`, winget, Scoop and Chocolatey, and a one-line PowerShell install. Releases won't be signed with a paid Windows certificate at first, so **SmartScreen** may say "Windows protected your PC": choose **More info → Run anyway**, after [checking the download](#verifying-downloads).

## Mac

<p align="center">
  <a href="#building-from-source"><img src="docs/images/get-github.svg" height="60" alt="Build it from source (downloads coming soon)"></a>
  <a href="#mac"><img src="docs/images/get-homebrew.svg" height="60" alt="Homebrew: coming soon"></a>
  <a href="#mac"><img src="docs/images/get-command.svg" height="60" alt="One-command install: coming soon"></a>
</p>

> [!NOTE]
> **No releases yet.** Downloads, package managers and stores come with the first release. Until then, build the desktop app yourself.

- **Build it yourself:** same as Windows: Rust, Node.js and Xcode's command line tools, then `npm ci`, `npm run build` and `npx tauri build` in `apps/desktop`. The desktop app hasn't been tried on macOS yet.
- **Coming with releases:** a `.dmg` for Apple silicon (and Intel if feasible), `brew install --cask lin8x/tap/fluidmusic`, and a one-line `install.sh`. Releases won't be notarized by Apple at first, so **Gatekeeper** may say the app "can't be opened": right-click it, choose **Open**, then **Open** again (or **System Settings → Privacy & Security → Open Anyway**), after [checking the download](#verifying-downloads).

## Linux

<p align="center">
  <a href="#building-from-source"><img src="docs/images/get-github.svg" height="60" alt="Build it from source (downloads coming soon)"></a>
  <a href="#linux"><img src="docs/images/get-command.svg" height="60" alt="One-command install: coming soon"></a>
</p>

<p align="center">
  <a href="#linux"><img src="docs/images/store-flathub.svg" height="60" alt="Coming soon to Flathub"></a>
  <a href="#linux"><img src="docs/images/store-snap.svg" height="60" alt="Coming soon to the Snap Store"></a>
  <a href="#linux"><img src="docs/images/store-aur.svg" height="60" alt="Coming soon to the AUR (Arch Linux)"></a>
  <a href="#linux"><img src="docs/images/store-copr.svg" height="60" alt="Coming soon to Fedora COPR"></a>
  <a href="#linux"><img src="docs/images/store-obs.svg" height="60" alt="Coming soon to the openSUSE Build Service"></a>
</p>

> [!NOTE]
> **No releases yet.** Downloads, package managers and stores come with the first release. Until then, run it from source.

- **Try it:** `scripts/try.sh --desktop` builds and opens the desktop app against a demo server.
- **Build it yourself:** install the [Tauri prerequisites](https://tauri.app/start/prerequisites/) (WebKitGTK and friends), then `npm ci`, `npm run build` and `npx tauri build` in `apps/desktop`.
- **Coming with releases:** `.deb`, `.rpm`, AppImage, Snap, Flatpak and a tarball; Flathub, the Snap Store, the AUR, COPR, OBS and Nix; and a one-line `install.sh`.

## Android

<p align="center">
  <a href="#building-from-source"><img src="docs/images/get-github.svg" height="60" alt="Build it from source (APK coming soon)"></a>
  <a href="#android"><img src="docs/images/get-obtainium.svg" height="60" alt="Obtainium: coming soon"></a>
  <a href="#android"><img src="docs/images/store-fdroid.svg" height="60" alt="Coming soon to F-Droid"></a>
</p>

For phones, tablets and Android TV, Android 9 or newer.

> [!NOTE]
> **No releases yet.** Downloads, package managers and stores come with the first release. Until then, install a debug build from your computer.

- **Build it yourself:** with a phone, tablet or TV connected (or an emulator), run `./gradlew installDebug` in `apps/android`. It needs JDK 17, the Android SDK and NDK, and Rust; see [apps/android/README.md](apps/android/README.md).
- **Connect it:** start a server with `scripts/try.sh --lan`, then enter your computer's address in the app (`10.0.2.2:8920` from an emulator).
- **Coming with releases:** `FluidMusic.apk` on GitHub, Obtainium, and F-Droid where feasible.

## iPhone and iPad

<p align="center">
  <a href="#iphone-and-ipad"><img src="docs/images/get-altstore.svg" height="60" alt="AltStore and SideStore: coming soon"></a>
  <a href="apps/apple/README.md"><img src="docs/images/get-xcode.svg" height="60" alt="Build it yourself with Xcode"></a>
</p>

For iOS and iPadOS 17 or newer. A native SwiftUI app, sharing its encryption code with the other apps.

> [!IMPORTANT]
> The iPhone and iPad app **has not been compiled yet** (it needs a Mac with Xcode), so expect build fixes on its first build.

- **Build it yourself with Xcode:** on a Mac, follow [apps/apple/README.md](apps/apple/README.md): install XcodeGen and Rust, build the vault framework, generate the project, choose your Team, plug in your device and press Run.
- **In Safari, no install:** open your server's address (see [In your browser](#in-your-browser)) and tap **Share → Add to Home Screen**. It needs your server to be reachable.
- **Coming with releases:** an unsigned `FluidMusic-iOS.ipa` for AltStore and SideStore (free sideloads expire every 7 days), an AltStore source, and a ready-to-build Xcode zip. TestFlight and the App Store come later. In the EU, AltStore PAL may be an option.

## In your browser

<p align="center">
  <a href="#in-your-browser"><img src="docs/images/get-web.svg" height="60" alt="Open it in your browser"></a>
</p>

Every FluidMusic server also serves the web app. Start one with `scripts/try.sh` (or [Docker](#docker-and-self-hosting)) and open its address, such as <http://127.0.0.1:8920>, in any modern browser. Installing it as an offline app (PWA) is [on the roadmap](#roadmap).

## Docker and self-hosting

<p align="center">
  <a href="#docker-and-self-hosting"><img src="docs/images/get-docker.svg" height="60" alt="Run it with Docker"></a>
</p>

The server holds your library, streams it (transcoding with ffmpeg when needed), and stores your encrypted sync data and backups. With Docker Compose, set `FLUIDMUSIC_MUSIC` to your music folder (or edit [`compose.yaml`](compose.yaml)), then:

```bash
FLUIDMUSIC_MUSIC=~/Music docker compose up -d --build
```

Or with plain Docker:

```bash
docker build -f server/Dockerfile -t fluidmusic-server .
docker run -d --name fluidmusic -p 8920:8920 -v fm-data:/data -v /path/to/music:/music:ro --restart unless-stopped fluidmusic-server
```

Open <http://localhost:8920>. The admin token is in the data volume (`docker exec fluidmusic cat /data/admin-token`). A published image at `ghcr.io/lin8x/fluidmusic`, Portainer, Unraid, TrueNAS and CasaOS templates come with releases. Configuration, HTTPS behind a reverse proxy, Tor and the API: [docs/self-hosting.md](docs/self-hosting.md).

## Updating and uninstalling

- **From source:** `git pull`, then build again. Your data stays in the server's data folder (`demo/data` for `scripts/try.sh`, the `fm-data` volume for Docker).
- **Docker:** `git pull && docker compose up -d --build`. Remove with `docker compose down` (add `-v` to delete the data volume too).
- **Android:** uninstall like any app; make a backup first if you want your likes and playlists.
- **In-app updates** (Settings → About and updates, with signature checks, on every platform) come with the first release.

## Verifying downloads

There are no releases to verify yet. Every release will include `SHA256SUMS` signed with the FluidMusic Releases GPG key (`SHA256SUMS.asc`), a cosign-signed Docker image, and an APK signed with one certificate kept forever. The key fingerprints, `docs/release-key.asc` and step-by-step checks in `docs/verify.md` will be published with the first release.

## Sync between your devices

Likes, playlists and settings sync through your own server, end-to-end encrypted, so the server only stores data it can't read. Link a new device with a code and check that both screens show the same verification code. Changes made offline on two devices merge instead of overwriting each other, and revoking a device replaces the key. Details: [vault/README.md](vault/README.md#sync).

## Backups

Encrypted backups (with a backup password) to your server or a file, on a schedule, keeping as many as you choose. Restoring shows a dry run first and never deletes anything. More destinations (S3, WebDAV, SFTP and others) are [on the roadmap](#roadmap). Details: [docs/backups.md](docs/backups.md).

## Encryption and privacy

- Profiles are encrypted with Argon2id and XChaCha20-Poly1305, tied to the device's secure storage where it has one (OS keychain, Android Keystore, iOS Keychain).
- Sync keys use X25519 combined with post-quantum ML-KEM-768.
- Only audited, widely used libraries (RustCrypto) do the cryptography. FluidMusic's own design has **not** been reviewed by a third party yet.
- No telemetry, no crash reporting. Discovery only sends genre and artist names, through your server, lists every lookup in Settings › Privacy, and does nothing in decoy mode.

More: [docs/encryption.md](docs/encryption.md) and [docs/privacy.md](docs/privacy.md).

## Building from source

```bash
scripts/setup.sh        # installs the front-end dependencies, checks Rust targets
scripts/doctor.sh       # checks your tools and says how to fix anything missing
scripts/dev.sh          # server on :8920 and the front end with hot reload on :1420
scripts/test.sh         # every test (scripts/check.sh also runs lint and builds)
scripts/build.sh server # or: web, desktop, android, docker, all
```

More in [docs/building.md](docs/building.md).

## Documentation

| | |
|---|---|
| 🏠 [Self-hosting](docs/self-hosting.md) | Running the server, Docker, HTTPS, Tor. |
| 🧱 [Building](docs/building.md) | Building every app, and the scripts. |
| 🔐 [Encryption](docs/encryption.md) | Algorithms, keys and file formats. |
| 💾 [Backups](docs/backups.md) | What's backed up, and restoring. |
| 🛡️ [Privacy](docs/privacy.md) | What the apps send, and where. |
| 🔌 [Server API](server/README.md#api) | The HTTP API. |
| 🎨 [Mockups](mockups/README.md) | The approved design, and how mockups work. |
| 🗺️ [Plan](docs/PLAN.md) | The milestones. |

Built with <img alt="Rust" src="https://img.shields.io/badge/Rust-000000?logo=rust&logoColor=white"> <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white"> <img alt="Tauri" src="https://img.shields.io/badge/Tauri-24C8D8?logo=tauri&logoColor=white"> <img alt="Kotlin" src="https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white"> <img alt="Jetpack Compose" src="https://img.shields.io/badge/Jetpack%20Compose-4285F4?logo=jetpackcompose&logoColor=white"> <img alt="Swift" src="https://img.shields.io/badge/Swift-F05138?logo=swift&logoColor=white"> <img alt="Docker" src="https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white">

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

**Apps and the web**
- [ ] The web app as an installable PWA (manifest, offline service worker, "Update ready, reload")
- [ ] The web app working on its own in the browser, without a server
- [ ] Translations (the i18n framework, English only at first)
- [ ] Copy diagnostics, `/healthz` and `/readyz`, Prometheus metrics, OIDC sign-in

**Releases (milestone 9, waiting for a go-ahead)**
- [ ] Installers and app store builds: .exe, .msi, .dmg, .deb, .rpm, AppImage, Snap, Flatpak, APK, .ipa, and the package managers and stores above
- [ ] In-app updates on every platform, with signature checks
- [ ] A published Docker image (`ghcr.io/lin8x/fluidmusic`), signed with cosign
- [ ] `install.sh` and `install.ps1` one-line installers
- [ ] Signed releases (`SHA256SUMS.asc`), the release key, `docs/verify.md` and `scripts/verify.sh`
- [ ] CI (GitHub Actions), Dependabot, the changelog and `scripts/release.sh`
- [ ] Translations

## Contributing

Everyone is welcome, and you don't have to write code to help.

| | |
|---|---|
| 🐛 **Report a bug** | [Open an issue](https://github.com/Lin8x/FluidMusic/issues/new/choose) with what you did and what happened. |
| 💡 **Suggest an idea** | [Open an issue](https://github.com/Lin8x/FluidMusic/issues/new/choose) and tell us what you'd like. |
| 🧑‍💻 **Write code** | Fix a bug or build a feature, then open a pull request. |

Run `scripts/check.sh` before you push, and use made-up names and music in screenshots and tests. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).

## Security

Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md). FluidMusic has no telemetry and no crash reporting.

## License

FluidMusic is free and open source under the [Apache License 2.0](LICENSE). See also [NOTICE](NOTICE).

<div align="center">
<br>
<img src="docs/images/logo.svg" width="40" alt=""><br>
<sub>Made for people who still own their music.</sub>
</div>
