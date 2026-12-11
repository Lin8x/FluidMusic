# Changelog

Every notable change, by version. Written by git-cliff from the commit messages.
## [0.8.0] - 2026-12-11

### Added
- Visuals move with each song's own sound and beat, and each song can keep its own visual (#11)
## [0.7.0] - 2026-12-11

### Added
- **android:** Search free music sites and download songs into your library (#10)
## [0.6.0] - 2026-12-11

### Added
- Keep what the library knows about each song in a library file, and add songs into your music folder (#9)
## [0.5.2] - 2026-12-11

### Added
- **profiles:** Crop and zoom a profile photo before using it (#8)
- Ask for music access during setup and always show where your music comes from (#7)
## [0.5.1] - 2026-12-10

### Added
- **android:** Open Settings from your profile picture on phones

### Fixed
- **release:** Publish without waiting for the container image
- **release:** Option to publish without macOS and iOS
- **release:** Re-running an older tag doesn't make it the latest release
## [0.5.0] - 2026-12-10

### Added
- Cleaner app icon; Android icon fills the launcher shape
## [0.4.0] - 2026-12-10

### Added
- **web:** Settings laid out like system settings, with grouped sections and search
- **ios:** Settings laid out like iOS Settings, with icons and groups
- **android:** Settings as a grouped list you open sections from

### Fixed
- **desktop:** Keep the desktop shell's Cargo.lock in step with the version
## [0.3.0] - 2026-12-08

### Added
- New app icon on every platform
- **web:** Cinematic first-run intro
- **android:** Cinematic first-run intro, on phones, tablets and TV
- **ios:** Cinematic first-run intro
- **web:** Twelve intro scenes, one for each big feature
- **android:** Twelve intro scenes, one for each big feature
- **ios:** Twelve intro scenes, one for each big feature
- Clear Back and Next buttons in the intro
- Intro buttons at the corners, "Take the tour" to start, TV focus ring

### Fixed
- **server:** Explain unreadable folders instead of "internal error"
- Intro scenes wait for you, and Next on the last one finishes
## [0.2.0] - 2026-12-07

### Added
- **web:** Music on this device with no server, right in the browser
- **android:** Save backups to a file and restore from one, no server needed
- **ios:** Save backups to a file and restore from one, no server needed
- **web:** Pick a sync server when your music lives on this device
- **android:** Pick a sync server when your music lives on this device
- **ios:** Pick a sync server when your music lives on this device
- **web:** Download albums and playlists to listen offline
- **android:** Download albums and playlists to listen offline
- **ios:** Download albums and playlists to listen offline
- **android:** Pick a profile picture on TV from built-in pictures

### Fixed
- **ios:** Build the Rust library for iOS 17, the app's deployment target
