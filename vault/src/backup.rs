//! The FluidMusic backup file format (`.fmbackup`).
//!
//! ```text
//! "FMBACKUP" | version (1 byte) | header length (u32 LE) | header JSON | body
//! ```
//!
//! The header says how the file is made (format, encryption, KDF salt, body
//! checksum) but nothing about what's inside: no names and no counts. The body
//! is the app's payload compressed with zstd and, unless the owner turned
//! encryption off, sealed with XChaCha20-Poly1305 under a key from the backup
//! password (Argon2id). The header is the associated data, so it can't be
//! altered without the body failing to open.
//!
//! Backups don't use the device secret: they must restore on a new device.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD_NO_PAD as B64;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, KdfParams, SALT_LEN};
use crate::lock::{self, LockError, LockKind, Secret};

const MAGIC: &[u8; 8] = b"FMBACKUP";
pub const FORMAT_VERSION: u8 = 1;
/// Refuse absurd headers from damaged files.
const MAX_HEADER: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Header {
    pub format: u8,
    /// Unix seconds.
    pub created_at: u64,
    /// "xchacha20poly1305+argon2id" or "none".
    pub encryption: String,
    pub compression: String,
    /// Base64 Argon2id salt (encrypted backups only).
    pub salt: Option<String>,
    /// Argon2id parameters. Missing in backups made before they were stored
    /// ([`KdfParams::LEGACY`]); left out of the JSON then, so those headers
    /// (and their associated data) stay byte-for-byte the same.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kdf: Option<KdfParams>,
    /// Base64 verifier, to tell a wrong password from a damaged file.
    pub key_check: Option<String>,
    /// Hex SHA-256 of the body.
    pub body_sha256: String,
    pub body_len: u64,
}

