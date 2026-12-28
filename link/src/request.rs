//! Signed requests: HTTP Message Signatures (RFC 9421) over the method, path,
//! query and a digest of the body, with a time and a one-time number.
//!
//! Every request carries a `device` signature. Risky actions carry a second
//! one, `presence`, from the key that only works after a fingerprint, face or
//! PIN.

use std::collections::HashMap;
use std::sync::Mutex;

use http::{HeaderMap, HeaderValue, Method, Uri};
use sha2::{Digest, Sha256};

use crate::keys::{SignKey, Signer};
use crate::{Error, Result, b64, random, unb64};

/// How far a request's time may be from ours.
pub const MAX_SKEW: i64 = 60;

/// Which signature.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Label {
    Device,
    Presence,
}

impl Label {
    fn name(self) -> &'static str {
        match self {
            Label::Device => "device",
            Label::Presence => "presence",
        }
    }
}

const COMPONENTS: &str = r#"("@method" "@path" "@query" "content-digest")"#;

/// The `Content-Digest` value (RFC 9530) of a body.
pub fn digest(body: &[u8]) -> String {
    digest_value(&Sha256::digest(body))
}

pub fn digest_value(sha256: &[u8]) -> String {
    format!("sha-256=:{}:", b64(sha256))
}

fn base(method: &Method, uri: &Uri, digest: &str, params: &str) -> String {
    format!(
        "\"@method\": {method}\n\"@path\": {}\n\"@query\": ?{}\n\"content-digest\": {digest}\n\"@signature-params\": {params}",
        uri.path(),
        uri.query().unwrap_or(""),
    )
}

/// Adds a signature to `headers`. `digest` is the body's [`digest`].
#[allow(clippy::too_many_arguments)] // Each one is part of what is signed.
pub fn sign(
    headers: &mut HeaderMap,
    method: &Method,
    uri: &Uri,
    digest: &str,
    device: &str,
    label: Label,
    key: &dyn Signer,
    now: i64,
) -> Result<()> {
    let nonce = crate::keys::hex(&random::<16>()?);
    let params = format!(
        "{COMPONENTS};created={now};nonce=\"{nonce}\";keyid=\"{device}\";alg=\"{}\";tag=\"fluidmusic-{}\"",
        key.public().alg(),
        label.name()
    );
    let sig = key.sign(base(method, uri, digest, &params).as_bytes())?;
    let value = |s: String| HeaderValue::from_str(&s).map_err(|_| Error::Format);
    headers.insert("content-digest", value(digest.to_owned())?);
    let l = label.name();
    headers.append("signature-input", value(format!("{l}={params}"))?);
    headers.append("signature", value(format!("{l}=:{}:", b64(&sig)))?);
    Ok(())
}

/// The one value for `label` in a header that may repeat.
fn labelled<'a>(headers: &'a HeaderMap, name: &str, label: Label) -> Result<&'a str> {
    let mut found = None;
    for v in headers.get_all(name) {
        let v = v.to_str().map_err(|_| Error::Format)?;
        if let Some(rest) = v
            .strip_prefix(label.name())
            .and_then(|r| r.strip_prefix('='))
            && found.replace(rest).is_some()
        {
            return Err(Error::Signature);
        }
    }
    found.ok_or(Error::Signature)
}

/// Checks the signature `label` on a request from `device`. Returns the
/// `Content-Digest` value the body must match.
#[allow(clippy::too_many_arguments)]
pub fn verify(
    headers: &HeaderMap,
    method: &Method,
    uri: &Uri,
    device: &str,
    label: Label,
    key: &SignKey,
    seen: &Seen,
    now: i64,
) -> Result<String> {
    let params = labelled(headers, "signature-input", label)?;
    let sig = labelled(headers, "signature", label)?
        .strip_prefix(':')
        .and_then(|s| s.strip_suffix(':'))
        .ok_or(Error::Signature)?;
    // Only the exact set of covered parts is accepted, so nothing can be left
    // out of a signature.
    let rest = params
        .strip_prefix(COMPONENTS)
        .and_then(|r| r.strip_prefix(';'))
        .ok_or(Error::Signature)?;
    let get = |k: &str| {
        rest.split(';')
            .filter_map(|kv| kv.split_once('='))
            .find(|(n, _)| *n == k)
            .map(|(_, v)| v.trim_matches('"'))
            .ok_or(Error::Signature)
    };
    let tag = get("tag")?.strip_prefix("fluidmusic-");
    if get("keyid")? != device || get("alg")? != key.alg() || tag != Some(label.name()) {
        return Err(Error::Signature);
    }
    let created: i64 = get("created")?.parse().map_err(|_| Error::Signature)?;
    let nonce = get("nonce")?;
    if nonce.len() != 32 {
        return Err(Error::Signature);
    }
    if headers.get_all("content-digest").iter().count() != 1 {
        return Err(Error::Signature);
    }
    let digest = headers["content-digest"]
        .to_str()
        .map_err(|_| Error::Signature)?;
    key.verify(
        base(method, uri, digest, params).as_bytes(),
        &unb64(sig).map_err(|_| Error::Signature)?,
    )?;
    // Time and replay come after the signature, so a stranger can't fill the
    // list of seen numbers.
    if created.abs_diff(now) > MAX_SKEW as u64 {
        return Err(Error::Stale);
    }
    seen.once(&format!("{device}|{}|{nonce}", label.name()), created, now)?;
    Ok(digest.to_owned())
}

