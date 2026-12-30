//! "Connect away from home" against a stand-in for Cloudflare: its API, and
//! the edge that ends the outer TLS, checks passes and carries the rest
//! through the tunnel.
#![cfg(unix)]

use std::collections::HashSet;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use fluidmusic_core::db::Library;
use fluidmusic_link::Error;
use fluidmusic_link::approve::Permission;
use fluidmusic_link::channel::Expect;
use fluidmusic_link::client::{Asking, Client, TEST_ROOT};
use fluidmusic_link::keys::{DeviceKeys, Identity, SoftwareSigner};
use fluidmusic_link::routes::{Kind, Route};
use fluidmusic_server::auth::{Role, Tokens};
use fluidmusic_server::config::Config;
use fluidmusic_server::links::By;
use fluidmusic_server::sync::SyncStore;
use fluidmusic_server::trust::Listener;
use fluidmusic_server::{AppState, app_for, away};
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use rustls::server::WebPkiClientVerifier;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SETUP: &str = "setup-token-0123456789abcdefghijklmnop";
const SMALL: &str = "small-token-0123456789abcdefghijklmnop";
const TUNNEL: &str = "tunnel-token-0123456789abcdefghijklmn";
const HOST: &str = "music-api.example.com";

/// What the account holds. It starts with settings of other projects.
struct Account {
    ca: rcgen::Issuer<'static, rcgen::KeyPair>,
    /// Where cloudflared's stand-in writes that it ran.
    ran: std::path::PathBuf,
    dns: Vec<Value>,
    hosts: Vec<String>,
    rules: Option<Vec<Value>>,
    tunnels: Vec<Value>,
    ingress: Value,
    /// Certificates that still count, by their bytes.
    passes: HashSet<(String, Vec<u8>)>,
    next: u32,
    /// A call that fails: its method and part of its path.
    broken: Option<(Method, &'static str)>,
    /// The setup token's missing box, as part of the paths it opens.
    missing: Option<&'static str>,
}

type Shared = Arc<Mutex<Account>>;

fn get(a: &Shared) -> MutexGuard<'_, Account> {
    a.lock().unwrap()
}

fn good(v: Value) -> Response {
    Json(json!({ "success": true, "errors": [], "result": v })).into_response()
}

fn bad(status: u16, code: i64, message: &str) -> Response {
    let e = json!({ "success": false, "result": null, "errors": [{ "code": code, "message": message }] });
    (StatusCode::from_u16(status).unwrap(), Json(e)).into_response()
}

