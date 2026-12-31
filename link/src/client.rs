//! The connecting side: picks a route, opens the channel and sends signed
//! requests over HTTP/2 inside it. Linking a new device goes through here too.

use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use http::{HeaderMap, Method, Request, Response, Uri};
use http_body_util::combinators::UnsyncBoxBody;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::client::conn::http2;
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{Connector, connect_async_tls_with_config};

use crate::approve::{Approval, LinkCode, Permission, commitment, match_code, new_nonce};
use crate::channel::{self, Expect};
use crate::gate::{Gate, Pass, PassAsk, PassGiven, new_key};
use crate::keys::{DeviceKeys, Public};
use crate::request::{self, Label};
use crate::routes::{self, Route};
use crate::{Error, Result, now};

/// How long one address may take before it counts as not answering.
const DIAL: Duration = Duration::from_secs(8);
/// While an answer is awaited, how often to check that the connection still
/// works, so a lost network is noticed in seconds. An idle one isn't checked:
/// that would keep a phone awake.
const KEEP_ALIVE: Duration = Duration::from_secs(10);
const KEEP_ALIVE_ANSWER: Duration = Duration::from_secs(6);

pub type Body = UnsyncBoxBody<Bytes, std::io::Error>;

pub fn body(b: impl Into<Bytes>) -> Body {
    Full::new(b.into()).map_err(|e| match e {}).boxed_unsync()
}

/// An open, proven connection to a server.
#[derive(Clone)]
pub struct Client {
    http: http2::SendRequest<Body>,
    keys: Option<Arc<DeviceKeys>>,
    id: String,
    /// The server's current key.
    pub server: Public,
    /// The address in use.
    pub route: Route,
}

/// Turns `http(s)://host` into the channel's WebSocket address.
fn channel_url(url: &str) -> Result<String> {
    let url = url.trim_end_matches('/');
    let ws = match url.split_once("://") {
        Some(("http", rest)) => format!("ws://{rest}"),
        Some(("https", rest)) => format!("wss://{rest}"),
        _ => return Err(Error::Format),
    };
    Ok(ws + crate::carry::PATH)
}

/// A certificate tests trust as well.
#[cfg(feature = "testing")]
pub static TEST_ROOT: std::sync::OnceLock<rustls::pki_types::CertificateDer<'static>> =
    std::sync::OnceLock::new();

/// The provider's TLS around the channel, showing the gate's pass if there's
/// one for this address.
fn outer_tls(pass: Option<&Pass>) -> Result<Connector> {
    #[cfg_attr(not(feature = "testing"), expect(unused_mut))]
    let mut roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    #[cfg(feature = "testing")]
    if let Some(c) = TEST_ROOT.get() {
        roots.add(c.clone())?;
    }
    let tls = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()?
    .with_root_certificates(roots);
    let tls = match pass {
        Some(p) => {
            let (certs, key) = p.tls()?;
            tls.with_client_auth_cert(certs, key)?
        }
        None => tls.with_no_client_auth(),
    };
    Ok(Connector::Rustls(Arc::new(tls)))
}

async fn dial(url: &str, keys: Option<&DeviceKeys>) -> Result<tokio::io::DuplexStream> {
    let url = channel_url(url)?;
    let uri: Uri = url.parse().map_err(|_| Error::Format)?;
    let pass = keys
        .zip(uri.host())
        .and_then(|(k, host)| k.pass.for_host(host));
    let connect = connect_async_tls_with_config(url, None, true, Some(outer_tls(pass.as_ref())?));
    let (ws, _) = tokio::time::timeout(DIAL, connect)
        .await
        .map_err(|_| Error::Timeout)?
        .map_err(|e| match e {
            // The server itself never answers this here; a gate does.
            tokio_tungstenite::tungstenite::Error::Http(r) if r.status() == 403 => Error::Gate,
            _ => Error::Unreachable,
        })?;
    let (to, from) = ws.split();
    let from = from
        .take_while(|m| std::future::ready(matches!(m, Ok(m) if !m.is_close())))
        .filter_map(|m| {
            std::future::ready(match m {
                Ok(Message::Binary(b)) => Some(b),
                _ => None,
            })
        });
    let to = to.with(|b: Bytes| {
        std::future::ready(Ok::<_, tokio_tungstenite::tungstenite::Error>(
            Message::Binary(b),
        ))
    });
    Ok(crate::carry::carry(from, to))
}

