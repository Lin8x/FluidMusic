//! The encrypted channel's server end, and the calls for linking.
//!
//! `GET /api/link/channel` is a WebSocket that carries [`fluidmusic_link`]'s
//! channel; inside it is HTTP/2 with the same API as outside. A linked device
//! is known by its keys, every request is signed, and what it may call
//! depends on its permission. On the remote listener only linked devices get
//! past the handshake; at home, a new device can also ask to be linked.

use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, FromRequestParts, Path, Request, State};
use axum::http::request::Parts;
use axum::http::{Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router};
use bytes::Bytes;
use fluidmusic_link::approve::{Approval, CODE_SECS, Invite, Permission};
use fluidmusic_link::channel::{self, SESSION};
use fluidmusic_link::client::{Ask, Asked, Reveal, Standing};
use fluidmusic_link::gate::{Gate, PassAsk, PassGiven};
use fluidmusic_link::keys::Public;
use fluidmusic_link::request::{Label, digest_value, verify};
use fluidmusic_link::routes::{Kind, Route};
use futures_util::{SinkExt, StreamExt};
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::api::{Admin, Auth, listener};
use crate::auth::{Role, TokenInfo};
use crate::error::{ApiError, ApiResult};
use crate::links::{By, Device, Event, LinkError, Links, Removed, Waiting, ip_kind};
use crate::state::AppState;
use crate::trust::Listener;

/// How long a request to link may stay open before answering "still waiting".
/// Well under the 100 seconds tunnels allow.
const LONG_POLL: Duration = Duration::from_secs(25);
/// Connections that haven't proven who they are yet, at most.
const KNOCKING: usize = 64;
static KNOCK: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(KNOCKING);

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/link/channel", get(channel_socket))
        .route("/link/me", get(me))
        .route("/link/routes", get(my_routes))
        .route("/link/gate", get(gate).post(new_pass))
        .route("/link/code", post(new_code))
        .route("/link/requests", get(requests))
        .route("/link/requests/{id}/approve", post(approve))
        .route("/link/requests/{id}/deny", post(deny))
        .route("/link/devices", get(devices))
        .route("/link/devices/{id}", put(rename).delete(remove))
        .route("/link/devices/{id}/restore", post(undo_remove))
        .route("/link/removed", get(removed))
        .route("/link/root", put(set_root))
        .route("/link/events", get(events))
        .route("/link/news", post(news))
        // A linked device passing on a new device's request.
        .merge(asking())
}

/// All a new device can call.
fn asking() -> Router<AppState> {
    Router::new()
        .route("/link/ask", post(ask))
        .route("/link/ask/{id}", get(standing))
        .route("/link/ask/{id}/reveal", post(reveal))
}

/// A linked device, on requests that came through the channel.
#[derive(Debug, Clone)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub permission: Permission,
}

impl Peer {
    /// How the rest of the server sees it.
    pub fn as_token(&self) -> TokenInfo {
        TokenInfo {
            id: 0,
            name: self.name.clone(),
            role: if self.permission == Permission::Full {
                Role::Admin
            } else {
                Role::Listener
            },
            created_at: 0,
            last_used_at: None,
            expires_at: None,
            proved_at: None,
        }
    }
}

/// Marks a connection that may only ask to be linked.
#[derive(Clone)]
struct Newcomer;

// ---------- the channel ----------

pub(crate) async fn channel_socket(
    State(s): State<AppState>,
    parts: Parts,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    if parts.extensions.get::<Peer>().is_some() {
        return Err(ApiError::not_found("page"));
    }
    let on = listener(&parts);
    let from = parts.extensions.get::<ConnectInfo<SocketAddr>>().copied();
    let permit = KNOCK
        .try_acquire()
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "busy; try again"))?;
    Ok(ws
        .max_message_size(256 * 1024)
        .on_upgrade(move |sock| serve(s, sock, on, from, permit)))
}

