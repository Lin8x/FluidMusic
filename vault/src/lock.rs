//! Profile lock secrets: a PIN (1 to 12 digits) or a password (8 to 64
//! characters), hashed with Argon2id into a PHC string.
//!
//! Secrets are wrapped in [`Secret`], whose `Debug` output is always
//! `[redacted]`, and no error message here ever contains the secret.

use std::fmt;

use argon2::password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash};
use argon2::{Algorithm, Argon2, Params, Version};

/// What kind of lock a profile uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LockKind {
    /// Digits only, 1 to 12 of them.
    Pin,
    /// Any characters, 8 to 64 of them (counted as Unicode scalar values).
    Password,
}

pub const PIN_MIN: usize = 1;
pub const PIN_MAX: usize = 12;
pub const PASSWORD_MIN: usize = 8;
pub const PASSWORD_MAX: usize = 64;

/// A PIN or password. `Debug` never prints the value.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// The value itself. Keep it out of logs and errors.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl From<String> for Secret {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl From<&str> for Secret {
    fn from(value: &str) -> Self {
        Self(value.to_owned())
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[redacted]")
    }
}

impl Drop for Secret {
    fn drop(&mut self) {
        // Best effort: overwrite the bytes in place (no reallocation, since the
        // capacity already fits) before the allocation is freed.
        let len = self.0.len();
        self.0.clear();
        self.0.extend(std::iter::repeat_n('0', len));
        self.0.clear();
    }
}

/// Why a secret was rejected. Messages never include the secret.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LockError {
    #[error("PIN must be {PIN_MIN} to {PIN_MAX} digits")]
    PinLength,
    #[error("PIN must contain digits only")]
    PinNotDigits,
    #[error("password must be {PASSWORD_MIN} to {PASSWORD_MAX} characters")]
    PasswordLength,
    #[error("could not hash secret")]
    Hash,
    #[error("stored lock hash is invalid")]
    BadHash,
}

/// Checks that `secret` is a valid secret of `kind`.
pub fn validate(kind: LockKind, secret: &Secret) -> Result<(), LockError> {
    let s = secret.expose();
    match kind {
        LockKind::Pin => {
            if !(PIN_MIN..=PIN_MAX).contains(&s.len()) {
                // Report length first only if all characters are ASCII digits
                // or the string is empty; otherwise report the content problem.
                if s.is_empty() || s.bytes().all(|b| b.is_ascii_digit()) {
                    return Err(LockError::PinLength);
                }
                return Err(LockError::PinNotDigits);
            }
            if !s.bytes().all(|b| b.is_ascii_digit()) {
                return Err(LockError::PinNotDigits);
            }
        }
        LockKind::Password => {
            if !(PASSWORD_MIN..=PASSWORD_MAX).contains(&s.chars().count()) {
                return Err(LockError::PasswordLength);
            }
        }
    }
    Ok(())
}

fn hasher() -> Argon2<'static> {
    // Argon2id v19 with the crate's default (OWASP-recommended) cost parameters.
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::default())
}

/// Validates `secret` and hashes it with Argon2id and a random salt.
/// Returns a PHC string (`$argon2id$v=19$...`).
pub fn hash(kind: LockKind, secret: &Secret) -> Result<String, LockError> {
    validate(kind, secret)?;
    let phc = hasher()
        .hash_password(secret.expose().as_bytes())
        .map_err(|_| LockError::Hash)?;
    Ok(phc.to_string())
}

/// Checks `secret` against a PHC string produced by [`hash`].
///
/// Returns `Ok(false)` for a wrong secret and `Err(BadHash)` if the stored
/// string can't be parsed.
pub fn verify(phc: &str, secret: &Secret) -> Result<bool, LockError> {
    let parsed = PasswordHash::new(phc).map_err(|_| LockError::BadHash)?;
    Ok(hasher()
        .verify_password(secret.expose().as_bytes(), &parsed)
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_is_redacted() {
        let s = Secret::new("hunter2-but-longer");
        assert_eq!(format!("{s:?}"), "[redacted]");
        assert_eq!(format!("{:?}", Some(&s)), "Some([redacted])");
    }

    #[test]
    fn pin_limits() {
        let ok = |p: &str| validate(LockKind::Pin, &Secret::from(p));
        assert_eq!(ok(""), Err(LockError::PinLength));
        assert_eq!(ok("1"), Ok(()));
        assert_eq!(ok("123456789012"), Ok(()));
        assert_eq!(ok("1234567890123"), Err(LockError::PinLength));
        assert_eq!(ok("12a4"), Err(LockError::PinNotDigits));
        assert_eq!(ok(" 1234"), Err(LockError::PinNotDigits));
        // Non-ASCII digits (Arabic-Indic) are rejected.
        assert_eq!(ok("١٢٣"), Err(LockError::PinNotDigits));
    }

    #[test]
    fn password_limits() {
        let ok = |p: &str| validate(LockKind::Password, &Secret::from(p));
        assert_eq!(ok("1234567"), Err(LockError::PasswordLength));
        assert_eq!(ok("12345678"), Ok(()));
        assert_eq!(ok(&"a".repeat(64)), Ok(()));
        assert_eq!(ok(&"a".repeat(65)), Err(LockError::PasswordLength));
        // Counted in characters, not bytes: 8 two-byte characters is fine,
        // 64 four-byte characters is fine.
        assert_eq!(ok(&"é".repeat(8)), Ok(()));
        assert_eq!(ok(&"🎵".repeat(64)), Ok(()));
        assert_eq!(ok(&"🎵".repeat(7)), Err(LockError::PasswordLength));
    }

    #[test]
    fn hash_and_verify_pin() {
        let phc = hash(LockKind::Pin, &Secret::from("2468")).unwrap();
        assert!(phc.starts_with("$argon2id$v=19$"));
        assert!(!phc.contains("2468"));
        assert!(verify(&phc, &Secret::from("2468")).unwrap());
        assert!(!verify(&phc, &Secret::from("2469")).unwrap());
    }

    #[test]
    fn hash_and_verify_password() {
        let pw = Secret::from("correct horse battery");
        let a = hash(LockKind::Password, &pw).unwrap();
        let b = hash(LockKind::Password, &pw).unwrap();
        // Random salt: same secret, different hashes, both verify.
        assert_ne!(a, b);
        assert!(verify(&a, &pw).unwrap());
        assert!(verify(&b, &pw).unwrap());
        assert!(!verify(&a, &Secret::from("correct horse battery!")).unwrap());
    }

    #[test]
    fn hash_rejects_invalid() {
        assert_eq!(
            hash(LockKind::Pin, &Secret::from("12ab")),
            Err(LockError::PinNotDigits)
        );
        assert_eq!(
            hash(LockKind::Password, &Secret::from("short")),
            Err(LockError::PasswordLength)
        );
    }

    #[test]
    fn verify_rejects_garbage_hash() {
        assert_eq!(
            verify("not a phc string", &Secret::from("1234")),
            Err(LockError::BadHash)
        );
    }
}
