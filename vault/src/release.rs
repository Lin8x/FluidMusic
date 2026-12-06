//! Checking release downloads before an in-app update installs them.
//!
//! Every release has `SHA256SUMS` (the SHA-256 of each file) and
//! `SHA256SUMS.sig`, a minisign signature of it made with the FluidMusic
//! updater key (the same key Tauri's updater uses on desktop). An app
//! downloads both, checks the signature against the key built into it,
//! then checks the file it downloaded against its line in `SHA256SUMS`.
//! Nothing here does I/O.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use minisign_verify::{PublicKey, Signature};

/// The official updater public key, in Tauri's format (base64 of the
/// minisign public key file). Empty until the release keys exist; then
/// updates can't be verified and the apps say so.
pub const OFFICIAL_KEY: &str = include_str!("../../docs/updater-key.pub");

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ReleaseError {
    #[error("this build has no update key, so updates can't be verified")]
    NoKey,
    #[error("the update key is damaged")]
    BadKey,
    #[error("the signature is damaged")]
    BadSignature,
    #[error("the signature doesn't match the official FluidMusic key")]
    NotOfficial,
    #[error("the file isn't listed in SHA256SUMS")]
    NotListed,
    #[error("the file doesn't match its checksum")]
    Mismatch,
}

fn decode_b64_text(s: &str) -> Option<String> {
    let bytes = B64.decode(s.trim()).ok()?;
    String::from_utf8(bytes).ok()
}

/// Checks `sig` (the contents of `SHA256SUMS.sig`) over `sums` with `key`
/// (Tauri's format). Use [`verify_official`] in the apps.
pub fn verify_with(key: &str, sums: &[u8], sig: &str) -> Result<(), ReleaseError> {
    if key.trim().is_empty() {
        return Err(ReleaseError::NoKey);
    }
    let key_text = decode_b64_text(key).ok_or(ReleaseError::BadKey)?;
    let pk = PublicKey::decode(&key_text).map_err(|_| ReleaseError::BadKey)?;
    let sig_text = decode_b64_text(sig).ok_or(ReleaseError::BadSignature)?;
    let sig = Signature::decode(&sig_text).map_err(|_| ReleaseError::BadSignature)?;
    pk.verify(sums, &sig, false)
        .map_err(|_| ReleaseError::NotOfficial)
}

/// Checks `SHA256SUMS` against the official key.
pub fn verify_official(sums: &[u8], sig: &str) -> Result<(), ReleaseError> {
    verify_with(OFFICIAL_KEY, sums, sig)
}

/// Whether this build can verify updates at all.
pub fn has_official_key() -> bool {
    !OFFICIAL_KEY.trim().is_empty()
}

