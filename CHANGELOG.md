# Changelog

Every notable change, by version. Written by git-cliff from the commit messages.
## [0.1.0] - 2026-12-06

### Added
- **vault:** 256 MiB Argon2id keys, lighter on TV and low-memory devices; app IDs io.github.lin8x.fluidmusic
- **updates:** Verify release downloads in shared Rust code; one VERSION file
- **updates:** In-app updates on desktop and the web, offline PWA, i18n framework
- **updates:** Android and iOS updates, server health, metrics, rate limits and Docker self-update

### Fixed
- **docker:** Copy every workspace crate so the server image builds
- **ci:** The Docker build gets the updater key file; the iOS Rust build finds its library on macOS
- **ios:** Run the address test on the main actor; README roadmap reflects the release work
- **ci:** Pin cosign-installer to v4.1.4 (it has no v4 tag)

### Documentation
- Restructure the README to the project standard; add guides and repo files
- Install, update and verify every platform; Linux packages recommend GStreamer codecs

### Maintenance
- **scripts:** Add setup, doctor, dev, lint, format, test, build, clean, status and mockup-status
- Lint, test and build every app on every push, including iOS on macOS
- **release:** Packaging, installers, keys and release scripts
- **release:** Build, sign and publish every platform from a version tag; fix the first iOS compile error
- **release:** Add the Release workflow; fix the first iOS compile error
- **packaging:** Nix flake and an RPM spec for COPR and OBS
- **release:** A dry-run mode that builds every platform without keys and publishes nothing
