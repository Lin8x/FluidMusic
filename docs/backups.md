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

## Not built yet

S3 and S3-compatible storage, Google Drive, OneDrive, Dropbox, iCloud Drive,
WebDAV, FTP, SFTP, SMB and NFS destinations; cron schedules; daily, weekly
and monthly retention; Wi-Fi-only and charging-only options; and music files
in backups.