impl Client {
    /// Connects over the best route that proves it's `expect`. Without
    /// `keys` it's a newcomer, who can only ask to be linked.
    pub async fn open(
        routes: &[Route],
        never_public: bool,
        expect: Expect,
        keys: Option<Arc<DeviceKeys>>,
    ) -> Result<Self> {
        let k = keys.clone();
        let (route, (tls, server)) = routes::first(routes, never_public, move |r| {
            let (expect, keys) = (expect.clone(), k.clone());
            async move {
                let io = dial(&r.url, keys.as_deref()).await?;
                channel::connect(io, &expect, keys.as_deref()).await
            }
        })
        .await?;
        let (http, conn) = http2::Builder::new(TokioExecutor::new())
            .timer(TokioTimer::new())
            .keep_alive_interval(KEEP_ALIVE)
            .keep_alive_timeout(KEEP_ALIVE_ANSWER)
            .handshake(TokioIo::new(tls))
            .await
            .map_err(|_| Error::Unreachable)?;
        tokio::spawn(async move {
            let _ = conn.await;
        });
        Ok(Self {
            http,
            id: keys.as_ref().map(|k| k.public().id()).unwrap_or_default(),
            keys,
            server,
            route,
        })
    }

    /// True once the server ended this session; open a new one.
    pub fn is_closed(&self) -> bool {
        self.http.is_closed()
    }

    /// Sends one request. `digest` is the body's [`request::digest`].
    /// `presence` also signs with the key that needs a fingerprint or PIN.
    pub async fn send(
        &self,
        method: Method,
        path: &str,
        mut headers: HeaderMap,
        digest: &str,
        body: Body,
        presence: bool,
    ) -> Result<Response<Incoming>> {
        let uri: Uri = format!("http://channel.invalid{path}")
            .parse()
            .map_err(|_| Error::Format)?;
        if let Some(k) = &self.keys {
            let mut sign = |label, key| {
                request::sign(
                    &mut headers,
                    &method,
                    &uri,
                    digest,
                    &self.id,
                    label,
                    key,
                    now(),
                )
            };
            sign(Label::Device, &*k.request)?;
            if presence {
                let p = k.presence.as_ref().ok_or(Error::Refused)?;
                sign(Label::Presence, &**p)?;
            }
        }
        let mut req = Request::new(body);
        *req.method_mut() = method;
        *req.uri_mut() = uri;
        *req.headers_mut() = headers;
        let mut http = self.http.clone();
        http.send_request(req).await.map_err(|_| Error::Unreachable)
    }

    /// A JSON call. `None` sends no body.
    pub async fn json<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        value: Option<&(impl Serialize + Sync)>,
        presence: bool,
    ) -> Result<T> {
        let mut h = HeaderMap::new();
        let bytes = match value {
            Some(v) => {
                h.insert(
                    "content-type",
                    http::HeaderValue::from_static("application/json"),
                );
                serde_json::to_vec(v).map_err(|_| Error::Format)?
            }
            None => Vec::new(),
        };
        let digest = request::digest(&bytes);
        let res = self
            .send(method, path, h, &digest, body(bytes), presence)
            .await?;
        let status = res.status();
        let bytes = res
            .into_body()
            .collect()
            .await
            .map_err(|_| Error::Unreachable)?
            .to_bytes();
        if !status.is_success() {
            #[derive(Deserialize)]
            struct E {
                error: String,
            }
            let e = serde_json::from_slice::<E>(&bytes)
                .map_or_else(|_| status.to_string(), |e| e.error);
            return Err(Error::Answer(e));
        }
        // An empty answer reads as null.
        let bytes = if bytes.is_empty() {
            &b"null"[..]
        } else {
            &bytes
        };
        serde_json::from_slice(bytes).map_err(|_| Error::Format)
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        self.json(Method::GET, path, None::<&()>, false).await
    }

    /// Gets this device's pass for the server's gate, or a new one when it
    /// runs out soon. True when what's in the device's [`PassSlot`] changed,
    /// so it has to be saved.
    ///
    /// [`PassSlot`]: crate::gate::PassSlot
    pub async fn renew_pass(&self) -> Result<bool> {
        const PATH: &str = "/api/link/gate";
        let Some(keys) = &self.keys else {
            return Ok(false);
        };
        let have = keys.pass.get();
        let gate: Option<Gate> = self.get(PATH).await?;
        let Some(gate) = gate else {
            keys.pass.set(None);
            return Ok(have.is_some());
        };
        if have.is_some_and(|p| p.good_for(&gate)) {
            return Ok(false);
        }
        let (key, csr) = new_key()?;
        let p: PassGiven = self
            .json(Method::POST, PATH, Some(&PassAsk { csr }), false)
            .await?;
        keys.pass.set(Some(Pass {
            host: p.host,
            id: p.id,
            expires: p.expires,
            certificate: p.certificate,
            key: key.to_string(),
        }));
        Ok(true)
    }
}