/// Runs one connection until it ends. Boxed by hand: the API it serves holds
/// this very function.
fn serve(
    s: AppState,
    sock: WebSocket,
    on: Listener,
    from: Option<ConnectInfo<SocketAddr>>,
    permit: tokio::sync::SemaphorePermit<'static>,
) -> Pin<Box<dyn Future<Output = ()> + Send>> {
    Box::pin(async move {
        let (to, from_ws) = sock.split();
        let bytes = from_ws
            .take_while(|m| std::future::ready(m.is_ok()))
            .filter_map(|m| {
                std::future::ready(match m {
                    Ok(Message::Binary(b)) => Some(b),
                    _ => None,
                })
            });
        let to = to.with(|b: Bytes| std::future::ready(Ok::<_, axum::Error>(Message::Binary(b))));
        let io = fluidmusic_link::carry::carry(bytes, to);
        let links = match s.links() {
            Ok(l) => l,
            Err(e) => return tracing::error!("linked devices: {e}"),
        };
        let l = links.clone();
        let find = async move |id: &str| {
            let (l, id) = (l.clone(), id.to_owned());
            blocking(move || l.device(&id))
                .await
                .ok()
                .flatten()
                .map(|d| d.public)
        };
        let accepted = links.host().accept(io, !on.is_remote(), find).await;
        drop(permit);
        // Strangers get no reason, and neither does the log need their data.
        let Ok((tls, who)) = accepted else {
            return tracing::debug!("a connection to the channel was refused");
        };
        let (app, session) = match who {
            channel::Peer::Newcomer => {
                let app = Router::new()
                    .nest("/api", asking())
                    .with_state(s.clone())
                    .layer(Extension(Newcomer));
                (app, None)
            }
            channel::Peer::Device(id) => {
                let route = match from {
                    _ if on.is_remote() => Kind::Public,
                    Some(ConnectInfo(a)) => ip_kind(a.ip()),
                    None => Kind::Home,
                };
                let (l, i) = (links.clone(), id.clone());
                let _ = blocking(move || l.connected(&i, route)).await;
                let guard = axum::middleware::from_fn_with_state(
                    Session {
                        links: links.clone(),
                        id: id.clone(),
                        on,
                    },
                    guard,
                );
                (crate::app(s.clone()).layer(guard), Some(id))
            }
        };
        let mut app = app.layer(Extension(on));
        if let Some(from) = from {
            app = app.layer(Extension(from));
        }
        run(tls, app, links, session).await;
    })
}

async fn run<IO>(io: IO, app: Router, links: Arc<Links>, id: Option<String>)
where
    IO: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    let conn = hyper::server::conn::http2::Builder::new(TokioExecutor::new())
        .timer(TokioTimer::new())
        .max_concurrent_streams(64)
        .serve_connection(TokioIo::new(io), TowerToHyperService::new(app));
    let mut conn = std::pin::pin!(conn);
    let removed = id.as_ref().map(|i| links.session(i)).unwrap_or_default();
    // Cancelling it here lets the list of open sessions forget it.
    let _forget = removed.clone().drop_guard();
    let end = tokio::time::sleep(match id {
        Some(_) => SESSION,
        None => Duration::from_secs(CODE_SECS as u64),
    });
    let mut end = std::pin::pin!(end);
    let mut ending = false;
    // The command line removes devices from another process, so also look.
    let mut look = tokio::time::interval(Duration::from_secs(2));
    loop {
        tokio::select! {
            _ = &mut conn => return,
            () = removed.cancelled() => return,
            _ = look.tick() => if let Some(id) = &id && !links.active(id) { return },
            // No new requests after this; what's playing finishes.
            () = &mut end, if !ending => {
                ending = true;
                conn.as_mut().graceful_shutdown();
            }
        }
    }
}

// ---------- what a linked device may do ----------

#[derive(Clone)]
struct Session {
    links: Arc<Links>,
    id: String,
    on: Listener,
}

/// Whether `p` allows this call. Everything not listed is refused.
fn allowed(p: Permission, method: &Method, path: &str) -> bool {
    let Some(path) = path.strip_prefix("/api/") else {
        // The web app and health checks aren't part of the channel.
        return false;
    };
    let under = |root: &str| path == root || path.starts_with(&format!("{root}/"));
    if ["health", "me", "link/me", "link/routes"].contains(&path) {
        return method == Method::GET;
    }
    if path == "link/gate" {
        return [Method::GET, Method::POST].contains(method);
    }
    match p {
        Permission::Full => path != "link/channel" && !under("mirror"),
        Permission::Listen => !["link", "sync", "pair", "backups", "mirror", "away"]
            .iter()
            .any(|r| under(r)),
        Permission::Sync => {
            // "Play on" goes the same way as sync.
            under("players")
                || method != Method::DELETE && (under("sync") || under("pair") || under("backups"))
        }
        Permission::Backups => method == Method::GET && under("mirror"),
    }
}

