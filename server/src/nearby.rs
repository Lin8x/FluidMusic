//! Devices on the same network finding each other, with no address to type.
//!
//! Two ways, because each fails somewhere: servers and apps announce
//! themselves with mDNS (`_fluidmusic._tcp`), and [`find`] also asks the
//! home network's own addresses on FluidMusic's ports. The second finds a
//! server in Docker, whose announcements never leave its container, and works
//! on routers that drop mDNS. Whatever is found has to answer before it's
//! offered, so an address that leads nowhere is never the one that's used.
//!
//! An app without a server can be found too, so two devices can sync directly.
//! It listens on the home network only while its Sync page is open, or while
//! devices are linked to it, and answers nothing there but the encrypted
//! channel (`link_api.rs`). Without a link a device can only ask, and someone
//! here has to approve it.

use std::collections::BTreeMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, FromRequestParts, Query, State};
use axum::http::request::Parts;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use fluidmusic_link::approve::Permission;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio_util::sync::CancellationToken;

use crate::api::Admin;
use crate::embedded::Embedded;
use crate::error::{ApiError, ApiResult};
use crate::gateway;
use crate::link_api::Peer;
use crate::links::Waiting;
use crate::state::AppState;
use crate::trust::Listener;

pub const SERVICE: &str = "_fluidmusic._tcp.local.";
/// Where a server listens, and where an app does if that's taken. (8921 is
/// for tunnels.) If both are taken an app uses any port and only mDNS finds it.
const PORTS: [u16; 2] = [crate::config::DEFAULT_PORT, 8922];
/// How long an address may take to accept a connection. On a home network
/// it's a few milliseconds; most addresses have nobody.
const KNOCK: Duration = Duration::from_millis(700);
const ANSWER: Duration = Duration::from_secs(2);
/// Addresses asked at the same time.
const AT_ONCE: usize = 128;
/// An app stays visible this long after its Sync page last said it's open.
const VISIBLE: Duration = Duration::from_secs(12);

// ---------- this device's networks ----------

/// Networks inside this computer (containers and virtual machines).
const INSIDE: [&str; 13] = [
    "docker", "br-", "veth", "virbr", "cni", "lxc", "lxd", "podman", "vmnet", "vboxnet", "bridge",
    "awdl", "llw",
];
const VPN: [&str; 6] = ["tailscale", "wg", "zt", "utun", "tun", "ppp"];

fn starts(name: &str, with: &[&str]) -> bool {
    with.iter().any(|p| name.starts_with(p))
}

pub fn is_inside(name: &str) -> bool {
    starts(name, &INSIDE)
}

pub fn is_vpn(name: &str) -> bool {
    starts(name, &VPN)
}

/// Whether a network is one a home's devices share. A phone's mobile network
/// can have private addresses too, but it's other people's phones.
fn is_home_name(name: &str) -> bool {
    if cfg!(target_os = "android") {
        starts(name, &["wlan", "swlan", "ap", "eth"])
    } else if cfg!(target_os = "ios") {
        starts(name, &["en"])
    } else {
        !is_inside(name) && !is_vpn(name)
    }
}

/// This device's addresses on the home network.
fn own() -> Vec<if_addrs::Ifv4Addr> {
    if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| is_home_name(&i.name))
        .filter_map(|i| match i.addr {
            if_addrs::IfAddr::V4(a) if a.ip.is_private() => Some(a),
            _ => None,
        })
        .collect()
}

/// The first three numbers: what one home network usually shares.
fn net(ip: Ipv4Addr) -> [u8; 3] {
    let [a, b, c, _] = ip.octets();
    [a, b, c]
}

/// Whether this device is on the network `ip` belongs to.
pub fn on_this_network(ip: Ipv4Addr) -> bool {
    own().iter().any(|a| net(a.ip) == net(ip))
}

/// Every other address on the home networks, at most 254 for each.
fn neighbours() -> Vec<Ipv4Addr> {
    let own = own();
    let mut out: Vec<Ipv4Addr> = own
        .iter()
        .flat_map(|a| {
            let mask = u32::from(a.netmask) | 0xffff_ff00;
            let base = u32::from(a.ip) & mask;
            (1..!mask).map(move |n| Ipv4Addr::from(base + n))
        })
        .filter(|ip| own.iter().all(|a| a.ip != *ip))
        .collect();
    out.sort();
    out.dedup();
    out
}