/// What a new device says about itself.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ask {
    pub code: String,
    pub name: String,
    /// phone, tablet, computer, tv, browser, server or script.
    pub kind: String,
    pub wants: Permission,
    pub device: crate::keys::DevicePublic,
    pub commitment: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Asked {
    pub id: String,
    pub nonce: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Reveal {
    pub nonce: String,
}

/// Where a request to link stands.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Standing {
    Waiting,
    Denied,
    Approved {
        approval: Approval,
        #[serde(default)]
        root: Option<Public>,
        name: String,
        routes: Vec<Route>,
    },
}

/// A request to link that's waiting for approval. Show [`Asking::digits`].
pub struct Asking {
    client: Client,
    id: String,
    keys: Arc<DeviceKeys>,
    /// Must be the same on the approving screen.
    pub digits: String,
}

/// A finished link: what to remember.
#[derive(Debug, Clone)]
pub struct Linked {
    /// Pin this.
    pub server: Public,
    pub name: String,
    pub permission: Permission,
    pub routes: Vec<Route>,
}

impl Asking {
    /// The request's id on the server.
    pub fn id(&self) -> &str {
        &self.id
    }

    /// Uses a one-time code, or none for a server or app on the same network
    /// that's linking devices right now. `client` must be a newcomer's.
    pub async fn start(
        client: Client,
        keys: Arc<DeviceKeys>,
        code: impl Into<Option<&LinkCode>>,
        name: &str,
        kind: &str,
        wants: Permission,
    ) -> Result<Self> {
        let device = keys.public();
        let nonce = new_nonce()?;
        let ask = Ask {
            code: code.into().map_or("", LinkCode::as_str).to_owned(),
            name: name.to_owned(),
            kind: kind.to_owned(),
            wants,
            commitment: commitment(&device, &nonce),
            device: device.clone(),
        };
        let asked: Asked = client
            .json(Method::POST, "/api/link/ask", Some(&ask), false)
            .await
            .map_err(|e| match e {
                Error::Answer(_) => Error::BadCode,
                e => e,
            })?;
        let digits = match_code(&client.server, &device, &asked.nonce, &nonce);
        let _: () = client
            .json(
                Method::POST,
                &format!("/api/link/ask/{}/reveal", asked.id),
                Some(&Reveal { nonce }),
                false,
            )
            .await?;
        Ok(Self {
            client,
            id: asked.id,
            keys,
            digits,
        })
    }

    /// Waits until someone approves or turns it down, or the time is up.
    pub async fn wait(self) -> Result<Linked> {
        let path = format!("/api/link/ask/{}", self.id);
        let until =
            tokio::time::Instant::now() + Duration::from_secs(crate::approve::CODE_SECS as u64);
        while tokio::time::Instant::now() < until {
            match self.client.get(&path).await? {
                Standing::Waiting => {}
                Standing::Denied => return Err(Error::Denied),
                Standing::Approved {
                    approval,
                    root,
                    name,
                    routes,
                } => {
                    let s =
                        approval.verify(&self.keys.public(), &self.client.server, root.as_ref())?;
                    return Ok(Linked {
                        server: self.client.server.clone(),
                        name,
                        permission: s.permission,
                        routes,
                    });
                }
            }
        }
        Err(Error::Timeout)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channel_addresses() {
        assert_eq!(
            channel_url("https://music-api.example.com/").unwrap(),
            "wss://music-api.example.com/api/link/channel"
        );
        assert_eq!(
            channel_url("http://192.168.1.20:8920").unwrap(),
            "ws://192.168.1.20:8920/api/link/channel"
        );
        assert!(channel_url("ftp://example.com").is_err());
        assert!(channel_url("example.com").is_err());
    }
}
