# fluidmusic-server

The self-hosted FluidMusic server: scans your music folders with
`fluidmusic-core` and serves them to the FluidMusic apps over HTTP.

## Run

```bash
cargo run --release -p fluidmusic-server -- --library /path/to/music
```

On first start it creates `fluidmusic-data/admin-token` (owner-only
permissions). Use that token to sign in from an app and to create tokens for
your other devices. The token is never written to the log.

Options can also come from a TOML file (`--config`, see
[`fluidmusic.example.toml`](fluidmusic.example.toml)) or the environment
(`FLUIDMUSIC_BIND`, `FLUIDMUSIC_DATA_DIR`, `FLUIDMUSIC_WEB_DIR`,
`FLUIDMUSIC_CONFIG`).

### Docker

```bash
docker build -f server/Dockerfile -t fluidmusic-server .
docker run -p 8920:8920 -v fm-data:/data -v /path/to/music:/music:ro fluidmusic-server
```

### Tor

FluidMusic doesn't bundle Tor. Run your own Tor daemon with a hidden service
that forwards to the server's `bind` address, and set `tor.onion_address` so
the apps are offered it. See the example config.

## API

Every route except `/api/health` needs `Authorization: Bearer <token>`. On
`remote_bind`, `/api/health` needs it too. Linked devices use the encrypted
channel below instead of a token.
Media URLs used directly by `<audio>` or `<img>` may pass `?token=` instead.

| Method | Path | |
|---|---|---|
| GET | `/api/health` | Name, version, onion address, whether transcoding is on |
| GET | `/api/me` | The calling token's name and role |
| GET | `/api/stats` | Track, album, artist counts and total duration |
| GET | `/api/tracks?limit=&offset=` | Tracks in album order |
| GET | `/api/tracks/{id}` | One track |
| GET | `/api/tracks/{id}/stream` | The original file, with `Range` support |
| GET | `/api/tracks/{id}/stream?format=opus\|mp3\|aac&bitrate=` | Transcoded with ffmpeg (32 to 320 kbit/s) |
| GET | `/api/tracks/{id}/cover` | Embedded cover or `cover.jpg`/`folder.jpg` |
| GET | `/api/albums`, `/api/albums/{id}` | Albums, and one album with its tracks |
| GET | `/api/artists`, `/api/artists/{id}` | Artists, and one artist with albums and tracks |
| GET | `/api/search?q=&limit=` | Tracks, albums and artists matching `q` |
| GET | `/api/videos` | Music videos found next to your music (MP4, M4V, MKV, WebM, MOV), each with the `track_id` it matches |
| GET | `/api/videos/{id}/stream` | A video, with `Range` support |
| POST | `/api/scan` | Rescan all libraries (admin) |
| GET, POST | `/api/tokens` | List or create tokens (admin). A new token is shown once |
| DELETE | `/api/tokens/{id}` | Revoke a token (admin) |

Server file paths are never included in responses.

### Sync, linking and backups

The server stores these for the apps but can't read them: sync data and keys
are end-to-end encrypted (see [`vault/README.md`](../vault/README.md)), and
backups are encrypted with the owner's backup password.

| Method | Path | |
|---|---|---|
| POST | `/api/sync` | Create a sync space with its first device |
| GET, PUT, DELETE | `/api/sync/{id}` | Sealed data; `PUT` needs `X-Version` and `X-Epoch` and answers 409 if someone synced first |
| GET, POST | `/api/sync/{id}/devices` | Linked devices; link another one |
| GET | `/api/sync/{id}/key` | This device's wrapped key |
| GET | `/api/sync/{id}/public-keys` | Public keys of linked devices (for re-keying) |
| POST | `/api/sync/{id}/rotate` | Revoke devices and replace the key, all at once |
| POST | `/api/pair`, GET `/api/pair/{code}` | Link-code mailbox (codes last 10 minutes) |
| GET, POST | `/api/pair/{code}/answer` | Answer a link code; collect the answer once |
| GET | `/api/backups/{space}` | List backups |
| PUT, GET, DELETE | `/api/backups/{space}/{name}` | Store (up to 1 GB), download or delete a backup |

Sync routes (except creating) need `X-Device`: a device that isn't linked, or
was revoked, gets 403.

### Discovery and Play on

| Method | Path | |
|---|---|---|
| GET | `/api/discover?genres=&artists=&limit=` | Songs you don't have yet, from Openverse (free and Creative Commons, no account). Sends only the genre and artist names, at most 5 of each, and returns every lookup it made |
| GET | `/api/discover/search?q=&limit=` | Free songs you can download, found by what you type: Openverse (Jamendo, ccMixter, Wikimedia Commons) and the Internet Archive (Creative Commons and public domain). Sends only the typed words, and returns every lookup it made |
| POST | `/api/discover/save/{id}` | Admin: download a found or suggested song into the music folder songs are added to, filling in the title, artist, album and genre it lacks, and add it to the library (`201`, or `200` when it was already there) |
| GET | `/api/discover/stream/{id}`, `/api/discover/cover/{id}` | Play a suggestion through the server (only ids it handed out; allowlisted hosts; Range passes through) |
| GET, POST | `/api/players` | Open apps that can play ("Play on"); register or refresh one |
| GET, DELETE | `/api/players/{id}?after=&wait=` | A player's state (with `after`, waits up to 25 s for a newer `rev`, so controllers update at once); forget it |
| PUT | `/api/players/{id}/state` | What a player is playing |
| POST | `/api/players/{id}/commands` | `load`, `play`, `pause`, `next`, `previous`, `seek`, `volume` |
| GET | `/api/players/{id}/commands?after=&wait=` | Collect commands (long poll, up to 25 s) |