// ---------- finding ----------

/// A server or app announcing itself, as mDNS gave it. Its addresses still
/// have to answer.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Hint {
    pub id: String,
    pub name: String,
    pub version: String,
    /// An app without a server, not a server.
    pub app: bool,
    pub urls: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub url: String,
    pub version: String,
    pub app: bool,
    /// False: it announces itself, but doesn't let this device in. Usually
    /// its firewall. Linking from the other side works.
    pub reachable: bool,
}

/// What a FluidMusic server or app says at `/api/health`.
#[derive(Deserialize)]
struct Health {
    ok: bool,
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    app: bool,
}

/// Names come from whoever is on the network.
fn clean(s: &str, max: usize) -> String {
    let s: String = s.chars().filter(|c| !c.is_control()).take(max).collect();
    s.trim().to_owned()
}

fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(KNOCK)
        .timeout(ANSWER)
        .build()
        .unwrap_or_default()
}

async fn health(c: &reqwest::Client, url: &str) -> Option<Health> {
    let mut r = c.get(format!("{url}/api/health")).send().await.ok()?;
    let mut body = Vec::new();
    while let Some(b) = r.chunk().await.ok()? {
        body.extend_from_slice(&b);
        if body.len() > 4096 {
            return None;
        }
    }
    let h: Health = serde_json::from_slice(&body).ok()?;
    (h.ok && crate::sync::valid_id(&h.id)).then_some(h)
}

/// Asks `addrs` on `ports`, and returns the ones that are FluidMusic.
async fn knock(addrs: Vec<Ipv4Addr>, ports: &[u16]) -> Vec<(String, Health)> {
    let c = http();
    let all: Vec<SocketAddr> = ports
        .iter()
        .flat_map(|p| addrs.iter().map(move |a| (*a, *p).into()))
        .collect();
    futures_util::stream::iter(all)
        .map(|a| {
            let c = c.clone();
            async move {
                let open = tokio::time::timeout(KNOCK, tokio::net::TcpStream::connect(a));
                open.await.ok()?.ok()?;
                let url = format!("http://{a}");
                let h = health(&c, &url).await?;
                Some((url, h))
            }
        })
        .buffer_unordered(AT_ONCE)
        .filter_map(std::future::ready)
        .collect()
        .await
}

/// Addresses on the home network where FluidMusic answers.
pub async fn addresses() -> Vec<String> {
    let found = knock(neighbours(), &PORTS).await;
    found.into_iter().map(|(url, _)| url).collect()
}

/// The addresses worth trying first: ones on this device's own network.
fn best_first(mut urls: Vec<String>) -> Vec<String> {
    let v4 = |u: &str| {
        let host = url::Url::parse(u).ok()?;
        host.host_str()?.parse::<Ipv4Addr>().ok()
    };
    urls.sort_by_key(|u| match v4(u) {
        Some(ip) if on_this_network(ip) => 0,
        Some(_) => 1,
        None => 2,
    });
    urls.truncate(8);
    urls
}

async fn check(c: reqwest::Client, h: Hint) -> Found {
    let urls = best_first(h.urls);
    // Without an address it was heard, but nothing could connect to it.
    let first = urls.first().cloned().unwrap_or_default();
    let id = h.id.clone();
    let tries = futures_util::future::join_all(urls.into_iter().map(|u| {
        let c = c.clone();
        async move { health(&c, &u).await.map(|h| (u, h)) }
    }));
    let answered = tries
        .await
        .into_iter()
        .flatten()
        .find(|(_, a)| a.id == id || id.is_empty());
    let (name, version) = (clean(&h.name, 60), clean(&h.version, 20));
    match answered {
        Some((url, a)) => found(url, a, &name),
        None => Found {
            id: h.id,
            name: name_or(name),
            url: first,
            version,
            app: h.app,
            reachable: false,
        },
    }
}

fn name_or(n: String) -> String {
    if n.is_empty() { "FluidMusic".into() } else { n }
}

fn found(url: String, h: Health, announced: &str) -> Found {
    let name = clean(&h.name, 60);
    Found {
        name: name_or(if name.is_empty() {
            announced.to_owned()
        } else {
            name
        }),
        version: clean(&h.version, 20),
        id: h.id,
        app: h.app,
        url,
        reachable: true,
    }
}

