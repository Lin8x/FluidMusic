//! "Connect away from home": the ways in from outside.
//!
//! The easy setup makes a Cloudflare tunnel with a one-time setup token: a
//! tunnel, one address, and a gate that lets only linked devices through. The
//! server then runs the tunnel itself. For any other tunnel, proxy or VPN the
//! person gives the address, and it's added once it proves to be this server.
//!
//! None of these is trusted. Everything arriving through them comes in on the
//! remote listener, and only linked devices get past the encrypted channel.
//!
//! What's set up is in `away.json`. The running server follows that file, so
//! the command line can change it too. Provider keys in it are encrypted with
//! a key kept with the server's own secret keys. The setup token is never
//! written down.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::extract::{Path as UrlPath, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use fluidmusic_link::Error;
use fluidmusic_link::channel::Expect;
use fluidmusic_link::client::Client;
use fluidmusic_link::gate::{Pass, PassGiven, PassSlot, new_key};
use fluidmusic_link::keys::{DeviceKeys, Identity, SoftwareSigner};
use fluidmusic_link::routes::{Kind, Route};
use fluidmusic_vault::crypto;
use fluidmusic_vault::lock::Secret;
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::cloudflare::{CfError, Cloudflare, Domain, Rule};
use crate::cloudflared::{Health, Runner, possible};
use crate::config::Config;
use crate::error::{ApiError, ApiResult};
use crate::gateway::Row;
use crate::link_api::Keeper;
use crate::links::{Links, kind_of};
use crate::state::AppState;
use crate::trust::Listener;

/// The words of the guide, for the apps and the command line.
pub const GUIDE: &str = include_str!("../../guide/away.json");
const FILE: &str = "away.json";
/// Where the tunnel finds the server when no `remote_bind` is set.
pub const REMOTE_PORT: u16 = 8921;
/// How long an unfinished setup keeps its token, in memory only.
const SETUP_KEEP: Duration = Duration::from_secs(60 * 60);
const AAD: &[u8] = b"fluidmusic away v1";

// ---------- what's set up ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WayKind {
    Cloudflare,
    /// A tunnel on the person's own rented server.
    Own,
    Vpn,
    Other,
    Domain,
}