/// The one-time numbers seen lately.
#[derive(Default)]
pub struct Seen(Mutex<HashMap<String, i64>>);

impl Seen {
    fn once(&self, key: &str, created: i64, now: i64) -> Result<()> {
        let mut m = self.0.lock().unwrap_or_else(|p| p.into_inner());
        if m.len() >= 4096 {
            m.retain(|_, until| *until >= now);
        }
        // Remembered for as long as its time would still be accepted.
        match m.insert(key.to_owned(), created + MAX_SKEW) {
            Some(_) => Err(Error::Replayed),
            None => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::SoftwareSigner;
    use crate::keys::tests::Chip;

    const DEV: &str = "00112233445566778899aabbccddeeff";

    struct Sent {
        h: HeaderMap,
        m: Method,
        u: Uri,
    }

    fn send(key: &dyn Signer, label: Label, now: i64) -> Sent {
        let (m, u) = (Method::POST, "/api/playlists?x=1".parse().unwrap());
        let mut h = HeaderMap::new();
        sign(&mut h, &m, &u, &digest(b"{}"), DEV, label, key, now).unwrap();
        Sent { h, m, u }
    }

    fn check(s: &Sent, key: &SignKey, label: Label, seen: &Seen, now: i64) -> Result<String> {
        verify(&s.h, &s.m, &s.u, DEV, label, key, seen, now)
    }

    #[test]
    fn good_requests_pass_once() {
        let soft = SoftwareSigner::generate().unwrap();
        let chip = Chip::new();
        for key in [&soft as &dyn Signer, &chip] {
            let seen = Seen::default();
            let s = send(key, Label::Device, 1000);
            assert_eq!(
                check(&s, &key.public(), Label::Device, &seen, 1010).unwrap(),
                digest(b"{}")
            );
            assert!(matches!(
                check(&s, &key.public(), Label::Device, &seen, 1011),
                Err(Error::Replayed)
            ));
        }
    }

    #[test]
    fn old_changed_and_borrowed_requests_fail() {
        let k = SoftwareSigner::generate().unwrap();
        let p = k.public();
        let seen = Seen::default();
        let fresh = || send(&k, Label::Device, 1000);
        for now in [1000 + MAX_SKEW + 1, 1000 - MAX_SKEW - 1] {
            assert!(matches!(
                check(&fresh(), &p, Label::Device, &seen, now),
                Err(Error::Stale)
            ));
        }
        let mut s = fresh();
        s.m = Method::DELETE;
        assert!(check(&s, &p, Label::Device, &seen, 1000).is_err(), "method");
        let mut s = fresh();
        s.u = "/api/playlists?x=2".parse().unwrap();
        assert!(check(&s, &p, Label::Device, &seen, 1000).is_err(), "query");
        let mut s = fresh();
        s.h.insert("content-digest", digest(b"[]").parse().unwrap());
        assert!(check(&s, &p, Label::Device, &seen, 1000).is_err(), "body");
        // Another key, no signature at all, and the wrong label.
        let other = SoftwareSigner::generate().unwrap().public();
        assert!(check(&fresh(), &other, Label::Device, &seen, 1000).is_err());
        assert!(check(&fresh(), &p, Label::Presence, &seen, 1000).is_err());
        let mut s = fresh();
        s.h.clear();
        assert!(check(&s, &p, Label::Device, &seen, 1000).is_err());
        // Leaving the body out of the signature isn't accepted.
        let mut s = fresh();
        let input = s.h["signature-input"].to_str().unwrap();
        let cut = input.replace(" \"content-digest\"", "");
        s.h.insert("signature-input", cut.parse().unwrap());
        assert!(check(&s, &p, Label::Device, &seen, 1000).is_err());
    }

    #[test]
    fn a_device_signature_cant_stand_in_for_presence() {
        let k = SoftwareSigner::generate().unwrap();
        let mut s = send(&k, Label::Device, 1000);
        for h in ["signature-input", "signature"] {
            let v = s.h[h].to_str().unwrap().replacen("device", "presence", 1);
            s.h.insert(h, v.parse().unwrap());
        }
        // Not even when a device registered one key for both.
        assert!(check(&s, &k.public(), Label::Presence, &Seen::default(), 1000).is_err());
    }
}
