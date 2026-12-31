//! The apps' end of the encrypted channel.
//!
//! An app that's linked talks to `127.0.0.1`, where this answers with the
//! server's own API. Each request is signed and sent through the channel, over
//! the best route that proves it's the right server. So every app, and every
//! picture and song address in it, gets the same protection without its own
//! networking code. Only the app itself can use it: it needs a token made at
//! each start.
//!
//! The link is kept in one file, readable by its owner only ("Software key").

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderName, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use fluidmusic_link::Error;
use fluidmusic_link::approve::{Invite, LinkCode, Permission};
use fluidmusic_link::channel::Expect;
use fluidmusic_link::client::{Asking, Client};
use fluidmusic_link::gate::{Pass, PassSlot};
use fluidmusic_link::keys::{
    DeviceKeys, Identity, SignKey, Signer, SoftwareSigner, chip_signature,
};
use fluidmusic_link::request::digest_value;
use fluidmusic_link::routes::{Kind, Route};
use futures_util::StreamExt;
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tower_http::cors::CorsLayer;

use crate::embedded::Embedded;
use crate::error::ApiError;

/// The app sets this after the person confirmed with their PIN or password.
/// It never leaves this computer: it becomes a signature.
pub const CONFIRMED: &str = "x-confirmed";
const FILE: &str = "link.json";
const GATE_SAYS_NO: &str = "The gate in front of your server doesn’t know this device yet. Connect at home once and it gets its pass by itself.";
/// After a failed try, how long requests are told so without trying again.
const PAUSE: Duration = Duration::from_secs(2);

#[derive(Clone, Serialize, Deserialize)]
struct Saved {
    version: u8,
    /// The server's pinned key fingerprint.
    server: String,
    name: String,
    permission: Permission,
    routes: Vec<Route>,
    #[serde(default)]
    never_public: bool,
    identity: String,
    request: String,
    presence: String,
    /// For the gate in front of the server, if it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pass: Option<Pass>,
}

/// The device's security chip (Android Keystore, Secure Enclave), as the app
/// reaches it. `None` from any of these means it can't.
pub trait Chip: Send + Sync {
    /// Makes a P-256 signing key that never leaves the chip, and returns its
    /// public point (SEC1). `None` if this device has no chip.
    fn make(&self, name: &str) -> Option<Vec<u8>>;
    /// Signs with ECDSA over the SHA-256 of `msg`, as DER.
    fn sign(&self, name: &str, msg: &[u8]) -> Option<Vec<u8>>;
    fn forget(&self, name: &str);
    /// Encrypts what's kept in files, with a key kept by the system.
    fn seal(&self, plain: &[u8]) -> Option<Vec<u8>>;
    fn open(&self, sealed: &[u8]) -> Option<Vec<u8>>;
}

static CHIP: std::sync::OnceLock<Arc<dyn Chip>> = std::sync::OnceLock::new();

/// Called once, before anything here is used.
pub fn use_chip(c: Arc<dyn Chip>) {
    let _ = CHIP.set(c);
}

/// What `link.json` holds in place of a software key: `chip:<name>:<point>`.
const IN_CHIP: &str = "chip:";
/// What a sealed `link.json` starts with.
const SEALED: &str = "sealed:";

struct ChipSigner {
    name: String,
    public: SignKey,
}

impl Signer for ChipSigner {
    fn public(&self) -> SignKey {
        self.public.clone()
    }
    fn sign(&self, msg: &[u8]) -> fluidmusic_link::Result<Vec<u8>> {
        let der = CHIP.get().and_then(|c| c.sign(&self.name, msg));
        chip_signature(&der.ok_or(Error::Signature)?)
    }
}

