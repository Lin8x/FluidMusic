//! End-to-end encrypted sync.
//!
//! Each profile that syncs has a random 32-byte **sync key**. The server only
//! ever stores data sealed with it ([`seal_blob`]) and copies of the key
//! wrapped for each linked device ([`wrap_key`]), so it can keep and copy your
//! likes, playlists and settings but can't read them.
//!
//! Wrapping is hybrid: X25519 and ML-KEM-768 (FIPS 203) both contribute to
//! the wrapping key, so it stays safe if either one is broken (including by a
//! future quantum computer).
//!
//! Linking a new device goes through the server, so both screens show a short
//! **verification code** derived from the new device's public key
//! ([`verification_code`]). If the codes match, the server didn't swap in a
//! key of its own.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD_NO_PAD as B64;
use hkdf::Hkdf;
use ml_kem::kem::{Decapsulate, KeyExport};
use ml_kem::{B32, MlKem768, Seed};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, KEY_LEN};

type Ek = ml_kem::EncapsulationKey<MlKem768>;
type Dk = ml_kem::DecapsulationKey<MlKem768>;
type Ct = ml_kem::Ciphertext<MlKem768>;

const X_LEN: usize = 32;
const EK_LEN: usize = 1184;
const CT_LEN: usize = 1088;
const WRAP_VERSION: u8 = 1;

/// A device's private keys. Keep inside encrypted storage (the profile vault).
#[derive(Clone, Serialize, Deserialize)]
pub struct DeviceKeys {
    x25519: String,
    mlkem_seed: String,
}

impl std::fmt::Debug for DeviceKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DeviceKeys([redacted])")
    }
}

impl DeviceKeys {
    pub fn generate() -> Result<Self, CryptoError> {
        let x: [u8; 32] = crypto::random_array()?;
        let seed: [u8; 64] = crypto::random_array()?;
        Ok(Self {
            x25519: B64.encode(x),
            mlkem_seed: B64.encode(seed),
        })
    }

    /// Keys that are always the same for the same seeds (see [`crate::recovery`]).
    pub(crate) fn from_seeds(x25519: &[u8; 32], mlkem: &[u8; 64]) -> Self {
        Self {
            x25519: B64.encode(x25519),
            mlkem_seed: B64.encode(mlkem),
        }
    }

    fn x(&self) -> Result<StaticSecret, CryptoError> {
        let b: [u8; 32] = decode_arr(&self.x25519)?;
        Ok(StaticSecret::from(b))
    }

    fn dk(&self) -> Result<Dk, CryptoError> {
        let b: [u8; 64] = decode_arr(&self.mlkem_seed)?;
        let seed = Seed::try_from(&b[..]).map_err(|_| CryptoError::Format)?;
        Ok(Dk::from_seed(seed))
    }

    /// The public key to share: X25519 (32 bytes) then ML-KEM-768 (1184), base64.
    pub fn public(&self) -> Result<String, CryptoError> {
        let mut out = Vec::with_capacity(X_LEN + EK_LEN);
        out.extend_from_slice(PublicKey::from(&self.x()?).as_bytes());
        out.extend_from_slice(&self.dk()?.encapsulation_key().to_bytes());
        Ok(B64.encode(out))
    }
}

fn decode(s: &str) -> Result<Vec<u8>, CryptoError> {
    B64.decode(s.trim_end_matches('='))
        .map_err(|_| CryptoError::Format)
}

fn decode_arr<const N: usize>(s: &str) -> Result<[u8; N], CryptoError> {
    decode(s)?.try_into().map_err(|_| CryptoError::Format)
}

fn split_public(public: &str) -> Result<(PublicKey, Ek, Vec<u8>), CryptoError> {
    let raw = decode(public)?;
    if raw.len() != X_LEN + EK_LEN {
        return Err(CryptoError::Format);
    }
    let x: [u8; 32] = raw[..X_LEN].try_into().map_err(|_| CryptoError::Format)?;
    let ek_bytes = ml_kem::Key::<Ek>::try_from(&raw[X_LEN..]).map_err(|_| CryptoError::Format)?;
    let ek = Ek::new(&ek_bytes).map_err(|_| CryptoError::Format)?;
    Ok((PublicKey::from(x), ek, raw))
}

