//! Identity keys.
//!
//! - [`Identity`]: ML-DSA-87 with Ed25519. Every server and device has one.
//!   Both signatures must check out.
//! - [`RootKey`]: SLH-DSA-SHAKE-256f with Ed25519. Approves devices, and is
//!   restored from 24 recovery words.
//! - [`Signer`]: the key that signs requests. On phones and computers with a
//!   security chip it's a P-256 key that never leaves the chip; otherwise
//!   [`SoftwareSigner`] (Ed25519).

use std::fmt;
use std::sync::Arc;

use ed25519_dalek::{Signer as _, SigningKey as EdSecret, VerifyingKey as EdPublic};
use hkdf::Hkdf;
use ml_dsa::{KeyExport as _, Keypair as _, MlDsa87};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use sha2::{Digest, Sha256};
use slh_dsa::Shake256f;
use zeroize::Zeroizing;

use crate::{Error, Result, b64, random, unb64};

const ED: usize = 32;
const ED_SIG: usize = 64;
const MLDSA: usize = 2592;
const SLH: usize = 64;

/// Which hybrid a key uses. Stored with every key, so algorithms can change
/// without breaking old links.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Alg {
    MlDsa87Ed25519,
    SlhDsa256fEd25519,
}

impl Alg {
    const ALL: [(Alg, &'static str, usize); 2] = [
        (Alg::MlDsa87Ed25519, "mldsa87-ed25519", MLDSA),
        (Alg::SlhDsa256fEd25519, "slhdsa-shake256f-ed25519", SLH),
    ];
    fn name(self) -> &'static str {
        Self::ALL.iter().find(|a| a.0 == self).expect("listed").1
    }
}

/// A hybrid public key: the Ed25519 part, then the post-quantum part.
#[derive(Clone, PartialEq, Eq)]
pub struct Public {
    alg: Alg,
    raw: Vec<u8>,
}

impl Public {
    /// Checks a signature made for `context`. Both parts must be valid.
    pub fn verify(&self, context: &str, msg: &[u8], sig: &[u8]) -> Result<()> {
        if sig.len() <= ED_SIG {
            return Err(Error::Signature);
        }
        let (ed_sig, pq_sig) = sig.split_at(ED_SIG);
        let (ed, pq) = self.raw.split_at(ED);
        let ed = EdPublic::from_bytes(ed.try_into().map_err(|_| Error::Format)?)
            .map_err(|_| Error::Format)?;
        let ed_sig = ed25519_dalek::Signature::from_slice(ed_sig).map_err(|_| Error::Signature)?;
        ed.verify_strict(&bound(context, msg), &ed_sig)
            .map_err(|_| Error::Signature)?;
        let ok = match self.alg {
            Alg::MlDsa87Ed25519 => {
                let key = ml_dsa::VerifyingKey::<MlDsa87>::decode(
                    &pq.try_into().map_err(|_| Error::Format)?,
                );
                let sig =
                    ml_dsa::Signature::<MlDsa87>::try_from(pq_sig).map_err(|_| Error::Signature)?;
                key.verify_with_context(msg, context.as_bytes(), &sig)
            }
            Alg::SlhDsa256fEd25519 => {
                let key =
                    slh_dsa::VerifyingKey::<Shake256f>::try_from(pq).map_err(|_| Error::Format)?;
                let sig = slh_dsa::Signature::<Shake256f>::try_from(pq_sig)
                    .map_err(|_| Error::Signature)?;
                key.try_verify_with_context(msg, context.as_bytes(), &sig)
                    .is_ok()
            }
        };
        if ok { Ok(()) } else { Err(Error::Signature) }
    }

    /// The whole key's SHA-256, as 64 hex digits. What gets pinned.
    pub fn fingerprint(&self) -> String {
        hex(&Sha256::digest(self.to_string().as_bytes()))
    }

    /// The fingerprint's start in groups people can compare, such as
    /// `7Q4K-M2XD-9RTB-W6HF`.
    pub fn short(&self) -> String {
        let d = Sha256::digest(self.to_string().as_bytes());
        code_letters(&d[..16])
            .chunks(4)
            .map(|c| c.iter().collect::<String>())
            .collect::<Vec<_>>()
            .join("-")
    }
}

/// One easily read letter or digit per byte (no 0/O, 1/I/L, U).
pub(crate) fn code_letters(bytes: &[u8]) -> Vec<char> {
    const LETTERS: &[u8; 32] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ*#";
    // 32 symbols keep every byte unbiased; the last two are remapped to
    // digits that are easy to read.
    bytes
        .iter()
        .map(|b| match LETTERS[(b & 31) as usize] {
            b'*' => '0',
            b'#' => '1',
            c => c as char,
        })
        .collect()
}

