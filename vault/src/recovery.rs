//! Recovery words: 24 words on paper that bring synced data back when every
//! device is lost.
//!
//! The words (BIP-39, 256 bits and a checksum) make one more pair of sync
//! keys, always the same. The app adds it to the sync space like a device, so
//! the sync key is wrapped for it too, also after the key changes. The server
//! never sees the words, and what it stores for them is as unreadable as for
//! any other device.

use bip39::{Language, Mnemonic};
use hkdf::Hkdf;
use sha2::Sha256;
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError};
use crate::sync::DeviceKeys;

/// What the id of every set of recovery words starts with, so the apps and
/// the server can tell it from a device.
pub const ID_PREFIX: &str = "0ec0e4ed";

/// What a set of words stands for.
pub struct Recovery {
    /// Its id in the sync space (32 hex characters, 96 bits of them secret).
    pub id: String,
    pub keys: DeviceKeys,
}

/// 24 new words.
pub fn new_words() -> Result<Zeroizing<String>, CryptoError> {
    let entropy: Zeroizing<[u8; 32]> = Zeroizing::new(crypto::random_array()?);
    let m = Mnemonic::from_entropy(&entropy[..]).map_err(|_| CryptoError::Format)?;
    Ok(Zeroizing::new(m.to_string()))
}

/// Reads the words back, however they're spaced. A mistyped one is caught by
/// the checksum (255 times out of 256).
pub fn from_words(words: &str) -> Result<Recovery, CryptoError> {
    let clean = Zeroizing::new(
        words
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase(),
    );
    let m =
        Mnemonic::parse_in(Language::English, clean.as_str()).map_err(|_| CryptoError::Format)?;
    let entropy = Zeroizing::new(m.to_entropy());
    if entropy.len() != 32 {
        return Err(CryptoError::Format);
    }
    let hk = Hkdf::<Sha256>::new(None, &entropy);
    let mut k = Zeroizing::new([0u8; 32 + 64]);
    hk.expand(b"fluidmusic recovery sync keys v1", &mut k[..])
        .expect("valid length");
    let mut id = [0u8; 12];
    hk.expand(b"fluidmusic recovery id v1", &mut id)
        .expect("valid length");
    let hex: String = id.iter().map(|b| format!("{b:02x}")).collect();
    Ok(Recovery {
        id: format!("{ID_PREFIX}{hex}"),
        keys: DeviceKeys::from_seeds(
            k[..32].try_into().expect("32 bytes"),
            k[32..].try_into().expect("64 bytes"),
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::{unwrap_key, wrap_key};

    #[test]
    fn the_words_bring_the_key_back() {
        let words = new_words().unwrap();
        assert_eq!(words.split(' ').count(), 24);
        let a = from_words(&words).unwrap();
        let w = wrap_key(&a.keys.public().unwrap(), &[7; 32], "space").unwrap();
        let b = from_words(&format!(" {}\n", words.to_uppercase().replace(' ', "  "))).unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(a.id.len(), 32);
        assert_eq!(*unwrap_key(&b.keys, &w, "space").unwrap(), [7; 32]);
        let other = from_words(&new_words().unwrap()).unwrap();
        assert_ne!(other.id, a.id);
        assert!(unwrap_key(&other.keys, &w, "space").is_err());
    }

    /// Words written down today have to work in every later version.
    #[test]
    fn the_same_words_always_give_the_same_keys() {
        let words = format!("{}art", "abandon ".repeat(23));
        let r = from_words(&words).unwrap();
        assert_eq!(r.id, "0ec0e4ed0cc782138f8127389df8532e");
        assert_eq!(&r.keys.public().unwrap()[..24], "8B2L9o5+bU8N1o1KP80XQWJs");
        assert!(from_words(&"abandon ".repeat(24)).is_err(), "checksum");
        assert!(from_words("abandon abandon").is_err());
        // Twelve words are valid elsewhere, but aren't ours.
        assert!(from_words(&format!("{}about", "abandon ".repeat(11))).is_err());
    }
}