/// Everything on this network, from mDNS (`hints`, plus this app's own search
/// where the system lets it) and from asking the addresses. `not` is this
/// device's own id.
pub async fn find(mut hints: Vec<Hint>, not: &str) -> Vec<Found> {
    let listen = async {
        if cfg!(any(target_os = "android", target_os = "ios")) {
            return vec![]; // these ask the system instead, and pass `hints`
        }
        tokio::task::spawn_blocking(|| browse(Duration::from_millis(2500)))
            .await
            .unwrap_or_default()
    };
    let (heard, asked) = tokio::join!(listen, knock(neighbours(), &PORTS));
    hints.extend(heard);
    hints.truncate(64);
    let c = http();
    let checked = futures_util::future::join_all(hints.into_iter().map(|h| check(c.clone(), h)));
    let mut out: BTreeMap<String, Found> = BTreeMap::new();
    let asked = asked.into_iter().filter_map(|(u, h)| {
        // An app that isn't looking to be found gives no name.
        (!(h.app && h.name.is_empty())).then(|| found(u, h, ""))
    });
    for f in checked.await.into_iter().chain(asked) {
        if f.id == not {
            continue;
        }
        let have = out.get(&f.id);
        if have.is_none_or(|h| !h.reachable && f.reachable) {
            out.insert(f.id.clone(), f);
        }
    }
    let mut out: Vec<Found> = out.into_values().collect();
    out.sort_by_key(|f| f.name.to_lowercase());
    out
}

/// Listens for announcements for `wait`.
fn browse(wait: Duration) -> Vec<Hint> {
    let Ok(daemon) = mdns_sd::ServiceDaemon::new() else {
        return vec![];
    };
    let mut out: BTreeMap<String, Hint> = BTreeMap::new();
    if let Ok(rx) = daemon.browse(SERVICE) {
        let start = Instant::now();
        while let Some(left) = wait.checked_sub(start.elapsed()) {
            let Ok(ev) = rx.recv_timeout(left) else { break };
            if let mdns_sd::ServiceEvent::ServiceResolved(info) = ev {
                let prop = |k: &str| info.get_property_val_str(k).unwrap_or("").to_owned();
                let port = info.get_port();
                let h = out.entry(info.get_fullname().to_owned()).or_default();
                h.id = prop("id");
                h.name = prop("name");
                h.version = prop("version");
                h.app = prop("app") == "1";
                for a in info.get_addresses_v4() {
                    let url = format!("http://{a}:{port}");
                    if !h.urls.contains(&url) {
                        h.urls.push(url);
                    }
                }
            }
        }
    }
    let _ = daemon.shutdown();
    out.into_values().collect()
}

// ---------- being found ----------

/// Announces an address on the home network. Stops when dropped.
pub struct Announced(mdns_sd::ServiceDaemon);

impl Drop for Announced {
    fn drop(&mut self) {
        let _ = self.0.shutdown();
    }
}

pub fn announce(id: &str, name: &str, port: u16, app: bool) -> Option<Announced> {
    let daemon = mdns_sd::ServiceDaemon::new()
        .map_err(|e| tracing::warn!("can't announce on the network: {e}"))
        .ok()?;
    // Addresses of containers and virtual machines on this computer would
    // lead other devices nowhere.
    let inside = mdns_sd::IfPredicate::new(|i| is_inside(&i.name));
    let _ = daemon.disable_interface(mdns_sd::IfKind::Predicate(inside));
    let short: String = name
        .chars()
        .filter(|c| c.is_alphanumeric() || " -".contains(*c))
        .take(40)
        .collect();
    let mut props = vec![
        ("id", id),
        ("name", short.as_str()),
        ("version", env!("CARGO_PKG_VERSION")),
    ];
    if app {
        props.push(("app", "1"));
    }
    let info = mdns_sd::ServiceInfo::new(
        SERVICE,
        format!("{} {}", short.trim(), &id[..4]).trim(),
        &format!("fluidmusic-{}.local.", &id[..8]),
        "",
        port,
        &props[..],
    )
    .ok()?
    .enable_addr_auto();
    match daemon.register(info) {
        Ok(()) => {
            tracing::info!("announcing on the local network as _fluidmusic._tcp");
            Some(Announced(daemon))
        }
        Err(e) => {
            tracing::warn!("can't announce on the network: {e}");
            None
        }
    }
}