pub(crate) fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Ed25519 has no context parameter here, so the context goes in front,
/// length first.
fn bound(context: &str, msg: &[u8]) -> Vec<u8> {
    let mut m = Vec::with_capacity(1 + context.len() + msg.len());
    m.push(context.len() as u8);
    m.extend_from_slice(context.as_bytes());
    m.extend_from_slice(msg);
    m
}

impl fmt::Display for Public {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}", self.alg.name(), b64(&self.raw))
    }
}

impl fmt::Debug for Public {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Public({})", self.short())
    }
}

impl std::str::FromStr for Public {
    type Err = Error;
    fn from_str(s: &str) -> Result<Self> {
        let (name, data) = s.split_once(':').ok_or(Error::Format)?;
        let (alg, _, len) = *Alg::ALL.iter().find(|a| a.1 == name).ok_or(Error::Format)?;
        let raw = unb64(data)?;
        if raw.len() != ED + len {
            return Err(Error::Format);
        }
        Ok(Self { alg, raw })
    }
}

impl Serialize for Public {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for Public {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        String::deserialize(d)?
            .parse()
            .map_err(serde::de::Error::custom)
    }
}

/// A server's or device's identity: ML-DSA-87 with Ed25519.
#[derive(Clone)]
pub struct Identity {
    ed: EdSecret,
    pq: ml_dsa::SigningKey<MlDsa87>,
}

impl fmt::Debug for Identity {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Identity([redacted])")
    }
}

impl Identity {
    pub fn generate() -> Result<Self> {
        let seed = Zeroizing::new(random::<64>()?);
        Self::from_seed(&seed[..])
    }

    fn from_seed(seed: &[u8]) -> Result<Self> {
        let (ed, pq) = seed.split_at_checked(32).ok_or(Error::Format)?;
        Ok(Self {
            ed: EdSecret::from_bytes(ed.try_into().map_err(|_| Error::Format)?),
            pq: ml_dsa::SigningKey::from_seed(&pq.try_into().map_err(|_| Error::Format)?),
        })
    }

    /// The secret, for encrypted or owner-only storage.
    pub fn to_secret(&self) -> Zeroizing<String> {
        let mut seed = Zeroizing::new(self.ed.to_bytes().to_vec());
        seed.extend_from_slice(&self.pq.to_seed());
        Zeroizing::new(format!("v1:{}", b64(&seed)))
    }

    pub fn from_secret(s: &str) -> Result<Self> {
        let raw = Zeroizing::new(unb64(s.trim().strip_prefix("v1:").ok_or(Error::Format)?)?);
        Self::from_seed(&raw)
    }

    pub fn public(&self) -> Public {
        let mut raw = self.ed.verifying_key().to_bytes().to_vec();
        raw.extend_from_slice(&self.pq.verifying_key().to_bytes());
        Public {
            alg: Alg::MlDsa87Ed25519,
            raw,
        }
    }

    pub fn sign(&self, context: &str, msg: &[u8]) -> Result<Vec<u8>> {
        let mut out = self.ed.sign(&bound(context, msg)).to_bytes().to_vec();
        let sig = self
            .pq
            .expanded_key()
            .sign_deterministic(msg, context.as_bytes())
            .map_err(|_| Error::Signature)?;
        out.extend_from_slice(&sig.encode());
        Ok(out)
    }
}

/// The key that approves devices, restored from 24 recovery words.
pub struct RootKey {
    entropy: Zeroizing<[u8; 32]>,
    ed: EdSecret,
    pq: slh_dsa::SigningKey<Shake256f>,
}

impl fmt::Debug for RootKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RootKey([redacted])")
    }
}

impl RootKey {
    pub fn generate() -> Result<Self> {
        Self::from_entropy(Zeroizing::new(random()?))
    }

    fn from_entropy(entropy: Zeroizing<[u8; 32]>) -> Result<Self> {
        let hk = Hkdf::<Sha256>::new(None, &entropy[..]);
        let mut k = Zeroizing::new([0u8; 128]);
        hk.expand(b"fluidmusic root key v1", &mut k[..])
            .map_err(|_| Error::Format)?;
        Ok(Self {
            ed: EdSecret::from_bytes(k[..32].try_into().map_err(|_| Error::Format)?),
            // FIPS 205 key generation from three 32-byte seeds, so the same
            // words always give the same key.
            pq: slh_dsa::SigningKey::slh_keygen_internal(&k[32..64], &k[64..96], &k[96..]),
            entropy,
        })
    }