/// A new key for signing requests: in the chip if there is one.
fn new_signer() -> fluidmusic_link::Result<(Arc<dyn Signer>, String)> {
    if let Some(c) = CHIP.get() {
        let name = crate::sync::random_hex();
        if let Some(p) = c.make(&name) {
            let secret = format!("{IN_CHIP}{name}:{}", hex::encode(&p));
            if let Ok(k) = signer(&secret) {
                return Ok((k, secret));
            }
            c.forget(&name);
        }
    }
    let k = SoftwareSigner::generate()?;
    let secret = k.to_secret().to_string();
    Ok((Arc::new(k), secret))
}

fn signer(secret: &str) -> fluidmusic_link::Result<Arc<dyn Signer>> {
    let Some(at) = secret.strip_prefix(IN_CHIP) else {
        return Ok(Arc::new(SoftwareSigner::from_secret(secret)?));
    };
    let (name, point) = at.split_once(':').ok_or(Error::Format)?;
    Ok(Arc::new(ChipSigner {
        name: name.to_owned(),
        public: SignKey::from_chip(&hex::decode(point).map_err(|_| Error::Format)?)?,
    }))
}

/// Deletes the key from the chip, if it's there.
fn drop_signer(secret: &str) {
    if let Some((name, _)) = secret.strip_prefix(IN_CHIP).and_then(|s| s.split_once(':'))
        && let Some(c) = CHIP.get()
    {
        c.forget(name);
    }
}

impl Saved {
    fn keys(&self) -> fluidmusic_link::Result<DeviceKeys> {
        Ok(DeviceKeys {
            identity: Identity::from_secret(&self.identity)?,
            request: signer(&self.request)?,
            presence: Some(Arc::new(SoftwareSigner::from_secret(&self.presence)?)),
            pass: PassSlot::new(self.pass.clone()),
        })
    }

    fn write(&self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        let mut text = serde_json::to_string(self).expect("plain data");
        if let Some(sealed) = CHIP.get().and_then(|c| c.seal(text.as_bytes())) {
            text = format!("{SEALED}{}", hex::encode(sealed));
        }
        crate::links::write_private(&dir.join(FILE), &text, false)
    }

    fn read(dir: &Path) -> Result<Self, String> {
        let mut text = std::fs::read_to_string(dir.join(FILE))
            .map_err(|_| "this device isn't linked to a server")?;
        let was_sealed = text.starts_with(SEALED);
        if let Some(sealed) = text.strip_prefix(SEALED) {
            text = hex::decode(sealed)
                .ok()
                .and_then(|b| CHIP.get()?.open(&b))
                .and_then(|b| String::from_utf8(b).ok())
                .unwrap_or_default();
        }
        let s: Self = serde_json::from_str(&text)
            .map_err(|_| "this device's link is damaged; link it again")?;
        // From before it was sealed.
        if !was_sealed && CHIP.get().is_some() {
            let _ = s.write(dir);
        }
        Ok(s)
    }
}

// ---------- linking this device ----------

/// A link waiting for approval on another screen.
pub struct Pending {
    asking: Asking,
    identity: String,
    request: String,
    presence: String,
}

impl Pending {
    /// The six digits both screens must show.
    pub fn digits(&self) -> &str {
        &self.asking.digits
    }
    /// The request's id, for a device that approves its own upgrade.
    pub fn id(&self) -> &str {
        self.asking.id()
    }
}

/// What to tell the person, in the words every app uses.
fn say(e: Error) -> String {
    match e {
        Error::BadCode => {
            "The code is wrong, used or more than 10 minutes old. Make a new one on the other screen."
        }
        Error::Format => "That isn’t a code. It looks like K7MQ-4XRD.",
        Error::Denied => "It was turned down on the other screen, so nothing was linked.",
        Error::Timeout => "Nobody approved it in time. Start again with a new code.",
        Error::WrongServer | Error::Refused => {
            "This server only links new devices at home. Connect to your home network or VPN, then try again."
        }
        _ => {
            "Nothing answers at that address. Check that the server is on and that you’re on its network."
        }
    }
    .to_owned()
}

const CLOSED: &str = "The other device isn’t ready yet. If it’s an app like this one, open Settings › Sync there. If it’s a server, choose “Link a device” where you’re signed in already, or type the code it shows. Then try again.";