impl WayKind {
    pub fn parse(s: &str) -> Option<Self> {
        serde_json::from_value(s.into()).ok()
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Cloudflare => "Cloudflare",
            Self::Own => "Your own rented server",
            Self::Vpn => "VPN",
            Self::Other => "Another tunnel",
            Self::Domain => "Your own domain and proxy",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Way {
    pub kind: WayKind,
    /// Where devices reach the server this way.
    pub url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloudflare: Option<Tunnel>,
}

/// What the easy setup made in Cloudflare.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tunnel {
    pub domain: Domain,
    pub host: String,
    pub tunnel: String,
    pub name: String,
    record: Option<String>,
    gate: Option<Rule>,
    port: u16,
    /// Encrypted.
    token: String,
    /// Encrypted. Can only add and remove passes.
    #[serde(default)]
    pass_key: Option<String>,
}

impl Tunnel {
    pub fn has_gate(&self) -> bool {
        self.gate.is_some()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Saved {
    version: u8,
    ways: Vec<Way>,
}

fn read(dir: &Path) -> Saved {
    let Ok(text) = std::fs::read_to_string(dir.join(FILE)) else {
        return Saved::default();
    };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        tracing::warn!("{FILE} is damaged; set up the way in from outside again");
        Saved::default()
    })
}

fn write(dir: &Path, ways: Vec<Way>) -> std::io::Result<()> {
    let text = serde_json::to_string(&Saved { version: 1, ways }).expect("plain data");
    crate::links::write_private(&dir.join(FILE), &text, false)
}

/// Adds a way, in place of the one of its kind.
pub fn put(dir: &Path, w: Way) -> std::io::Result<()> {
    let mut ways = read(dir).ways;
    ways.retain(|o| o.kind != w.kind);
    ways.push(w);
    write(dir, ways)
}

pub fn ways(dir: &Path) -> Vec<Way> {
    read(dir).ways
}

/// The addresses devices are told about.
pub fn addresses(dir: &Path) -> Vec<String> {
    read(dir).ways.into_iter().map(|w| w.url).collect()
}

fn tunnel(dir: &Path) -> Option<Tunnel> {
    read(dir).ways.into_iter().find_map(|w| w.cloudflare)
}

/// The address with a gate, if there is one.
pub fn gate_host(dir: &Path) -> Option<String> {
    tunnel(dir)
        .filter(|t| t.gate.is_some() && t.pass_key.is_some())
        .map(|t| t.host)
}

fn seal(links: &Links, s: &Secret) -> Result<String, String> {
    let key = links.store_key().map_err(|e| e.to_string())?;
    crypto::seal(&key, AAD, s.expose().as_bytes())
        .map(|b| B64.encode(b))
        .map_err(|e| e.to_string())
}

fn unseal(links: &Links, s: &str) -> Result<Secret, String> {
    let damaged = || "A saved key can’t be read. Set up Cloudflare again.".to_owned();
    let key = links.store_key().map_err(|e| e.to_string())?;
    let b = B64.decode(s).map_err(|_| damaged())?;
    let b = crypto::open(&key, AAD, &b).map_err(|_| damaged())?;
    std::str::from_utf8(&b)
        .map(Secret::from)
        .map_err(|_| damaged())
}

// ---------- while the server runs ----------

struct Setup {
    token: Secret,
    until: Instant,
    domains: Vec<Domain>,
    pass_key: Option<Secret>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Step {
    Tunnel,
    Gate,
    Address,
    Connect,
}

/// How far a setup is, for the app.
#[derive(Debug, Clone, Serialize)]
pub struct Job {
    /// What it's doing now, or where it stopped.
    pub step: Step,
    pub gate: bool,
    pub done: bool,
    pub problem: Option<String>,
}

#[derive(Default)]
pub struct Away {
    setup: Mutex<Option<Setup>>,
    job: Mutex<Option<Job>>,
    health: Arc<Mutex<Health>>,
    /// The server runs a tunnel itself, so this computer is its proxy.
    running: AtomicBool,
    /// Something changed: look again now.
    nudge: tokio::sync::Notify,
    listener: Mutex<Option<u16>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl Away {
    pub fn runs_tunnel(&self) -> bool {
        self.running.load(Ordering::Relaxed)
    }
}

/// Cloudflare, with this token.
pub fn client(c: &Config, token: Secret) -> Cloudflare {
    let http = crate::downloader::client(None, false);
    Cloudflare::new(http, &c.away.cloudflare, token)
}

/// Why the easy setup can't run here, if it can't.
pub fn no_easy(c: &Config) -> Option<&'static str> {
    if c.tor.socks_proxy.is_some() {
        Some("This server only goes out through Tor, and a tunnel would go around it.")
    } else if !possible(c.away.cloudflared.as_deref()) {
        Some("Cloudflare has no connector for this computer.")
    } else {
        None
    }
}

/// Opens the listener for outside traffic when the config doesn't. Only this
/// computer can reach it. Returns its port.
async fn listen(s: &AppState, port: u16) -> Result<u16, String> {
    if let Some(r) = s.inner.config.remote_bind {
        return Ok(r.port());
    }
    if let Some(p) = *lock(&s.inner.away.listener) {
        return Ok(p);
    }
    let l = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|_| format!("Another program on this server already uses port {port}."))?;
    *lock(&s.inner.away.listener) = Some(port);
    let app = crate::app_for(s.clone(), Listener::Remote)
        .into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move {
        let _ = axum::serve(l, app).await;
    });
    Ok(port)
}

fn in_container() -> bool {
    Path::new("/.dockerenv").exists() || Path::new("/run/.containerenv").exists()
}

/// What a tunnel or proxy should be pointed at.
pub fn target(port: u16) -> String {
    // The name in our compose.yaml.
    let host = if in_container() {
        "fluidmusic"
    } else {
        "127.0.0.1"
    };
    format!("http://{host}:{port}")
}

/// Follows `away.json`: runs the tunnel, and revokes passes that are over.
pub async fn run(s: AppState) {
    let dir = s.inner.config.data_dir.clone();
    let mut now: Option<(String, CancellationToken)> = None;
    let mut look = 0u32;
    loop {
        let ways = ways(&dir);
        let t = ways.iter().find_map(|w| w.cloudflare.clone());
        if ways.iter().any(|w| w.kind != WayKind::Vpn) {
            let port = t.as_ref().map_or(REMOTE_PORT, |t| t.port);
            if let Err(e) = listen(&s, port).await {
                tracing::warn!("away from home: {e}");
                lock(&s.inner.away.health).problem = Some(e);
            }
        }
        let want = t.as_ref().map(|t| t.token.clone());
        if now.as_ref().map(|n| &n.0) != want.as_ref() {
            if let Some((_, stop)) = now.take() {
                stop.cancel();
            }
            s.inner
                .away
                .running
                .store(want.is_some(), Ordering::Relaxed);
            if let Some(sealed) = want {
                match s
                    .links()
                    .map_err(|e| e.to_string())
                    .and_then(|l| unseal(&l, &sealed))
                {
                    Ok(token) => {
                        let stop = CancellationToken::new();
                        let r = Runner {
                            http: crate::downloader::client(None, true),
                            dir: dir.join("cloudflared"),
                            own: s.inner.config.away.cloudflared.clone(),
                            token,
                            health: s.inner.away.health.clone(),
                        };
                        tokio::spawn(r.run(stop.clone()));
                        now = Some((sealed, stop));
                    }
                    Err(e) => {
                        tracing::warn!("away from home: {e}");
                        lock(&s.inner.away.health).problem = Some(e);
                    }
                }
            }
        }
        if let Some(t) = &t
            && look.is_multiple_of(12)
            && let Ok(links) = s.links()
            && let Err(e) = revoke_old(&s.inner.config, &links, t).await
        {
            tracing::warn!("removing old passes: {e}");
        }
        // An unfinished setup doesn't keep its token for long.
        lock(&s.inner.away.setup).take_if(|x| x.until < Instant::now());
        tokio::select! {
            () = tokio::time::sleep(Duration::from_secs(5)) => look = look.wrapping_add(1),
            () = s.inner.away.nudge.notified() => look = 0,
        }
    }
}