    /// The 24 recovery words (BIP-39, English).
    pub fn words(&self) -> Result<Zeroizing<String>> {
        let m = bip39::Mnemonic::from_entropy(&self.entropy[..]).map_err(|_| Error::Format)?;
        Ok(Zeroizing::new(m.to_string()))
    }

    /// Restores the key. Mistyped words are caught by their checksum.
    pub fn from_words(words: &str) -> Result<Self> {
        let clean = Zeroizing::new(
            words
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase(),
        );
        let m = bip39::Mnemonic::parse_in(bip39::Language::English, clean.as_str())
            .map_err(|_| Error::Format)?;
        let e = Zeroizing::new(m.to_entropy());
        Self::from_entropy(Zeroizing::new(
            e.as_slice().try_into().map_err(|_| Error::Format)?,
        ))
    }

    pub fn public(&self) -> Public {
        let mut raw = self.ed.verifying_key().to_bytes().to_vec();
        raw.extend_from_slice(&slh_dsa::signature::Keypair::verifying_key(&self.pq).to_bytes());
        Public {
            alg: Alg::SlhDsa256fEd25519,
            raw,
        }
    }

    pub fn sign(&self, context: &str, msg: &[u8]) -> Result<Vec<u8>> {
        let mut out = self.ed.sign(&bound(context, msg)).to_bytes().to_vec();
        let rand = random::<32>()?;
        let sig = self
            .pq
            .try_sign_with_context(msg, context.as_bytes(), Some(&rand))
            .map_err(|_| Error::Signature)?;
        out.extend_from_slice(&sig.to_bytes());
        Ok(out)
    }
}

/// A server's new identity, vouched for by its old one. Without this, a
/// changed key is treated as a different server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Successor {
    pub old: Public,
    pub new: Public,
    sig: String,
}

const SUCCESSOR: &str = "fluidmusic server key change v1";

impl Successor {
    pub fn new(old: &Identity, new: &Identity) -> Result<Self> {
        let sig = old.sign(SUCCESSOR, new.public().to_string().as_bytes())?;
        Ok(Self {
            old: old.public(),
            new: new.public(),
            sig: b64(&sig),
        })
    }

    /// Whether `chain` leads from the pinned fingerprint to `current`.
    pub fn follows(pinned: &str, chain: &[Successor], current: &Public) -> bool {
        let mut at = pinned.to_owned();
        for s in chain.iter().skip_while(|s| s.old.fingerprint() != pinned) {
            let ok = s.old.fingerprint() == at
                && unb64(&s.sig).is_ok_and(|sig| {
                    s.old
                        .verify(SUCCESSOR, s.new.to_string().as_bytes(), &sig)
                        .is_ok()
                });
            if !ok {
                return false;
            }
            at = s.new.fingerprint();
        }
        at == current.fingerprint()
    }
}

/// The public half of a request-signing key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignKey {
    Ed25519([u8; 32]),
    /// A key inside a security chip, as a compressed SEC1 point.
    P256(Vec<u8>),
}

impl SignKey {
    /// The RFC 9421 algorithm name.
    pub fn alg(&self) -> &'static str {
        match self {
            SignKey::Ed25519(_) => "ed25519",
            SignKey::P256(_) => "ecdsa-p256-sha256",
        }
    }

    pub fn verify(&self, msg: &[u8], sig: &[u8]) -> Result<()> {
        match self {
            SignKey::Ed25519(k) => {
                let k = EdPublic::from_bytes(k).map_err(|_| Error::Format)?;
                let s = ed25519_dalek::Signature::from_slice(sig).map_err(|_| Error::Signature)?;
                k.verify_strict(msg, &s).map_err(|_| Error::Signature)
            }
            SignKey::P256(k) => {
                use p256::ecdsa::signature::Verifier as _;
                let k = p256::ecdsa::VerifyingKey::from_sec1_bytes(k).map_err(|_| Error::Format)?;
                let s = p256::ecdsa::Signature::from_slice(sig).map_err(|_| Error::Signature)?;
                k.verify(msg, &s).map_err(|_| Error::Signature)
            }
        }
    }
}

impl SignKey {
    /// A security chip's public key, as the platform gives it (a SEC1 point).
    pub fn from_chip(point: &[u8]) -> Result<Self> {
        let k = p256::ecdsa::VerifyingKey::from_sec1_bytes(point).map_err(|_| Error::Format)?;
        Ok(SignKey::P256(k.to_sec1_point(true).as_bytes().to_vec()))
    }
}

