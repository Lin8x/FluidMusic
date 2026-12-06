//! Key derivation and authenticated encryption for profile data.
//!
//! - Argon2id (19 MiB, 2 passes, 1 lane: the OWASP minimum) turns a PIN or
//!   password and a random salt into 64 bytes: 32 for a verifier tag and 32
//!   for the data key.
//! - When the platform has secure storage (Keychain, Android Keystore,
//!   Secret Service, Credential Manager), a random *device secret* kept there
//!   is mixed in with HKDF-SHA256, both into the key and the verifier. Copied
//!   profile files then can't be brute-forced on another machine.
//! - Data is sealed with XChaCha20-Poly1305 and a random 24-byte nonce.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::Zeroizing;

pub const SALT_LEN: usize = 16;
pub const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 24;
/// First byte of every sealed blob, so the format can change later.
const SEAL_VERSION: u8 = 1;

pub type Key = Zeroizing<[u8; KEY_LEN]>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum CryptoError {
    #[error("could not decrypt: wrong key or damaged data")]
    Open,
    #[error("unsupported data format")]
    Format,
    #[error("key derivation failed")]
    Kdf,
    #[error("the system random source failed")]
    Random,
}

/// Fills `buf` from the OS random source.
pub fn random(buf: &mut [u8]) -> Result<(), CryptoError> {
    getrandom::fill(buf).map_err(|_| CryptoError::Random)
}

pub fn random_array<const N: usize>() -> Result<[u8; N], CryptoError> {
    let mut a = [0u8; N];
    random(&mut a)?;
    Ok(a)
}

/// Argon2id parameters. Fixed for format version 1.
fn argon2() -> Result<Argon2<'static>, CryptoError> {
    let params = Params::new(19 * 1024, 2, 1, Some(64)).map_err(|_| CryptoError::Kdf)?;
    Ok(Argon2::new(Algorithm::Argon2id, Version::V0x13, params))
}

fn hkdf(ikm: &[u8], device_secret: Option<&[u8]>, info: &[u8]) -> Key {
    let hk = Hkdf::<Sha256>::new(device_secret, ikm);
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    hk.expand(info, out.as_mut())
        .expect("32 bytes is a valid HKDF-SHA256 length");
    out
}

/// What a secret and salt derive to.
pub struct Derived {
    /// Stored to recognise the right secret. Not usable as a key.
    pub verifier: [u8; 32],
    pub key: Key,
}

/// Derives the verifier and data key for `secret` with `salt`.
pub fn derive(
    secret: &[u8],
    salt: &[u8; SALT_LEN],
    device_secret: Option<&[u8]>,
) -> Result<Derived, CryptoError> {
    let mut out = Zeroizing::new([0u8; 64]);
    argon2()?
        .hash_password_into(secret, salt, out.as_mut())
        .map_err(|_| CryptoError::Kdf)?;
    let verifier = *hkdf(&out[..32], device_secret, b"fluidmusic verifier v1");
    let key = hkdf(&out[32..], device_secret, b"fluidmusic vault key v1");
    Ok(Derived { verifier, key })
}

/// Derives the data key for a profile without a lock from its stored random
/// key and the device secret.
pub fn open_key(stored: &[u8; KEY_LEN], device_secret: Option<&[u8]>) -> Key {
    hkdf(stored, device_secret, b"fluidmusic open profile key v1")
}

/// Constant-time equality for equal-length byte strings.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b) {
        diff |= x ^ y;
    }
    // Keep the optimiser from short-circuiting the loop.
    std::hint::black_box(diff) == 0
}

/// Encrypts `plain`, binding it to `aad` (for example the profile id and slot).
pub fn seal(key: &[u8; KEY_LEN], aad: &[u8], plain: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| CryptoError::Format)?;
    let nonce_bytes: [u8; NONCE_LEN] = random_array()?;
    let nonce = XNonce::from(nonce_bytes);
    let ct = cipher
        .encrypt(&nonce, Payload { msg: plain, aad })
        .map_err(|_| CryptoError::Format)?;
    let mut out = Vec::with_capacity(1 + NONCE_LEN + ct.len());
    out.push(SEAL_VERSION);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// Decrypts a blob from [`seal`].
pub fn open(
    key: &[u8; KEY_LEN],
    aad: &[u8],
    blob: &[u8],
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    if blob.len() < 1 + NONCE_LEN + 16 {
        return Err(CryptoError::Format);
    }
    if blob[0] != SEAL_VERSION {
        return Err(CryptoError::Format);
    }
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| CryptoError::Format)?;
    let nonce = XNonce::try_from(&blob[1..1 + NONCE_LEN]).map_err(|_| CryptoError::Format)?;
    let plain = cipher
        .decrypt(
            &nonce,
            Payload {
                msg: &blob[1 + NONCE_LEN..],
                aad,
            },
        )
        .map_err(|_| CryptoError::Open)?;
    Ok(Zeroizing::new(plain))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_open_round_trip_and_tamper() {
        let key: [u8; 32] = random_array().unwrap();
        let blob = seal(&key, b"p1:main", b"hello").unwrap();
        assert_eq!(&*open(&key, b"p1:main", &blob).unwrap(), b"hello");
        // Wrong AAD, wrong key, flipped bit, truncated: all rejected.
        assert_eq!(open(&key, b"p1:decoy", &blob), Err(CryptoError::Open));
        let other: [u8; 32] = random_array().unwrap();
        assert_eq!(open(&other, b"p1:main", &blob), Err(CryptoError::Open));
        let mut bad = blob.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert_eq!(open(&key, b"p1:main", &bad), Err(CryptoError::Open));
        assert_eq!(
            open(&key, b"p1:main", &blob[..10]),
            Err(CryptoError::Format)
        );
        // Fresh nonce each time.
        assert_ne!(
            seal(&key, b"a", b"x").unwrap(),
            seal(&key, b"a", b"x").unwrap()
        );
    }

    #[test]
    fn derive_is_deterministic_and_bound_to_inputs() {
        let salt = [7u8; SALT_LEN];
        let a = derive(b"2468", &salt, None).unwrap();
        let b = derive(b"2468", &salt, None).unwrap();
        assert_eq!(a.verifier, b.verifier);
        assert_eq!(*a.key, *b.key);
        assert_ne!(a.verifier, *a.key, "verifier and key must differ");
        let c = derive(b"2469", &salt, None).unwrap();
        assert_ne!(a.verifier, c.verifier);
        let d = derive(b"2468", &[8u8; SALT_LEN], None).unwrap();
        assert_ne!(a.verifier, d.verifier);
        let e = derive(b"2468", &salt, Some(b"device")).unwrap();
        assert_ne!(a.verifier, e.verifier);
        assert_ne!(*a.key, *e.key);
    }

    #[test]
    fn constant_time_compare() {
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"ab"));
    }
}