fn combine(x_ss: &[u8], kem_ss: &[u8], transcript: &[u8]) -> Zeroizing<[u8; KEY_LEN]> {
    let mut ikm = Zeroizing::new(Vec::with_capacity(64));
    ikm.extend_from_slice(x_ss);
    ikm.extend_from_slice(kem_ss);
    let hk = Hkdf::<Sha256>::new(None, &ikm);
    let mut k = Zeroizing::new([0u8; KEY_LEN]);
    let mut info = b"fluidmusic hybrid wrap v1|".to_vec();
    info.extend_from_slice(&Sha256::digest(transcript));
    hk.expand(&info, k.as_mut()).expect("valid length");
    k
}

/// Wraps `key` for the device with `recipient_public`. `context` (for
/// example the sync id) must be the same when unwrapping.
pub fn wrap_key(
    recipient_public: &str,
    key: &[u8; KEY_LEN],
    context: &str,
) -> Result<String, CryptoError> {
    let (x_pub, ek, raw_pub) = split_public(recipient_public)?;
    let eph = StaticSecret::from(crypto::random_array::<32>()?);
    let eph_pub = PublicKey::from(&eph);
    let x_ss = eph.diffie_hellman(&x_pub);
    let m = B32::from(crypto::random_array::<32>()?);
    let (ct, kem_ss) = ek.encapsulate_deterministic(&m);

    let mut transcript = Vec::new();
    transcript.extend_from_slice(&raw_pub);
    transcript.extend_from_slice(eph_pub.as_bytes());
    transcript.extend_from_slice(&ct);
    transcript.extend_from_slice(context.as_bytes());
    let wk = combine(x_ss.as_bytes(), &kem_ss, &transcript);
    let sealed = crypto::seal(&wk, context.as_bytes(), key)?;

    let mut out = Vec::with_capacity(1 + X_LEN + CT_LEN + sealed.len());
    out.push(WRAP_VERSION);
    out.extend_from_slice(eph_pub.as_bytes());
    out.extend_from_slice(&ct);
    out.extend_from_slice(&sealed);
    Ok(B64.encode(out))
}

/// Unwraps a key from [`wrap_key`] with this device's private keys.
pub fn unwrap_key(
    keys: &DeviceKeys,
    wrapped: &str,
    context: &str,
) -> Result<Zeroizing<[u8; KEY_LEN]>, CryptoError> {
    let raw = decode(wrapped)?;
    if raw.len() < 1 + X_LEN + CT_LEN || raw[0] != WRAP_VERSION {
        return Err(CryptoError::Format);
    }
    let eph: [u8; 32] = raw[1..1 + X_LEN]
        .try_into()
        .map_err(|_| CryptoError::Format)?;
    let eph_pub = PublicKey::from(eph);
    let ct_bytes = &raw[1 + X_LEN..1 + X_LEN + CT_LEN];
    let ct = Ct::try_from(ct_bytes).map_err(|_| CryptoError::Format)?;
    let x_ss = keys.x()?.diffie_hellman(&eph_pub);
    let kem_ss = keys.dk()?.decapsulate(&ct);

    let mut transcript = decode(&keys.public()?)?;
    transcript.extend_from_slice(eph_pub.as_bytes());
    transcript.extend_from_slice(ct_bytes);
    transcript.extend_from_slice(context.as_bytes());
    let wk = combine(x_ss.as_bytes(), &kem_ss, &transcript);
    let plain = crypto::open(&wk, context.as_bytes(), &raw[1 + X_LEN + CT_LEN..])?;
    let key: [u8; KEY_LEN] = plain
        .as_slice()
        .try_into()
        .map_err(|_| CryptoError::Format)?;
    Ok(Zeroizing::new(key))
}