/// Looks at once, after a device was removed.
pub fn nudge(s: &AppState) {
    s.inner.away.nudge.notify_one();
}

// ---------- passes ----------

fn pass_client(c: &Config, links: &Links, t: &Tunnel) -> Result<Option<Cloudflare>, String> {
    let key = t
        .pass_key
        .as_deref()
        .map(|k| unseal(links, k))
        .transpose()?;
    Ok(key.map(|k| client(c, k)))
}

/// Revokes passes that are over: of removed devices, replaced, or for tests.
async fn revoke_old(c: &Config, links: &Links, t: &Tunnel) -> Result<(), String> {
    let old = links.passes_to_revoke(&t.host).map_err(|e| e.to_string())?;
    if old.is_empty() {
        return Ok(());
    }
    let Some(cf) = pass_client(c, links, t)? else {
        return Ok(());
    };
    for id in old {
        cf.revoke(&t.domain.id, &id)
            .await
            .map_err(|e| e.to_string())?;
        links.forget_pass(&id).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// A pass for a linked device, for a key it made itself.
pub async fn new_pass(s: &AppState, device: &str, csr: &str) -> ApiResult<PassGiven> {
    let ok = csr.len() < 8192 && csr.starts_with("-----BEGIN CERTIFICATE REQUEST-----");
    if !ok {
        return Err(ApiError::bad_request("that isn't a certificate request"));
    }
    let t = tunnel(&s.inner.config.data_dir)
        .filter(|t| t.gate.is_some())
        .ok_or_else(|| ApiError::not_found("gate"))?;
    let gone = |e: String| ApiError::new(StatusCode::BAD_GATEWAY, e);
    let links = s.links()?;
    let cf = pass_client(&s.inner.config, &links, &t)
        .map_err(gone)?
        .ok_or_else(|| ApiError::not_found("gate"))?;
    let made = cf
        .issue(&t.domain.id, csr)
        .await
        .map_err(|e| gone(e.to_string()))?;
    let expires = fluidmusic_link::now() + Cloudflare::pass_secs();
    links.add_pass(device, &t.host, &made.id, expires)?;
    nudge(s);
    Ok(PassGiven {
        host: t.host,
        id: made.id,
        expires,
        certificate: made.certificate,
    })
}

// ---------- trying it from outside ----------

/// Who answers at an address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answers {
    /// This server, proven by its key.
    Us,
    SomeoneElse,
    /// A gate turned us away.
    Gate,
    Nobody,
}

/// Opens the encrypted channel to `url` the way a device does, with keys that
/// aren't linked: the server proves itself, then turns them down.
async fn who(links: &Links, url: &str, pass: Option<Pass>) -> Answers {
    let keys = || {
        Ok::<_, Error>(DeviceKeys {
            identity: Identity::generate()?,
            request: Arc::new(SoftwareSigner::generate()?),
            presence: None,
            pass: PassSlot::new(pass),
        })
    };
    let Ok(keys) = keys() else {
        return Answers::Nobody;
    };
    let to = [Route {
        kind: Kind::Public,
        url: url.to_owned(),
    }];
    let me = Expect::Pinned(links.server().fingerprint());
    match Client::open(&to, false, me, Some(Arc::new(keys))).await {
        Ok(_) | Err(Error::Refused) => Answers::Us,
        Err(Error::WrongServer) => Answers::SomeoneElse,
        Err(Error::Gate) => Answers::Gate,
        Err(_) => Answers::Nobody,
    }
}

fn row(ok: Option<bool>, what: &str, note: &str) -> Row {
    Row {
        ok,
        what: what.into(),
        note: note.into(),
    }
}

/// What to reach for `url`: itself, except in tests.
fn outside(c: &Config, url: &str) -> String {
    c.away.stand_in.clone().unwrap_or_else(|| url.to_owned())
}

/// Tries a way in from outside, waiting a little for a new one to spread.
pub async fn test_way(
    c: &Config,
    links: &Links,
    w: &Way,
    patient: bool,
    problem: Option<String>,
) -> Result<Vec<Row>, String> {
    let url = outside(c, &w.url);
    let gate = w.cloudflare.as_ref().filter(|t| t.gate.is_some());
    // A pass just for this test.
    let mut test = None;
    if let Some(t) = gate
        && let Some(cf) = pass_client(c, links, t)?
    {
        let (key, csr) = new_key().map_err(|e| e.to_string())?;
        let made = cf
            .issue(&t.domain.id, &csr)
            .await
            .map_err(|e| e.to_string())?;
        // Not a device's: it's revoked soon, even if this stops halfway.
        links
            .add_pass("test", &t.host, &made.id, fluidmusic_link::now() + 120)
            .map_err(|e| e.to_string())?;
        test = Some(Pass {
            host: url::Url::parse(&url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .unwrap_or_else(|| t.host.clone()),
            id: made.id,
            expires: 0,
            certificate: made.certificate,
            key: key.to_string(),
        });
    }
    let until = Instant::now() + Duration::from_secs(if patient { 90 } else { 0 });
    let (mut stranger, mut device);
    loop {
        stranger = who(links, &url, None).await;
        device = match &test {
            Some(p) => who(links, &url, Some(p.clone())).await,
            None => stranger,
        };
        let good = device == Answers::Us && (gate.is_none() || stranger == Answers::Gate);
        if good || Instant::now() > until {
            break;
        }
        tokio::time::sleep(Duration::from_secs(4)).await;
    }
    let mut rows = Vec::new();
    if gate.is_some() {
        rows.push(match stranger {
            Answers::Gate => row(Some(true), "A stranger is blocked", ""),
            Answers::Us => row(
                Some(false),
                "A stranger is blocked",
                "The gate let one through. The server still turned it away. In Cloudflare, check that the rule “FluidMusic: only linked devices” is on.",
            ),
            _ => row(None, "A stranger is blocked", "Can’t tell yet"),
        });
    }
    rows.push(match device {
        Answers::Us => row(Some(true), "A linked device gets through", ""),
        Answers::Gate => row(
            Some(false),
            "A linked device gets through",
            "Cloudflare stopped it too. If “Bot Fight Mode” is on for this domain, turn it off, then test again.",
        ),
        Answers::SomeoneElse => row(None, "A linked device gets through", ""),
        Answers::Nobody => row(
            Some(false),
            "A linked device gets through",
            &problem
                .filter(|_| w.cloudflare.is_some())
                .unwrap_or_else(|| {
                    "Nothing answers yet. A new address can take a few minutes, so test again soon."
                        .into()
                }),
        ),
    });
    let known = match device {
        Answers::Us => Some(true),
        Answers::SomeoneElse => Some(false),
        _ => None,
    };
    rows.push(row(
        known,
        "It’s really your server",
        match known {
            Some(false) => "Something else answers there. Nothing was sent to it.",
            _ => "",
        },
    ));
    rows.push(row(known.filter(|k| *k), "Everything is encrypted", ""));
    Ok(rows)
}

// ---------- the easy setup ----------

/// The names to offer for the apps' address, best first.
fn host_names(domain: &str) -> impl Iterator<Item = String> {
    (1..=9).map(move |n| match n {
        1 => format!("music-api.{domain}"),
        n => format!("music-api{n}.{domain}"),
    })
}

/// The first name nothing uses yet.
pub async fn free_host(cf: &Cloudflare, d: &Domain) -> Result<String, CfError> {
    for h in host_names(&d.name) {
        if !cf.name_taken(&d.id, &h).await? {
            return Ok(h);
        }
    }
    Err(CfError::Said("every name we tried is in use".into()))
}

/// Everything a setup needs, from the app or the command line.
pub struct Plan<'a> {
    pub cf: &'a Cloudflare,
    pub links: &'a Links,
    pub dir: &'a Path,
    pub domain: Domain,
    pub host: String,
    pub port: u16,
    /// Where cloudflared, on this computer, finds the server.
    pub service: String,
    /// Without it there's no gate: the server alone turns strangers away.
    pub pass_key: Option<Secret>,
}

/// Makes everything, and takes it all back when something fails. The running
/// server then starts the tunnel by itself.
pub async fn set_up(p: Plan<'_>, tell: &(dyn Fn(Step) + Sync)) -> Result<Way, String> {
    let d = p.domain.clone();
    let said = |e: CfError| e.to_string();
    tell(Step::Tunnel);
    let (id, name) = p.cf.make_tunnel(&d.account).await.map_err(said)?;
    let mut t = Tunnel {
        domain: d.clone(),
        host: p.host.clone(),
        tunnel: id,
        name,
        record: None,
        gate: None,
        port: p.port,
        token: String::new(),
        pass_key: None,
    };
    let made = async {
        p.cf.route_tunnel(&d.account, &t.tunnel, &t.host, &p.service)
            .await
            .map_err(said)?;
        let token =
            p.cf.tunnel_token(&d.account, &t.tunnel)
                .await
                .map_err(said)?;
        t.token = seal(p.links, &token)?;
        // The gate goes up before the address leads anywhere.
        if let Some(k) = &p.pass_key {
            tell(Step::Gate);
            t.pass_key = Some(seal(p.links, k)?);
            p.cf.ask_for_passes(&d.id, &t.host, true)
                .await
                .map_err(said)?;
            t.gate = Some(p.cf.add_gate(&d.id, &t.host).await.map_err(said)?);
        }
        tell(Step::Address);
        t.record = Some(
            p.cf.add_name(&d.id, &t.host, &t.tunnel)
                .await
                .map_err(said)?,
        );
        let way = Way {
            kind: WayKind::Cloudflare,
            url: format!("https://{}", t.host),
            cloudflare: Some(t.clone()),
        };
        put(p.dir, way.clone()).map_err(|e| format!("Couldn’t save the setup: {e}"))?;
        Ok::<_, String>(way)
    }
    .await;
    match made {
        Ok(w) => Ok(w),
        Err(e) => {
            let left = take_back(p.cf, &t).await;
            Err(if left {
                e
            } else {
                format!(
                    "{e} Part of the setup stayed in Cloudflare: delete the tunnel “{}” there.",
                    t.name
                )
            })
        }
    }
}

/// Removes what a setup made. True when nothing is left.
async fn take_back(cf: &Cloudflare, t: &Tunnel) -> bool {
    let (z, mut clean) = (&t.domain.id, true);
    if let Some(r) = &t.record {
        clean &= cf.remove_name(z, r).await.is_ok();
    }
    if let Some(g) = &t.gate {
        clean &= cf.remove_gate(z, g).await.is_ok();
    }
    if t.pass_key.is_some() {
        clean &= cf.ask_for_passes(z, &t.host, false).await.is_ok();
    }
    clean & cf.delete_tunnel(&t.domain.account, &t.tunnel).await.is_ok()
}

/// Waits until Cloudflare sees the tunnel.
pub async fn wait_up(cf: &Cloudflare, w: &Way, most: Duration) -> bool {
    let Some(t) = &w.cloudflare else {
        return true;
    };
    let until = Instant::now() + most;
    while Instant::now() < until {
        if cf.tunnel_up(&t.domain.account, &t.tunnel).await == Ok(true) {
            return true;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    false
}

/// Turns a way off here. Returns what's left to delete at the provider.
pub async fn turn_off(c: &Config, links: &Links, kind: WayKind) -> Result<Option<Tunnel>, String> {
    let dir = &c.data_dir;
    let mut all = ways(dir);
    let Some(i) = all.iter().position(|w| w.kind == kind) else {
        return Err("That way to connect isn’t set up.".into());
    };
    let w = all.remove(i);
    if let Some(t) = &w.cloudflare
        && t.pass_key.is_some()
    {
        // Best effort: with the gate and tunnel gone they open nothing.
        if let Ok(Some(cf)) = pass_client(c, links, t) {
            for id in links.passes(&t.host).map_err(|e| e.to_string())? {
                let _ = cf.revoke(&t.domain.id, &id).await;
                links.forget_pass(&id).map_err(|e| e.to_string())?;
            }
        }
    }
    write(dir, all).map_err(|e| e.to_string())?;
    Ok(w.cloudflare)
}

// ---------- the calls ----------

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/away", get(state))
        .route("/away/guide", get(guide))
        .route("/away/test", post(test))
        .route("/away/ready", post(ready))
        .route("/away/check", post(check))
        .route("/away/ways", post(add))
        .route("/away/ways/{kind}", delete(off))
        .route("/away/cloudflare/token", post(token).delete(forget))
        .route("/away/cloudflare/domain", post(domain))
        .route("/away/cloudflare/key", post(key))
        .route("/away/cloudflare/start", post(start))
}

fn say(e: CfError) -> ApiError {
    let status = match e {
        CfError::Net => StatusCode::BAD_GATEWAY,
        _ => StatusCode::BAD_REQUEST,
    };
    ApiError::new(status, e.to_string())
}

#[derive(Serialize)]
struct Shown {
    kind: WayKind,
    name: &'static str,
    url: String,
    gate: bool,
    /// `None`: only the provider or a test can tell.
    working: Option<bool>,
    problem: Option<String>,
}

#[derive(Serialize)]
struct Now {
    ways: Vec<Shown>,
    job: Option<Job>,
    /// Why the easy setup can't run here, if it can't.
    no_easy: Option<&'static str>,
    container: bool,
    /// This server's home addresses.
    home: Vec<String>,
}

async fn state(_: Keeper, State(s): State<AppState>) -> Json<Now> {
    let c = &s.inner.config;
    let health = lock(&s.inner.away.health).clone();
    let ways = ways(&c.data_dir)
        .into_iter()
        .map(|w| {
            let own = w.cloudflare.is_some();
            Shown {
                kind: w.kind,
                name: w.kind.name(),
                url: w.url,
                gate: w.cloudflare.is_some_and(|t| t.gate.is_some()),
                working: own.then_some(health.up),
                problem: health.problem.clone().filter(|_| own),
            }
        })
        .collect();
    let home = crate::links::routes(c)
        .into_iter()
        .filter(|r| r.kind == Kind::Home)
        .map(|r| r.url)
        .collect();
    Json(Now {
        ways,
        job: lock(&s.inner.away.job).clone(),
        no_easy: no_easy(c),
        container: in_container(),
        home,
    })
}

/// The words of the guide, with this server's own values in them, and the
/// links that open Cloudflare's token page with the boxes ticked.
async fn guide(_: Keeper, State(s): State<AppState>) -> Json<serde_json::Value> {
    let port = s.inner.config.remote_bind.map_or(REMOTE_PORT, |r| r.port());
    let text = GUIDE.replace("{target}", &target(port));
    let mut g: serde_json::Value = serde_json::from_str(&text).expect("checked by a test");
    use crate::away_cli::token_link;
    g["links"]["setup"] = token_link(&g["token"], "FluidMusic setup").into();
    g["links"]["small"] = token_link(&g["small"], "FluidMusic device passes").into();
    Json(g)
}

#[derive(Deserialize)]
struct Kinds {
    #[serde(default)]
    patient: bool,
    kind: WayKind,
}

async fn test(
    _: Keeper,
    State(s): State<AppState>,
    Json(b): Json<Kinds>,
) -> ApiResult<Json<Vec<Row>>> {
    let w = ways(&s.inner.config.data_dir)
        .into_iter()
        .find(|w| w.kind == b.kind)
        .ok_or_else(|| ApiError::not_found("way to connect"))?;
    let problem = lock(&s.inner.away.health).problem.clone();
    test_way(&s.inner.config, &*s.links()?, &w, b.patient, problem)
        .await
        .map(Json)
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))
}

