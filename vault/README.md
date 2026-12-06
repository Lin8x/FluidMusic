# fluidmusic-vault

Profiles and locks for every FluidMusic app: the PIN and password rules,
key derivation, encrypted profile data and decoy mode. It has no I/O; each app
stores the profile records itself. The web and desktop app use it compiled to
WebAssembly (`apps/desktop/src/vault-wasm`, rebuilt with
`npm run build:vault`); Android and iOS will use it natively.

## Rules

- **PIN**: 1 to 12 digits (ASCII 0–9).
- **Password**: 8 to 64 characters, counted as characters, not bytes
  (NIST SP 800-63B: at least 8, and at least 64 allowed).
- **Decoy PIN or password**: the same kind as the lock, and different from it.
- After 5 wrong tries, each further wrong try makes you wait: 30 s, then
  doubling up to 1 hour. The right secret is refused while waiting too.

## Design

Each profile record has public fields (name, colour, photo, lock kind,
failure count) so the "Who's listening?" picker can show it, and two sealed
slots:

| Slot | Opened by | Contains |
|---|---|---|
| normal | the PIN or password | the app's data (settings, likes, playlists) and the decoy key |
| decoy | the decoy PIN or password | the decoy's own data and what it shows |

- **Key derivation**: Argon2id (19 MiB, 2 passes, 1 lane) over the secret and
  a random 16-byte salt per slot gives 64 bytes, split into a verifier and a
  data key through HKDF-SHA256 with separate labels.
- **Device secret**: where the OS has secure storage (Keychain, Android
  Keystore, Secret Service, Credential Manager), a random 32-byte device
  secret kept there is the HKDF salt, so copied profile files can't be
  brute-forced elsewhere. The web app has no such storage and relies on the
  PIN or password alone.
- **Sealing**: XChaCha20-Poly1305, random 24-byte nonce, with the profile id
  and slot as associated data, so slots can't be swapped between profiles or
  modes.
- **No hints about decoy mode**: when decoy mode is off, the decoy slot holds
  a random salt, a random verifier and random bytes the size of the normal
  slot. Unlocking always derives keys for both slots, so the time it takes
  doesn't reveal whether decoy mode is on.
- **Previewing decoy mode** uses the decoy key kept inside the normal slot,
  so the owner never has to type the decoy secret to configure it.
- Profiles without a lock are sealed with a random key stored in the record,
  mixed with the device secret when there is one. That protects against
  copying files to another device, not against someone using this one.
- Keys are zeroed when dropped, and secrets never appear in `Debug` output or
  error messages.

## Sync

Each syncing profile has a random 32-byte sync key. The server only stores
data sealed with it (bound to the sync id and key epoch) and the key wrapped
for each linked device. Wrapping is hybrid: an ephemeral X25519 exchange and
an ML-KEM-768 encapsulation (FIPS 203) are combined with HKDF-SHA256 over the
whole transcript, so the key stays safe if either is broken.

Linking a device goes through a mailbox on the server. Both screens show a
9-digit verification code from a hash of the new device's public key and the
link code; if they match, the server didn't substitute its own key. Revoking
a device replaces the sync key and re-wraps it for the remaining devices in
one step, so the revoked device can't read anything written afterwards.
Decoy mode is never synced.

## Backups (`.fmbackup`)

`FMBACKUP`, a format byte, then a JSON header (format, encryption, Argon2id
salt, a key check and the body's SHA-256) and the body: the payload
compressed with zstd and sealed with XChaCha20-Poly1305 under a key from the
backup password, with the header as associated data. The header names
nothing about the contents. Unencrypted backups are possible but the app
warns about them. Backups don't use the device secret, so they restore on a
new device; decoy mode is never included.

## Limits

- A short PIN is only as strong as the wait times in the app and the device
  secret. Someone who has both the profile file and the device secret can try
  every PIN offline; use a password if that matters to you.
- The failure count is stored in the record. It slows down guessing in the
  app, not an attacker who edits the file.