/// A security chip's DER signature, as the 64 bytes [`Signer`] returns.
pub fn chip_signature(der: &[u8]) -> Result<Vec<u8>> {
    let s = p256::ecdsa::Signature::from_der(der).map_err(|_| Error::Signature)?;
    Ok(s.to_bytes().to_vec())
}

impl Serialize for SignKey {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        let raw: &[u8] = match self {
            SignKey::Ed25519(k) => k,
            SignKey::P256(k) => k,
        };
        s.collect_str(&format_args!("{}:{}", self.alg(), b64(raw)))
    }
}

impl<'de> Deserialize<'de> for SignKey {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        let bad = || serde::de::Error::custom("invalid signing key");
        let s = String::deserialize(d)?;
        let (alg, data) = s.split_once(':').ok_or_else(bad)?;
        let raw = unb64(data).map_err(|_| bad())?;
        match alg {
            "ed25519" => Ok(SignKey::Ed25519(raw.try_into().map_err(|_| bad())?)),
            "ecdsa-p256-sha256" => {
                p256::ecdsa::VerifyingKey::from_sec1_bytes(&raw).map_err(|_| bad())?;
                Ok(SignKey::P256(raw))
            }
            _ => Err(bad()),
        }
    }
}

/// Something that signs requests: a software key here, or a security chip on
/// the platform's side.
pub trait Signer: Send + Sync {
    fn public(&self) -> SignKey;
    /// Ed25519: the 64-byte signature. P-256: `r || s`, 64 bytes, over the
    /// SHA-256 of `msg`.
    fn sign(&self, msg: &[u8]) -> Result<Vec<u8>>;
}

pub struct SoftwareSigner(EdSecret);

impl SoftwareSigner {
    pub fn generate() -> Result<Self> {
        Ok(Self(EdSecret::from_bytes(&random()?)))
    }
    pub fn to_secret(&self) -> Zeroizing<String> {
        Zeroizing::new(b64(&self.0.to_bytes()))
    }
    pub fn from_secret(s: &str) -> Result<Self> {
        let raw = Zeroizing::new(unb64(s.trim())?);
        Ok(Self(EdSecret::from_bytes(
            raw.as_slice().try_into().map_err(|_| Error::Format)?,
        )))
    }
}

impl Signer for SoftwareSigner {
    fn public(&self) -> SignKey {
        SignKey::Ed25519(self.0.verifying_key().to_bytes())
    }
    fn sign(&self, msg: &[u8]) -> Result<Vec<u8>> {
        Ok(self.0.sign(msg).to_bytes().to_vec())
    }
}

/// A device's keys.
#[derive(Clone)]
pub struct DeviceKeys {
    pub identity: Identity,
    /// Signs every request, with nothing asked of the user.
    pub request: Arc<dyn Signer>,
    /// Signs risky actions; works only after a fingerprint, face or PIN.
    pub presence: Option<Arc<dyn Signer>>,
    /// For a gate in front of the server, if it has one.
    pub pass: crate::gate::PassSlot,
}

impl DeviceKeys {
    pub fn public(&self) -> DevicePublic {
        DevicePublic {
            identity: self.identity.public(),
            request: self.request.public(),
            presence: self.presence.as_ref().map(|p| p.public()),
        }
    }
}

/// What a server knows about a device's keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DevicePublic {
    pub identity: Public,
    pub request: SignKey,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub presence: Option<SignKey>,
}

impl DevicePublic {
    /// A fixed byte form to hash and sign: every part, length first.
    pub fn bytes(&self) -> Vec<u8> {
        let part = |k: &SignKey| serde_json::to_string(k).expect("a string");
        let mut out = b"fluidmusic device v1".to_vec();
        for p in [
            self.identity.to_string(),
            part(&self.request),
            self.presence.as_ref().map(part).unwrap_or_default(),
        ] {
            out.extend_from_slice(&(p.len() as u32).to_be_bytes());
            out.extend_from_slice(p.as_bytes());
        }
        out
    }

    /// The device's id: 32 hex digits from its keys, so nobody can take
    /// another device's id.
    pub fn id(&self) -> String {
        hex(&Sha256::digest(self.bytes())[..16])
    }