/// Opens the listener a tunnel or proxy needs, and says where it is.
async fn ready(_: Keeper, State(s): State<AppState>) -> ApiResult<Json<serde_json::Value>> {
    let port = listen(&s, REMOTE_PORT)
        .await
        .map_err(|e| ApiError::new(StatusCode::CONFLICT, e))?;
    Ok(Json(serde_json::json!({
        "target": target(port),
        "home_port": s.inner.config.bind.port(),
    })))
}

#[derive(Deserialize)]
struct Given {
    kind: WayKind,
    url: String,
}

/// Reads an address the way people type it.
pub fn read_address(kind: WayKind, typed: &str) -> Result<String, &'static str> {
    let r = crate::link_cli::typed_address(typed).remove(0);
    let ok = url::Url::parse(&r.url).is_ok_and(|u| {
        matches!(u.scheme(), "http" | "https")
            && u.username().is_empty()
            && u.password().is_none()
            && u.path() == "/"
            && u.query().is_none()
            && u.fragment().is_none()
    });
    if !ok || r.url.contains([',', '&', ' ']) {
        return Err("That isn’t an address. It looks like https://music.example.com.");
    }
    match (kind, kind_of(&r.url)) {
        (WayKind::Vpn, Kind::Vpn | Kind::Home) => Ok(r.url),
        (WayKind::Vpn, _) => {
            Err("That’s a public address, not a VPN one. It looks like 100.64.0.7.")
        }
        (_, Kind::Public) if r.url.starts_with("https://") => Ok(r.url),
        (_, Kind::Public) => Err("The address has to start with https://."),
        _ => Err("That address only works at home. Use the one your tunnel or domain gives you."),
    }
}

