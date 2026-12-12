# Updating

While it's open, FluidMusic on Android and on your computer checks GitHub
for a new version about once a day, with a plain request that says nothing
about you. When it finds one it asks once: **Update available**, with
**Update now** (on Android, **Download update**) or **Later**. Later means it
won't ask again for that version; you can still update from **Settings ›
About and updates**, which also has **Check for updates** and the one
switch, **Check automatically**, to turn the daily check off. Nothing
downloads or installs until you say so, and nothing runs in the background
while the app is closed.

Before installing, FluidMusic backs up its data on that device. If an
update fails, nothing changes; if the new version can't read the data, the
backup is put back.

| How you installed it | How it updates |
|---|---|
| macOS `.dmg`, Windows `.exe`/`.msi`, Linux AppImage, `.deb`, `.rpm` | **Update now** downloads, verifies and installs it, then restarts |
| Windows portable `.zip`, Linux tarball (`install.sh`) | **Update now** replaces its own files after verifying them |
| Homebrew, Scoop, Chocolatey, an apt/dnf/zypper repository | **Update now** runs the package manager's own command and shows its output |
| Flatpak | **Update now** uses the Flatpak update portal |
| Snap, AUR, Nix | **Update now** opens a terminal with the command (`sudo snap refresh fluidmusic`, your AUR helper, `nix profile upgrade fluidmusic`) |
| Android `FluidMusic.apk` | **Download update** downloads and verifies the APK, backs up, then Android asks you to confirm installation |
| Android from F-Droid, Obtainium or Google Play | Updates come from that app; FluidMusic doesn't check |
| iPhone/iPad from AltStore or SideStore | **Update now** opens AltStore or SideStore with the FluidMusic source |
| Web app | Downloads the new version in the background, then asks once; press **Reload** to use it |
| Docker | Admins see new versions in the web app. Run `docker compose pull && docker compose up -d`, or set `FLUIDMUSIC_UPDATE=auto` and mount the Docker socket to update from the app ([self-hosting.md](self-hosting.md)) |

Updates are only downloaded over HTTPS and only installed after their
signature checks out ([verify.md](verify.md)).

## Uninstalling

- **macOS:** drag FluidMusic from Applications to the Bin, or
  `brew uninstall --cask fluidmusic`.
- **Windows:** Settings › Apps, or `scoop uninstall fluidmusic`, or run the
  one-line installer with `-Uninstall`.
- **Linux:** your package manager, or `curl -fsSL https://raw.githubusercontent.com/Lin8x/FluidMusic/main/install.sh | bash -s -- --uninstall`.
- **Android, iPhone, iPad:** like any app. Make a backup first to keep your
  likes and playlists.
- **Docker:** `docker compose down` (add `-v` to delete the server's data).

Your music files are never touched by uninstalling.
