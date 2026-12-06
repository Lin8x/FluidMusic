# Security policy

## Supported versions

FluidMusic has no releases yet. Security fixes go to the `main` branch.

## Reporting a problem

Please **don't** open a public issue for a security problem. Report it
privately through GitHub's
[private vulnerability reporting](https://github.com/Lin8x/FluidMusic/security/advisories/new)
for this repository.

Include what you found, how to reproduce it, and what an attacker could do
with it. We'll confirm we got it, keep you updated, and credit you when it's
fixed unless you'd rather not be named.

## Scope

Especially welcome: anything that weakens profile locks or decoy mode, reads
sync or backup data without the keys, leaks data the user didn't choose to
share, or bypasses the server's token checks. The crypto design is in
[vault/README.md](vault/README.md).
