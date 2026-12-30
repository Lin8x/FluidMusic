//! The encrypted channel between two linked ends.
//!
//! It's TLS 1.3 (rustls) run inside whatever carries it, with X25519 +
//! ML-KEM-768 as the only key exchange, so a tunnel or proxy that ends the
//! outer HTTPS sees only ciphertext. Every connection makes new keys and
//! nothing is resumed, which gives forward secrecy.
//!
//! TLS certificates here are throwaways. Each end proves who it is by signing
//! the connection's own channel binding (RFC 9266, `tls-exporter`) with its
//! pinned hybrid identity key. Someone in the middle would have two different
//! connections with two different bindings, so neither signature would fit.
//!
//! The device speaks first and names the server it expects. A server that
//! isn't the one named, or that doesn't accept newcomers here, closes without
//! saying anything about itself.

use std::sync::Arc;
use std::time::Duration;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{CryptoProvider, aws_lc_rs, verify_tls13_signature};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, ServerConfig, SignatureScheme};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_rustls::{TlsAcceptor, TlsConnector, client, server};

use crate::keys::{DeviceKeys, DevicePublic, Identity, Public, Successor};
use crate::{Error, Result, b64, unb64};

/// How long either side may take over the whole handshake.
pub const HANDSHAKE: Duration = Duration::from_secs(10);
/// How long a session may start new requests. Devices then connect again,
/// with fresh keys, without the person noticing.
pub const SESSION: Duration = Duration::from_secs(10 * 60);

const MAX_HELLO: usize = 256 * 1024;
const SERVER: &str = "fluidmusic channel server v1";
const DEVICE: &str = "fluidmusic channel device v1";

fn provider() -> Arc<CryptoProvider> {
    Arc::new(CryptoProvider {
        // The strongest standard hybrid rustls offers. ML-KEM-1024 hybrids
        // aren't in it yet; when they are, they go first here.
        kx_groups: vec![aws_lc_rs::kx_group::X25519MLKEM768],
        cipher_suites: vec![
            aws_lc_rs::cipher_suite::TLS13_AES_256_GCM_SHA384,
            aws_lc_rs::cipher_suite::TLS13_CHACHA20_POLY1305_SHA256,
        ],
        ..aws_lc_rs::default_provider()
    })
}

/// Who a device is, as sent inside the channel.
#[derive(Serialize, Deserialize)]
struct Hello {
    v: u8,
    /// The pinned fingerprint of the server this device wants.
    server: Option<String>,
    /// Asking to be linked, rather than already linked.
    newcomer: bool,
}

#[derive(Serialize, Deserialize)]
struct ServerProof {
    key: Public,
    #[serde(default)]
    chain: Vec<Successor>,
    sig: String,
}

#[derive(Serialize, Deserialize)]
struct DeviceProof {
    device: String,
    sig: String,
    /// The same binding signed by the request key, which may be in a chip.
    request_sig: String,
}

#[derive(Serialize, Deserialize)]
struct Verdict {
    ok: bool,
}

async fn send<S: AsyncWrite + Unpin, T: Serialize>(io: &mut S, v: &T) -> Result<()> {
    let b = serde_json::to_vec(v).map_err(|_| Error::Format)?;
    io.write_u32(b.len() as u32).await?;
    io.write_all(&b).await?;
    io.flush().await?;
    Ok(())
}

async fn receive<S: AsyncRead + Unpin, T: DeserializeOwned>(io: &mut S) -> Result<T> {
    let n = io.read_u32().await? as usize;
    if n > MAX_HELLO {
        return Err(Error::Format);
    }
    let mut b = vec![0; n];
    io.read_exact(&mut b).await?;
    serde_json::from_slice(&b).map_err(|_| Error::Format)
}

fn binding<D>(c: &rustls::ConnectionCommon<D>) -> Result<[u8; 32]> {
    Ok(c.export_keying_material([0u8; 32], b"EXPORTER-Channel-Binding", Some(&[]))?)
}

/// The server's end.
pub struct Host {
    identity: Identity,
    chain: Vec<Successor>,
    tls: TlsAcceptor,
}

/// Who connected.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Peer {
    /// A linked device, by id, with its identity proven.
    Device(String),
    /// Someone who wants to link. Gets the linking calls and nothing else.
    Newcomer,
}