/// Whether this server answers at `url`.
pub async fn prove(c: &Config, links: &Links, url: &str) -> Result<(), &'static str> {
    match who(links, &outside(c, url), None).await {
        Answers::Us => Ok(()),
        Answers::SomeoneElse => Err(
            "Something answers there, but it isn’t this server. Check where the address is sent to.",
        ),
        Answers::Gate => Err(
            "A login or gate stops the apps at that address. Let them through, then check again.",
        ),
        Answers::Nobody => Err("Nothing answers there yet. A new address can take a few minutes."),
    }
}

async fn checked(s: &AppState, g: &Given) -> ApiResult<String> {
    let url = read_address(g.kind, &g.url).map_err(ApiError::bad_request)?;
    prove(&s.inner.config, &*s.links()?, &url)
        .await
        .map_err(ApiError::bad_request)?;
    Ok(url)
}

async fn check(
    _: Keeper,
    State(s): State<AppState>,
    Json(g): Json<Given>,
) -> ApiResult<Json<serde_json::Value>> {
    let url = checked(&s, &g).await?;
    Ok(Json(serde_json::json!({ "url": url })))
}

async fn add(k: Keeper, State(s): State<AppState>, Json(g): Json<Given>) -> ApiResult<StatusCode> {
    if g.kind == WayKind::Cloudflare && tunnel(&s.inner.config.data_dir).is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "Turn the easy Cloudflare setup off first.",
        ));
    }
    let url = checked(&s, &g).await?;
    put(
        &s.inner.config.data_dir,
        Way {
            kind: g.kind,
            url: url.clone(),
            cloudflare: None,
        },
    )?;
    s.links()?
        .record(k.name(), &format!("added the address {url}"))?;
    nudge(&s);
    Ok(StatusCode::NO_CONTENT)
}