/// Asks the server at `address` to link this device. Without a `code` it must
/// be on the same network, and linking devices right now. `address` can also
/// be what's in the server's QR code, which has the addresses, the code and
/// the server's key: then only that server is accepted.
pub async fn begin(
    address: &str,
    code: &str,
    name: &str,
    kind: &str,
    wants: Permission,
) -> Result<Pending, String> {
    let (to, code, expect) = if address.trim().starts_with("fluidmusic:") {
        let i = Invite::parse(address)
            .map_err(|_| "That code is from a newer FluidMusic. Update this app first.")?;
        if i.addresses.is_empty() {
            return Err(
                "The server doesn’t know its own address. Type it here, with the code.".into(),
            );
        }
        let to = i
            .addresses
            .iter()
            .flat_map(|a| crate::link_cli::typed_address(a))
            .collect();
        (to, Some(i.code), Expect::Pinned(i.server))
    } else {
        let code = match code.trim() {
            "" => None,
            c => Some(LinkCode::parse(c).map_err(say)?),
        };
        let to = crate::link_cli::typed_address(address);
        (to, code, Expect::Unknown)
    };
    let made = || {
        Ok::<_, Error>((
            Identity::generate()?,
            SoftwareSigner::generate()?,
            new_signer()?,
        ))
    };
    let (identity, presence, (request, request_secret)) = made().map_err(say)?;
    let secrets = (
        identity.to_secret().to_string(),
        request_secret,
        presence.to_secret().to_string(),
    );
    let keys = Arc::new(DeviceKeys {
        identity,
        request,
        presence: Some(Arc::new(presence)),
        pass: Default::default(),
    });
    let asked = async {
        let c = Client::open(&to, false, expect, None).await.map_err(say)?;
        Asking::start(c, keys, code.as_ref(), name, kind, wants)
            .await
            .map_err(|e| match e {
                Error::BadCode if code.is_none() => CLOSED.to_owned(),
                e => say(e),
            })
    };
    let asking = asked.await.inspect_err(|_| drop_signer(&secrets.1))?;
    Ok(Pending {
        asking,
        identity: secrets.0,
        request: secrets.1,
        presence: secrets.2,
    })
}

/// Waits for the approval and keeps the link in `dir`. Returns the server's
/// name.
pub async fn finish(dir: &Path, p: Pending) -> Result<String, String> {
    let l = p.asking.wait().await.map_err(|e| {
        drop_signer(&p.request);
        say(e)
    })?;
    let s = Saved {
        version: 1,
        server: l.server.fingerprint(),
        name: l.name.clone(),
        permission: l.permission,
        routes: l.routes,
        never_public: false,
        identity: p.identity,
        request: p.request,
        presence: p.presence,
        pass: None,
    };
    // The link this one replaces.
    forget(dir);
    s.write(dir)
        .map_err(|e| format!("Couldn’t save the link on this device: {e}"))?;
    Ok(l.name)
}

/// Forgets the link on this device. The server's list still has it.
pub fn forget(dir: &Path) {
    if let Ok(old) = Saved::read(dir) {
        drop_signer(&old.request);
    }
    let _ = std::fs::remove_file(dir.join(FILE));
}

// ---------- the gateway ----------

struct Gateway {
    dir: PathBuf,
    saved: RwLock<Saved>,
    keys: Arc<DeviceKeys>,
    token: [u8; 32],
    client: tokio::sync::Mutex<Option<Client>>,
    failed: Mutex<Option<(Instant, StatusCode, String)>>,
    /// When it last looked for the server at another address.
    searched: Mutex<Option<Instant>>,
}

