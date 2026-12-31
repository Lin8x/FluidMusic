# Self-hosting

The FluidMusic server scans your music folders, streams them to the apps
(transcoding with ffmpeg when a device needs it), and stores encrypted sync
data and backups it can't read. One server can serve everyone in your home.

## With Docker Compose

```bash
FLUIDMUSIC_MUSIC=~/Music docker compose up -d --build
docker exec fluidmusic cat /data/admin-token   # the first admin token
```

Open <http://localhost:8920>. Data lives in the `fm-data` volume; your music
is mounted read only. Update with `git pull && docker compose up -d --build`.
Stop with `docker compose down` (`-v` also deletes the data volume).

## With plain Docker

```bash
docker build -f server/Dockerfile -t fluidmusic-server .
docker run -d --name fluidmusic -p 8920:8920 \
  -v fm-data:/data -v /path/to/music:/music:ro \
  --restart unless-stopped fluidmusic-server
```

## Without Docker

```bash
cargo build --release -p fluidmusic-server
(cd apps/desktop && npm ci && npm run build)
target/release/fluidmusic-server --library ~/Music --web-dir apps/desktop/dist
```

The first admin token is written to `fluidmusic-data/admin-token` (readable
only by you) and never to the log. Use it to sign in from an app, and create
tokens for your other devices there or with `POST /api/tokens`.

## Configuration

Settings come from command-line options, a TOML file (`--config`, see
[server/fluidmusic.example.toml](../server/fluidmusic.example.toml)) or
environment variables: `FLUIDMUSIC_BIND`, `FLUIDMUSIC_DATA_DIR`,
`FLUIDMUSIC_WEB_DIR`, `FLUIDMUSIC_CONFIG`, `FLUIDMUSIC_REMOTE_BIND`,
`FLUIDMUSIC_TRUSTED_PROXIES`, `FLUIDMUSIC_ADDRESSES`, `FLUIDMUSIC_REMOTE_WEB`.

| Setting | Default | |
|---|---|---|
| `bind` | `127.0.0.1:8920` | Use `0.0.0.0:8920` for your local network |
| `remote_bind` | | A second listener for your tunnel or proxy, like `0.0.0.0:8921`; everything on it is treated as remote ([remote-access.md](remote-access.md)) |
| `trusted_proxies` | | Addresses or networks whose forwarding headers are read, for rate limiting only |
| `addresses` | found by itself, except in Docker | Where devices reach this server, like `http://192.168.1.20:8920` and `https://music-api.example.com`. Shown when linking, and passed on to linked devices when it changes |
| `remote_web` | `false` | Also serve the web app on `remote_bind`. Off, strangers can't see which app this is |
| `data_dir` | `fluidmusic-data` | Databases, tokens, backups |
| `libraries` | | Music folders to scan |
| `web_dir` | | The built web app to serve at `/` |
| `ffmpeg` | from `PATH` | Transcoding; optional |
| `[away]` | | `cloudflared`: your own cloudflared program, for "Connect away from home". Unset, the one in `PATH`, or else the official release is downloaded when it's first needed |
| `[tor]` | | `onion_address`, `socks_proxy` |
| `[[mirror]]` | | Other servers to copy sync data and backups to |
| `[discovery]` | on | `enabled = false` turns off Openverse suggestions |
| `watch` | `true` | Rescan when files change in a music folder |
| `announce` | `true` | Announce the server on the local network (mDNS) so apps find it; only when `bind` isn't 127.0.0.1. Apps also ask the addresses on your network on ports 8920 and 8922, so they find a server in Docker, or on a router that drops announcements, if it uses one of those |
| `metrics` | `false` | Prometheus metrics at `/metrics` |
| `[lookups]` | on | `lyrics`, `radio`, `podcasts`: online lookups the server makes for the apps |
| `[updates]` | `mode = "notify"` | `off`, `notify`, or `auto` (update the container from the app) |

Health checks: `GET /healthz` (up) and `GET /readyz` (databases answer).

## Away from home

In the app, open Settings › Server › Connect away from home, or run
`fluidmusic-server away` (in Docker: `docker exec -it fluidmusic
fluidmusic-server away`).

