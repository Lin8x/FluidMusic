# Backups

## What's in a backup

A profile's likes, playlists and settings. Your music files aren't included
(back them up as ordinary files), and decoy mode is never included.

## Where they go

- Your FluidMusic server (and any mirrors it copies to).
- A file you save yourself.

Backups are encrypted with a backup password you choose (Argon2id and
XChaCha20-Poly1305), compressed with zstd, and don't depend on the device, so
they restore on a new one. You can turn encryption off, but the app warns
you.

## Schedules

Set how often (daily or weekly) in the Backups section of Settings, and how
many to keep; older ones are removed. The desktop and web apps quit when closed, so they make a missed
backup the next time they open.

## Restoring

Pick a backup and enter its password. The app checks it, shows a dry run of
what would change, and only then restores. A restore merges; it never
deletes anything.

## The server itself

See [self-hosting.md](self-hosting.md#backing-up-the-server).

## Copies of the server to other places

The server copies everything it keeps (its databases and the encrypted
backups the apps stored on it) to destinations an admin adds:

| Destination | What you need |
|---|---|
| A folder or USB drive on the server | Its full path, for example `/backups` |
| S3 and S3-compatible: AWS, MinIO, Backblaze B2, Cloudflare R2, Wasabi | Endpoint, region, bucket, access key and secret (path-style for MinIO) |
| WebDAV, for example Nextcloud | The folder URL, user name and password (an app password for Nextcloud) |
| SFTP | Host, port, user, password or private key; the server's key is remembered on first use |

- **When:** hourly, daily (03:30 UTC), weekly, or any cron expression
  (`minute hour day month weekday`, in UTC). Runs are skipped when nothing
  changed. A failed run is retried after 5 minutes, 30 minutes and 2 hours,
  and the last 20 runs are listed with how they went.
- **How many to keep:** the newest few, plus one a day, a week and a month
  for as long as you choose (by default 3, 7, 4 and 6). A copy stays if any
  rule keeps it.
- **Encrypted:** each copy is one `.fmbackup` encrypted with that
  destination's backup password. You can turn it off, with a warning.
- **Adding one tests it first:** a small file is written, listed and
  removed.

To put a copy back, stop the server and run:

```bash
fluidmusic-server --data-dir /path/to/data restore fluidmusic-server-2026-12-06T03-30-00Z.fmbackup --dry-run
fluidmusic-server --data-dir /path/to/data restore fluidmusic-server-2026-12-06T03-30-00Z.fmbackup
```

It asks for the backup password. Files already there are renamed, never
deleted.

## Not built yet

Google Drive, OneDrive, Dropbox and iCloud Drive (they need app
registrations with those companies), FTP, SMB and NFS (mount them on the
server and use a folder), Wi-Fi-only and charging-only options on phones, and
your music files in backups (back them up as ordinary files).
