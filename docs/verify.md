# Verifying downloads

Every FluidMusic release is signed, so you can check that a download is
the official one and wasn't changed on the way.

## The keys

| Key | What it signs | Where to find it |
|---|---|---|
| **FluidMusic Releases** (OpenPGP, Ed25519) | `SHA256SUMS` → `SHA256SUMS.asc` | [`docs/release-key.asc`](release-key.asc), its fingerprint in [`docs/release-key.fingerprint`](release-key.fingerprint), and [keys.openpgp.org](https://keys.openpgp.org) |
| Updater key (minisign) | desktop updates and `SHA256SUMS` → `SHA256SUMS.sig`; the apps check this before installing an update | [`docs/updater-key.pub`](updater-key.pub) |
| Android signing certificate | `FluidMusic.apk`, the same certificate forever | SHA-256 in [`docs/android-cert.sha256`](android-cert.sha256) |
| Docker image | `ghcr.io/lin8x/fluidmusic`, keyless (Sigstore cosign) | built by `.github/workflows/release.yml` |

The release key's fingerprint is `5CF5 77F6 52D7 2881 790E 85DF F8D5 ECAE B1A4 77F0`, and the Android certificate's
SHA-256 is `21:23:4F:4D:F3:ED:20:00:2B:8B:98:BD:6D:AB:55:2C:EC:B8:E7:1A:D2:76:71:D2:E4:03:5B:F3:6A:86:B0:58`. The fingerprint is also shown in the README, SECURITY.md and each app's About and updates
screen.

## The quick way

```bash
scripts/verify.sh FluidMusic-macOS.dmg                 # any file from the latest release
scripts/verify.sh FluidMusic.apk --version 0.2.0       # a file from a given release
scripts/verify.sh --image ghcr.io/lin8x/fluidmusic:0.2.0
```

Without cloning the repository:

```bash
curl -fsSL https://raw.githubusercontent.com/Lin8x/FluidMusic/main/scripts/verify.sh | bash -s -- FluidMusic-macOS.dmg
```

## By hand

### Any file (Linux, macOS, Windows with Git Bash)

```bash
curl -fsSLO https://raw.githubusercontent.com/Lin8x/FluidMusic/main/docs/release-key.asc
gpg --import release-key.asc
# Download SHA256SUMS and SHA256SUMS.asc from the same release as your file, then:
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS --ignore-missing      # macOS: shasum -a 256 -c SHA256SUMS --ignore-missing
```

`gpg --verify` must say **Good signature from "FluidMusic Releases"** with
the fingerprint in `docs/release-key.fingerprint`, and `sha256sum` must say
**OK** for your file.

### Android

```bash
apksigner verify --print-certs FluidMusic.apk
```

The **SHA-256 digest** must match `docs/android-cert.sha256` (ignoring
colons and case). Inside the app, Settings › About and updates says
"Matches the official FluidMusic key" when it does.

### Docker

```bash
cosign verify ghcr.io/lin8x/fluidmusic:<version> \
  --certificate-identity-regexp '^https://github.com/Lin8x/FluidMusic/.github/workflows/release.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

### Build provenance

Every release file also has a GitHub build attestation:

```bash
gh attestation verify FluidMusic-macOS.dmg --repo Lin8x/FluidMusic
```

## macOS and Windows warnings

Releases aren't signed with paid Apple or Microsoft certificates yet, so:

- **macOS** may say FluidMusic "can't be opened because Apple cannot check
  it". After verifying the download, right-click the app, choose **Open**,
  then **Open** again (or System Settings › Privacy & Security › Open
  Anyway). Homebrew and `install.sh` do this for you.
- **Windows** SmartScreen may say "Windows protected your PC". After
  verifying the download, choose **More info › Run anyway**.

## If the key ever changes

A new key is signed by the old one, announced in a signed notice in the
release notes and here, and the old fingerprint stays listed below as
retired.

Retired keys: none.
