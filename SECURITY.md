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

See [docs/encryption.md](docs/encryption.md) and
[vault/README.md](vault/README.md). FluidMusic's encryption design has not
been reviewed by a third party yet.

## Verifying downloads

There are no releases yet. The release signing key's fingerprint will be
listed here, in the README and in `docs/verify.md` with the first release.
