//! FluidMusic profiles and locks, shared by every app.
//!
//! - [`lock`]: PIN (1 to 12 digits) and password (8 to 64 characters) rules,
//!   plus Argon2id PHC hashing.
//! - [`crypto`]: Argon2id key derivation and XChaCha20-Poly1305 sealing.
//! - [`profile`]: profiles with encrypted data, decoy mode and wait times
//!   after wrong tries.
//!
//! No I/O: apps store the profile records themselves.

pub mod backup;
pub mod crypto;
pub mod lock;
pub mod profile;
pub mod recovery;
pub mod release;
pub mod sync;
#[cfg(feature = "wasm")]
pub mod wasm;
