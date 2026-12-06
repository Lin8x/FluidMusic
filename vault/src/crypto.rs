//! Key derivation and authenticated encryption for profile data.
//!
//! - Argon2id turns a PIN or password and a random salt into 64 bytes: 32 for
//!   a verifier tag and 32 for the data key. New data uses [`KdfParams::preferred`]
//!   (256 MiB and 1 pass, about half a second on a laptop; 64 MiB and 3
//!   passes on devices with little memory, see [`set_strength`]). Data made
//!   before parameters were stored uses [`KdfParams::LEGACY`] (19 MiB, 2
//!   passes) and keeps opening.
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

/// Argon2id cost parameters, stored next to whatever they protect.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct KdfParams {
    /// Memory in KiB.
    pub m: u32,
    /// Passes.
    pub t: u32,
    /// Lanes.
    pub p: u32,
}

/// How much memory and time new keys get on this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Strength {
    /// 256 MiB, 1 pass: phones, tablets, computers.
    Standard,
    /// 64 MiB, 3 passes (RFC 9106's second recommendation): TV boxes and
    /// other devices with little memory.
    Light,
}

static STRENGTH: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// Chooses the strength for new keys on this device (call once at start).
pub fn set_strength(s: Strength) {
    let v = match s {
        Strength::Standard => 0,
        Strength::Light => 1,
    };
    STRENGTH.store(v, std::sync::atomic::Ordering::Relaxed);
}

pub fn strength() -> Strength {
    match STRENGTH.load(std::sync::atomic::Ordering::Relaxed) {
        1 => Strength::Light,
        _ => Strength::Standard,
    }
}

impl KdfParams {
    /// What data without stored parameters was made with (the OWASP minimum).
    pub const LEGACY: KdfParams = KdfParams {
        m: 19 * 1024,
        t: 2,
        p: 1,
    };
    pub const STANDARD: KdfParams = KdfParams {
        m: 256 * 1024,
        t: 1,
        p: 1,
    };
    pub const LIGHT: KdfParams = KdfParams {
        m: 64 * 1024,
        t: 3,
        p: 1,
    };

    /// The parameters for new keys on this device.
    pub fn preferred() -> KdfParams {
        match strength() {
            Strength::Standard => Self::STANDARD,
            Strength::Light => Self::LIGHT,
        }
    }

    /// Refuses parameters that are too weak or would exhaust memory, so a
    /// tampered file can't make a key cheap to guess or crash the app.
    fn checked(self) -> Result<KdfParams, CryptoError> {
        let ok = (Self::LEGACY.m..=1024 * 1024).contains(&self.m)
            && (1..=10).contains(&self.t)
            && (1..=4).contains(&self.p);
        if ok { Ok(self) } else { Err(CryptoError::Kdf) }
    }
}

fn argon2(k: KdfParams) -> Result<Argon2<'static>, CryptoError> {
    let k = k.checked()?;
    let params = Params::new(k.m, k.t, k.p, Some(64)).map_err(|_| CryptoError::Kdf)?;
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
    kdf: KdfParams,
) -> Result<Derived, CryptoError> {
    let mut out = Zeroizing::new([0u8; 64]);
    argon2(kdf)?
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
        let k = KdfParams::LEGACY;
        let a = derive(b"2468", &salt, None, k).unwrap();
        let b = derive(b"2468", &salt, None, k).unwrap();
        assert_eq!(a.verifier, b.verifier);
        assert_eq!(*a.key, *b.key);
        assert_ne!(a.verifier, *a.key, "verifier and key must differ");
        let c = derive(b"2469", &salt, None, k).unwrap();
        assert_ne!(a.verifier, c.verifier);
        let d = derive(b"2468", &[8u8; SALT_LEN], None, k).unwrap();
        assert_ne!(a.verifier, d.verifier);
        let e = derive(b"2468", &salt, Some(b"device"), k).unwrap();
        assert_ne!(a.verifier, e.verifier);
        assert_ne!(*a.key, *e.key);
        let f = derive(b"2468", &salt, None, KdfParams::LIGHT).unwrap();
        assert_ne!(a.verifier, f.verifier, "parameters change the result");
    }

    #[test]
    fn known_answer_for_legacy_parameters() {
        // Pins the output for data made before parameters were stored, so it
        // keeps opening after any refactor.
        let d = derive(b"2468", &[7u8; SALT_LEN], None, KdfParams::LEGACY).unwrap();
        let hex: String = d.verifier.iter().map(|x| format!("{x:02x}")).collect();
        assert_eq!(
            hex,
            "2cc9911b8ef04e7f783181c97396f466f6f69dc083b6a56faa61c7ab4aea072c"
        );
    }

    #[test]
    fn refuses_weak_or_huge_parameters() {
        let salt = [1u8; SALT_LEN];
        for k in [
            KdfParams {
                m: 1024,
                t: 1,
                p: 1,
            },
            KdfParams {
                m: 4 * 1024 * 1024,
                t: 1,
                p: 1,
            },
            KdfParams {
                m: 65536,
                t: 0,
                p: 1,
            },
            KdfParams {
                m: 65536,
                t: 1,
                p: 9,
            },
        ] {
            assert!(matches!(
                derive(b"x", &salt, None, k),
                Err(CryptoError::Kdf)
            ));
        }
    }

    #[test]
    fn constant_time_compare() {
        assert!(ct_eq(b"abc", b"abc"));
        assert!(!ct_eq(b"abc", b"abd"));
        assert!(!ct_eq(b"abc", b"ab"));
    }
}