/// The lowercase hex SHA-256 listed for `name` in a `SHA256SUMS` file
/// (`<hash>  <name>` or `<hash> *<name>` lines).
pub fn listed_sha256(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (hash, file) = line.split_once(char::is_whitespace)?;
        let file = file.trim_start().trim_start_matches('*');
        (file == name && hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

/// Checks a downloaded file's SHA-256 (hex) against signed `SHA256SUMS`.
pub fn check_file(sums: &str, sig: &str, name: &str, sha256_hex: &str) -> Result<(), ReleaseError> {
    verify_official(sums.as_bytes(), sig)?;
    let want = listed_sha256(sums, name).ok_or(ReleaseError::NotListed)?;
    if want.eq_ignore_ascii_case(sha256_hex.trim()) {
        Ok(())
    } else {
        Err(ReleaseError::Mismatch)
    }
}

/// Splits `1.2.3-beta.4` into numbers and an optional pre-release part.
fn parse(v: &str) -> Option<([u64; 3], Option<&str>)> {
    let v = v.trim().trim_start_matches('v');
    let (core, pre) = match v.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (v, None),
    };
    let mut n = [0u64; 3];
    let mut parts = core.split('.');
    for slot in &mut n {
        *slot = parts.next()?.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some((n, pre))
}

/// Semver precedence for pre-release identifiers (numeric ones compare as
/// numbers and sort before text).
fn cmp_pre(a: &str, b: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering::*;
    let (mut x, mut y) = (a.split('.'), b.split('.'));
    loop {
        match (x.next(), y.next()) {
            (None, None) => return Equal,
            (None, Some(_)) => return Less,
            (Some(_), None) => return Greater,
            (Some(p), Some(q)) => {
                let o = match (p.parse::<u64>(), q.parse::<u64>()) {
                    (Ok(m), Ok(n)) => m.cmp(&n),
                    (Ok(_), Err(_)) => Less,
                    (Err(_), Ok(_)) => Greater,
                    (Err(_), Err(_)) => p.cmp(q),
                };
                if o != Equal {
                    return o;
                }
            }
        }
    }
}

/// Whether `candidate` is a newer version than `current` (semver rules:
/// `1.2.0-beta.1` < `1.2.0`). Unparseable versions are never newer.
pub fn is_newer(current: &str, candidate: &str) -> bool {
    use std::cmp::Ordering::*;
    let (Some((a, ap)), Some((b, bp))) = (parse(current), parse(candidate)) else {
        return false;
    };
    match b.cmp(&a) {
        Greater => true,
        Less => false,
        Equal => match (ap, bp) {
            (None, _) => false,
            (Some(_), None) => true,
            (Some(p), Some(q)) => cmp_pre(q, p) == Greater,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A throwaway key pair made for these tests with `tauri signer generate`
    // (no passphrase); it signs nothing real.
    const TEST_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDYyRDNFQTVCNENCREJENTQKUldSVXZiMU1XK3JUWW53cWtjZVMxNFBJZGJkcWlTK21odlBGVCtsRXhMRVFYRGUxVXE1K2xiVk8K";
    const SUMS: &str =
        "aaaa0123456789abcdef0123456789abcdef0123456789abcdef0123456789ab  FluidMusic.apk\n";
    const SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSVXZiMU1XK3JUWWh4OHozUzAxMnpVQTNDeHdyUVlHM254Z0haa3FaTmJVSEVyQWt4K0hNdTBHOWdJZTV3N29DN1k0RXhTQ1E1YVFyMWhJMGgwUGxodW04bHZYc094eVFNPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2NTkxNTM0CWZpbGU6U0hBMjU2U1VNUwpFYWt6Z1plK1RwR1lOUWpyb2M5Q1h6U3FiY2NJZGVDQll1TTBIUVBvR0JVWWhxdFZ6L1RJbXROQ0l6anFLa21MakdvQkhzcnJ0TWdSOFpjejlBOERDZz09Cg==";

    #[test]
    fn accepts_the_signed_sums_and_rejects_tampering() {
        assert_eq!(verify_with(TEST_KEY, SUMS.as_bytes(), SIG), Ok(()));
        let tampered = SUMS.replace('a', "b");
        assert_eq!(
            verify_with(TEST_KEY, tampered.as_bytes(), SIG),
            Err(ReleaseError::NotOfficial)
        );
        assert_eq!(
            verify_with(TEST_KEY, SUMS.as_bytes(), "bm90IGEgc2lnbmF0dXJl"),
            Err(ReleaseError::BadSignature)
        );
        assert_eq!(
            verify_with("", SUMS.as_bytes(), SIG),
            Err(ReleaseError::NoKey)
        );
        assert_eq!(
            verify_with("bm90IGEga2V5", SUMS.as_bytes(), SIG),
            Err(ReleaseError::BadKey)
        );
    }

    #[test]
    fn finds_files_in_sha256sums() {
        let sums = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  FluidMusic.apk\n\
                    ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789 *FluidMusic-iOS.ipa\n";
        assert_eq!(
            listed_sha256(sums, "FluidMusic.apk").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert_eq!(
            listed_sha256(sums, "FluidMusic-iOS.ipa").as_deref(),
            Some("abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789")
        );
        assert_eq!(listed_sha256(sums, "FluidMusic"), None);
    }

    #[test]
    fn compares_versions() {
        assert!(is_newer("0.1.0", "0.1.1"));
        assert!(is_newer("0.1.0", "v0.2.0"));
        assert!(is_newer("0.9.9", "1.0.0"));
        assert!(is_newer("1.0.0-beta.1", "1.0.0"));
        assert!(is_newer("1.0.0-beta.2", "1.0.0-beta.10"));
        assert!(is_newer("1.0.0-alpha", "1.0.0-beta"));
        assert!(!is_newer("1.0.0", "1.0.0"));
        assert!(!is_newer("1.0.0", "1.0.0-beta.1"));
        assert!(!is_newer("1.2.0", "1.1.9"));
        assert!(!is_newer("1.0.0", "garbage"));
        assert!(!is_newer("1.0.0", "1.0"));
    }
}