/// Calls that need the person there: a fingerprint, face or PIN just now.
/// Anything that deletes counts unless it's listed as harmless.
pub(crate) fn risky(method: &Method, path: &str) -> bool {
    let path = path.strip_prefix("/api/").unwrap_or(path);
    let first = path.split('/').next().unwrap_or_default();
    if method == Method::GET {
        return false;
    }
    if method == Method::DELETE {
        let harmless = matches!(first, "players" | "blocked" | "downloads")
            || path == "hidden"
            || (first == "artists" && (path.ends_with("/aliases") || path.ends_with("/picture")));
        return !harmless;
    }
    match first {
        // Admin: access, where the music is, code that runs on the server.
        "tokens" | "signins" | "libraries" | "targets" | "plugins" | "server" => true,
        // The way in from outside. Checking and testing change nothing.
        "away" => matches!(path, "away/cloudflare/start" | "away/ways"),
        "tracks" => path == "tracks/delete",
        "deleted" => path == "deleted/remove",
        "downloads" => path == "downloads/tool",
        "link" => {
            path == "link/code"
                || path == "link/root"
                || path.starts_with("link/devices/")
                || path.ends_with("/approve")
        }
        _ => false,
    }
}

fn refuse(status: StatusCode, message: &str) -> Response {
    ApiError::new(status, message).into_response()
}

/// Checks every request from a linked device: still linked, signed by its
/// key, allowed by its permission, and for risky ones signed by the key that
/// needs the person.
async fn guard(State(s): State<Session>, req: Request, next: Next) -> Response {
    let (l, id) = (s.links.clone(), s.id.clone());
    let device = match blocking(move || l.device(&id)).await {
        Ok(Some(d)) => d,
        Ok(None) => {
            return refuse(
                StatusCode::UNAUTHORIZED,
                "this device isn't linked any more",
            );
        }
        Err(e) => return e.into_response(),
    };
    let (mut parts, body) = req.into_parts();
    let check = |label, key| {
        verify(
            &parts.headers,
            &parts.method,
            &parts.uri,
            &device.id,
            label,
            key,
            &s.links.seen,
            fluidmusic_link::now(),
        )
    };
    let digest = match check(Label::Device, &device.public.request) {
        Ok(d) => d,
        Err(e) => return refuse(StatusCode::UNAUTHORIZED, &e.to_string()),
    };
    let path = parts.uri.path().to_owned();
    if !allowed(device.permission, &parts.method, &path) {
        return refuse(
            StatusCode::FORBIDDEN,
            &format!("{:?} doesn't allow this", device.permission.label()),
        );
    }
    let risky = risky(&parts.method, &path);
    if risky {
        let present = device
            .public
            .presence
            .as_ref()
            .is_some_and(|k| check(Label::Presence, k).is_ok());
        if !present {
            return refuse(
                StatusCode::PRECONDITION_REQUIRED,
                "confirm it's you on this device first",
            );
        }
    }
    let what = in_words(&parts.method, &path);
    let away = risky && s.on.is_remote();
    let l = s.links.clone();
    let since = match away {
        true => blocking(move || l.last_event()).await.unwrap_or(i64::MAX),
        false => 0,
    };
    let (id, name) = (device.id.clone(), device.name.clone());
    parts.extensions.insert(Peer {
        id: device.id,
        name: device.name.clone(),
        permission: device.permission,
    });
    let res = next
        .run(Request::from_parts(parts, checked(body, digest)))
        .await;
    if away && res.status().is_success() {
        let l = s.links.clone();
        let note = blocking(move || {
            // Linking and setting up an address write their own, clearer line.
            if let Some(w) = what {
                l.record(&name, w)?;
            }
            l.was_away(&id, &name, since)
        });
        if note.await.is_err() {
            tracing::warn!("couldn't note what a device did away from home");
        }
    }
    res
}

/// A risky call in plain words, or `None` if it writes its own line.
pub(crate) fn in_words(method: &Method, path: &str) -> Option<&'static str> {
    let path = path.strip_prefix("/api/").unwrap_or(path);
    let first = path.split('/').next().unwrap_or_default();
    let delete = method == Method::DELETE;
    Some(match first {
        "link" => match path {
            "link/code" => "made a code to link a device",
            "link/root" => "set up recovery words",
            _ => return None,
        },
        "away" => return None,
        "tracks" | "deleted" => "deleted songs",
        "playlists" => "deleted a playlist",
        "sync" => "deleted synced data",
        "backups" => "deleted a backup",
        "tokens" if delete => "removed someone's access",
        "tokens" => "gave someone access",
        "signins" => "changed who can sign in from a browser",
        "libraries" => "changed the music folders",
        "targets" => "changed where backups go",
        "plugins" => "changed the plugins",
        "server" => "changed the server",
        "downloads" => "changed the downloader",
        _ if delete => "deleted something",
        _ => "changed a setting",
    })
}