/// An app's own part in this (see [`AppState`]).
#[derive(Default)]
pub struct Nearby {
    on: Mutex<On>,
    /// A link this device asked for.
    asked: Mutex<Option<gateway::Pending>>,
    /// Stops waiting for it.
    cancel: tokio::sync::Notify,
    /// The way to the device this one syncs with.
    open: Mutex<Option<Embedded>>,
    /// Which linked device started a sync pairing.
    pairs: Mutex<BTreeMap<String, String>>,
}

#[derive(Default)]
struct On {
    name: String,
    /// The Sync page is open until then.
    until: Option<Instant>,
    port: Option<u16>,
}

fn held<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl Nearby {
    /// Whether new devices may ask right now.
    pub fn visible(&self) -> bool {
        held(&self.on).until.is_some_and(|u| u > Instant::now())
    }

    /// Where the app listens on the home network, if it does.
    pub fn port(&self) -> Option<u16> {
        held(&self.on).port
    }

    /// What other devices call this one, once the app has said.
    pub fn name(&self) -> Option<String> {
        Some(held(&self.on).name.clone()).filter(|n| !n.is_empty())
    }

    pub fn paired(&self, code: &str, device: &str) {
        held(&self.pairs).insert(code.to_owned(), device.to_owned());
    }
}

/// Whether devices are linked to this app, so it has to stay reachable.
fn has_links(s: &AppState) -> bool {
    // Opening it makes this device's identity, which only a device that's
    // been visible needs.
    s.inner.config.data_dir.join(crate::links::KEYS).exists()
        && s.links()
            .and_then(|l| l.devices())
            .is_ok_and(|d| !d.is_empty())
}

/// All an app answers on the home network.
fn app(s: AppState) -> Router {
    Router::new()
        .route("/api/health", get(app_health))
        .route("/api/link/channel", get(crate::link_api::channel_socket))
        .with_state(s)
        .layer(axum::Extension(Listener::Lan))
        .layer(axum::middleware::from_fn(only_near))
}

/// An app is never reachable from the internet, even on a device with a public address.
async fn only_near(
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    r: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    if crate::links::ip_kind(peer.ip()) != fluidmusic_link::routes::Kind::Public {
        next.run(r).await
    } else {
        axum::http::StatusCode::FORBIDDEN.into_response()
    }
}

async fn app_health(State(s): State<AppState>) -> Json<serde_json::Value> {
    let mut v = json!({ "ok": true, "app": true, "id": s.inner.server_id() });
    if s.inner.nearby.visible() {
        v["name"] = json!(s.inner.nearby.name());
        v["version"] = json!(env!("CARGO_PKG_VERSION"));
    }
    Json(v)
}

