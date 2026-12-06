# FluidMusic

FluidMusic is a local-first, self-hostable music app. Your music lives on your
own disks and your own server. The apps for desktop, the web, Android phones,
tablets and TV, and iPhone and iPad talk to that server and nothing else
you didn't choose. There are no accounts with us, no analytics and no ads.

> **Status: early development.** Milestones 1 to 8 are built. Everything
> except the iPhone and iPad app is built and tested; the Apple app is
> written but **has not been compiled yet** (it needs a Mac with Xcode).
> There are no installers or signed releases yet (milestone 9). See
> [What's not built yet](#whats-not-built-yet).

## Try it

```bash
scripts/try.sh
```

This builds the server and the web app, makes a small demo library of
made-up artists (sine-wave tones, in FLAC, ALAC, AAC and MP3 when `ffmpeg` is
installed), and starts everything on <http://127.0.0.1:8920>. Open that in
your browser, set up a profile, then connect with the address it shows and
the token from `demo/data/admin-token`.

| Option | |
|---|---|
| `--music ~/Music` | Use your own music folder (read only; nothing is moved or changed) |
| `--lan` | Also reachable from phones and TVs on your network |
| `--desktop` | Also build and open the desktop app (Tauri) |

Needs Rust and Node.js; `ffmpeg` is optional (it enables transcoding).
Everything the script creates is in `demo/`; delete that folder to start
over.

**Android:** run `scripts/try.sh --lan`, then in `apps/android` run
`./gradlew installDebug` with a phone, tablet or TV (or emulator) connected.
In the app, use your computer's address, or `10.0.2.2:8920` from an
emulator. See [apps/android/README.md](apps/android/README.md).

**Run every check** (Rust, front end, desktop shell, Android):

```bash
scripts/check.sh
```

## What it does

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

## Apps

| App | Where | Built here? |
|---|---|---|
| Server (Rust, Docker image) | [`server/`](server/README.md) | Yes, tested |
| Web app | served by the server | Yes, tested |
| Desktop app (Tauri 2) for Linux, macOS, Windows | [`apps/desktop`](apps/desktop/README.md) | Yes on Linux; macOS and Windows not tried yet |
| Android phone, tablet and TV (Kotlin, Compose) | [`apps/android`](apps/android/README.md) | Yes, tested on emulators |
| iPhone and iPad (SwiftUI) | [`apps/apple`](apps/apple/README.md) | **No: not compiled yet** |

## Repository layout

| Path | What it is |
|---|---|
| `core/` | `fluidmusic-core`: scanning, tags, the library database, decoding |
| `vault/` | `fluidmusic-vault`: profiles, locks, decoy mode, sync and backup crypto ([README](vault/README.md)) |
| `ffi/` | `fluidmusic-ffi`: the vault for Kotlin and Swift (UniFFI) |
| `server/` | `fluidmusic-server`: library, streaming, sync, backups, discovery and Play on API ([README](server/README.md)) |
| `apps/desktop` | Desktop (Tauri) and web app, one TypeScript front end |
| `apps/android` | Android phone, tablet and TV app |
| `apps/apple` | iPhone and iPad app |
| `mockups/fluidmusic` | The approved design mockup |
| `scripts/` | `try.sh` (run it locally) and `check.sh` (every check) |
| `docs/` | [The plan](docs/PLAN.md) |

## What's not built yet

These are in the approved mockup or the plan but not in the apps yet.

**Not compiled or not tried**
- The iPhone and iPad app has never been compiled or run (no Mac here).
  Expect compiler fixes on its first build.
- The desktop app has only been built on Linux, not macOS or Windows.

**Listening**
- Radio (internet stations, Radio Browser) and podcasts (RSS feeds).
- Downloads for offline listening on phones, tablets and laptops.
- Lyrics (LRCLIB), metadata lookups and tag editing in the apps
  (MusicBrainz, AcoustID, Cover Art Archive, Discogs).
- Rewind (your year in music) and play history beyond play counts.
- Gapless playback, crossfade, loudness normalisation and playback speed
  (some of these are settings that don't do anything yet).
- The now-playing visualisers (Waves, Bars, Pulse, Orbit) are a simple
  animation, not the mockup's.
- Importing playlists and likes from Spotify, Apple Music, YouTube Music,
  Tidal and Deezer; more services (Jamendo, Bandcamp, Internet Archive,
  Free Music Archive, Navidrome or Subsonic servers, ListenBrainz).
- Music videos.

**Profiles and privacy**
- Face ID, Touch ID and fingerprint unlock.
- Sample profile pictures on Android TV (TV profiles use the initial and
  colour).
- The built-in VPN and proxy settings from the mockup (WireGuard, OpenVPN,
  Mullvad, Proton, Tailscale).
- Private session, "Export everything" and "Delete history everywhere".

**Sync, backups and servers**
- Music files in backups (backups hold likes, playlists and settings).
- Backup destinations other than your server or a file: S3, MinIO,
  Backblaze B2, Cloudflare R2, Wasabi, WebDAV/Nextcloud, SFTP, USB drives
  and folders picked in the app. Custom (cron) schedules and keeping daily,
  weekly and monthly copies.
- Decoy mode doesn't sync between devices (by design for now: set it up on
  each device).
- Managing music folders, watched folders and folder layouts from the apps
  (set them in the server's config for now).
- Finding servers on your network automatically.
- Server-to-server mirroring copies sync data and backups, not your music.

**Play on and discovery**
- Control between FluidMusic devices updates every few seconds rather than
  instantly, and only songs from your library can be sent to another device.
- Pairing new Bluetooth devices from inside the app (use the system's
  Bluetooth settings).
- CarPlay and Android Auto screens, widgets and lock-screen extras.
- Discovery uses Openverse only, and its levels ("Balanced" and so on) and
  store previews (Bandcamp) aren't built.

**Releases (milestone 9, waiting for a go-ahead)**
- Installers, app store builds, signing keys, automatic updates with
  signature checks, CI, and translations.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
