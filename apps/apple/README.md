# FluidMusic for iPhone and iPad

> **Not compiled yet.** This app was written on Linux, where Xcode can't run.
> The Swift code has been reviewed by hand against the generated UniFFI
> bindings, but it has **never been built or run**. Expect compiler errors to
> fix on the first build on a Mac. The shared logic it ports (theme maths,
> merging, the vault) is tested in the desktop, Android and Rust test suites.

A SwiftUI app for iPhone and iPad (iOS/iPadOS 17+). It talks to your
FluidMusic server over HTTP and uses the same Rust vault as every other
FluidMusic app (profiles, PIN/password locks, decoy mode, sync and backup
crypto) through [UniFFI](https://mozilla.github.io/uniffi-rs/).

- **iPhone**: tab bar like the mockup (Home, Search, Library, Radio,
  Podcasts; Settings behind the gear) with a mini player and a Now playing
  sheet.
- **iPad**: a sidebar like the desktop app (`NavigationSplitView`).
- **Profiles**: a one-button first start (the name, photo and PIN wait in
  Settings); "Who's listening?"; lock screen with the same rules and wait times as the other
  apps; decoy mode with preview and choosing what it shows.
- **Keychain**: the device secret mixed into profile keys and server tokens
  are stored with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` and never
  synced to iCloud. Profile records are encrypted by the vault, use iOS file
  protection and are excluded from iCloud backups.
- **Playback**: `AVQueuePlayer` with background audio, Now Playing on the
  lock screen and remote commands. Files iOS can't decode (Opus) fall back to
  an AAC transcode from the server. **Play on** uses the system route picker
  (AirPlay speakers and TVs, Bluetooth, this device).
- **Discovery**: "Made for you" mixes and "New to you" (free and Creative
  Commons songs from Openverse, through your server; only genre and artist
  names are sent, every lookup is listed under Settings › Privacy, never in
  decoy mode), and "Mix from this song".
- **Play on other FluidMusic devices**: the Play on sheet lists them next to
  AirPlay and Bluetooth; this device is also a target others can play on.
- **Sync without a server**: Settings › Sync finds your other devices on the
  same network.
- **Sync and backups**: link with another device by code with a matching
  check code; likes, playlists and settings merge with the same rules as the
  desktop and Android apps; backups to your server with a dry-run restore.

- **Playback options** (saved per profile): gapless (the next song is queued
  ahead in the `AVQueuePlayer`), crossfade Off/3/6/12 s (volume fades around
  the change, also when you press a song, Next or Back), even out volume (ReplayGain, never above full volume), podcast
  speed 1–2× with −15/+30 s.
- **Now playing**: visuals (Waves, Bars, Pulse, Orbit; off with Calm motion or
  Reduce Motion) and lyrics (synced lines highlight; tap one to play from
  there; "Find lyrics online" uses LRCLIB through your server, never in decoy
  mode).
- **Radio and Podcasts** through your server: popular stations, search,
  genres, favourites; podcast search, follow or paste an RSS link, episodes,
  resume, played and progress. Favourites, shows and progress sync with the
  same merge rules as the other apps. Hidden in decoy mode.
- **Server settings for admins**: music folders with a folder browser and
  Rescan now; backup copies (folder, S3 with presets, WebDAV, SFTP) with
  schedule, retention, password, Test, Copy now.
- **Import** playlists and likes from other services' exports.
- **Connect** lists FluidMusic servers found on the local network (Bonjour,
  `_fluidmusic._tcp`).
- **Face ID / Touch ID** (opt-in per profile under Settings › Lock): the
  PIN or password is kept in the Keychain behind `.biometryCurrentSet`, only
  on this device and only while it has a passcode. It opens normal mode only,
  never decoy mode, is offered (never started by itself) on the lock screen,
  and is deleted when the lock changes.

Not built yet: offline downloads, CarPlay-specific UI, widgets, and syncing
listening history (the web app's newest addition).

## Build (on a Mac)

Needs Xcode 15.4 or later, [XcodeGen](https://github.com/yonaskolb/XcodeGen)
and Rust with the iOS targets:

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
brew install xcodegen
cd apps/apple
./scripts/build-rust.sh   # XCFramework + Swift bindings for the vault
xcodegen                  # creates FluidMusic.xcodeproj from project.yml
open FluidMusic.xcodeproj
```

The generated files (`build/`, `FluidVault/Sources/FluidVault/FluidVault.swift`,
`FluidMusic.xcodeproj`, `FluidMusic/Info.plist`, `FluidMusic/rewind.html`) aren't committed.

Signing and App Store/TestFlight builds are a later milestone; there are no
certificates, profiles or keys in this repository.