/// Listens on the home network while it's needed. Does nothing if it already
/// does.
pub async fn listen(s: &AppState) -> std::io::Result<()> {
    if s.inner.nearby.port().is_some() {
        return Ok(());
    }
    let any = IpAddr::from([0, 0, 0, 0]);
    let mut l = Err(std::io::Error::other("no port"));
    for p in [PORTS[0], PORTS[1], 0] {
        l = tokio::net::TcpListener::bind((any, p)).await;
        if l.is_ok() {
            break;
        }
    }
    let l = l?;
    let port = l.local_addr()?.port();
    {
        let mut on = held(&s.inner.nearby.on);
        if on.port.is_some() {
            return Ok(());
        }
        on.port = Some(port);
    }
    let stop = CancellationToken::new();
    let serve = axum::serve(
        l,
        app(s.clone()).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(stop.clone().cancelled_owned());
    let s2 = s.clone();
    tokio::spawn(async move {
        let _ = serve.await;
        held(&s2.inner.nearby.on).port = None;
    });
    let s = s.clone();
    tokio::spawn(async move {
        // Phones and tablets announce through the system.
        let announces = !cfg!(any(target_os = "android", target_os = "ios"));
        let mut said: Option<(String, Option<Announced>)> = None;
        loop {
            let visible = s.inner.nearby.visible();
            // iOS closes it while the app sleeps.
            if cfg!(target_os = "ios")
                && tokio::net::TcpStream::connect(("127.0.0.1", port))
                    .await
                    .is_err()
            {
                stop.cancel();
                return again(s).await;
            }
            let s2 = s.clone();
            let needed = visible
                || tokio::task::spawn_blocking(move || has_links(&s2))
                    .await
                    .unwrap_or(false);
            if !needed {
                return stop.cancel();
            }
            let name = if visible {
                s.inner.nearby.name().unwrap_or_default()
            } else {
                String::new()
            };
            // Only by name, while someone wants to be found.
            if announces && said.as_ref().is_none_or(|(n, _)| *n != name) {
                drop(said.take());
                let a = visible
                    .then(|| announce(&s.inner.server_id(), &name, port, true))
                    .flatten();
                said = Some((name, a));
            }
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
    });
    Ok(())
}

/// Listens again after the system closed it.
fn again(s: AppState) -> std::pin::Pin<Box<dyn Future<Output = ()> + Send>> {
    Box::pin(async move {
        tokio::time::sleep(Duration::from_secs(1)).await;
        held(&s.inner.nearby.on).port = None;
        resume(&s).await;
    })
}

/// At the app's start: keeps devices that are linked here connected.
pub async fn resume(s: &AppState) {
    let s2 = s.clone();
    if tokio::task::spawn_blocking(move || has_links(&s2))
        .await
        .unwrap_or(false)
        && let Err(e) = listen(s).await
    {
        tracing::warn!("linked devices can't reach this one: {e}");
    }
}

// ---------- for the app itself ----------

/// The app this library runs in, and nobody else. On a server there's none.
struct Own;

impl FromRequestParts<AppState> for Own {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, s: &AppState) -> ApiResult<Self> {
        let here = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .is_some_and(|c| c.0.ip().is_loopback());
        if !s.inner.config.in_app || !here || parts.extensions.get::<Peer>().is_some() {
            return Err(ApiError::not_found("page"));
        }
        Admin::from_request_parts(parts, s).await?;
        Ok(Own)
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/nearby/visible", post(visible))
        .route("/nearby/find", post(look))
        .route("/nearby/link", post(ask).delete(forget))
        .route("/nearby/finish", post(finish))
        .route("/nearby/open", post(open))
        .route("/nearby/pairs", get(pairs))
}

#[derive(Deserialize)]
struct Visible {
    name: String,
}

#[derive(Serialize)]
struct Seen {
    id: String,
    port: Option<u16>,
    /// Devices asking to sync with this one.
    requests: Vec<Waiting>,
}

/// The Sync page is open: other devices can find this one for a few seconds
/// more. The page asks again and again, which also brings it the requests.
async fn visible(
    _: Own,
    State(s): State<AppState>,
    Json(b): Json<Visible>,
) -> ApiResult<Json<Seen>> {
    {
        let mut on = held(&s.inner.nearby.on);
        on.name = clean(&b.name, 60);
        on.until = Some(Instant::now() + VISIBLE);
    }
    listen(&s).await?;
    let l = s.links()?;
    let requests = tokio::task::spawn_blocking(move || l.waiting()).await??;
    Ok(Json(Seen {
        id: s.inner.server_id(),
        port: s.inner.nearby.port(),
        requests,
    }))
}

#[derive(Deserialize)]
struct Look {
    #[serde(default)]
    hints: Vec<Hint>,
}

async fn look(_: Own, State(s): State<AppState>, Json(b): Json<Look>) -> Json<Vec<Found>> {
    Json(find(b.hints, &s.inner.server_id()).await)
}

#[derive(Deserialize)]
struct AskThere {
    address: String,
    name: String,
    kind: String,
    /// From a server's "Link a device"; not needed between apps.
    #[serde(default)]
    code: String,
}

/// Asks a nearby device (or a server) to sync with this one.
async fn ask(
    _: Own,
    State(s): State<AppState>,
    Json(b): Json<AskThere>,
) -> ApiResult<Json<serde_json::Value>> {
    let p = gateway::begin(&b.address, &b.code, &b.name, &b.kind, Permission::Sync)
        .await
        .map_err(|e| ApiError::new(axum::http::StatusCode::BAD_GATEWAY, e))?;
    let digits = p.digits().to_owned();
    *held(&s.inner.nearby.asked) = Some(p);
    Ok(Json(json!({ "digits": digits })))
}

fn dir(s: &AppState) -> std::path::PathBuf {
    s.inner.config.data_dir.join("sync-link")
}

/// Waits until it's approved there.
async fn finish(_: Own, State(s): State<AppState>) -> ApiResult<Json<serde_json::Value>> {
    let p = held(&s.inner.nearby.asked)
        .take()
        .ok_or_else(|| ApiError::bad_request("Start again."))?;
    let to = dir(&s);
    let name = tokio::select! {
        n = gateway::finish(&to, p) => n,
        () = s.inner.nearby.cancel.notified() => Err("Cancelled".to_owned()),
    }
    .map_err(|e| ApiError::new(axum::http::StatusCode::BAD_GATEWAY, e))?;
    *held(&s.inner.nearby.open) = None;
    Ok(Json(json!({ "name": name })))
}

/// The address on this device that leads to the one it syncs with.
async fn open(_: Own, State(s): State<AppState>) -> ApiResult<Json<Embedded>> {
    let mut open = held(&s.inner.nearby.open);
    if let Some(e) = &*open {
        return Ok(Json(e.clone()));
    }
    let e = gateway::start(dir(&s)).map_err(ApiError::bad_request)?;
    *open = Some(e.clone());
    Ok(Json(e))
}

async fn forget(_: Own, State(s): State<AppState>) -> axum::http::StatusCode {
    s.inner.nearby.cancel.notify_waiters();
    *held(&s.inner.nearby.asked) = None;
    gateway::forget(&dir(&s));
    *held(&s.inner.nearby.open) = None;
    axum::http::StatusCode::NO_CONTENT
}

#[derive(Deserialize)]
struct Of {
    device: String,
}

/// The sync pairing a device that was just approved started. It came through
/// that device's own encrypted channel, so nobody has to compare a second
/// code.
async fn pairs(
    _: Own,
    State(s): State<AppState>,
    Query(q): Query<Of>,
) -> ApiResult<Json<Option<serde_json::Value>>> {
    let codes: Vec<String> = held(&s.inner.nearby.pairs)
        .iter()
        .filter(|(_, d)| **d == q.device)
        .map(|(c, _)| c.clone())
        .collect();
    for code in codes {
        let c = code.clone();
        match crate::api_sync::with_sync(&s, move |st| st.pairing(&c)).await {
            Ok((public_key, name)) => {
                return Ok(Json(Some(
                    json!({ "code": code, "public_key": public_key, "name": name }),
                )));
            }
            // Answered or run out.
            Err(_) => drop(held(&s.inner.nearby.pairs).remove(&code)),
        }
    }
    Ok(Json(None))
}

/// So the type is known to be shareable between threads.
const _: fn() = || {
    fn ok<T: Send + Sync>() {}
    ok::<Arc<Nearby>>();
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn containers_are_not_the_home_network() {
        for n in ["docker0", "br-1a2b", "vethab12", "virbr0", "lxcbr0"] {
            assert!(!is_home_name(n), "{n}");
        }
        assert!(!is_home_name("tailscale0"));
        for n in ["wlp5s0", "eth0", "enp6s0", "en0", "wlan0"] {
            assert!(is_home_name(n), "{n}");
        }
    }

    #[test]
    fn names_from_the_network_are_cleaned() {
        assert_eq!(clean(" Den\u{0}\n computer ", 60), "Den computer");
        assert_eq!(clean("aaaaaa", 3), "aaa");
    }

    /// An announcement with addresses that lead nowhere first, as a computer
    /// with Docker makes, is found at the one that answers.
    #[tokio::test]
    async fn the_address_that_answers_is_used() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let good = format!("http://{}", l.local_addr().unwrap());
        let id = crate::sync::random_hex();
        let v = json!({ "ok": true, "id": id, "name": "Den", "version": "1.0.0" });
        let app = Router::new().route("/api/health", get(move || async move { Json(v) }));
        tokio::spawn(async move { axum::serve(l, app).await });
        let h = Hint {
            id: id.clone(),
            name: "Den".into(),
            urls: vec!["http://127.0.0.1:1".into(), good.clone()],
            ..Default::default()
        };
        let f = check(http(), h.clone()).await;
        assert_eq!((f.url, f.reachable), (good, true));
        // Something else at that address isn't it.
        let f = check(
            http(),
            Hint {
                id: crate::sync::random_hex(),
                ..h
            },
        )
        .await;
        assert!(!f.reachable);
    }
}