impl Host {
    pub fn new(identity: Identity, chain: Vec<Successor>) -> Result<Self> {
        let cert = rcgen::generate_simple_self_signed(vec!["channel.invalid".to_owned()])
            .map_err(|_| Error::Format)?;
        let key = PrivateKeyDer::Pkcs8(cert.signing_key.serialize_der().into());
        let mut tls = ServerConfig::builder_with_provider(provider())
            .with_protocol_versions(&[&rustls::version::TLS13])?
            .with_no_client_auth()
            .with_single_cert(vec![cert.cert.der().clone()], key)?;
        tls.send_tls13_tickets = 0;
        Ok(Self {
            identity,
            chain,
            tls: TlsAcceptor::from(Arc::new(tls)),
        })
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }

    pub fn public(&self) -> Public {
        self.identity.public()
    }

    /// Earlier keys of this server, each signing the next.
    pub fn chain(&self) -> &[Successor] {
        &self.chain
    }

    /// Takes a connection. `find` returns a linked device's keys. Newcomers
    /// are turned away unless `newcomers`.
    pub async fn accept<S, F>(
        &self,
        io: S,
        newcomers: bool,
        find: F,
    ) -> Result<(server::TlsStream<S>, Peer)>
    where
        S: AsyncRead + AsyncWrite + Unpin,
        F: AsyncFnOnce(&str) -> Option<DevicePublic>,
    {
        tokio::time::timeout(HANDSHAKE, self.accept_inner(io, newcomers, find))
            .await
            .map_err(|_| Error::Timeout)?
    }

    async fn accept_inner<S, F>(
        &self,
        io: S,
        newcomers: bool,
        find: F,
    ) -> Result<(server::TlsStream<S>, Peer)>
    where
        S: AsyncRead + AsyncWrite + Unpin,
        F: AsyncFnOnce(&str) -> Option<DevicePublic>,
    {
        let mut tls = self.tls.accept(io).await?;
        let bind = binding(tls.get_ref().1)?;
        let hello: Hello = receive(&mut tls).await?;
        let me = self.identity.public();
        let known = match &hello.server {
            Some(f) => {
                *f == me.fingerprint() || self.chain.iter().any(|s| s.old.fingerprint() == *f)
            }
            // Only someone typing an address and code doesn't know yet.
            None => hello.newcomer,
        };
        if hello.v != 1 || !known || (hello.newcomer && !newcomers) {
            return Err(Error::Refused);
        }
        let proof = ServerProof {
            sig: b64(&self.identity.sign(SERVER, &bind)?),
            key: me,
            chain: self.chain.clone(),
        };
        send(&mut tls, &proof).await?;
        if hello.newcomer {
            return Ok((tls, Peer::Newcomer));
        }
        let p: DeviceProof = receive(&mut tls).await?;
        let keys = find(&p.device).await.filter(|k| k.id() == p.device);
        let ok = keys.is_some_and(|k| {
            let sig = |s: &str| unb64(s).unwrap_or_default();
            k.identity.verify(DEVICE, &bind, &sig(&p.sig)).is_ok()
                && k.request
                    .verify(&bound(&bind), &sig(&p.request_sig))
                    .is_ok()
        });
        send(&mut tls, &Verdict { ok }).await?;
        if !ok {
            let _ = tls.shutdown().await;
            return Err(Error::Refused);
        }
        Ok((tls, Peer::Device(p.device)))
    }
}

/// What the request key signs, kept apart from what it signs for requests.
fn bound(bind: &[u8; 32]) -> Vec<u8> {
    [DEVICE.as_bytes(), b"|request key|", bind].concat()
}

/// Which server to accept.
#[derive(Debug, Clone)]
pub enum Expect {
    /// The one with this fingerprint, or a key it handed over to.
    Pinned(String),
    /// Any. Only for typing an address and code while linking, where the six
    /// digits are what proves it.
    Unknown,
}

/// Connects over `io`. With `keys`, as a linked device; without, as a
/// newcomer. Returns the server's current key: pin it.
pub async fn connect<S>(
    io: S,
    expect: &Expect,
    keys: Option<&DeviceKeys>,
) -> Result<(client::TlsStream<S>, Public)>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    tokio::time::timeout(HANDSHAKE, connect_inner(io, expect, keys))
        .await
        .map_err(|_| Error::Timeout)?
}

