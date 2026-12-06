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

- **iPhone**: tab bar (Home, Search, Albums, Liked, Settings) with a mini
  player and a Now playing sheet.
- **iPad**: a sidebar like the desktop app (`NavigationSplitView`).
- **Profiles**: first-run setup with name, colour and photo; "Who's
  listening?"; lock screen with the same rules and wait times as the other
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
- **Sync and backups**: link with another device by code with a matching
  check code; likes, playlists and settings merge with the same rules as the
  desktop and Android apps; backups to your server with a dry-run restore.

Not built yet: Face ID / Touch ID unlock, offline downloads, CarPlay-specific
UI, and widgets.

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
`FluidMusic.xcodeproj`, `FluidMusic/Info.plist`) aren't committed.

Signing and App Store/TestFlight builds are a later milestone; there are no
certificates, profiles or keys in this repository.
