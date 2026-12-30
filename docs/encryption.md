# Encryption

FluidMusic uses maintained, widely used Rust libraries for all of its
cryptography. Stored data is handled by one shared crate (`vault/`) that every
app uses: as WebAssembly on the web and desktop, and through UniFFI on Android
and iOS. Connections between linked devices and servers are handled by another
(`link/`), described in [security.md](security.md).
FluidMusic's own design has **not** been reviewed by a third party.

| What | How |
|---|---|
| PIN and password | Argon2id with a random salt per slot, then HKDF-SHA256 |
| Device binding | A random device secret in the OS keychain, Android Keystore or iOS Keychain, used as the HKDF salt |
| Profile data | XChaCha20-Poly1305 with a random nonce, bound to the profile and slot |
| Decoy mode | A second sealed slot that always exists, filled with random data when decoy mode is off; unlocking always does the same work |
| Sync | A random sync key, wrapped for each device with X25519 combined with ML-KEM-768 (hybrid, post-quantum) |
| Backups (`.fmbackup`) | zstd, then XChaCha20-Poly1305 under a key from the backup password (Argon2id), with a versioned header |
| Memory | Keys are zeroed when dropped; secrets never appear in logs or errors |

Every sealed format starts with a format and version marker, so algorithms
can change later without breaking old data.

The full design, including the limits of short PINs, is in
[vault/README.md](../vault/README.md).

## Not done yet

Compared with the project's security standard, these are still open:

- Argon2id uses 19 MiB of memory and 2 passes (the OWASP minimum), not
  256 MiB tuned to about a second per device. Raising it needs a versioned
  migration so existing profiles keep opening.
- No passphrase strength meter yet.
- The server speaks plain HTTP; TLS 1.3 comes from your reverse proxy
  ([self-hosting.md](self-hosting.md#https)).
- The app database and caches on each device aren't encrypted as a whole;
  profile data inside them is.