async fn connect_inner<S>(
    io: S,
    expect: &Expect,
    keys: Option<&DeviceKeys>,
) -> Result<(client::TlsStream<S>, Public)>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let pinned = match (expect, keys) {
        (Expect::Pinned(f), _) => Some(f.clone()),
        (Expect::Unknown, None) => None,
        // A linked device always knows its server.
        (Expect::Unknown, Some(_)) => return Err(Error::WrongServer),
    };
    let mut tls = connector()?
        .connect(
            ServerName::try_from("channel.invalid").map_err(|_| Error::Format)?,
            io,
        )
        .await?;
    let bind = binding(tls.get_ref().1)?;
    let hello = Hello {
        v: 1,
        server: pinned.clone(),
        newcomer: keys.is_none(),
    };
    send(&mut tls, &hello).await?;
    // A server that isn't the one we named hangs up here.
    let p: ServerProof = receive(&mut tls).await.map_err(|e| match e {
        Error::Io(_) => Error::WrongServer,
        e => e,
    })?;
    let trusted = pinned.is_none_or(|f| Successor::follows(&f, &p.chain, &p.key));
    if !trusted || p.key.verify(SERVER, &bind, &unb64(&p.sig)?).is_err() {
        return Err(Error::WrongServer);
    }
    if let Some(k) = keys {
        let proof = DeviceProof {
            device: k.public().id(),
            sig: b64(&k.identity.sign(DEVICE, &bind)?),
            request_sig: b64(&k.request.sign(&bound(&bind))?),
        };
        send(&mut tls, &proof).await?;
        if !receive::<_, Verdict>(&mut tls).await?.ok {
            return Err(Error::Refused);
        }
    }
    Ok((tls, p.key))
}

fn connector() -> Result<TlsConnector> {
    let p = provider();
    let mut tls = ClientConfig::builder_with_provider(p.clone())
        .with_protocol_versions(&[&rustls::version::TLS13])?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(ProvenInside(p)))
        .with_no_client_auth();
    tls.resumption = rustls::client::Resumption::disabled();
    tls.enable_sni = false;
    Ok(TlsConnector::from(Arc::new(tls)))
}

/// Accepts the throwaway certificate, because the server proves itself right
/// after with its pinned key over this connection's binding. The handshake
/// signature is still checked.
#[derive(Debug)]
struct ProvenInside(Arc<CryptoProvider>);

