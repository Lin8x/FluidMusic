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

<p align="center">
  <img src="docs/images/card-1.webp" width="32%" alt="The music you own, played properly. Covers, lyrics and playlists from your own files.">
  <img src="docs/images/card-2.webp" width="32%" alt="Mixes made from your shelf. Point it at your folders and it puts the rest together.">
  <img src="docs/images/card-3.webp" width="32%" alt="Whole albums, in order. The way they were on the disc.">
  <br><sub>The web app at two sizes. The artists and songs are made up.</sub>
</p>

> [!WARNING]
> **Early development.** Every milestone of the [plan](docs/PLAN.md) is built. Expect rough edges, and please [report them](https://github.com/Lin8x/FluidMusic/issues/new/choose). See the [Roadmap](#roadmap).

**Contents:** [Overview](#what-is-fluidmusic) · [Features](#features) · [Installation](#installation) ([Windows](#windows) · [Mac](#mac) · [Linux](#linux) · [Android](#android) · [iPhone and iPad](#iphone-and-ipad) · [Web](#in-your-browser) · [Docker](#docker-and-self-hosting)) · [Updating](#updating-and-uninstalling) · [Verifying downloads](#verifying-downloads) · [Sync](#sync-between-your-devices) · [Backups](#backups) · [Encryption and privacy](#encryption-and-privacy) · [Why I made this](#why-i-made-this) · [Building from source](#building-from-source) · [Documentation](#documentation) · [Roadmap](#roadmap) · [Contributing](#contributing) · [Security](#security) · [License](#license)

<br>

# What is FluidMusic?


You used to buy an album and that was the end of it. It was yours, and you could play it on anything. Now most of us rent music by the month, and when a song's license runs out it goes grey in the playlist. The albums you did buy are still on a drive somewhere, but playing them on your phone feels like going back fifteen years.

FluidMusic is a music app for **the music you already own**, made to feel as good as the ones you rent from. You point it at your folders and get your covers, mixes, lyrics and playlists on all your devices.

<p align="center">
  <img src="docs/images/screenshot-home.png" width="860" alt="FluidMusic in a wide window with albums and mixes, and at phone size with an album playing">
  <br><sub>The same library on a computer and at phone size.</sub>
</p>

<br>

# Features


<p align="center">
  <img src="docs/images/how-it-works.svg" width="600" alt="Song files slide from a folder into a player. The cover shows up, the bars start to dance and the words of the song appear.">
</p>

<table>
<tr>
<td width="50%" valign="top"><h3>🎵 Play your own songs</h3>MP3, FLAC and most other kinds.</td>
<td width="50%" valign="top"><h3>🎤 Sing along</h3>The words follow the song.</td>
</tr>
<tr>
<td width="50%" valign="top"><h3>✨ Get fresh mixes</h3>Made from the music you already have.</td>
<td width="50%" valign="top"><h3>👪 Share it at home</h3>Everyone gets their own likes and playlists.</td>
</tr>
<tr>
<td width="50%" valign="top"><h3>🔊 Play in another room</h3>Pick a device and control it from your hand.</td>
<td width="50%" valign="top"><h3>🔒 Keep it private</h3>Lock your profile with a PIN.</td>
</tr>
<tr>
<td width="50%" valign="top"><h3>🔄 Pick up anywhere</h3>Likes and playlists follow you.</td>
<td width="50%" valign="top"><h3>💾 Never lose a playlist</h3>Backups run on their own.</td>
</tr>
</table>

<details>
<summary><b>See every feature</b></summary>
<br>

- **Your files, your server.** Point FluidMusic at your music folders. It runs on your own computer, home server or NAS, and streams to your devices. Nothing is uploaded anywhere else.
- **Every device.** Desktop (Windows, macOS, Linux), the browser, Android phones, tablets and TV, and iPhone and iPad.
- **Everyone gets their own profile.** Each with its own likes, playlists and settings, locked with a PIN or a password if they want, and a decoy mode that shows only what you choose.
- **Private by design.** Sync and backups are end-to-end encrypted: your server stores them but can't read them. No accounts with us, no analytics, no ads.

### Your library
- Scans your music folders: FLAC, ALAC and AAC (`.m4a`), MP3, Ogg Vorbis,
  Opus and WAV. Reads and writes tags; finds covers in the files or in
  `cover.jpg` and `folder.jpg`.
- **Add songs** copies song files into your music folder, filed as
  Artist › Album › 01 Title.
- A **library file** kept with your music (or in a folder you choose, like a
  synced one) remembers every song: its id for your likes and playlists, your
  tag edits, its cover and when you added it. Reinstall the app or lose a
  file and it's picked up again. Details: [docs/library-file.md](docs/library-file.md).
- Home, Search, Albums, Artists, Songs, Liked songs, playlists and the queue,
  following the [approved mockup](mockups/fluidmusic) (open its `index.html`).
- Streams the original files with seeking, or transcodes to Opus, MP3 or
  AAC on the server (with `ffmpeg`) for slow connections, and automatically
  for formats a device can't play.
- **Lyrics** that follow the song. **Find lyrics** shows what LRCLIB, your
  lyrics plugins and the song's page (a YouTube description, captions, or
  the creator's comments) have, to pick from. Lyrics with no times are timed
  to the song for you, from YouTube's captions or Whisper's word times.
  **Listen to the song** has Whisper (when it's installed where your library
  runs) write down the words it hears, with their times; or type or paste
  them yourself and tap along to time each line, or tap **Time
  automatically**. They're saved into the song's file, and lyrics found while
  playing are remembered so they aren't looked up again.

### Profiles, locks and decoy mode
- Everyone who listens gets their own profile with their own likes,
  playlists and settings. The first start asks nothing: press **Start
  listening** and you're in, and give your profile a name, colour, photo or
  PIN later in Settings.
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
- Six app icons to choose from in Settings, Appearance
- Desktop: command palette (Ctrl/⌘ K) and keyboard shortcuts. Layouts for
  tablets, narrow windows and short windows. Android TV: remote-friendly
  focus and an on-screen QWERTY keyboard.

</details>

<br>

# Installation

Free. No account. No ads. Pick your device to see the ways to install it. Every app connects to a FluidMusic server, which holds your music: run one with [Docker](#docker-and-self-hosting) or try everything on one computer with `scripts/try.sh` ([Building from source](#building-from-source)).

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
  <a href="#mac"><img src="docs/images/get-homebrew.svg" height="60" alt="Install with Homebrew"></a>
  <a href="#windows"><img src="docs/images/get-scoop.svg" height="60" alt="Install with Scoop"></a>
  <a href="#windows"><img src="docs/images/store-winget.svg" height="60" alt="Coming soon to winget"></a>
  <a href="#windows"><img src="docs/images/store-chocolatey.svg" height="60" alt="Coming soon to Chocolatey"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-flathub.svg" height="60" alt="Coming soon to Flathub"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-snap.svg" height="60" alt="Coming soon to the Snap Store"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-aur.svg" height="60" alt="Coming soon to the AUR (Arch Linux)"></a>
  <a href="#android"><img src="docs/images/store-fdroid.svg" height="60" alt="Coming soon to F-Droid"></a>
  <a href="#iphone-and-ipad"><img src="docs/images/get-altstore.svg" height="60" alt="Add to AltStore or SideStore"></a>
</p>

## Windows

For Windows 10 or 11. Pick one:

<p align="center">
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-x64-setup.exe"><img src="docs/images/get-github.svg" height="60" alt="Download the .exe from GitHub"></a>
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-x64.msi"><img src="docs/images/get-msi.svg" height="60" alt="Download the .msi installer"></a>
  <a href="#windows-command"><img src="docs/images/get-command.svg" height="60" alt="Install with one command"></a>
  <a href="#windows-scoop"><img src="docs/images/get-scoop.svg" height="60" alt="Install with Scoop"></a>
</p>

- **Installer:** [`FluidMusic-Windows-x64-setup.exe`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-x64-setup.exe) (or [`arm64`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-arm64-setup.exe)), or the MSI [`FluidMusic-Windows-x64.msi`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-x64.msi).
- **Portable:** [`FluidMusic-Windows-x64-portable.zip`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-x64-portable.zip) (or [`arm64`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Windows-arm64-portable.zip)). Unzip anywhere and open **FluidMusic.exe**; it updates its own files.
- <a id="windows-command"></a>**With one command** (PowerShell, no administrator; checks the signature first; run again to update):

  ```powershell
  irm https://raw.githubusercontent.com/Lin8x/FluidMusic/main/install.ps1 | iex
  ```

  To remove it: `& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Lin8x/FluidMusic/main/install.ps1))) -Uninstall`
- <a id="windows-scoop"></a>**Scoop:** `scoop install https://raw.githubusercontent.com/Lin8x/FluidMusic/main/packaging/scoop-fluidmusic.json`. Update with `scoop update fluidmusic`, remove with `scoop uninstall fluidmusic`.
- **winget and Chocolatey:** coming soon (`winget install Lin8x.FluidMusic`, `choco install fluidmusic`).
- **SmartScreen:** FluidMusic isn't signed with a paid Windows certificate yet, so Windows may say "Windows protected your PC". [Check the download](#verifying-downloads), then choose **More info › Run anyway**.

## Mac

For macOS 11 or newer, Apple silicon and Intel. Pick one:

<p align="center">
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-macOS.dmg"><img src="docs/images/get-github.svg" height="60" alt="Download the .dmg from GitHub"></a>
  <a href="#homebrew"><img src="docs/images/get-homebrew.svg" height="60" alt="Install with Homebrew"></a>
  <a href="#mac-command"><img src="docs/images/get-command.svg" height="60" alt="Install with one command"></a>
</p>

- **From GitHub:** download [`FluidMusic-macOS.dmg`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-macOS.dmg), open it and drag **FluidMusic** to **Applications**.
- <a id="homebrew"></a>**Homebrew:** `brew install --cask lin8x/tap/fluidmusic`. Update with `brew upgrade --cask fluidmusic`, remove with `brew uninstall --cask fluidmusic`.
- <a id="mac-command"></a>**With one command** (checks the signature first; run again to update):

  ```bash
  curl -fsSL https://raw.githubusercontent.com/Lin8x/FluidMusic/main/install.sh | bash
  ```

  To remove it, add `-s -- --uninstall` after `bash`.
- **Gatekeeper:** FluidMusic isn't notarized by Apple yet, so macOS may say it "can't be opened". [Check the download](#verifying-downloads), then right-click the app, choose **Open**, and **Open** again (or System Settings › Privacy & Security › Open Anyway). Homebrew and the one-line install handle this for you.

## Linux

For 64-bit PCs (x86_64) and ARM64. Pick one:

<p align="center">
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.deb"><img src="docs/images/get-deb.svg" height="60" alt="Download the .deb for Debian or Ubuntu"></a>
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.rpm"><img src="docs/images/get-rpm.svg" height="60" alt="Download the .rpm for Fedora or openSUSE"></a>
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.AppImage"><img src="docs/images/get-appimage.svg" height="60" alt="Download the AppImage for any Linux"></a>
  <a href="#linux-command"><img src="docs/images/get-command.svg" height="60" alt="Install with one command"></a>
</p>

<p align="center">
  <a href="#linux-app-stores"><img src="docs/images/store-flathub.svg" height="60" alt="Coming soon to Flathub"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-snap.svg" height="60" alt="Coming soon to the Snap Store"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-aur.svg" height="60" alt="Coming soon to the AUR (Arch Linux)"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-copr.svg" height="60" alt="Coming soon to Fedora COPR"></a>
  <a href="#linux-app-stores"><img src="docs/images/store-obs.svg" height="60" alt="Coming soon to the openSUSE Build Service"></a>
</p>

- **Debian or Ubuntu:** [`FluidMusic-Linux-x86_64.deb`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.deb) ([ARM64](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-aarch64.deb)), then `sudo apt install ./FluidMusic-Linux-x86_64.deb`.
- **Fedora or openSUSE:** [`FluidMusic-Linux-x86_64.rpm`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.rpm) ([ARM64](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-aarch64.rpm)), then `sudo dnf install ./FluidMusic-Linux-x86_64.rpm`.
- **Any Linux:** [`FluidMusic-Linux-x86_64.AppImage`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.AppImage) ([ARM64](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-aarch64.AppImage)): make it executable and open it. Or the tarball [`FluidMusic-Linux-x86_64.tar.gz`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Linux-x86_64.tar.gz).
- <a id="linux-command"></a>**With one command** (no sudo; checks the signature first; run again to update):

  ```bash
  curl -fsSL https://raw.githubusercontent.com/Lin8x/FluidMusic/main/install.sh | bash
  ```

  To remove it, add `-s -- --uninstall` after `bash`.
- <a id="linux-app-stores"></a>**App stores:** FluidMusic is packaged for Flathub, the Snap Store, the AUR, Fedora COPR, the openSUSE Build Service and Nix ([`packaging/`](packaging)) and is waiting to be published to each. Until then, use a file above or the one command.

## Android

For phones, tablets and Android TV, Android 9 or newer.

<p align="center">
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic.apk"><img src="docs/images/get-github.svg" height="60" alt="Download the APK from GitHub"></a>
  <a href="#android-obtainium"><img src="docs/images/get-obtainium.svg" height="60" alt="Get it with Obtainium"></a>
  <a href="#android"><img src="docs/images/store-fdroid.svg" height="60" alt="Coming soon to F-Droid"></a>
</p>

- **From GitHub:** download [`FluidMusic.apk`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic.apk) on your device, open it and tap **Install** (allow installs from your browser if asked). On Android TV, use a downloader app or `adb install FluidMusic.apk`. FluidMusic then updates itself from **Settings › About and updates**.
- <a id="android-obtainium"></a>**With Obtainium:** in Obtainium, tap **Add app** and paste `https://github.com/Lin8x/FluidMusic`. It installs and updates FluidMusic from GitHub.
- **F-Droid:** coming soon.
- Then connect to your server: its address (`10.0.2.2:8920` from an emulator) and a token.

## iPhone and iPad

For iOS and iPadOS 17 or newer. A native SwiftUI app.

<p align="center">
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-iOS.ipa"><img src="docs/images/get-github.svg" height="60" alt="Download the .ipa for AltStore or SideStore"></a>
  <a href="altstore://source?url=https%3A%2F%2Fraw.githubusercontent.com%2FLin8x%2FFluidMusic%2Fmain%2Fpackaging%2Faltstore%2Fsource.json"><img src="docs/images/get-altstore.svg" height="60" alt="Add to AltStore or SideStore"></a>
  <a href="https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-iOS-Xcode.zip"><img src="docs/images/get-xcode.svg" height="60" alt="Build it yourself with Xcode"></a>
</p>

- **AltStore or SideStore:** add the source `https://raw.githubusercontent.com/Lin8x/FluidMusic/main/packaging/altstore/source.json`, or install [`FluidMusic-iOS.ipa`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-iOS.ipa) with them. Free Apple IDs need a refresh every 7 days, which they do for you. In the EU, AltStore PAL works too.
- **Build it yourself with Xcode:** download [`FluidMusic-iOS-Xcode.zip`](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-iOS-Xcode.zip), open the project, choose your Team, plug in your device and press Run ([BUILD-iOS.md](docs/BUILD-iOS.md)).
- **In Safari, no install:** open your server's address and tap **Share › Add to Home Screen**.
- **TestFlight and the App Store:** coming soon.
- iOS doesn't let apps install their own updates; **Settings › About and updates** opens AltStore or SideStore with the new version.

## In your browser

<p align="center">
  <a href="#in-your-browser"><img src="docs/images/get-web.svg" height="60" alt="Open it in your browser"></a>
</p>

Every FluidMusic server serves the web app: open its address (for example <http://localhost:8920>) in any modern browser. Install it as an app from the browser's menu (**Install FluidMusic** or **Add to Home Screen**). It opens offline, keeps the songs you've played for offline listening, and updates in the background.

## Docker and self-hosting

<p align="center">
  <a href="#docker-and-self-hosting"><img src="docs/images/get-docker.svg" height="60" alt="Run it with Docker"></a>
</p>

The server holds your library, streams it (transcoding with ffmpeg when needed), and stores your encrypted sync data and backups. It runs anywhere Docker does (x86-64 and ARM64).

```bash
docker run -d --name fluidmusic -p 8920:8920 \
  -v fm-data:/data -v /path/to/music:/music:ro \
  --restart unless-stopped ghcr.io/lin8x/fluidmusic:latest
docker exec fluidmusic cat /data/admin-token      # the first admin token
```

Or with Compose from a clone: `FLUIDMUSIC_MUSIC=~/Music docker compose up -d --build`. Open <http://localhost:8920>.

Ready-made setups: [Portainer](packaging/portainer/stack.yml), [Unraid](packaging/unraid/fluidmusic.xml), [TrueNAS SCALE](packaging/truenas/README.md), [CasaOS](packaging/casaos/docker-compose.yml), and the [Linux server download](https://github.com/Lin8x/FluidMusic/releases/latest/download/FluidMusic-Server-Linux-x86_64.tar.gz). Health checks: `/healthz` and `/readyz`. HTTPS with Caddy, nginx or Traefik, configuration, Tor and the API: [docs/self-hosting.md](docs/self-hosting.md).

## Updating and uninstalling

Every app checks for updates by itself (daily by default, at a random time) and updates the way it was installed: the signed updater, its package manager, AltStore, or a reload in the browser. Change it in **Settings › About and updates**. The Docker server tells admins about new versions; update it with `docker compose pull && docker compose up -d`, or let an admin do it from the app with `FLUIDMUSIC_UPDATE=auto`. Details, and how to uninstall each one: [docs/updating.md](docs/updating.md).

## Verifying downloads

Every release has `SHA256SUMS` signed with the **FluidMusic Releases** key, fingerprint

```
5CF5 77F6 52D7 2881 790E 85DF F8D5 ECAE B1A4 77F0
```

 (`SHA256SUMS.asc`; the key and its fingerprint are in [`docs/release-key.asc`](docs/release-key.asc) and [`docs/release-key.fingerprint`](docs/release-key.fingerprint), and on keys.openpgp.org), an updater signature the apps check before every update, an APK signed with one certificate kept forever (SHA-256 `21:23:4F:4D:F3:ED:20:00:2B:8B:98:BD:6D:AB:55:2C:EC:B8:E7:1A:D2:76:71:D2:E4:03:5B:F3:6A:86:B0:58`), a cosign-signed container image, an SBOM and build attestations.

```bash
scripts/verify.sh FluidMusic-macOS.dmg
```

Step by step for every platform: [docs/verify.md](docs/verify.md).

## Sync between your devices

With music on your devices, no server is needed: open Settings › Sync on both, on the same network, choose the other one, and check that both screens show the same six digits. They sync whenever FluidMusic is open on both. With a server, likes, playlists and settings sync through it, end-to-end encrypted, so the server only stores data it can't read, and you link a new device with a code. Changes made offline on two devices merge instead of overwriting each other, and revoking a device replaces the key. Details: [vault/README.md](vault/README.md#sync).

## Backups

Encrypted backups (with a backup password) to your server or a file, on a schedule, keeping as many as you choose. Restoring shows a dry run first and never deletes anything. More destinations (S3, WebDAV, SFTP and others) are [on the roadmap](#roadmap). Details: [docs/backups.md](docs/backups.md).

## Encryption and privacy

- Profiles are encrypted with Argon2id and XChaCha20-Poly1305, tied to the device's secure storage where it has one (OS keychain, Android Keystore, iOS Keychain).
- Sync keys use X25519 combined with post-quantum ML-KEM-768.
- Only audited, widely used libraries (RustCrypto) do the cryptography. FluidMusic's own design has **not** been reviewed by a third party yet.
- No telemetry, no crash reporting. Discovery only sends genre and artist names, through your server, lists every lookup in Settings › Privacy, and does nothing in decoy mode.

More: [docs/encryption.md](docs/encryption.md) and [docs/privacy.md](docs/privacy.md).

## Why I made this

I wanted to play the music I own on any device I own, and have it feel as nice as the apps you rent music from. That shouldn't be a lot to ask, but the good players mostly come attached to a subscription.

In 2022 a man told Tim Cook that he couldn't send his mum certain videos, because he had an iPhone and she didn't, and asked if Apple would fix it. Cook's answer was ["Buy your mom an iPhone."](https://www.npr.org/2022/09/08/1121756012/iphone-android-text-message-green-blue-tim-cook) Apple had already talked about this in private. Years before, one of its executives [wrote in an email](https://www.theverge.com/2021/4/9/22375128/apple-imessage-android-eddy-cue-emails-epic-deposition) that putting iMessage on Android would make it easier for iPhone families to give their kids Android phones. The green bubble was a decision, and it sells iPhones.

Samsung does its own version of this. It ran ads making fun of Apple for taking away the headphone jack, and when it took away its own, it [quietly took the ads down](https://appleinsider.com/articles/19/08/08/samsung-removes-ads-mocking-apple-after-removing-headphone-jack).

After a while you see it everywhere. Your phone or your app won't do some ordinary thing, and you assume it must be hard. Usually it isn't. Somebody worked out that they'd make more money if you couldn't. That bothers me, because tech is the one place where a person with an idea can make almost anything, and most people only ever get to see the fences. You should have some of that freedom too.

So I want there to be free, open source versions of the apps we use every day. They should be safe, with all the code out in the open so anyone can check it. You should be able to back them up, and they should feel good enough that you'd put them on your mum's phone. I build them with AI because that's the quickest way for me to get an app to that point, keep it free, and still add the things people ask for. If something is missing or broken, [tell me](https://github.com/Lin8x/FluidMusic/issues).

If you'd like to help me keep going, you can [support me on PayPal](https://paypal.me/parprogrammer) (@parprogrammer). The apps stay free either way.

<br>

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
| 📚 [Library file](docs/library-file.md) | What's kept about each song outside the app, and adding songs. |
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
- [x] Now playing visuals that draw the instruments in each song, in the colours of its cover (iPhone: the cover's colours, on a steady beat)
- [x] Importing playlists and likes from Spotify, SoundCloud, YouTube, YouTube Music and other apps, by link or file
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
- [x] Search free music sites (Jamendo, ccMixter, Wikimedia Commons, Internet Archive) and download songs into your music folder, tagged (Android)
- [ ] The same search and download on desktop, web and iPhone
- [ ] More discovery sources (Audius, Free Music Archive, Bandcamp purchases), discovery levels ("Balanced" and so on), store previews

**Apps and the web**
- [x] The web app as an installable PWA: opens offline, keeps played songs for offline listening, "Update ready, reload"
- [ ] The web app playing music without any server (today it needs your server, which holds the music)
- [x] The translation framework, English only for now
- [ ] Other languages, and moving the older screens' text into the framework
- [x] Copy diagnostics, `/healthz` and `/readyz`, Prometheus metrics, rate limits on wrong tokens
- [ ] OIDC/SSO sign-in (today: one token per device; put the server behind your reverse proxy's sign-in if you need SSO)
- [ ] Native notifications on desktop and Web Push (update notices show inside the app; Android and iOS use system notifications)

**Releases (milestone 9)**
- [x] Installers for every platform, in-app updates with signature checks, the signed Docker image, one-line installers, signed `SHA256SUMS`, CI, Dependabot, the changelog and `scripts/release.sh`
- [x] Release keys and the first release
- [ ] Publishing to Flathub, the Snap Store, the AUR, COPR, OBS, winget, Chocolatey and F-Droid (the packaging is in [`packaging/`](packaging))
- [ ] Paid signing: Apple Developer ID and notarization, Windows code signing, TestFlight and the App Store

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