impl Header {
    pub fn encrypted(&self) -> bool {
        self.encryption != "none"
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum BackupError {
    #[error("this isn't a FluidMusic backup")]
    NotABackup,
    #[error("this backup was made by a newer FluidMusic (format {0})")]
    NewerFormat(u8),
    #[error("the backup is incomplete or damaged")]
    Damaged,
    #[error("wrong backup password")]
    WrongPassword,
    #[error("this backup is encrypted; enter its password")]
    NeedsPassword,
    #[error(transparent)]
    Password(#[from] LockError),
    #[error(transparent)]
    Crypto(#[from] CryptoError),
}

fn compress(data: &[u8]) -> Vec<u8> {
    ruzstd::encoding::compress_to_vec(data, ruzstd::encoding::CompressionLevel::Fastest)
}

/// Largest payload a backup may expand to (guards against zip bombs).
const MAX_PAYLOAD: u64 = 512 * 1024 * 1024;

fn decompress(data: &[u8]) -> Result<Vec<u8>, BackupError> {
    use std::io::Read;
    let dec = ruzstd::decoding::StreamingDecoder::new(data).map_err(|_| BackupError::Damaged)?;
    let mut out = Vec::new();
    dec.take(MAX_PAYLOAD + 1)
        .read_to_end(&mut out)
        .map_err(|_| BackupError::Damaged)?;
    if out.len() as u64 > MAX_PAYLOAD {
        return Err(BackupError::Damaged);
    }
    Ok(out)
}

fn assemble(header: &Header, body: &[u8]) -> Vec<u8> {
    let h = serde_json::to_vec(header).expect("header serializes");
    let mut out = Vec::with_capacity(13 + h.len() + body.len());
    out.extend_from_slice(MAGIC);
    out.push(FORMAT_VERSION);
    out.extend_from_slice(&(h.len() as u32).to_le_bytes());
    out.extend_from_slice(&h);
    out.extend_from_slice(body);
    out
}

/// Header bytes as stored, used as associated data.
fn header_aad(header: &Header) -> Vec<u8> {
    let mut h = header.clone();
    // The checksum covers the body, so it can't be part of the body's AAD.
    h.body_sha256 = String::new();
    h.body_len = 0;
    serde_json::to_vec(&h).expect("header serializes")
}

/// Makes a backup of `payload`. With `password`, the body is encrypted; the
/// password follows the same rules as a profile password (8 to 64 characters).
pub fn create(payload: &str, password: Option<&Secret>, now: u64) -> Result<Vec<u8>, BackupError> {
    let packed = compress(payload.as_bytes());
    let mut header = Header {
        format: FORMAT_VERSION,
        created_at: now,
        encryption: "none".into(),
        compression: "zstd".into(),
        salt: None,
        kdf: None,
        key_check: None,
        body_sha256: String::new(),
        body_len: 0,
    };
    let body = match password {
        None => packed,
        Some(pw) => {
            lock::validate(LockKind::Password, pw)?;
            let salt: [u8; SALT_LEN] = crypto::random_array()?;
            let kdf = KdfParams::STANDARD;
            let d = crypto::derive(pw.expose().as_bytes(), &salt, None, kdf)?;
            header.kdf = Some(kdf);
            header.encryption = "xchacha20poly1305+argon2id".into();
            header.salt = Some(B64.encode(salt));
            header.key_check = Some(B64.encode(d.verifier));
            crypto::seal(&d.key, &header_aad(&header), &packed)?
        }
    };
    header.body_sha256 = hex(&Sha256::digest(&body));
    header.body_len = body.len() as u64;
    Ok(assemble(&header, &body))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Reads the header and checks the body is complete (no password needed).
pub fn inspect(file: &[u8]) -> Result<Header, BackupError> {
    if file.len() < 13 || &file[..8] != MAGIC {
        return Err(BackupError::NotABackup);
    }
    if file[8] > FORMAT_VERSION {
        return Err(BackupError::NewerFormat(file[8]));
    }
    let hlen = u32::from_le_bytes(file[9..13].try_into().expect("4 bytes")) as usize;
    if hlen > MAX_HEADER || file.len() < 13 + hlen {
        return Err(BackupError::Damaged);
    }
    let header: Header =
        serde_json::from_slice(&file[13..13 + hlen]).map_err(|_| BackupError::Damaged)?;
    let body = &file[13 + hlen..];
    if body.len() as u64 != header.body_len || hex(&Sha256::digest(body)) != header.body_sha256 {
        return Err(BackupError::Damaged);
    }
    Ok(header)
}

/// Opens a backup and returns its payload.
pub fn open(file: &[u8], password: Option<&Secret>) -> Result<Zeroizing<String>, BackupError> {
    let header = inspect(file)?;
    let hlen = u32::from_le_bytes(file[9..13].try_into().expect("4 bytes")) as usize;
    let body = &file[13 + hlen..];
    let packed = if header.encrypted() {
        let pw = password.ok_or(BackupError::NeedsPassword)?;
        let salt: [u8; SALT_LEN] = B64
            .decode(header.salt.as_deref().ok_or(BackupError::Damaged)?)
            .ok()
            .and_then(|v| v.try_into().ok())
            .ok_or(BackupError::Damaged)?;
        let kdf = header.kdf.unwrap_or(KdfParams::LEGACY);
        let d = crypto::derive(pw.expose().as_bytes(), &salt, None, kdf)?;
        let check = B64
            .decode(header.key_check.as_deref().ok_or(BackupError::Damaged)?)
            .map_err(|_| BackupError::Damaged)?;
        if !crypto::ct_eq(&d.verifier, &check) {
            return Err(BackupError::WrongPassword);
        }
        crypto::open(&d.key, &header_aad(&header), body)
            .map_err(|_| BackupError::Damaged)?
            .to_vec()
    } else {
        body.to_vec()
    };
    let plain = decompress(&packed)?;
    String::from_utf8(plain)
        .map(Zeroizing::new)
        .map_err(|_| BackupError::Damaged)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;
    const PAYLOAD: &str = r#"{"profiles":[{"name":"Sam","likes":["a","b"]}]}"#;

    #[test]
    fn encrypted_round_trip() {
        let pw = Secret::from("backup password");
        let f = create(PAYLOAD, Some(&pw), NOW).unwrap();
        let h = inspect(&f).unwrap();
        assert!(h.encrypted());
        assert_eq!(h.format, 1);
        assert_eq!(*open(&f, Some(&pw)).unwrap(), PAYLOAD);
        // Nothing about the contents shows without the password.
        let text = String::from_utf8_lossy(&f);
        assert!(!text.contains("Sam") && !text.contains("likes"));
        assert_eq!(
            open(&f, Some(&Secret::from("not the password"))).unwrap_err(),
            BackupError::WrongPassword
        );
        assert_eq!(open(&f, None).unwrap_err(), BackupError::NeedsPassword);
    }

    #[test]
    fn plain_round_trip_and_compression() {
        let big = format!("{{\"x\":\"{}\"}}", "la".repeat(50_000));
        let f = create(&big, None, NOW).unwrap();
        assert!(!inspect(&f).unwrap().encrypted());
        assert!(
            f.len() < big.len() / 10,
            "zstd should shrink repetitive data"
        );
        assert_eq!(*open(&f, None).unwrap(), big);
    }

    #[test]
    fn damage_is_detected() {
        let pw = Secret::from("backup password");
        let f = create(PAYLOAD, Some(&pw), NOW).unwrap();
        assert_eq!(
            inspect(&f[..f.len() - 1]).unwrap_err(),
            BackupError::Damaged
        );
        let mut flipped = f.clone();
        *flipped.last_mut().unwrap() ^= 1;
        assert_eq!(inspect(&flipped).unwrap_err(), BackupError::Damaged);
        assert_eq!(
            inspect(b"not a backup at all").unwrap_err(),
            BackupError::NotABackup
        );
        let mut newer = f.clone();
        newer[8] = 9;
        assert_eq!(inspect(&newer).unwrap_err(), BackupError::NewerFormat(9));
        // Editing the header (even keeping the checksum right) breaks the body.
        let hlen = u32::from_le_bytes(f[9..13].try_into().unwrap()) as usize;
        let mut h: Header = serde_json::from_slice(&f[13..13 + hlen]).unwrap();
        h.created_at += 1;
        let forged = assemble(&h, &f[13 + hlen..]);
        assert_eq!(open(&forged, Some(&pw)).unwrap_err(), BackupError::Damaged);
        // Short passwords are refused.
        assert!(create(PAYLOAD, Some(&Secret::from("short")), NOW).is_err());
    }

    #[test]
    fn backups_made_before_kdf_was_stored_still_open() {
        // Build one exactly as the first format did: no kdf in the header,
        // 19 MiB keys.
        let pw = Secret::from("backup password");
        let salt = [3u8; SALT_LEN];
        let d = crypto::derive(pw.expose().as_bytes(), &salt, None, KdfParams::LEGACY).unwrap();
        let mut header = Header {
            format: 1,
            created_at: NOW,
            encryption: "xchacha20poly1305+argon2id".into(),
            compression: "zstd".into(),
            salt: Some(B64.encode(salt)),
            kdf: None,
            key_check: Some(B64.encode(d.verifier)),
            body_sha256: String::new(),
            body_len: 0,
        };
        let aad = header_aad(&header);
        assert!(!String::from_utf8_lossy(&aad).contains("kdf"));
        let body = crypto::seal(&d.key, &aad, &compress(PAYLOAD.as_bytes())).unwrap();
        header.body_sha256 = hex(&Sha256::digest(&body));
        header.body_len = body.len() as u64;
        let file = assemble(&header, &body);
        assert_eq!(*open(&file, Some(&pw)).unwrap(), PAYLOAD);
        // New backups record their parameters.
        let new = create(PAYLOAD, Some(&pw), NOW).unwrap();
        assert_eq!(inspect(&new).unwrap().kdf, Some(KdfParams::STANDARD));
    }
}