See [remote-access.md](remote-access.md) for Cloudflare Tunnel, a self-hosted
tunnel, your own domain, other tunnels or a VPN, and [security.md](security.md)
for what each one can see.

## Music folders

Folders in the config (or `--library`) are always scanned. Admins can also
add and remove folders from the apps (Settings › Server › Music folders),
browsing the server's folders to pick one; those are kept in
`data_dir/libraries.json`. Removing a folder only forgets its songs: files
are never moved or deleted. New and changed files are picked up on their
own a few seconds after copying stops.

To edit tags or save covers from the apps, the folder must be writable by
the server (in Docker, mount it without `:ro`).

## Backup copies

Admins add destinations from the apps (Settings › Server › Backup copies):
a folder or USB drive on the server, S3-compatible storage, WebDAV or SFTP.
See [backups.md](backups.md#copies-of-the-server-to-other-places).

## Linking a computer, phone, tablet or TV

A linked device has its own key instead of a token, and everything between it
and the server is encrypted, whatever carries it.

1. Where you're signed in already, open Settings › Server › Link a device. It
   shows an address and a code. (Or run `fluidmusic-server link-code`.)
2. In the FluidMusic app on the new device, choose Link to a server and type
   both.
3. Check that both screens show the same number, and approve it.

A device that signs in with an admin token already can switch at home with
Settings › Server › Upgrade security. Its downloads stay, and old tokens keep
working until you remove them. Lost a device? Remove it under Linked devices.

## A second server as a backup

A second FluidMusic server can keep a copy of the first one's backups and sync
data. It connects to the main server by itself, over an encrypted channel, and
can't do anything else there.

1. On the main server, run `fluidmusic-server link-code`. It shows a code and
   waits. (In Docker: `docker compose exec -it fluidmusic fluidmusic-server
   link-code`, with `FLUIDMUSIC_ADDRESSES` set to the server's home address.)
2. On the backup server, run `fluidmusic-server link 192.168.1.20` with the
   main server's address, and type the code.
3. Check that both show the same six digits, and type `y` on the main server.

It then copies every few minutes. `fluidmusic-server test` on the backup server
checks the connection, `status` shows the last copy, and on the main server
`devices` lists what's linked and `revoke <name>` cuts it off. Linking happens
at home or over your VPN; after that it also works through the main server's
away-from-home address, if it's in `addresses`. Use the same `--data-dir` as
the running server for these commands.

`fluidmusic-server new-key` gives a server a new key, for example once a year.
Restart it afterwards; everything linked to it follows by itself.

`[[mirror]]` in the config keeps working, but needs an admin token of the other
server.

## HTTPS

The server speaks plain HTTP; put it behind a reverse proxy for HTTPS, and
keep `bind` on `127.0.0.1`.

**Caddy**

```
music.example.com {
    reverse_proxy 127.0.0.1:8920
}
```

**nginx**

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name music.example.com;
    ssl_protocols TLSv1.3;
    # ssl_certificate and ssl_certificate_key here
    client_max_body_size 1g;          # backups can be up to 1 GB
    proxy_read_timeout 60s;           # Play on long-polls up to 25 s
    location / {
        proxy_pass http://127.0.0.1:8920;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

**Traefik** (Docker labels)

```yaml
labels:
  - traefik.enable=true
  - traefik.http.routers.fluidmusic.rule=Host(`music.example.com`)
  - traefik.http.routers.fluidmusic.tls.certresolver=letsencrypt
  - traefik.http.services.fluidmusic.loadbalancer.server.port=8920
```

## Tor

FluidMusic doesn't bundle Tor. Add a hidden service to your own `torrc` that
forwards to the server's `bind` address, and set `tor.onion_address` so the
apps are offered it. See the example config.

## Backing up the server

```bash
fluidmusic-server --data-dir /var/lib/fluidmusic backup /mnt/backups/fluidmusic
```

Writes consistent copies of the databases while the server runs. Back up the
`backups/` folder, `server-id`, `link-keys.json` and your music as ordinary
files. `link-keys.json` holds this server's secret keys: keep that copy private.
Without it, linked devices have to be linked again after a restore. Backup
copies made from the apps include it only when they have a password.

## API

The full HTTP API is in [server/README.md](../server/README.md#api).