async fn off(
    k: Keeper,
    State(s): State<AppState>,
    UrlPath(kind): UrlPath<String>,
) -> ApiResult<Json<serde_json::Value>> {
    let kind = WayKind::parse(&kind).ok_or_else(|| ApiError::not_found("way to connect"))?;
    let left = turn_off(&s.inner.config, &*s.links()?, kind)
        .await
        .map_err(|e| ApiError::new(StatusCode::NOT_FOUND, e))?;
    nudge(&s);
    *lock(&s.inner.away.job) = None;
    s.links()?
        .record(k.name(), &format!("turned off {}", kind.name()))?;
    Ok(Json(serde_json::json!({
        "left": left.map(|t| serde_json::json!({
            "tunnel": t.name, "address": t.host, "gate": t.gate.is_some(),
        })),
    })))
}

#[derive(Deserialize)]
struct Token {
    token: String,
}

impl Token {
    fn secret(&self) -> ApiResult<Secret> {
        let t = self.token.trim();
        let ok = (20..=200).contains(&t.len()) && t.bytes().all(|b| b.is_ascii_graphic());
        if ok {
            Ok(t.into())
        } else {
            Err(say(CfError::Token))
        }
    }
}

/// Takes the setup token and lists the domains it can use.
async fn token(
    _: Keeper,
    State(s): State<AppState>,
    Json(b): Json<Token>,
) -> ApiResult<Json<serde_json::Value>> {
    let token = b.secret()?;
    if let Some(e) = no_easy(&s.inner.config) {
        return Err(ApiError::bad_request(e));
    }
    let cf = client(&s.inner.config, token.clone());
    let domains = cf.domains().await.map_err(say)?;
    let Some(first) = domains.first() else {
        return Err(ApiError::bad_request(
            "This token sees no domain. Add one to your Cloudflare account first, or make a new token.",
        ));
    };
    let more = cf.more_than_setup(first).await;
    let names: Vec<String> = domains.iter().map(|d| d.name.clone()).collect();
    *lock(&s.inner.away.setup) = Some(Setup {
        token,
        until: Instant::now() + SETUP_KEEP,
        domains,
        pass_key: None,
    });
    *lock(&s.inner.away.job) = None;
    Ok(Json(serde_json::json!({ "domains": names, "more": more })))
}