async fn api(State(a): State<Shared>, m: Method, uri: Uri, h: HeaderMap, body: Bytes) -> Response {
    let token = h["authorization"].to_str().unwrap().to_owned();
    let (setup, small) = (
        token == format!("Bearer {SETUP}"),
        token == format!("Bearer {SMALL}"),
    );
    if !setup && !small {
        return bad(401, 1000, "Invalid API Token");
    }
    let (p, q) = (uri.path(), uri.query().unwrap_or(""));
    let b: Value = serde_json::from_slice(&body).unwrap_or_default();
    let mut a = get(&a);
    if a.broken
        .as_ref()
        .is_some_and(|(x, y)| *x == m && p.contains(y))
    {
        return bad(400, 9999, "it broke");
    }
    let passes = p.contains("client_certificates");
    if (small && !passes && p != "/zones") || a.missing.is_some_and(|x| setup && p.contains(x)) {
        return bad(403, 10000, "Authentication error");
    }
    a.next += 1;
    let id = format!("id{:030}", a.next);
    let last = p.rsplit('/').next().unwrap().to_owned();
    match (m.as_str(), p) {
        ("GET", "/zones") => good(json!([
            { "id": "zone1", "name": "example.com", "account": { "id": "acc1" } },
        ])),
        ("GET", "/accounts/acc1/cfd_tunnel") => good(json!(a.tunnels)),
        ("POST", "/accounts/acc1/cfd_tunnel") => {
            let t = json!({ "id": id, "name": b["name"] });
            a.tunnels.push(t.clone());
            good(t)
        }
        ("PUT", _) if p.ends_with("/configurations") => {
            a.ingress = b["config"]["ingress"].clone();
            good(json!({}))
        }
        ("GET", _) if p.ends_with("/token") => good(json!(TUNNEL)),
        ("GET", _) if p.contains("/cfd_tunnel/") => {
            let up = a.ran.exists();
            good(json!({ "status": if up { "healthy" } else { "inactive" } }))
        }
        ("DELETE", _) if p.contains("/cfd_tunnel/") => {
            a.tunnels.retain(|t| t["id"] != *last);
            good(json!({}))
        }
        ("GET", "/zones/zone1/dns_records") => {
            let name = q.strip_prefix("name=");
            let of = a.dns.iter().filter(|r| name.is_none_or(|n| r["name"] == n));
            good(of.cloned().collect())
        }
        ("POST", "/zones/zone1/dns_records") => {
            let mut r = b;
            r["id"] = json!(id);
            a.dns.push(r.clone());
            good(r)
        }
        ("DELETE", _) if p.contains("/dns_records/") => {
            a.dns.retain(|t| t["id"] != *last);
            good(json!({}))
        }
        ("GET", _) if p.ends_with("/hostname_associations") => {
            good(json!({ "hostnames": a.hosts }))
        }
        ("PUT", _) if p.ends_with("/hostname_associations") => {
            a.hosts = serde_json::from_value(b["hostnames"].clone()).unwrap();
            good(b)
        }
        ("GET", _) if p.ends_with("/entrypoint") => match &a.rules {
            Some(r) => good(json!({ "id": "set1", "rules": r })),
            None => bad(404, 10003, "could not find entrypoint ruleset"),
        },
        ("POST", "/zones/zone1/rulesets" | "/zones/zone1/rulesets/set1/rules") => {
            let first = p.ends_with("/rulesets");
            assert_eq!(first, a.rules.is_none(), "it would replace the rules");
            let mut r = if first { b["rules"][0].clone() } else { b };
            r["id"] = json!(id);
            a.rules.get_or_insert_default().push(r);
            good(json!({ "id": "set1", "rules": a.rules }))
        }
        ("DELETE", _) if p.contains("/rulesets/set1/rules/") => {
            a.rules.as_mut().unwrap().retain(|t| t["id"] != *last);
            good(json!({}))
        }
        ("GET", "/zones/zone1/client_certificates") => good(json!([])),
        ("POST", "/zones/zone1/client_certificates") => {
            assert!(small, "passes are made with the small key only");
            let csr = b["csr"].as_str().unwrap();
            let csr = rcgen::CertificateSigningRequestParams::from_pem(csr).unwrap();
            let c = csr.signed_by(&a.ca).unwrap();
            a.passes.insert((id.clone(), c.der().to_vec()));
            good(json!({ "id": id, "certificate": c.pem(), "status": "active" }))
        }
        ("DELETE", _) if passes => {
            a.passes.retain(|(i, _)| *i != last);
            good(json!({}))
        }
        _ => bad(403, 10000, "Authentication error"),
    }
}

