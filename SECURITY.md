# Security policy

## Supported versions

FluidMusic has no releases yet. Security fixes go to the `main` branch, and
after the first release, to the latest release.

## Reporting a problem

Please **don't** open a public issue for a security problem. Report it
privately through GitHub's
[private vulnerability reporting](https://github.com/Lin8x/FluidMusic/security/advisories/new)
(it reaches the maintainer only), or by email to **lin8x.github@gmail.com**.

Include what you found, how to reproduce it, and what an attacker could do
with it. You'll get a reply confirming it arrived, updates while it's fixed,
and credit when it's fixed unless you'd rather not be named.

## Scope

Especially welcome: anything that weakens profile locks or decoy mode, reads
sync or backup data without the keys, leaks data the user didn't choose to
share, or gets past the server's token checks.

## How FluidMusic protects your data

See [docs/security.md](docs/security.md) (what's protected, against whom, and
what isn't done yet), [docs/encryption.md](docs/encryption.md) and
[vault/README.md](vault/README.md). FluidMusic's encryption design has not
been reviewed by a third party yet.

## Verifying downloads

Releases are signed with the **FluidMusic Releases** OpenPGP key
([`docs/release-key.asc`](docs/release-key.asc), also on keys.openpgp.org):

```
5CF5 77F6 52D7 2881 790E 85DF F8D5 ECAE B1A4 77F0
```

The Android app is signed with one certificate, kept forever:
`21:23:4F:4D:F3:ED:20:00:2B:8B:98:BD:6D:AB:55:2C:EC:B8:E7:1A:D2:76:71:D2:E4:03:5B:F3:6A:86:B0:58` (SHA-256). How to check a download: [docs/verify.md](docs/verify.md).

## Protecting the project itself

The release key and this repository are what every update is checked against,
so the maintainer:

- uses a hardware security key or passkey for the GitHub account,
- signs commits and tags,
- keeps branch protection on `main`.

A changed release key must be signed by the old one.