/// The body, failing at its end if it isn't the one that was signed.
fn checked(body: Body, digest: String) -> Body {
    let state = Some((body.into_data_stream(), Sha256::new(), digest));
    Body::from_stream(futures_util::stream::unfold(state, async |state| {
        let (mut from, mut sum, digest) = state?;
        match from.next().await {
            Some(Ok(b)) => {
                sum.update(&b);
                Some((Ok(b), Some((from, sum, digest))))
            }
            Some(Err(e)) => Some((Err(e), None)),
            None if digest_value(&sum.finalize()) == digest => None,
            None => Some((
                Err(axum::Error::new(fluidmusic_link::Error::Signature)),
                None,
            )),
        }
    }))
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, LinkError> + Send + 'static,
) -> ApiResult<T> {
    Ok(tokio::task::spawn_blocking(f).await??)
}

// ---------- who may manage links ----------

/// The server's own screen (an admin at home), or a linked device with the
/// full app.
pub(crate) enum Keeper {
    Here,
    Device(Peer),
}

impl Keeper {
    pub(crate) fn name(&self) -> &str {
        match self {
            Keeper::Here => "this server",
            Keeper::Device(p) => &p.name,
        }
    }
}

impl FromRequestParts<AppState> for Keeper {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, s: &AppState) -> ApiResult<Self> {
        if let Some(p) = parts.extensions.get::<Peer>() {
            // `allowed` has let only the full app through.
            return Ok(Keeper::Device(p.clone()));
        }
        let proxied = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .is_some_and(|c| s.inner.proxies.contains(c.0.ip()));
        if listener(parts).is_remote() || proxied {
            return Err(ApiError::new(
                StatusCode::FORBIDDEN,
                "linked devices are managed at home or from a linked device",
            ));
        }
        Admin::from_request_parts(parts, s).await?;
        Ok(Keeper::Here)
    }
}

/// Whoever may copy everything for safekeeping: a linked backup server, or
/// an admin token as before.
pub struct Keeps;

impl FromRequestParts<AppState> for Keeps {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, s: &AppState) -> ApiResult<Self> {
        if let Some(p) = parts.extensions.get::<Peer>()
            && p.permission == Permission::Backups
        {
            return Ok(Keeps);
        }
        Admin::from_request_parts(parts, s).await?;
        Ok(Keeps)
    }
}

/// A new device in the channel, or a linked one passing its request on.
struct Asker;

impl FromRequestParts<AppState> for Asker {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _: &AppState) -> ApiResult<Self> {
        let e = &parts.extensions;
        if e.get::<Newcomer>().is_some() || e.get::<Peer>().is_some() {
            Ok(Asker)
        } else {
            Err(ApiError::not_found("page"))
        }
    }
}

// ---------- the calls ----------

async fn ask(
    _: Asker,
    State(s): State<AppState>,
    new: Option<Extension<Newcomer>>,
    from: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(a): Json<Ask>,
) -> ApiResult<Json<Asked>> {
    let l = s.links()?;
    if a.code.is_empty() {
        // Picked from the list of nearby devices: only straight from the home
        // network, not passed on by another device or a proxy.
        let ip = from
            .as_ref()
            .map(|Extension(ConnectInfo(a))| a.ip())
            .filter(|ip| new.is_some() && !s.inner.proxies.contains(*ip))
            .ok_or(LinkError::BadCode)?;
        let (l, open) = (l.clone(), s.inner.nearby.visible());
        blocking(move || l.may_ask_nearby(ip, open)).await?;
    } else if s.inner.config.in_app {
        return Err(LinkError::BadCode.into());
    }
    let r = blocking(move || l.ask(&a)).await;
    // Guessing codes counts like guessing tokens.
    if r.is_err()
        && let Some(Extension(ConnectInfo(a))) = from
        && !s.inner.auth_limiter.allow(a.ip())
    {
        return Err(ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "too many wrong codes; wait a minute",
        ));
    }
    Ok(Json(r?))
}