Turn discovery off with `[discovery] enabled = false`. Lookups go through
`tor.socks_proxy` when it's set.

### Mirrors

List other servers under `[[mirror]]` (see the example config). Every few
minutes this server pushes changed sync data and new backups to them with
`/api/mirror/...` (admin tokens only); each keeps the newest version. `.onion`
mirrors go through `tor.socks_proxy`. Apps list mirrors as backup servers and
switch to one while the main server is away.

### Backing up the server itself

```bash
fluidmusic-server --data-dir /var/lib/fluidmusic backup /mnt/backups/fluidmusic
```

writes consistent copies of `library.sqlite`, `server.sqlite` and
`sync.sqlite` (safe while the server runs). Back up the `backups/` folder,
`server-id` and your music as ordinary files.

### Lyrics, radio and podcasts

| Method | Path | |
|---|---|---|
| GET | `/api/tracks/{id}/lyrics?online=0\|1` | Embedded lyrics, or LRCLIB with `online=1` |
| GET | `/api/radio/search?q=&tag=&country=&limit=` | Stations from Radio Browser |
| GET | `/api/radio/station/{uuid}` | A saved station again |
| GET | `/api/radio/stream/{id}` | A station's live stream, through the server |
| GET | `/api/podcasts/search?q=` | Shows from the iTunes podcast directory |
| GET | `/api/podcasts/feed?url=` | A show's episodes (the server reads the RSS feed) |
| GET | `/api/podcasts/stream/{id}` | An episode, through the server (Range works) |
| GET | `/api/media/image/{id}` | Station and show images |

Every response lists the outside lookups it made. Feeds and streams on
private networks are refused. Turn each off under `[lookups]`.

### Library (admin)

| Method | Path | |
|---|---|---|
| GET, POST, DELETE | `/api/libraries` | Music folders; add `{"path"}`, remove `?path=` (files are never touched) |
| POST | `/api/songs?name=File.flac` | Add a song (the body is the file); it's filed as `Artist/Album/01 Title.ext` in a music folder |
| GET, PUT | `/api/library-file` | The [library file](../docs/library-file.md): where it is, how many songs it remembers; set `{"location"}` and `{"add_to"}` (`null` for the default) |
| GET | `/api/fs?path=` | Folders on the server, for picking one |
| PUT | `/api/tracks/{id}/tags` | Write tags into the file |
| GET | `/api/tracks/{id}/musicbrainz` | Tag suggestions from MusicBrainz |
| PUT | `/api/albums/{id}/cover` | Save a Cover Art Archive cover (`{"release"}`) as cover.jpg |

### Imports and ListenBrainz

| Method | Path | |
|---|---|---|
| POST | `/api/import` | `{"name", "text"}`: reads an export (Spotify account data, Exportify/TuneMyMusic/YouTube Music CSV, Apple Music Library.xml, M3U, XSPF) and matches each song to this library. Nothing is stored |
| POST | `/api/listenbrainz/submit` | `{"token", "listens"}`, or `{"token", "check": true}`: sends listens to ListenBrainz for the app; the token passes through and is never stored |

### Backup destinations (admin)

| Method | Path | |
|---|---|---|
| GET, POST | `/api/targets` | Destinations (secrets never returned); add one (tested first) |
| POST | `/api/targets/test` | Test a destination without saving it |
| GET, PUT, DELETE | `/api/targets/{id}` | One destination |
| POST | `/api/targets/{id}/run` | Copy now |
| GET | `/api/targets/{id}/backups` | Copies at the destination |

### Linking and the encrypted channel

`GET /api/link/channel` is a WebSocket carrying TLS 1.3 between the device and
the server ([../link](../link)), with HTTP/2 inside it. The calls above work in
there with signed requests, as far as the device's permission allows. "Confirm"
marks calls that also need the device's presence signature.

| Method | Path | |
|---|---|---|
| POST | `/api/link/ask`, `/api/link/ask/{id}/reveal` | A new device asks to be linked, with a one-time code (inside the channel only) |
| GET | `/api/link/ask/{id}` | Whether it's approved (waits up to 25 s) |
| GET | `/api/link/me`, `/api/link/routes` | The calling device; the server's current addresses |
| POST | `/api/link/code` | A new code, with the QR code's text (confirm) |
| GET | `/api/link/requests` | Devices waiting, with their six digits |
| POST | `/api/link/requests/{id}/approve`, `/deny` | Approve (confirm) or turn down |
| GET, PUT, DELETE | `/api/link/devices`, `/{id}` | Linked devices; rename or remove one (confirm) |
| GET, POST | `/api/link/removed`, `/api/link/devices/{id}/restore` | Removed in the last 7 days; take a removal back (confirm) |
| PUT | `/api/link/root` | Remember the person's recovery key, once (confirm) |
| GET | `/api/link/events` | What was linked, removed or done away from home |
| GET | `/api/mirror/changes?since=`, `/api/mirror/sync/{id}`, `/api/mirror/backups/{ns}/{name}` | For a linked backup server |

Managing links outside the channel needs an admin token and only works on the
home listener.

### Operations

`/healthz`, `/readyz`, `/metrics` (with `metrics = true`), and
`/api/server/update` (admin; see self-hosting).