/// Forgets the setup token.
async fn forget(_: Keeper, State(s): State<AppState>) -> StatusCode {
    *lock(&s.inner.away.setup) = None;
    StatusCode::NO_CONTENT
}

fn chosen(s: &AppState, name: &str) -> ApiResult<(Cloudflare, Domain, Option<Secret>)> {
    let setup = lock(&s.inner.away.setup);
    let setup = setup
        .as_ref()
        .filter(|x| x.until > Instant::now())
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::GONE,
                "The setup token was forgotten. Paste it again.",
            )
        })?;
    let d = setup
        .domains
        .iter()
        .find(|d| d.name == name)
        .ok_or_else(|| ApiError::not_found("domain"))?;
    Ok((
        client(&s.inner.config, setup.token.clone()),
        d.clone(),
        setup.pass_key.clone(),
    ))
}

#[derive(Deserialize)]
struct Chosen {
    domain: String,
}

/// Checks that the token can do everything for this domain, and says which
/// address the apps will use.
async fn domain(
    _: Keeper,
    State(s): State<AppState>,
    Json(b): Json<Chosen>,
) -> ApiResult<Json<serde_json::Value>> {
    let (cf, d, _) = chosen(&s, &b.domain)?;
    cf.can_set_up(&d).await.map_err(say)?;
    let host = free_host(&cf, &d).await.map_err(say)?;
    Ok(Json(serde_json::json!({ "host": host })))
}

