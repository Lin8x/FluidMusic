# Build FluidMusic for iPhone and iPad with Xcode

This folder is the full iPhone and iPad app with its Rust code already built
(`build/FluidVaultFFI.xcframework`), so you need only Xcode.

## You need

- A Mac with **Xcode 16 or newer** (free from the App Store).
- An iPhone or iPad with **iOS or iPadOS 17 or newer**, and its cable.
- An **Apple ID**. A free one works; apps it installs stop opening after
  7 days until you build and install them again. A paid Apple Developer
  account (99 USD a year) makes that a year.

## Steps

1. Open `FluidMusic.xcodeproj` in Xcode.
2. Choose your **Team**: open `Signing.xcconfig` and set
   `DEVELOPMENT_TEAM` to your Team ID (Xcode › Settings › Accounts › your
   Apple ID shows it). If Xcode says the bundle ID is taken, set
   `BUNDLE_ID_SUFFIX = .yourname`.
3. **Plug in** your iPhone or iPad, unlock it, and choose it at the top of
   the Xcode window.
4. Press **Run** (⌘R).

The first time, your device asks you to:

- turn on **Developer Mode** (Settings › Privacy & Security › Developer
  Mode, then restart), and
- trust your Apple ID (Settings › General › VPN & Device Management).

## Notes

- FluidMusic plays music from your own FluidMusic server; see the README
  for setting one up.
- With a free Apple ID, rebuild before 7 days pass. AltStore or SideStore
  can refresh the app for you instead: install `FluidMusic-iOS.ipa` with
  them.
- This project builds with signing turned off too (CI checks that):
  `xcodebuild -scheme FluidMusic -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO build`
