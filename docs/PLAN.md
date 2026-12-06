# FluidMusic plan

FluidMusic is built in nine milestones. Each one lands on its own branch and is
reviewed before the next begins.

1. **Shared core** (`core/`, Rust): folder scan, tag read/write, SQLite library
   database with migrations and rescans, decoding (FLAC, ALAC, AAC, MP3 and
   more), and profile lock secrets (PIN or password, Argon2id).
2. **Server** (`server/`): self-hosted library server on top of the core:
   API, streaming and transcoding, multi-library support.
3. **Desktop and web app** (`apps/desktop`): the main player UI from the
   approved mockup, for desktop and the browser.
4. **Profiles and lock**: per-profile libraries and settings, PIN or password
   locks, and decoy mode, wired into the apps.
5. **Sync and backups**: device-to-server sync, offline downloads, and
   backups to local folders, S3-compatible storage and your own servers.
6. **Android** (`apps/android`): phone, tablet and TV.
7. **Apple** (`apps/apple`): iPhone and iPad.
8. **Discovery and Play on**: finding servers and devices on the local
   network and sending playback to other devices.
9. **Packaging, signing and releases**: installers, store builds and signed
   releases. Starts only after Dan's go-ahead.
