# FluidMusic for Android (phone, tablet and TV)

One Kotlin + Jetpack Compose app for Android phones, tablets and Android TV.
It talks to your FluidMusic server over HTTP and uses the same Rust vault as
the desktop and web app (profiles, PIN/password locks, decoy mode, sync and
backup crypto) through [UniFFI](https://mozilla.github.io/uniffi-rs/).

- **Phone**: bottom navigation, mini player, Now playing.
- **Tablet and large screens**: a side rail like the desktop app.
- **Android TV**: side rail, D-pad focus everywhere, an on-screen QWERTY
  keyboard for names, addresses, PINs and passwords, and an HSL colour editor.
  TV stays dark, like Android TV itself.
- **Profiles**: a one-button first start (the name, photo and PIN wait in
  Settings), "Who's listening?", lock screen with the same rules and wait times as every other app, decoy mode with preview.
  Profile keys mix in a device secret sealed by the Android Keystore.
- **Playback**: Media3 ExoPlayer in a media-session service (background
  play, notification, lock screen, headset buttons). Formats the device
  can't decode fall back to a server transcode. "Play on" shows where the
  music comes out and switches between the speaker, earpiece, wired and
  connected Bluetooth devices; Android's output switcher has the rest (Cast).
- **Discovery**: "Made for you" mixes, "New to you" and "Mix from this song"
  (Creative Commons songs through your server; only genre and artist names
  are sent, logged under Settings › Privacy, never in decoy mode).
- **Play on other FluidMusic devices**: pick one in the Play on sheet, or let
  other devices play on this one.
- **Sync without a server**: Settings › Sync finds your other devices on the
  same network (Android 17 and later ask you to allow this).
- **Sync and backups**: link with the desktop app using a link code and a
  matching check code; likes, playlists and settings merge both ways.
  Backups to your server with a dry-run restore.

Release builds block screenshots and the recents preview (`FLAG_SECURE`);
debug builds allow them for testing.

## Build

Needs JDK 17, the Android SDK (compile SDK 37.2), the NDK and Rust with the
Android targets:

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
cd apps/android
./gradlew :app:assembleDebug        # also builds the Rust library and bindings
./gradlew :app:testDebugUnitTest    # unit tests, including the real Rust vault via JNA
./gradlew :app:lintDebug
```

`scripts/build-rust.sh` builds `fluidmusic-ffi` for arm64-v8a, armeabi-v7a and
x86_64 and generates the Kotlin bindings (both are build outputs, not
committed). Pass `-PskipRust` to Gradle to reuse the last Rust build.

Signing and store builds are a later milestone; there are no release keys in
this repository.