/// Cloudflare's edge: ends the outer TLS, applies the rule, and carries the
/// rest to where the tunnel leads.
async fn edge(a: Shared, ca: CertificateDer<'static>, key: rcgen::KeyPair) -> SocketAddr {
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let mut roots = rustls::RootCertStore::empty();
    roots.add(ca.clone()).unwrap();
    let ask = WebPkiClientVerifier::builder_with_provider(roots.into(), provider.clone())
        .allow_unauthenticated()
        .build()
        .unwrap();
    let server = rcgen::KeyPair::generate().unwrap();
    let mut p = rcgen::CertificateParams::new(vec!["localhost".to_owned()]).unwrap();
    p.is_ca = rcgen::IsCa::NoCa;
    let ca_params = ca_params();
    let issuer = rcgen::Issuer::new(ca_params, key);
    let cert = p.signed_by(&server, &issuer).unwrap();
    let tls = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_client_cert_verifier(ask)
        .with_single_cert(
            vec![cert.der().clone()],
            PrivateKeyDer::Pkcs8(server.serialize_der().into()),
        )
        .unwrap();
    let tls = tokio_rustls::TlsAcceptor::from(Arc::new(tls));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = l.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let (s, _) = l.accept().await.unwrap();
            let (a, tls) = (a.clone(), tls.clone());
            tokio::spawn(async move {
                let Ok(mut s) = tls.accept(s).await else {
                    return;
                };
                let shown = s.get_ref().1.peer_certificates().map(|c| c[0].to_vec());
                let (blocked, to) = {
                    let a = get(&a);
                    let gate = a.rules.iter().flatten().any(|r| {
                        r["expression"] == fluidmusic_server::cloudflare::gate_expression(HOST)
                            && r["action"] == "block"
                    }) && a.hosts.iter().any(|h| h == HOST);
                    let ok = shown.is_some_and(|c| a.passes.iter().any(|(_, p)| *p == c));
                    let to = a.ingress[0]["service"].as_str().map(str::to_owned);
                    (gate && !ok, to)
                };
                let to = to.and_then(|t| t.strip_prefix("http://").map(str::to_owned));
                let status = match (blocked, &to) {
                    (true, _) => "403 Forbidden",
                    (_, None) => "530 Unknown",
                    (false, Some(to)) => {
                        let mut up = tokio::net::TcpStream::connect(to).await.unwrap();
                        let _ = tokio::io::copy_bidirectional(&mut s, &mut up).await;
                        return;
                    }
                };
                let _ = s.read(&mut [0; 4096]).await;
                let no =
                    format!("HTTP/1.1 {status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
                let _ = s.write_all(no.as_bytes()).await;
                let _ = s.shutdown().await;
            });
        }
    });
    at
}

fn ca_params() -> rcgen::CertificateParams {
    let mut p = rcgen::CertificateParams::new(Vec::<String>::new()).unwrap();
    p.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
    p.distinguished_name
        .push(rcgen::DnType::CommonName, "Stand-in");
    p
}

