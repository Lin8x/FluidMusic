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

Every route except `/api/health` needs `Authorization: Bearer <token>`.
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
| POST | `/api/scan` | Rescan all libraries (admin) |
| GET, POST | `/api/tokens` | List or create tokens (admin). A new token is shown once |
| DELETE | `/api/tokens/{id}` | Revoke a token (admin) |

Server file paths are never included in responses.