    pub fn in_chip(&self) -> bool {
        matches!(self.request, SignKey::P256(_))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn device() -> DeviceKeys {
        DeviceKeys {
            identity: Identity::generate().unwrap(),
            request: Arc::new(SoftwareSigner::generate().unwrap()),
            presence: Some(Arc::new(SoftwareSigner::generate().unwrap())),
            pass: Default::default(),
        }
    }

    /// Stands in for a security chip.
    pub struct Chip(p256::ecdsa::SigningKey);
    impl Chip {
        pub fn new() -> Self {
            loop {
                if let Ok(k) = p256::ecdsa::SigningKey::from_slice(&random::<32>().unwrap()) {
                    return Self(k);
                }
            }
        }
    }
    impl Signer for Chip {
        fn public(&self) -> SignKey {
            SignKey::P256(
                self.0
                    .verifying_key()
                    .to_sec1_point(true)
                    .as_bytes()
                    .to_vec(),
            )
        }
        fn sign(&self, msg: &[u8]) -> Result<Vec<u8>> {
            use p256::ecdsa::signature::Signer as _;
            let s: p256::ecdsa::Signature = self.0.sign(msg);
            Ok(s.to_bytes().to_vec())
        }
    }

    #[test]
    fn identity_signs_and_survives_storage() {
        let id = Identity::generate().unwrap();
        let sig = id.sign("a", b"hello").unwrap();
        let p: Public = id.public().to_string().parse().unwrap();
        p.verify("a", b"hello", &sig).unwrap();
        assert!(p.verify("b", b"hello", &sig).is_err(), "other context");
        assert!(p.verify("a", b"hullo", &sig).is_err(), "other message");
        // Breaking either half alone breaks the signature.
        for i in [3, ED_SIG + 100] {
            let mut bad = sig.clone();
            bad[i] ^= 1;
            assert!(p.verify("a", b"hello", &bad).is_err(), "byte {i}");
        }
        assert!(p.verify("a", b"hello", &sig[..ED_SIG]).is_err());
        let again = Identity::from_secret(&id.to_secret()).unwrap();
        assert_eq!(again.public(), id.public());
        assert!(!format!("{id:?}").contains(&id.to_secret()[3..20]));
    }

    #[test]
    fn root_key_comes_back_from_its_words() {
        let root = RootKey::generate().unwrap();
        let words = root.words().unwrap();
        assert_eq!(words.split(' ').count(), 24);
        let again = RootKey::from_words(&format!("  {} ", words.to_uppercase())).unwrap();
        assert_eq!(again.public(), root.public());
        let sig = again.sign("approve", b"device").unwrap();
        root.public().verify("approve", b"device", &sig).unwrap();
        assert!(root.public().verify("approve", b"devise", &sig).is_err());
        // Two swapped words are caught.
        let mut w: Vec<&str> = words.split(' ').collect();
        let j = (1..24).find(|&j| w[j] != w[0]).unwrap();
        w.swap(0, j);
        let swapped = RootKey::from_words(&w.join(" "));
        assert!(swapped.is_err() || swapped.unwrap().public() != root.public());
    }

    #[test]
    fn a_new_server_key_needs_the_old_ones_signature() {
        let (a, b, c) = (
            Identity::generate().unwrap(),
            Identity::generate().unwrap(),
            Identity::generate().unwrap(),
        );
        let chain = [
            Successor::new(&a, &b).unwrap(),
            Successor::new(&b, &c).unwrap(),
        ];
        let pin = a.public().fingerprint();
        assert!(Successor::follows(&pin, &chain, &c.public()));
        assert!(Successor::follows(
            &b.public().fingerprint(),
            &chain,
            &c.public()
        ));
        assert!(Successor::follows(&pin, &[], &a.public()));
        assert!(!Successor::follows(&pin, &[], &c.public()));
        assert!(!Successor::follows(&pin, &chain[1..], &c.public()));
        // A stranger can't write itself into the chain.
        let mut forged = Successor::new(&c, &b).unwrap();
        forged.old = a.public();
        assert!(!Successor::follows(&pin, &[forged], &b.public()));
    }

    #[test]
    fn device_ids_come_from_the_keys() {
        let d = device().public();
        let back: DevicePublic = serde_json::from_str(&serde_json::to_string(&d).unwrap()).unwrap();
        assert_eq!(back.id(), d.id());
        assert_eq!(d.id().len(), 32);
        let mut other = d.clone();
        other.presence = None;
        assert_ne!(other.id(), d.id());
        assert!(!d.in_chip());
    }

    #[test]
    fn codes_are_easy_to_read() {
        let all: Vec<u8> = (0..=255).collect();
        let letters = code_letters(&all);
        assert!(letters.iter().all(|c| !"OILU".contains(*c)));
        let mut set = letters.clone();
        set.sort();
        set.dedup();
        assert_eq!(set.len(), 32);
    }
}