/// One authority for all tests in this file: the client trusts one.
fn authority() -> (rcgen::KeyPair, CertificateDer<'static>) {
    static CA: std::sync::OnceLock<(String, CertificateDer<'static>)> = std::sync::OnceLock::new();
    let (pem, der) = CA.get_or_init(|| {
        let k = rcgen::KeyPair::generate().unwrap();
        let c = ca_params().self_signed(&k).unwrap();
        (k.serialize_pem(), c.der().clone())
    });
    let _ = TEST_ROOT.set(der.clone());
    (rcgen::KeyPair::from_pem(pem).unwrap(), der.clone())
}

struct World {
    dir: tempfile::TempDir,
    state: AppState,
    account: Shared,
    admin: String,
    home: SocketAddr,
    away: SocketAddr,
    /// The public address, as the stand-in serves it.
    public: String,
}

async fn world() -> World {
    let dir = tempfile::tempdir().unwrap();
    let ran = dir.path().join("ran");
    // It gets its key where other programs can't read it.
    let program = dir.path().join("connector");
    std::fs::write(
        &program,
        format!(
            "#!/bin/sh\necho \"$TUNNEL_TOKEN|$*\" > {}\nexec sleep 60\n",
            ran.display()
        ),
    )
    .unwrap();
    std::fs::set_permissions(
        &program,
        std::os::unix::fs::PermissionsExt::from_mode(0o755),
    )
    .unwrap();
    let (key, ca) = authority();
    let account = Arc::new(Mutex::new(Account {
        ca: rcgen::Issuer::new(ca_params(), authority().0),
        ran,
        dns: vec![json!({ "id": "dns1", "name": "shop.example.com", "content": "192.0.2.1" })],
        hosts: vec!["shop.example.com".into()],
        rules: Some(vec![
            json!({ "id": "rule1", "expression": "(ip.src eq 192.0.2.9)" }),
        ]),
        tunnels: vec![json!({ "id": "t1", "name": "FluidMusic" })],
        ingress: Value::Null,
        passes: HashSet::new(),
        next: 0,
        broken: None,
        missing: None,
    }));
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let cloudflare = format!("http://{}", l.local_addr().unwrap());
    let app = Router::new().fallback(api).with_state(account.clone());
    tokio::spawn(async move { axum::serve(l, app).await });
    let at = edge(account.clone(), ca, key).await;
    let public = format!("https://localhost:{}", at.port());

    let tokens = Tokens::open_in_memory().unwrap();
    let (_, admin) = tokens.create("admin", Role::Admin).unwrap();
    let (a, b) = (
        tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(),
        tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(),
    );
    let (home, remote) = (a.local_addr().unwrap(), b.local_addr().unwrap());
    let data = dir.path().join("data");
    std::fs::create_dir(&data).unwrap();
    let mut config = Config {
        bind: home,
        remote_bind: Some(remote),
        data_dir: data.clone(),
        ..Default::default()
    };
    config.away.cloudflare = cloudflare;
    config.away.cloudflared = Some(program);
    config.away.stand_in = Some(public.clone());
    let state = AppState::new(
        config,
        Library::open_in_memory().unwrap(),
        tokens,
        SyncStore::open_in_memory(&data.join("backups")).unwrap(),
        None,
    );
    for (l, kind) in [(a, Listener::Lan), (b, Listener::Remote)] {
        let app = app_for(state.clone(), kind).into_make_service_with_connect_info::<SocketAddr>();
        tokio::spawn(async move { axum::serve(l, app).await });
    }
    tokio::spawn(away::run(state.clone()));
    World {
        dir,
        state,
        account,
        admin,
        home,
        away: remote,
        public,
    }
}

impl World {
    async fn call(&self, m: Method, path: &str, body: Value) -> (u16, Value) {
        self.call_at(self.home, m, path, body).await
    }

    async fn call_at(&self, at: SocketAddr, m: Method, path: &str, body: Value) -> (u16, Value) {
        let c = reqwest::Client::builder().no_proxy().build().unwrap();
        let r = c
            .request(m, format!("http://{at}/api/{path}"))
            .bearer_auth(&self.admin)
            .json(&body)
            .send()
            .await
            .unwrap();
        let s = r.status().as_u16();
        let text = r.text().await.unwrap();
        for t in [SETUP, SMALL, TUNNEL] {
            assert!(!text.contains(t), "{path} gives a secret away");
        }
        (s, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    async fn give_token(&self) -> Value {
        let b = json!({ "token": SETUP });
        let (s, v) = self.call(Method::POST, "away/cloudflare/token", b).await;
        assert_eq!(s, 200, "{v}");
        v
    }

    async fn give_key(&self, token: &str) -> (u16, Value) {
        let b = json!({ "domain": "example.com", "token": token });
        self.call(Method::POST, "away/cloudflare/key", b).await
    }

    /// Starts the setup and waits for its end.
    async fn set_up(&self, gate: bool) -> Value {
        let b = json!({ "domain": "example.com", "host": HOST, "gate": gate });
        let (s, v) = self.call(Method::POST, "away/cloudflare/start", b).await;
        assert_eq!(s, 202, "{v}");
        for _ in 0..200 {
            let (_, v) = self.call(Method::GET, "away", Value::Null).await;
            if v["job"]["done"] == true || !v["job"]["problem"].is_null() {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("it never ended");
    }

    /// Links a device at home.
    async fn device(&self) -> Arc<DeviceKeys> {
        let k = Arc::new(DeviceKeys {
            identity: Identity::generate().unwrap(),
            request: Arc::new(SoftwareSigner::generate().unwrap()),
            presence: None,
            pass: Default::default(),
        });
        let to = [Route {
            kind: Kind::Home,
            url: format!("http://{}", self.home),
        }];
        let c = Client::open(&to, false, Expect::Unknown, None)
            .await
            .unwrap();
        let links = self.state.links().unwrap();
        let code = links.new_code().unwrap();
        let a = Asking::start(c, k.clone(), &code, "Phone", "phone", Permission::Listen)
            .await
            .unwrap();
        let w = links.waiting().unwrap().pop().unwrap();
        links
            .approve(&w.id, Permission::Listen, By::Server)
            .unwrap();
        a.wait().await.unwrap();
        k
    }

    async fn open(&self, url: &str, k: &Arc<DeviceKeys>) -> Result<Client, Error> {
        let to = [Route {
            kind: Kind::Public,
            url: url.to_owned(),
        }];
        let me = Expect::Pinned(self.state.links().unwrap().server().fingerprint());
        Client::open(&to, false, me, Some(k.clone())).await
    }

    async fn until(&self, what: &str, f: impl Fn(&Account) -> bool) {
        for _ in 0..100 {
            if f(&get(&self.account)) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("{what}");
    }

    /// Other projects' settings, and nothing of ours.
    fn untouched(&self) {
        let a = get(&self.account);
        assert_eq!(a.dns.len(), 1, "{:?}", a.dns);
        assert_eq!(a.dns[0]["id"], "dns1");
        assert_eq!(a.hosts, ["shop.example.com"]);
        assert_eq!(a.rules.as_ref().unwrap().len(), 1);
        assert_eq!(a.tunnels.len(), 1);
    }
}

/// The test shows `localhost` where devices see the real name.
fn as_public(k: &DeviceKeys) {
    let mut p = k.pass.get().expect("a pass");
    assert_eq!(p.host, HOST);
    p.host = "localhost".into();
    k.pass.set(Some(p));
}

#[tokio::test]
async fn the_easy_setup_from_start_to_end() {
    let w = world().await;
    let phone = w.device().await;
    let v = w.give_token().await;
    assert_eq!(v["domains"], json!(["example.com"]));
    assert_eq!(v["more"], false);
    let b = json!({ "domain": "example.com" });
    let (s, v) = w.call(Method::POST, "away/cloudflare/domain", b).await;
    assert_eq!((s, &v["host"]), (200, &json!(HOST)));
    w.untouched();
    let (s, v) = w.give_key(SMALL).await;
    assert_eq!((s, &v["more"]), (200, &json!(false)));
    let v = w.set_up(true).await;
    assert_eq!(v["job"]["problem"], Value::Null, "{v}");
    assert_eq!(v["ways"][0]["url"], format!("https://{HOST}"));
    assert_eq!(v["ways"][0]["gate"], true);

    // It added its own things, next to the others.
    {
        let a = get(&w.account);
        assert_eq!(a.hosts, ["shop.example.com", HOST]);
        assert_eq!(a.rules.as_ref().unwrap()[0]["id"], "rule1");
        assert_eq!(a.tunnels[1]["name"], "FluidMusic 2");
        assert_eq!(a.dns[1]["proxied"], true);
        let ran = std::fs::read_to_string(&a.ran).unwrap();
        let (token, line) = ran.split_once('|').unwrap();
        assert_eq!(token, TUNNEL);
        assert!(!line.contains(TUNNEL), "other programs can read that");
    }
    // The file has no readable secret and is private.
    let file = w.dir.path().join("data/away.json");
    let text = std::fs::read_to_string(&file).unwrap();
    for t in [SETUP, SMALL, TUNNEL] {
        assert!(!text.contains(t));
    }
    let mode =
        std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&file).unwrap().permissions());
    assert_eq!(mode & 0o777, 0o600);

    // The test from outside.
    let b = json!({ "kind": "cloudflare" });
    let (_, rows) = w.call(Method::POST, "away/test", b).await;
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 4);
    assert!(rows.iter().all(|r| r["ok"] == true), "{rows:?}");

    // A linked phone gets its pass at home, and is let in from outside.
    assert!(matches!(w.open(&w.public, &phone).await, Err(Error::Gate)));
    let home = w.open(&format!("http://{}", w.home), &phone).await.unwrap();
    assert!(home.renew_pass().await.unwrap());
    assert!(!home.renew_pass().await.unwrap(), "the one it has is good");
    as_public(&phone);
    let c = w.open(&w.public, &phone).await.unwrap();
    let none: Option<&()> = None;
    let v: Value = c.json(Method::GET, "/api/me", none, false).await.unwrap();
    assert!(v.is_object());

    // A pass alone opens nothing: only the linked key does.
    let thief = Arc::new(DeviceKeys {
        identity: Identity::generate().unwrap(),
        request: Arc::new(SoftwareSigner::generate().unwrap()),
        presence: None,
        pass: phone.pass.clone(),
    });
    assert!(matches!(
        w.open(&w.public, &thief).await,
        Err(Error::Refused)
    ));

    // Removing the phone takes its pass away too.
    let links = w.state.links().unwrap();
    let id = phone.public().id();
    let pass = phone.pass.get().unwrap().id;
    links.remove(&id, "test").unwrap();
    away::nudge(&w.state);
    w.until("the pass still works", |a| {
        !a.passes.iter().any(|p| p.0 == pass)
    })
    .await;
    assert!(matches!(w.open(&w.public, &phone).await, Err(Error::Gate)));

    // Forgetting the setup token, then turning it off.
    let (s, _) = w
        .call(Method::DELETE, "away/cloudflare/token", Value::Null)
        .await;
    assert_eq!(s, 204);
    let (s, v) = w
        .call(Method::DELETE, "away/ways/cloudflare", Value::Null)
        .await;
    assert_eq!((s, &v["left"]["tunnel"]), (200, &json!("FluidMusic 2")));
    assert!(get(&w.account).passes.is_empty());
    assert!(away::ways(&w.dir.path().join("data")).is_empty());
}

#[tokio::test]
async fn a_setup_that_fails_leaves_nothing_behind() {
    for (m, path) in [
        (Method::PUT, "/configurations"),
        (Method::PUT, "/hostname_associations"),
        (Method::POST, "/rules"),
        (Method::POST, "/dns_records"),
    ] {
        let w = world().await;
        w.give_token().await;
        w.give_key(SMALL).await;
        // Taking the address off the list has to work again.
        get(&w.account).broken = Some((m, path));
        let v = w.set_up(true).await;
        let p = v["job"]["problem"].as_str().unwrap();
        assert!(p.contains("it broke"), "{p}");
        assert_eq!(v["ways"], json!([]));
        w.untouched();
    }
}

#[tokio::test]
async fn without_a_gate_the_server_still_turns_strangers_away() {
    let w = world().await;
    w.give_token().await;
    let v = w.set_up(false).await;
    assert_eq!(v["job"]["problem"], Value::Null, "{v}");
    assert_eq!(get(&w.account).hosts, ["shop.example.com"]);
    let b = json!({ "kind": "cloudflare" });
    let (_, rows) = w.call(Method::POST, "away/test", b).await;
    assert_eq!(rows.as_array().unwrap().len(), 3);
    assert!(rows.as_array().unwrap().iter().all(|r| r["ok"] == true));
    // The gate needs no pass; the server does the refusing.
    let phone = w.device().await;
    assert!(w.open(&w.public, &phone).await.is_ok());
    w.state
        .links()
        .unwrap()
        .remove(&phone.public().id(), "test")
        .unwrap();
    assert!(matches!(
        w.open(&w.public, &phone).await,
        Err(Error::Refused)
    ));
}

#[tokio::test]
async fn tokens_are_checked_first() {
    let w = world().await;
    let wrong = json!({ "token": "wrong-token-0123456789abcdefghijkl" });
    let (s, v) = w.call(Method::POST, "away/cloudflare/token", wrong).await;
    assert_eq!(s, 400);
    assert!(v["error"].as_str().unwrap().contains("doesn’t know"), "{v}");
    // Nothing goes on without a token.
    let b = json!({ "domain": "example.com" });
    let (s, _) = w
        .call(Method::POST, "away/cloudflare/domain", b.clone())
        .await;
    assert_eq!(s, 410);
    // A missing box is named before anything is made.
    get(&w.account).missing = Some("rulesets");
    w.give_token().await;
    let (s, v) = w.call(Method::POST, "away/cloudflare/domain", b).await;
    assert_eq!(s, 400);
    assert!(
        v["error"].as_str().unwrap().contains("block strangers"),
        "{v}"
    );
    get(&w.account).missing = None;
    // Keeping the big token for passes is warned about, and not done.
    let (s, v) = w.give_key(SETUP).await;
    assert_eq!((s, &v["more"]), (200, &json!(true)));
    let b = json!({ "domain": "example.com", "host": HOST, "gate": true });
    let (s, _) = w.call(Method::POST, "away/cloudflare/start", b).await;
    assert_eq!(s, 400);
    // Only the addresses the setup offers.
    let b = json!({ "domain": "example.com", "host": "shop.example.com", "gate": false });
    let (s, _) = w.call(Method::POST, "away/cloudflare/start", b).await;
    assert_eq!(s, 400);
    w.untouched();
}

#[tokio::test]
async fn nobody_sets_it_up_from_outside() {
    let w = world().await;
    for (m, path) in [
        (Method::GET, "away"),
        (Method::POST, "away/cloudflare/token"),
        (Method::DELETE, "away/ways/cloudflare"),
        (Method::POST, "link/gate"),
    ] {
        let (s, _) = w
            .call_at(w.away, m, path, json!({ "token": SETUP, "csr": "x" }))
            .await;
        assert!(matches!(s, 401 | 403 | 404), "{path}: {s}");
    }
}

#[tokio::test]
async fn another_way_in_has_to_be_this_server() {
    let w = world().await;
    let add = |url: &str| json!({ "kind": "other", "url": url });
    for (url, words) in [
        ("192.168.1.20", "only works at home"),
        ("http://x.example.com", "https://"),
        ("https://x.example.com/path", "isn’t an address"),
        // The stand-in has no tunnel yet.
        ("https://x.example.com", "Nothing answers"),
    ] {
        let (s, v) = w.call(Method::POST, "away/ways", add(url)).await;
        assert_eq!(s, 400, "{url}");
        assert!(v["error"].as_str().unwrap().contains(words), "{url}: {v}");
    }
    // Another server at the address.
    let other = world().await;
    get(&w.account).ingress = json!([{ "service": format!("http://{}", other.away) }]);
    let (s, v) = w
        .call(Method::POST, "away/ways", add("https://x.example.com"))
        .await;
    assert_eq!(s, 400);
    assert!(v["error"].as_str().unwrap().contains("isn’t this server"));
    // This one.
    get(&w.account).ingress = json!([{ "service": format!("http://{}", w.away) }]);
    let (s, v) = w
        .call(Method::POST, "away/ways", add("x.example.com/"))
        .await;
    assert_eq!(s, 204, "{v}");
    let (_, v) = w.call(Method::POST, "link/code", Value::Null).await;
    assert!(v.to_string().contains("https://x.example.com"), "{v}");
}