/// A short code both devices show while linking: 3 groups of 3 digits from a
/// hash of the new device's public key and the pairing id.
pub fn verification_code(public: &str, pairing_id: &str) -> Result<String, CryptoError> {
    let raw = decode(public)?;
    let mut h = Sha256::new();
    h.update(b"fluidmusic link code v1|");
    h.update(pairing_id.as_bytes());
    h.update(b"|");
    h.update(&raw);
    let d = h.finalize();
    let n = u64::from_be_bytes(d[..8].try_into().expect("8 bytes")) % 1_000_000_000;
    let s = format!("{n:09}");
    Ok(format!("{} {} {}", &s[..3], &s[3..6], &s[6..]))
}

/// A new random sync key.
pub fn new_sync_key() -> Result<Zeroizing<[u8; KEY_LEN]>, CryptoError> {
    Ok(Zeroizing::new(crypto::random_array()?))
}

/// A new random id for a sync space or a device (32 hex characters).
pub fn new_id() -> Result<String, CryptoError> {
    let b: [u8; 16] = crypto::random_array()?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

fn blob_aad(sync_id: &str, epoch: u32) -> Vec<u8> {
    format!("fluidmusic sync blob v1|{sync_id}|{epoch}").into_bytes()
}

/// Seals sync data for the server. `epoch` counts key rotations.
pub fn seal_blob(
    key: &[u8; KEY_LEN],
    sync_id: &str,
    epoch: u32,
    plain: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    crypto::seal(key, &blob_aad(sync_id, epoch), plain)
}

pub fn open_blob(
    key: &[u8; KEY_LEN],
    sync_id: &str,
    epoch: u32,
    blob: &[u8],
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    crypto::open(key, &blob_aad(sync_id, epoch), blob)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hybrid_wrap_round_trip() {
        let dev = DeviceKeys::generate().unwrap();
        let public = dev.public().unwrap();
        assert_eq!(decode(&public).unwrap().len(), X_LEN + EK_LEN);
        let key = new_sync_key().unwrap();
        let w = wrap_key(&public, &key, "sync-1").unwrap();
        assert_eq!(*unwrap_key(&dev, &w, "sync-1").unwrap(), *key);
        // Wrong context, other device, tampering: refused.
        assert!(unwrap_key(&dev, &w, "sync-2").is_err());
        let other = DeviceKeys::generate().unwrap();
        assert!(unwrap_key(&other, &w, "sync-1").is_err());
        let mut raw = decode(&w).unwrap();
        raw[40] ^= 1;
        assert!(unwrap_key(&dev, &B64.encode(raw), "sync-1").is_err());
        // Fresh randomness every time.
        assert_ne!(w, wrap_key(&public, &key, "sync-1").unwrap());
        // Keys survive serialization; Debug never shows them.
        let back: DeviceKeys = serde_json::from_str(&serde_json::to_string(&dev).unwrap()).unwrap();
        assert_eq!(back.public().unwrap(), public);
        assert_eq!(format!("{dev:?}"), "DeviceKeys([redacted])");
    }

    #[test]
    fn verification_codes() {
        let a = DeviceKeys::generate().unwrap().public().unwrap();
        let b = DeviceKeys::generate().unwrap().public().unwrap();
        let c = verification_code(&a, "p1").unwrap();
        assert_eq!(c.len(), 11);
        assert!(c.chars().all(|ch| ch.is_ascii_digit() || ch == ' '));
        assert_eq!(c, verification_code(&a, "p1").unwrap());
        assert_ne!(c, verification_code(&b, "p1").unwrap());
        assert_ne!(c, verification_code(&a, "p2").unwrap());
    }

    #[test]
    fn blobs_bind_to_id_and_epoch() {
        let key = new_sync_key().unwrap();
        let b = seal_blob(&key, "s", 1, b"{}").unwrap();
        assert_eq!(&*open_blob(&key, "s", 1, &b).unwrap(), b"{}");
        assert!(open_blob(&key, "s", 2, &b).is_err());
        assert!(open_blob(&key, "t", 1, &b).is_err());
        assert_eq!(new_id().unwrap().len(), 32);
    }
}
