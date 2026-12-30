//! Passes for the gate in front of a server.
//!
//! A tunnel provider can turn strangers away before they reach the server, by
//! asking for a client certificate. Each device makes its own key for that,
//! and the server gets the certificate for it. The gate is only an extra
//! door: who may use the server is decided inside the encrypted channel.

use std::sync::{Arc, RwLock};

use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::{Error, Result, now};

/// A new pass is fetched when the old one has less than this left.
pub const RENEW_SECS: i64 = 60 * 24 * 60 * 60;

/// A device's pass for one address.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Pass {
    /// The address it's for, such as `music-api.example.com`. It's never shown
    /// to another one.
    pub host: String,
    /// The provider's id for it.
    pub id: String,
    pub expires: i64,
    /// PEM.
    pub certificate: String,
    /// PEM. Made on this device and never sent.
    pub key: String,
}

impl std::fmt::Debug for Pass {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Pass")
            .field("host", &self.host)
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

type Tls = (Vec<CertificateDer<'static>>, PrivateKeyDer<'static>);

impl Pass {
    /// Whether it's still the one `gate` knows, with enough time left.
    pub fn good_for(&self, gate: &Gate) -> bool {
        self.host == gate.host
            && gate.id.as_deref() == Some(&*self.id)
            && self.expires > now() + RENEW_SECS
    }

    /// For the TLS connection.
    pub fn tls(&self) -> Result<Tls> {
        let certs = CertificateDer::pem_slice_iter(self.certificate.as_bytes())
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| Error::Format)?;
        let key = PrivateKeyDer::from_pem_slice(self.key.as_bytes()).map_err(|_| Error::Format)?;
        if certs.is_empty() {
            return Err(Error::Format);
        }
        Ok((certs, key))
    }
}

/// A new key and the request for its certificate, both PEM. The request names
/// neither the device nor the person.
pub fn new_key() -> Result<(Zeroizing<String>, String)> {
    let key = rcgen::KeyPair::generate().map_err(|_| Error::Random)?;
    let mut p = rcgen::CertificateParams::default();
    p.distinguished_name = rcgen::DistinguishedName::new();
    p.distinguished_name
        .push(rcgen::DnType::CommonName, "FluidMusic device");
    let ask = p
        .serialize_request(&key)
        .and_then(|r| r.pem())
        .map_err(|_| Error::Format)?;
    Ok((Zeroizing::new(key.serialize_pem()), ask))
}

/// Where a device keeps its pass while it runs. Clones share it.
#[derive(Clone, Default)]
pub struct PassSlot(Arc<RwLock<Option<Pass>>>);

impl PassSlot {
    pub fn new(p: Option<Pass>) -> Self {
        Self(Arc::new(RwLock::new(p)))
    }
    pub fn get(&self) -> Option<Pass> {
        self.0.read().unwrap_or_else(|p| p.into_inner()).clone()
    }
    pub fn set(&self, p: Option<Pass>) {
        *self.0.write().unwrap_or_else(|e| e.into_inner()) = p;
    }
    /// The pass for `host`, if that's the one it was made for.
    pub fn for_host(&self, host: &str) -> Option<Pass> {
        self.get().filter(|p| p.host.eq_ignore_ascii_case(host))
    }
}

/// The server's gate, as a linked device sees it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Gate {
    pub host: String,
    /// The pass this device has, if any.
    pub id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PassAsk {
    pub csr: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct PassGiven {
    pub host: String,
    pub id: String,
    pub expires: i64,
    pub certificate: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pass_is_only_for_its_own_address() {
        let (key, ask) = new_key().unwrap();
        assert!(ask.starts_with("-----BEGIN CERTIFICATE REQUEST-----"));
        let cert = rcgen::generate_simple_self_signed(vec!["x.example".to_owned()]).unwrap();
        let p = Pass {
            host: "music-api.example.com".into(),
            id: "1".into(),
            expires: now() + 2 * RENEW_SECS,
            certificate: cert.cert.pem(),
            key: key.to_string(),
        };
        assert_eq!(p.tls().unwrap().0.len(), 1);
        assert!(!format!("{p:?}").contains("PRIVATE"));
        let slot = PassSlot::new(Some(p.clone()));
        assert!(slot.for_host("music-api.example.com").is_some());
        assert!(slot.for_host("evil.example").is_none());
        let gate = |id: &str| Gate {
            host: p.host.clone(),
            id: Some(id.into()),
        };
        assert!(p.good_for(&gate("1")));
        assert!(!p.good_for(&gate("2")), "a newer one was made");
        let old = Pass {
            expires: now() + 5,
            ..p.clone()
        };
        assert!(!old.good_for(&gate("1")), "about to run out");
    }
}