/// Starts the gateway for the link in `dir`, on its own threads.
pub fn start(dir: PathBuf) -> Result<Embedded, String> {
    let saved = Saved::read(&dir)?;
    let keys = Arc::new(saved.keys().map_err(|e| e.to_string())?);
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    let token = format!("fm_{}", hex::encode(b));
    let g = Arc::new(Gateway {
        dir,
        saved: RwLock::new(saved),
        keys,
        token: Sha256::digest(&token).into(),
        client: Default::default(),
        failed: Default::default(),
        searched: Default::default(),
    });
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    l.set_nonblocking(true).map_err(|e| e.to_string())?;
    let addr = l.local_addr().map_err(|e| e.to_string())?;
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    std::thread::Builder::new()
        .name("fluidmusic-link".into())
        .spawn(move || {
            rt.block_on(async move {
                let l = tokio::net::TcpListener::from_std(l)?;
                axum::serve(l, router(g)).await
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(Embedded {
        url: format!("http://{addr}"),
        token,
    })
}

fn router(g: Arc<Gateway>) -> Router {
    Router::new()
        .route("/gateway/state", get(state))
        .route("/gateway/never-public", put(never_public))
        .route("/gateway/recheck", post(recheck))
        .route("/gateway/test", get(test))
        .fallback(forward)
        .layer(axum::middleware::from_fn_with_state(g.clone(), only_app))
        .with_state(g)
        .layer(CorsLayer::permissive())
}

/// Takes `token` out of a query, and gives it back separately.
fn split_token(query: &str) -> (Option<&str>, String) {
    let mut token = None;
    let rest: Vec<&str> = query
        .split('&')
        .filter(|kv| match kv.strip_prefix("token=") {
            Some(t) => {
                token = Some(t);
                false
            }
            None => !kv.is_empty(),
        })
        .collect();
    (token, rest.join("&"))
}

/// Other programs and web pages on this device can reach the address, but
/// don't have the token.
async fn only_app(
    State(g): State<Arc<Gateway>>,
    req: Request,
    next: axum::middleware::Next,
) -> Response {
    let bearer = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    let given = bearer.or_else(|| split_token(req.uri().query().unwrap_or("")).0);
    let ok = given.is_some_and(|t| Sha256::digest(t)[..] == g.token[..]);
    if ok {
        next.run(req).await
    } else {
        ApiError::unauthorized().into_response()
    }
}

impl Gateway {
    fn saved(&self) -> Saved {
        self.saved.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    fn change(&self, f: impl FnOnce(&mut Saved)) {
        let mut s = self.saved.write().unwrap_or_else(|p| p.into_inner());
        f(&mut s);
        if let Err(e) = s.write(&self.dir) {
            tracing::warn!("saving the link: {e}");
        }
    }

    /// The open connection, or a new one over the best route.
    async fn client(self: &Arc<Self>) -> Result<Client, ApiError> {
        let mut c = self.client.lock().await;
        if let Some(c) = c.as_ref().filter(|c| !c.is_closed()) {
            return Ok(c.clone());
        }
        let failed = self
            .failed
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        if let Some((_, status, said)) = failed.filter(|f| f.0.elapsed() < PAUSE) {
            return Err(ApiError::new(status, said));
        }
        let s = self.saved();
        let pin = Expect::Pinned(s.server.clone());
        let mut opened = Client::open(
            &s.routes,
            s.never_public,
            pin.clone(),
            Some(self.keys.clone()),
        )
        .await;
        // Routers hand out new addresses. Its key says whether it's the one.
        if matches!(
            opened,
            Err(Error::Unreachable | Error::Timeout | Error::WrongServer)
        ) && self.may_search(&s.routes)
        {
            let new: Vec<Route> = crate::nearby::addresses()
                .await
                .into_iter()
                .filter(|u| s.routes.iter().all(|r| r.url != *u))
                .map(|url| Route {
                    kind: Kind::Home,
                    url,
                })
                .collect();
            if !new.is_empty()
                && let Ok(c) = Client::open(&new, true, pin, Some(self.keys.clone())).await
            {
                opened = Ok(c);
            }
        }
        match opened {
            Ok(new) => {
                *c = Some(new.clone());
                let g = self.clone();
                let n = new.clone();
                tokio::spawn(async move { g.learn(&n).await });
                Ok(new)
            }
            Err(e) => {
                let (status, said) = match e {
                    Error::Refused => (
                        StatusCode::UNAUTHORIZED,
                        "This device was removed on your server. Link it again.",
                    ),
                    Error::WrongServer => (
                        StatusCode::BAD_GATEWAY,
                        "Something else answered at your server’s address, so nothing was sent to it.",
                    ),
                    Error::Gate => (StatusCode::BAD_GATEWAY, GATE_SAYS_NO),
                    _ => (StatusCode::BAD_GATEWAY, "Can’t reach your server."),
                };
                *self.failed.lock().unwrap_or_else(|p| p.into_inner()) =
                    Some((Instant::now(), status, said.to_owned()));
                Err(ApiError::new(status, said))
            }
        }
    }

    /// Whether to look for the server at another address: only on the network
    /// it was on, and not again and again while it's off.
    fn may_search(&self, routes: &[Route]) -> bool {
        const AGAIN: Duration = Duration::from_secs(5 * 60);
        let here = routes.iter().any(|r| {
            r.kind == Kind::Home
                && url::Url::parse(&r.url)
                    .ok()
                    .and_then(|u| u.host_str()?.parse().ok())
                    .is_some_and(crate::nearby::on_this_network)
        });
        let mut last = self.searched.lock().unwrap_or_else(|p| p.into_inner());
        if !here || last.is_some_and(|t| t.elapsed() < AGAIN) {
            return false;
        }
        *last = Some(Instant::now());
        true
    }

    /// Remembers where the server is now, and a properly signed new key.
    async fn learn(&self, c: &Client) {
        // Older servers have no gate, and say so with an error.
        if matches!(c.renew_pass().await, Ok(true)) {
            let pass = self.keys.pass.get();
            self.change(|s| s.pass = pass);
        }
        let Ok(routes) = c.get::<Vec<Route>>("/api/link/routes").await else {
            return;
        };
        let (s, key) = (self.saved(), c.server.fingerprint());
        if !routes.is_empty() && (routes != s.routes || key != s.server) {
            // The address in use stays, even if the server doesn't list it.
            let mut routes = routes;
            if !routes.iter().any(|r| r.url == c.route.url) {
                routes.push(c.route.clone());
            }
            if routes != s.routes || key != s.server {
                self.change(|s| {
                    s.routes = routes;
                    s.server = key;
                });
            }
        }
    }
}

/// Headers about one hop, or about this computer, that don't go along.
fn passes(name: &HeaderName) -> bool {
    let n = name.as_str();
    ![
        "authorization",
        "connection",
        "content-digest",
        "cookie",
        "host",
        "keep-alive",
        "origin",
        "referer",
        "signature",
        "signature-input",
        "te",
        "transfer-encoding",
        "upgrade",
        CONFIRMED,
    ]
    .contains(&n)
        && !n.starts_with("access-control-")
        && !n.starts_with("sec-")
}

fn only_passing(h: &HeaderMap) -> HeaderMap {
    h.iter()
        .filter(|(k, _)| passes(k))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// A request body, kept until its digest is known: the signature covers it.
async fn keep(body: Body) -> std::io::Result<(String, fluidmusic_link::client::Body)> {
    let mut sum = Sha256::new();
    let mut from = body.into_data_stream();
    let mut small = Vec::new();
    let mut file: Option<tokio::fs::File> = None;
    while let Some(b) = from.next().await {
        let b = b.map_err(std::io::Error::other)?;
        sum.update(&b);
        if let Some(f) = &mut file {
            f.write_all(&b).await?;
        } else if small.len() + b.len() <= 1024 * 1024 {
            small.extend_from_slice(&b);
        } else {
            // Songs and backups wait in a file that's already deleted.
            let mut f = tokio::fs::File::from_std(tempfile::tempfile()?);
            f.write_all(&small).await?;
            f.write_all(&b).await?;
            file = Some(f);
        }
    }
    let digest = digest_value(&sum.finalize());
    let body = match file {
        None => fluidmusic_link::client::body(small),
        Some(mut f) => {
            f.flush().await?;
            f.rewind().await?;
            Body::from_stream(tokio_util::io::ReaderStream::new(f))
                .map_err(std::io::Error::other)
                .boxed_unsync()
        }
    };
    Ok((digest, body))
}

async fn forward(State(g): State<Arc<Gateway>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let (_, query) = split_token(parts.uri.query().unwrap_or(""));
    let path = match query.as_str() {
        "" => parts.uri.path().to_owned(),
        q => format!("{}?{q}", parts.uri.path()),
    };
    let confirmed = parts.headers.contains_key(CONFIRMED);
    let mut headers = only_passing(&parts.headers);
    // HTTP/2 frames say how long it is.
    headers.remove(header::CONTENT_LENGTH);
    let (digest, body) = match keep(body).await {
        Ok(b) => b,
        Err(_) => return ApiError::bad_request("upload interrupted").into_response(),
    };
    let mut body = Some(body);
    // A read can safely be asked again if the network just changed. Anything
    // else is sent once at most.
    let tries = if parts.method == Method::GET { 2 } else { 1 };
    for _ in 0..tries {
        let c = match g.client().await {
            Ok(c) => c,
            Err(e) => return e.into_response(),
        };
        let body = body
            .take()
            .unwrap_or_else(|| fluidmusic_link::client::body(""));
        let sent = c
            .send(
                parts.method.clone(),
                &path,
                headers.clone(),
                &digest,
                body,
                confirmed,
            )
            .await;
        if let Ok(res) = sent {
            let (p, b) = res.into_parts();
            let mut out = Response::new(Body::new(b));
            *out.status_mut() = p.status;
            *out.headers_mut() = only_passing(&p.headers);
            return out;
        }
        *g.client.lock().await = None;
    }
    ApiError::new(StatusCode::BAD_GATEWAY, "Can’t reach your server.").into_response()
}

// ---------- about the connection ----------

/// The words for a route, as every app shows them.
pub fn route_label(k: Kind) -> &'static str {
    match k {
        Kind::Home => "Home network",
        Kind::Vpn => "VPN",
        Kind::Public => "Away-from-home address",
    }
}

async fn state(State(g): State<Arc<Gateway>>) -> Json<serde_json::Value> {
    let s = g.saved();
    // Doesn't wait for a connection that's being made.
    let route = g.client.try_lock().ok().and_then(|c| {
        c.as_ref()
            .filter(|c| !c.is_closed())
            .map(|c| route_label(c.route.kind))
    });
    Json(serde_json::json!({
        "name": s.name,
        "device": g.keys.public().id(),
        "permission": s.permission.label(),
        "route": route,
        "never_public": s.never_public,
    }))
}

#[derive(Deserialize)]
struct Never {
    on: bool,
}

async fn never_public(State(g): State<Arc<Gateway>>, Json(b): Json<Never>) -> StatusCode {
    g.change(|s| s.never_public = b.on);
    drop_client(&g).await;
    StatusCode::NO_CONTENT
}

/// The network changed: look for the best route again.
async fn recheck(State(g): State<Arc<Gateway>>) -> StatusCode {
    drop_client(&g).await;
    StatusCode::NO_CONTENT
}

/// The next request connects anew. What's playing finishes on the old one.
async fn drop_client(g: &Gateway) {
    *g.client.lock().await = None;
    *g.failed.lock().unwrap_or_else(|p| p.into_inner()) = None;
    *g.searched.lock().unwrap_or_else(|p| p.into_inner()) = None;
}

async fn test(State(g): State<Arc<Gateway>>) -> Json<Vec<Row>> {
    let s = g.saved();
    let t = check_routes(&s.routes, s.never_public, &s.server, &g.keys).await;
    Json(t.rows)
}

/// One row of "Test connection".
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Row {
    /// `None`: not needed, or can't tell.
    pub ok: Option<bool>,
    pub what: String,
    pub note: String,
}

pub struct Tested {
    pub rows: Vec<Row>,
    /// The route in use, when something works.
    pub through: Option<Kind>,
    pub removed: bool,
}

/// Tries every route and says plainly how each went. The apps and the command
/// line show the same rows.
pub async fn check_routes(
    routes: &[Route],
    never_public: bool,
    server: &str,
    keys: &Arc<DeviceKeys>,
) -> Tested {
    let mut rows = Vec::new();
    let mut row = |ok, what: &str, note: &str| {
        rows.push(Row {
            ok,
            what: what.to_owned(),
            note: note.to_owned(),
        });
    };
    let kinds = [Kind::Home, Kind::Vpn, Kind::Public];
    let tries = kinds.map(|k| {
        let of: Vec<Route> = routes.iter().filter(|r| r.kind == k).cloned().collect();
        let (server, keys) = (Expect::Pinned(server.to_owned()), Some(keys.clone()));
        async move {
            if of.is_empty() {
                return None;
            }
            Some(Client::open(&of, false, server, keys).await.map(|_| ()))
        }
    });
    let [a, b, c] = tries;
    let (a, b, c) = tokio::join!(a, b, c);
    let (mut through, mut wrong, mut removed) = (None, false, false);
    let mut gate = None;
    for (k, r) in kinds.into_iter().zip([a, b, c]) {
        let label = route_label(k);
        match r {
            None => row(None, label, "Not set up. That’s fine."),
            Some(_) if k == Kind::Public && never_public => {
                row(None, label, "Turned off on this device");
            }
            Some(Ok(())) => {
                through = through.or(Some(k));
                row(Some(true), label, "Answers");
            }
            Some(Err(Error::Refused)) => {
                removed = true;
                row(Some(true), label, "Answers");
            }
            Some(Err(Error::WrongServer)) => {
                wrong = true;
                row(
                    Some(false),
                    label,
                    "Another server answers there. Nothing was sent to it.",
                );
            }
            Some(Err(Error::Gate)) => {
                gate = Some(false);
                row(Some(false), label, "Its gate stopped this device");
            }
            // One route is enough; the others may only work elsewhere.
            Some(Err(_)) => row(None, label, "Doesn’t answer from here"),
        }
    }
    let known = through.is_some() || removed;
    row(
        if known { Some(true) } else { Some(false) },
        "This is your server",
        if known {
            "Its key matches"
        } else if wrong {
            "No, its key is different. Try another network."
        } else {
            "Nothing answers. Check that your server is on."
        },
    );
    match gate {
        Some(_) => row(Some(false), "Gate", GATE_SAYS_NO),
        None if keys.pass.get().is_some() => {
            row(Some(true), "Gate", "This device has its pass");
        }
        None => {}
    }
    if removed {
        row(
            Some(false),
            "This device is approved",
            "No, it was removed there. Link it again.",
        );
    }
    if let Some(k) = through {
        row(Some(true), "This device is approved", "");
        row(
            Some(true),
            "Encryption",
            "Only this device and your server can read it",
        );
        row(
            Some(true),
            &format!("Connected through: {}", route_label(k)),
            "",
        );
    }
    Tested {
        rows,
        through,
        removed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_token_never_goes_along() {
        assert_eq!(
            split_token("a=1&token=fm_x&b=2"),
            (Some("fm_x"), "a=1&b=2".into())
        );
        assert_eq!(split_token("q=token"), (None, "q=token".into()));
        let mut h = HeaderMap::new();
        h.insert("authorization", "Bearer fm_x".parse().unwrap());
        h.insert(CONFIRMED, "1".parse().unwrap());
        h.insert("range", "bytes=0-".parse().unwrap());
        assert_eq!(only_passing(&h).len(), 1);
    }
}