async fn reveal(
    _: Asker,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<Reveal>,
) -> ApiResult<StatusCode> {
    let l = s.links()?;
    blocking(move || l.reveal(&id, &b.nonce)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Answers as soon as it's decided, or "waiting" after a while.
async fn standing(
    _: Asker,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Standing>> {
    let l = s.links()?;
    let until = tokio::time::Instant::now() + LONG_POLL;
    loop {
        let (l, id, s2) = (l.clone(), id.clone(), s.clone());
        let st = blocking(move || l.standing(&id, &s2.name(), s2.routes())).await?;
        if !matches!(st, Standing::Waiting) || tokio::time::Instant::now() >= until {
            return Ok(Json(st));
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
}

#[derive(Serialize)]
struct Me {
    id: String,
    name: String,
    permission: Permission,
    server: String,
}

async fn me(State(s): State<AppState>, p: Option<Extension<Peer>>) -> ApiResult<Json<Me>> {
    let Some(Extension(p)) = p else {
        return Err(ApiError::not_found("linked device"));
    };
    Ok(Json(Me {
        id: p.id,
        name: p.name,
        permission: p.permission,
        server: s.name(),
    }))
}

/// Where this server is now. Devices remember it, so a new address or
/// provider needs no new linking.
async fn my_routes(_: Auth, State(s): State<AppState>) -> Json<Vec<Route>> {
    Json(s.routes())
}

/// The gate in front of the away-from-home address, if there is one, and the
/// pass this device has for it.
async fn gate(
    p: Option<Extension<Peer>>,
    State(s): State<AppState>,
) -> ApiResult<Json<Option<Gate>>> {
    let Some(Extension(p)) = p else {
        return Err(ApiError::not_found("linked device"));
    };
    let Some(host) = crate::away::gate_host(&s.inner.config.data_dir) else {
        return Ok(Json(None));
    };
    let (l, h) = (s.links()?, host.clone());
    let id = blocking(move || l.pass(&p.id, &h)).await?;
    Ok(Json(Some(Gate { host, id })))
}

/// Gets the certificate for a key the device made.
async fn new_pass(
    p: Option<Extension<Peer>>,
    State(s): State<AppState>,
    Json(b): Json<PassAsk>,
) -> ApiResult<Json<PassGiven>> {
    let Some(Extension(p)) = p else {
        return Err(ApiError::not_found("linked device"));
    };
    Ok(Json(crate::away::new_pass(&s, &p.id, &b.csr).await?))
}

async fn new_code(_: Keeper, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    let l = s.links()?;
    let server = l.server();
    let code = blocking(move || l.new_code()).await?;
    let addresses: Vec<String> = s.routes().into_iter().map(|r| r.url).collect();
    let invite = Invite {
        addresses: addresses.clone(),
        server: server.fingerprint(),
        code: code.clone(),
    };
    Ok(Json(json!({
        "code": code.display(),
        "seconds": CODE_SECS,
        "addresses": addresses,
        "server_key": server.short(),
        "qr": invite.to_text(),
        "qr_rows": qr_rows(&invite.to_text()),
    })))
}

/// The QR code as rows of 1 (dark) and 0, so no app needs its own encoder.
pub(crate) fn qr_rows(text: &str) -> Vec<String> {
    let Ok(q) = qrcode::QrCode::with_error_correction_level(text, qrcode::EcLevel::L) else {
        return vec![];
    };
    q.to_colors()
        .chunks(q.width())
        .map(|r| r.iter().map(|c| c.select('1', '0')).collect())
        .collect()
}

async fn requests(_: Keeper, State(s): State<AppState>) -> ApiResult<Json<Vec<Waiting>>> {
    let l = s.links()?;
    Ok(Json(blocking(move || l.waiting()).await?))
}

#[derive(Deserialize)]
struct Approve {
    permission: Permission,
    /// Signed with the recovery key, once there is one.
    #[serde(default)]
    approval: Option<Approval>,
}

async fn approve(
    k: Keeper,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<Approve>,
) -> ApiResult<Json<serde_json::Value>> {
    let l = s.links()?;
    if s.inner.config.in_app && b.permission != Permission::Sync {
        return Err(ApiError::bad_request("devices can only sync with an app"));
    }
    let device = blocking(move || {
        let by = match &k {
            Keeper::Here => By::Server,
            Keeper::Device(p) => By::Device(&p.name, b.approval),
        };
        l.approve(&id, b.permission, by)
    })
    .await?;
    Ok(Json(json!({ "device": device })))
}

async fn deny(
    _: Keeper,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let l = s.links()?;
    blocking(move || l.deny(&id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn devices(_: Keeper, State(s): State<AppState>) -> ApiResult<Json<Vec<Device>>> {
    let l = s.links()?;
    Ok(Json(blocking(move || l.devices()).await?))
}

#[derive(Deserialize)]
struct Rename {
    name: String,
}

async fn rename(
    _: Keeper,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<Rename>,
) -> ApiResult<StatusCode> {
    let l = s.links()?;
    blocking(move || l.rename(&id, &b.name)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove(
    k: Keeper,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let l = s.links()?;
    blocking(move || l.remove(&id, k.name())).await?;
    // Its pass for the gate goes too.
    crate::away::nudge(&s);
    Ok(StatusCode::NO_CONTENT)
}

async fn removed(_: Keeper, State(s): State<AppState>) -> ApiResult<Json<Vec<Removed>>> {
    let l = s.links()?;
    Ok(Json(blocking(move || l.removed()).await?))
}

async fn undo_remove(
    k: Keeper,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    let l = s.links()?;
    blocking(move || l.undo_remove(&id, k.name())).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Root {
    key: Public,
}

async fn set_root(
    k: Keeper,
    State(s): State<AppState>,
    Json(b): Json<Root>,
) -> ApiResult<StatusCode> {
    // Made on a device, so only a device can hand it over.
    if matches!(k, Keeper::Here) {
        return Err(ApiError::forbidden());
    }
    let l = s.links()?;
    blocking(move || l.set_root(&b.key)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// What other devices did away from home since this one last asked.
async fn news(k: Keeper, State(s): State<AppState>) -> ApiResult<Json<Vec<Event>>> {
    let Keeper::Device(p) = k else {
        return Err(ApiError::forbidden());
    };
    let l = s.links()?;
    Ok(Json(blocking(move || l.news(&p.id)).await?))
}

async fn events(_: Keeper, State(s): State<AppState>) -> ApiResult<Json<Vec<Event>>> {
    let l = s.links()?;
    Ok(Json(blocking(move || l.events()).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_permission_gets_only_its_part() {
        use Permission::*;
        let (g, p, d) = (Method::GET, Method::PUT, Method::DELETE);
        for (perm, m, path, ok) in [
            (Full, &g, "/api/tracks", true),
            (Full, &d, "/api/link/devices/x", true),
            (Full, &g, "/api/link/channel", false),
            (Full, &g, "/metrics", false),
            (Listen, &g, "/api/tracks/1/stream", true),
            (Listen, &g, "/api/link/devices", false),
            (Listen, &g, "/api/backups/x", false),
            (Sync, &p, "/api/sync/x", true),
            (Sync, &d, "/api/sync/x", false),
            (Sync, &g, "/api/tracks", false),
            (Sync, &g, "/api/synchrotron", false),
            (Sync, &g, "/api/mirror/changes", false),
            (Backups, &g, "/api/mirror/changes", true),
            (Backups, &p, "/api/mirror/sync/x", false),
            (Backups, &g, "/api/backups/x", false),
            (Backups, &g, "/api/link/devices", false),
            (Backups, &g, "/api/link/me", true),
        ] {
            assert_eq!(allowed(perm, m, path), ok, "{perm:?} {m} {path}");
        }
    }

    #[test]
    fn risky_calls() {
        let (g, p, d) = (Method::GET, Method::POST, Method::DELETE);
        for (m, path, r) in [
            (&d, "/api/tracks/1", true),
            (&d, "/api/something/new", true),
            (&d, "/api/players/x", false),
            (&d, "/api/hidden", false),
            (&d, "/api/downloads/x", false),
            (&d, "/api/hidden/file", true),
            (&p, "/api/tracks/delete", true),
            (&p, "/api/link/requests/x/approve", true),
            (&p, "/api/link/requests/x/deny", false),
            (&p, "/api/link/code", true),
            (&p, "/api/server/update", true),
            (&g, "/api/server/update", false),
            (&p, "/api/players/x/commands", false),
        ] {
            assert_eq!(risky(m, path), r, "{m} {path}");
        }
    }

    #[tokio::test]
    async fn a_swapped_body_fails() {
        let good = fluidmusic_link::request::digest(b"{}");
        for (body, ok) in [("{}", true), ("[]", false)] {
            let b = checked(Body::from(body), good.clone());
            assert_eq!(axum::body::to_bytes(b, 100).await.is_ok(), ok);
        }
    }
}