#[derive(Deserialize)]
struct Key {
    domain: String,
    token: String,
    /// Take it even though it can do more than it needs to.
    #[serde(default)]
    anyway: bool,
}

/// Takes the small key the server keeps for passes.
async fn key(
    _: Keeper,
    State(s): State<AppState>,
    Json(b): Json<Key>,
) -> ApiResult<Json<serde_json::Value>> {
    let (_, d, _) = chosen(&s, &b.domain)?;
    let k = Token { token: b.token }.secret()?;
    let cf = client(&s.inner.config, k.clone());
    cf.can_make_passes(&d.id).await.map_err(say)?;
    let more = cf.more_than_passes(&d).await;
    if (!more || b.anyway)
        && let Some(x) = lock(&s.inner.away.setup).as_mut()
    {
        x.pass_key = Some(k);
    }
    Ok(Json(serde_json::json!({ "more": more })))
}

#[derive(Deserialize)]
struct Start {
    domain: String,
    host: String,
    /// False: no gate, so no key for passes either.
    gate: bool,
}

/// Starts the setup. How far it is comes with `GET /api/away`.
async fn start(
    k: Keeper,
    State(s): State<AppState>,
    Json(b): Json<Start>,
) -> ApiResult<StatusCode> {
    let (cf, d, pass_key) = chosen(&s, &b.domain)?;
    if !host_names(&d.name).any(|h| h == b.host) {
        return Err(ApiError::bad_request("pick the address the setup offers"));
    }
    if b.gate && pass_key.is_none() {
        return Err(ApiError::bad_request("the gate needs the key for passes"));
    }
    if tunnel(&s.inner.config.data_dir).is_some() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "Cloudflare is already set up here. Turn it off first.",
        ));
    }
    {
        let mut job = lock(&s.inner.away.job);
        if job.as_ref().is_some_and(|j| !j.done && j.problem.is_none()) {
            return Err(ApiError::new(StatusCode::CONFLICT, "It’s being set up."));
        }
        *job = Some(Job {
            step: Step::Tunnel,
            gate: b.gate,
            done: false,
            problem: None,
        });
    }
    let who = k.name().to_owned();
    tokio::spawn(async move {
        let end = build(&s, &cf, d, b.host, pass_key.filter(|_| b.gate)).await;
        let mut job = lock(&s.inner.away.job);
        let Some(j) = job.as_mut() else { return };
        match end {
            Ok(url) => {
                j.done = true;
                drop(job);
                if let Ok(l) = s.links() {
                    let _ = l.record(&who, &format!("set up {url} with Cloudflare"));
                }
            }
            Err(e) => j.problem = Some(e),
        }
    });
    Ok(StatusCode::ACCEPTED)
}

async fn build(
    s: &AppState,
    cf: &Cloudflare,
    domain: Domain,
    host: String,
    pass_key: Option<Secret>,
) -> Result<String, String> {
    let port = listen(s, REMOTE_PORT).await?;
    let links = s.links().map_err(|e| e.to_string())?;
    let tell = |step| {
        if let Some(j) = lock(&s.inner.away.job).as_mut() {
            j.step = step;
        }
    };
    let dir: PathBuf = s.inner.config.data_dir.clone();
    let w = set_up(
        Plan {
            cf,
            links: &links,
            dir: &dir,
            domain,
            host,
            port,
            service: service(&s.inner.config, port),
            pass_key,
        },
        &tell,
    )
    .await?;
    tell(Step::Connect);
    nudge(s);
    if !wait_up(cf, &w, Duration::from_secs(120)).await {
        // It keeps trying by itself, so nothing is taken back.
        return Err(lock(&s.inner.away.health).problem.clone().unwrap_or_else(|| {
            "The tunnel hasn’t connected yet. It keeps trying by itself. Test it again in a minute."
                .into()
        }));
    }
    Ok(w.url)
}

/// Where a program on this computer finds the remote listener.
pub fn service(c: &crate::config::Config, port: u16) -> String {
    let ip = c
        .remote_bind
        .map(|r| r.ip())
        .filter(|ip| !ip.is_unspecified())
        .unwrap_or([127, 0, 0, 1].into());
    format!("http://{}", SocketAddr::new(ip, port))
}