impl ServerCertVerifier for ProvenInside {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> std::result::Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        Err(rustls::Error::General("TLS 1.3 only".into()))
    }
    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(
            message,
            cert,
            dss,
            &self.0.signature_verification_algorithms,
        )
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.signature_verification_algorithms.supported_schemes()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::tests::{Chip, device};
    use tokio::io::{DuplexStream, copy_bidirectional, duplex};

    fn host() -> Arc<Host> {
        Arc::new(Host::new(Identity::generate().unwrap(), vec![]).unwrap())
    }

    fn serve(
        h: Arc<Host>,
        io: DuplexStream,
        newcomers: bool,
        known: Option<DevicePublic>,
    ) -> tokio::task::JoinHandle<Result<Peer>> {
        tokio::spawn(async move {
            let (mut s, peer) = h.accept(io, newcomers, async |_: &str| known).await?;
            // Echo one message.
            let mut b = [0u8; 5];
            s.read_exact(&mut b).await?;
            s.write_all(&b).await?;
            s.flush().await?;
            Ok(peer)
        })
    }

    async fn echo(mut c: client::TlsStream<DuplexStream>) {
        c.write_all(b"hello").await.unwrap();
        c.flush().await.unwrap();
        let mut b = [0u8; 5];
        c.read_exact(&mut b).await.unwrap();
        assert_eq!(&b, b"hello");
    }

    fn pin(h: &Host) -> Expect {
        Expect::Pinned(h.public().fingerprint())
    }

    #[tokio::test]
    async fn linked_devices_connect_both_ways_proven() {
        let h = host();
        let soft = device();
        let chip = DeviceKeys {
            request: Arc::new(Chip::new()),
            ..device()
        };
        for d in [soft, chip] {
            let (a, b) = duplex(64 * 1024);
            let s = serve(h.clone(), b, false, Some(d.public()));
            let (c, key) = connect(a, &pin(&h), Some(&d)).await.unwrap();
            assert_eq!(key, h.public());
            assert_eq!(
                c.get_ref()
                    .1
                    .negotiated_key_exchange_group()
                    .unwrap()
                    .name(),
                rustls::NamedGroup::X25519MLKEM768
            );
            echo(c).await;
            assert_eq!(s.await.unwrap().unwrap(), Peer::Device(d.public().id()));
        }
    }

    #[tokio::test]
    async fn unknown_and_removed_devices_are_refused() {
        let h = host();
        let (d, other) = (device(), device());
        // Not linked, and another device's keys under this id.
        for known in [None, Some(other.public())] {
            let (a, b) = duplex(64 * 1024);
            let s = serve(h.clone(), b, false, known);
            assert!(matches!(
                connect(a, &pin(&h), Some(&d)).await,
                Err(Error::Refused)
            ));
            assert!(s.await.unwrap().is_err());
        }
        // The right identity with someone else's request key.
        let mixed = DeviceKeys {
            request: other.request.clone(),
            ..d.clone()
        };
        let (a, b) = duplex(64 * 1024);
        serve(h.clone(), b, false, Some(d.public()));
        assert!(connect(a, &pin(&h), Some(&mixed)).await.is_err());
    }

    #[tokio::test]
    async fn a_different_server_is_refused_and_says_nothing() {
        let (mine, fake) = (host(), host());
        let d = device();
        let (a, b) = duplex(64 * 1024);
        let s = serve(fake, b, true, Some(d.public()));
        assert!(matches!(
            connect(a, &pin(&mine), Some(&d)).await,
            Err(Error::WrongServer)
        ));
        assert!(matches!(s.await.unwrap(), Err(Error::Refused)));
    }

    #[tokio::test]
    async fn newcomers_only_get_in_where_allowed() {
        let h = host();
        for (allowed, expect) in [
            (true, Expect::Unknown),
            (true, pin(&h)),
            (false, pin(&h)),
            (false, Expect::Unknown),
        ] {
            let (a, b) = duplex(64 * 1024);
            let s = serve(h.clone(), b, allowed, None);
            let r = connect(a, &expect, None).await;
            assert_eq!(r.is_ok(), allowed);
            if let Ok((c, _)) = r {
                echo(c).await;
                assert_eq!(s.await.unwrap().unwrap(), Peer::Newcomer);
            }
        }
    }

    #[tokio::test]
    async fn a_new_server_key_works_only_when_the_old_one_signed_it() {
        let (old, new) = (Identity::generate().unwrap(), Identity::generate().unwrap());
        let d = device();
        let expect = Expect::Pinned(old.public().fingerprint());
        let link = Successor::new(&old, &new).unwrap();
        for (chain, ok) in [(vec![link], true), (vec![], false)] {
            let h = Arc::new(Host::new(new.clone(), chain).unwrap());
            let (a, b) = duplex(64 * 1024);
            let _s = serve(h, b, false, Some(d.public()));
            let r = connect(a, &expect, Some(&d)).await;
            assert_eq!(r.is_ok(), ok);
            if let Ok((_, key)) = r {
                assert_eq!(key, new.public());
            }
        }
    }

    /// A tunnel provider that ends the encryption itself, with its own keys,
    /// and passes everything on. Neither side accepts it.
    #[tokio::test]
    async fn a_hacked_provider_in_the_middle_is_caught() {
        let h = host();
        let d = device();
        let (dev_io, mid_a) = duplex(64 * 1024);
        let (mid_b, srv_io) = duplex(64 * 1024);
        let s = serve(h.clone(), srv_io, true, Some(d.public()));
        let mallory = host();
        let middle = tokio::spawn(async move {
            let mut a = mallory.tls.accept(mid_a).await.unwrap();
            let mut b = connector()
                .unwrap()
                .connect(ServerName::try_from("channel.invalid").unwrap(), mid_b)
                .await
                .unwrap();
            let _ = copy_bidirectional(&mut a, &mut b).await;
        });
        assert!(matches!(
            connect(dev_io, &pin(&h), Some(&d)).await,
            Err(Error::WrongServer)
        ));
        middle.abort();
        assert!(s.await.unwrap().is_err());
    }

    /// A provider that only passes bytes on sees nothing readable.
    #[tokio::test]
    async fn a_provider_sees_only_ciphertext() {
        let h = host();
        let d = device();
        let (dev_io, mut a) = duplex(64 * 1024);
        let (mut b, srv_io) = duplex(64 * 1024);
        let s = serve(h.clone(), srv_io, false, Some(d.public()));
        let tap = tokio::spawn(async move {
            let mut seen = Vec::new();
            let (mut x, mut y) = ([0u8; 4096], [0u8; 4096]);
            loop {
                tokio::select! {
                    n = a.read(&mut x) => match n { Ok(n) if n > 0 => { seen.extend_from_slice(&x[..n]); if b.write_all(&x[..n]).await.is_err() { break } } _ => break },
                    n = b.read(&mut y) => match n { Ok(n) if n > 0 => { seen.extend_from_slice(&y[..n]); if a.write_all(&y[..n]).await.is_err() { break } } _ => break },
                }
            }
            seen
        });
        let (c, _) = connect(dev_io, &pin(&h), Some(&d)).await.unwrap();
        echo(c).await;
        s.await.unwrap().unwrap();
        let seen = tap.await.unwrap();
        let has = |needle: &[u8]| seen.windows(needle.len()).any(|w| w == needle);
        assert!(seen.len() > 5000);
        assert!(!has(b"hello"));
        assert!(!has(d.public().id().as_bytes()));
        assert!(!has(h.public().fingerprint().as_bytes()));
    }
}
