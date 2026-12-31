//! Linking and the encrypted channel, over real sockets: devices, a remote
//! listener, two servers, and the command line.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::http::{Method, StatusCode};
use fluidmusic_core::db::Library;
use fluidmusic_link::Error;
use fluidmusic_link::approve::{LinkCode, Permission};
use fluidmusic_link::channel::Expect;
use fluidmusic_link::client::{Asking, Client, Linked, body};
use fluidmusic_link::keys::{DeviceKeys, Identity, SoftwareSigner};
use fluidmusic_link::routes::{Kind, Route};
use fluidmusic_server::auth::{Role, Tokens};
use fluidmusic_server::config::Config;
use fluidmusic_server::links::By;
use fluidmusic_server::sync::SyncStore;
use fluidmusic_server::trust::Listener;
use fluidmusic_server::{AppState, app_for, mirror};
use serde_json::{Value, json};

const NONE: Option<&()> = None;
const NS: &str = "abcdefabcdefabcdefabcdefabcdef00";

struct Server {
    dir: tempfile::TempDir,
    state: AppState,
    admin: String,
    home: SocketAddr,
    away: SocketAddr,
}

async fn server(name: &str) -> Server {
    let dir = tempfile::tempdir().unwrap();
    let tokens = Tokens::open_in_memory().unwrap();
    let (_, admin) = tokens.create("admin", Role::Admin).unwrap();
    let (a, b) = (
        tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(),
        tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap(),
    );
    let (home, away) = (a.local_addr().unwrap(), b.local_addr().unwrap());
    std::fs::write(dir.path().join("index.html"), "FluidMusic").unwrap();
    let config = Config {
        name: name.into(),
        bind: home,
        data_dir: dir.path().into(),
        web_dir: Some(dir.path().into()),
        ..Default::default()
    };
    let sync = SyncStore::open_in_memory(&dir.path().join("backups")).unwrap();
    let state = AppState::new(
        config,
        Library::open_in_memory().unwrap(),
        tokens,
        sync,
        None,
    );
    for (l, kind) in [(a, Listener::Lan), (b, Listener::Remote)] {
        let app = app_for(state.clone(), kind).into_make_service_with_connect_info::<SocketAddr>();
        tokio::spawn(async move { axum::serve(l, app).await });
    }
    Server {
        dir,
        state,
        admin,
        home,
        away,
    }
}

fn at(kind: Kind, a: SocketAddr) -> Vec<Route> {
    vec![Route {
        kind,
        url: format!("http://{a}"),
    }]
}

fn keys() -> Arc<DeviceKeys> {
    Arc::new(DeviceKeys {
        identity: Identity::generate().unwrap(),
        request: Arc::new(SoftwareSigner::generate().unwrap()),
        presence: Some(Arc::new(SoftwareSigner::generate().unwrap())),
        pass: Default::default(),
    })
}

impl Server {
    fn code(&self) -> LinkCode {
        self.state.links().unwrap().new_code().unwrap()
    }

    /// Links a device at home, approved on the server's own screen.
    async fn linked(&self, kind: &str, p: Permission) -> (Arc<DeviceKeys>, Linked) {
        let k = keys();
        let c = Client::open(&at(Kind::Home, self.home), false, Expect::Unknown, None)
            .await
            .unwrap();
        let a = Asking::start(c, k.clone(), &self.code(), "Phone", kind, p)
            .await
            .unwrap();
        let links = self.state.links().unwrap();
        let w = links.waiting().unwrap().pop().unwrap();
        assert_eq!(w.digits, a.digits, "both screens show the same number");
        assert!(!links.active(&k.public().id()), "not before it's approved");
        links.approve(&w.id, p, By::Server).unwrap();
        (k, a.wait().await.unwrap())
    }

    async fn open(&self, a: SocketAddr, k: &Arc<DeviceKeys>) -> Result<Client, Error> {
        let pin = Expect::Pinned(self.state.links().unwrap().server().fingerprint());
        Client::open(&at(Kind::Home, a), false, pin, Some(k.clone())).await
    }

    async fn plain(
        &self,
        a: SocketAddr,
        m: Method,
        path: &str,
        token: bool,
    ) -> (StatusCode, String) {
        let mut r = reqwest::Client::new().request(m, format!("http://{a}{path}"));
        if token {
            r = r.bearer_auth(&self.admin);
        }
        // Headers a stranger could make up.
        let r = r
            .header("X-Forwarded-For", "127.0.0.1")
            .header("CF-Connecting-IP", "127.0.0.1")
            .send()
            .await
            .unwrap();
        (r.status(), r.text().await.unwrap())
    }
}

fn refused(r: Result<Value, Error>, words: &str) {
    match r {
        Err(Error::Answer(e)) => assert!(e.contains(words), "{e}"),
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[tokio::test]
async fn a_linked_phone_works_at_home_and_away() {
    let s = server("Studio").await;
    let (k, l) = s.linked("phone", Permission::Full).await;
    assert_eq!(
        (l.name.as_str(), l.permission),
        ("Studio", Permission::Full)
    );
    assert_eq!(l.routes[0].url, format!("http://{}", s.home));
    for (addr, route) in [(s.home, "home"), (s.away, "public")] {
        let c = s.open(addr, &k).await.unwrap();
        let me: Value = c.get("/api/link/me").await.unwrap();
        assert_eq!(me["server"], "Studio");
        let _: Value = c.get("/api/tracks?limit=1").await.unwrap();
        let list: Value = c.get("/api/link/devices").await.unwrap();
        assert_eq!(list[0]["route"], route);
        assert_eq!(list[0]["key"], "Software key");
        // The web page and an inner channel aren't in here.
        refused(c.get("/").await, "allow");
        refused(c.get("/api/link/channel").await, "allow");
    }
}

#[tokio::test]
async fn risky_things_need_the_person() {
    let s = server("Studio").await;
    let (k, _) = s.linked("phone", Permission::Full).await;
    let c = s.open(s.away, &k).await.unwrap();
    let new = json!({"name": "x", "role": "listener"});
    let path = "/api/tokens";
    refused(
        c.json(Method::POST, path, Some(&new), false).await,
        "confirm it's you",
    );
    let _: Value = c.json(Method::POST, path, Some(&new), true).await.unwrap();
    let e: Value = c.get("/api/link/events").await.unwrap();
    assert_eq!(e[0]["what"], "gave someone access");
    assert_eq!(e[0]["away"], true);
    // A device without a presence key can't confirm at all.
    let plain = Arc::new(DeviceKeys {
        presence: None,
        ..(*k).clone()
    });
    assert!(
        s.open(s.away, &plain).await.is_err(),
        "that's another device"
    );
}

/// The others are told once about risky things done away from home.
#[tokio::test]
async fn other_devices_hear_what_was_done_away() {
    let s = server("Studio").await;
    let (a, _) = s.linked("phone", Permission::Full).await;
    let (b, _) = s.linked("computer", Permission::Full).await;
    let (away, home) = (
        s.open(s.away, &a).await.unwrap(),
        s.open(s.home, &b).await.unwrap(),
    );
    let news = async |c: &Client| -> Vec<Value> {
        c.json(Method::POST, "/api/link/news", None::<&()>, false)
            .await
            .unwrap()
    };
    assert!(news(&away).await.is_empty() && news(&home).await.is_empty());
    let post = async |c: &Client, path: &str, body: Value| {
        let _: Value = c.json(Method::POST, path, Some(&body), true).await.unwrap();
    };
    let new = json!({"name": "x", "role": "listener"});
    post(&home, "/api/tokens", new.clone()).await;
    assert!(news(&away).await.is_empty(), "not what's done at home");
    post(&away, "/api/tokens", new).await;
    post(&away, "/api/link/code", json!({})).await;
    assert!(news(&away).await.is_empty(), "not its own");
    let n = news(&home).await;
    let what: Vec<_> = n.iter().map(|e| e["what"].as_str().unwrap()).collect();
    assert_eq!(
        what,
        ["gave someone access", "made a code to link a device"]
    );
    assert!(news(&home).await.is_empty(), "only once");
}

#[tokio::test]
async fn strangers_away_from_home_get_nothing() {
    let s = server("Studio").await;
    for (path, status) in [
        ("/api/health", 401),
        ("/api/tracks", 401),
        ("/api/link/devices", 403),
        ("/api/link/ask/x", 404),
        ("/", 404),
        ("/index.html", 404),
        ("/metrics", 404),
    ] {
        let (st, body) = s.plain(s.away, Method::GET, path, false).await;
        assert_eq!(st.as_u16(), status, "{path}");
        for word in ["Fluid", "Studio", env!("CARGO_PKG_VERSION")] {
            assert!(!body.contains(word), "{path}: {body}");
        }
    }
    // A new device can't even ask from there, with or without the server's key.
    for e in [
        Expect::Unknown,
        Expect::Pinned(s.state.links().unwrap().server().fingerprint()),
    ] {
        let r = Client::open(&at(Kind::Public, s.away), false, e, None).await;
        assert!(r.is_err());
    }
    // Neither can a device that was never approved, at home or away.
    for a in [s.home, s.away] {
        assert!(matches!(s.open(a, &keys()).await, Err(Error::Refused)));
    }
}

#[tokio::test]
async fn existing_links_keep_working_but_dont_manage_devices_from_away() {
    let s = server("Studio").await;
    for a in [s.home, s.away] {
        for path in ["/api/health", "/api/me", "/api/tracks"] {
            assert_eq!(s.plain(a, Method::GET, path, true).await.0, 200, "{path}");
        }
    }
    let code = |a| s.plain(a, Method::POST, "/api/link/code", true);
    let (st, body) = code(s.home).await;
    assert_eq!(st, 200);
    assert!(body.contains("fluidmusic://link?v=1"));
    assert_eq!(code(s.away).await.0, 403, "made-up headers don't help");
    // Asking outside the encrypted channel isn't possible.
    let ask = s.plain(s.home, Method::POST, "/api/link/ask", true).await;
    assert_ne!(ask.0, 200);
}

#[tokio::test]
async fn a_linked_phone_passes_on_and_approves_a_new_one_from_away() {
    let s = server("Studio").await;
    let (k, _) = s.linked("phone", Permission::Full).await;
    let c = s.open(s.away, &k).await.unwrap();
    let made: Value = c
        .json(Method::POST, "/api/link/code", NONE, true)
        .await
        .unwrap();
    let code = LinkCode::parse(made["code"].as_str().unwrap()).unwrap();
    // The new device's request goes through the phone's own connection.
    let new = keys();
    let a = Asking::start(
        c.clone(),
        new.clone(),
        &code,
        "Tablet",
        "tablet",
        Permission::Listen,
    )
    .await
    .unwrap();
    let w: Value = c.get("/api/link/requests").await.unwrap();
    assert_eq!(w[0]["digits"], a.digits);
    let path = format!(
        "/api/link/requests/{}/approve",
        w[0]["id"].as_str().unwrap()
    );
    let yes = json!({"permission": "listen"});
    refused(
        c.json(Method::POST, &path, Some(&yes), false).await,
        "confirm it's you",
    );
    let _: Value = c.json(Method::POST, &path, Some(&yes), true).await.unwrap();
    assert_eq!(a.wait().await.unwrap().permission, Permission::Listen);
    let t = s.open(s.away, &new).await.unwrap();
    let _: Value = t.get("/api/tracks").await.unwrap();
    for path in ["/api/link/devices", "/api/backups/x", "/api/mirror/changes"] {
        refused(t.get(path).await, "Listen only");
    }
    // A used code is no use.
    let c = Client::open(&at(Kind::Home, s.home), false, Expect::Unknown, None)
        .await
        .unwrap();
    let again = Asking::start(c, keys(), &code, "X", "phone", Permission::Full).await;
    assert!(matches!(again, Err(Error::BadCode)));
}

#[tokio::test]
async fn removing_a_device_cuts_it_off_at_once() {
    let s = server("Studio").await;
    let (k, _) = s.linked("phone", Permission::Full).await;
    let c = s.open(s.away, &k).await.unwrap();
    let _: Value = c.get("/api/me").await.unwrap();
    s.state
        .links()
        .unwrap()
        .remove(&k.public().id(), "this server")
        .unwrap();
    assert!(c.get::<Value>("/api/me").await.is_err());
    assert!(matches!(s.open(s.away, &k).await, Err(Error::Refused)));
}

#[tokio::test]
async fn turned_down_means_not_linked() {
    let s = server("Studio").await;
    let c = Client::open(&at(Kind::Home, s.home), false, Expect::Unknown, None)
        .await
        .unwrap();
    let k = keys();
    let a = Asking::start(c, k.clone(), &s.code(), "X", "phone", Permission::Full)
        .await
        .unwrap();
    let links = s.state.links().unwrap();
    links.deny(&links.waiting().unwrap()[0].id).unwrap();
    assert!(matches!(a.wait().await, Err(Error::Denied)));
    assert!(s.open(s.home, &k).await.is_err());
}

/// Links `b` to `a` as a backup server.
async fn link_servers(a: &Server, b: &Server) {
    use fluidmusic_server::links::Links;
    let (k, secret) = Links::new_peer_keys().unwrap();
    let c = Client::open(&at(Kind::Home, a.home), false, Expect::Unknown, None)
        .await
        .unwrap();
    let ask = Asking::start(c, k, &a.code(), "Backup", "server", Permission::Backups)
        .await
        .unwrap();
    let links = a.state.links().unwrap();
    let w = links.waiting().unwrap().pop().unwrap();
    links
        .approve(&w.id, Permission::Backups, By::Server)
        .unwrap();
    let l = ask.wait().await.unwrap();
    b.state.links().unwrap().add_peer(&l, secret).unwrap();
}

#[tokio::test]
async fn a_backup_server_copies_and_can_do_nothing_else() {
    let (a, b) = (server("Main").await, server("Backup").await);
    link_servers(&a, &b).await;
    let big = vec![7u8; 3 * 1024 * 1024];
    let up = reqwest::Client::new()
        .put(format!("http://{}/api/backups/{NS}/one.fmb", a.home))
        .bearer_auth(&a.admin)
        .body(big.clone())
        .send()
        .await
        .unwrap();
    assert_eq!(up.status(), 201);

    let links = b.state.links().unwrap();
    let peer = || links.peers().unwrap().remove(0);
    let r = mirror::pull(&b.state, &peer()).await.unwrap();
    assert_eq!((r.backups, r.errors.len()), (1, 0));
    let copy = b.dir.path().join("backups").join(NS).join("one.fmb");
    assert_eq!(std::fs::read(copy).unwrap(), big);
    assert!(peer().last_ok.is_some() && peer().problem.is_none());
    // Nothing is copied twice.
    let r = mirror::pull(&b.state, &peer()).await.unwrap();
    assert_eq!(r, mirror::Round::default());

    let c = mirror::reach(&links, &peer()).await.unwrap();
    for path in ["/api/tracks", "/api/link/devices", "/api/tokens"] {
        refused(c.get(path).await, "Store backups");
    }
    let r = c
        .json(
            Method::DELETE,
            &format!("/api/backups/{NS}/one.fmb"),
            NONE,
            false,
        )
        .await;
    refused(r, "Store backups");

    // Removed on the main server: refused, and it says why.
    let id = a.state.links().unwrap().devices().unwrap()[0].id.clone();
    a.state.links().unwrap().remove(&id, "this server").unwrap();
    assert!(mirror::pull(&b.state, &peer()).await.is_err());
    assert!(peer().problem.unwrap().contains("link them again"));
}

#[tokio::test]
async fn another_server_at_the_address_is_never_used() {
    let (a, b, fake) = (
        server("Main").await,
        server("Backup").await,
        server("Main").await,
    );
    link_servers(&a, &b).await;
    let links = b.state.links().unwrap();
    let mut p = links.peers().unwrap().remove(0);
    // The home address now belongs to another machine, as in a café.
    p.routes = at(Kind::Home, fake.home);
    let e = mirror::reach(&links, &p).await.err().unwrap();
    assert!(e.contains("isn't Main"), "{e}");
    p.routes.extend(at(Kind::Public, a.away));
    let c = mirror::reach(&links, &p).await.unwrap();
    assert_eq!(c.route.kind, Kind::Public);
}

/// The real program, twice: `link-code` on one, `link` on the other.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn two_servers_link_from_the_command_line() {
    use std::process::Stdio;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::process::{Child, Command};

    let port = || {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap()
    };
    let (da, db) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let (pa, pb) = (port(), port());
    let cmd = |dir: &tempfile::TempDir, bind: SocketAddr, args: &[&str]| {
        let mut c = Command::new(env!("CARGO_BIN_EXE_fluidmusic-server"));
        c.arg("--data-dir").arg(dir.path());
        c.args(["--bind", &bind.to_string(), "--update", "off"])
            .args(args)
            .env("RUST_LOG", "warn")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        c
    };
    async fn until(c: &mut Child, word: &str) -> String {
        let out = c.stdout.as_mut().unwrap();
        let mut r = BufReader::with_capacity(1, out);
        let mut all = String::new();
        let read = async {
            loop {
                let mut line = String::new();
                if r.read_line(&mut line).await.unwrap() == 0 {
                    panic!("ended before {word:?}: {all}");
                }
                all += &line;
                if line.contains(word) {
                    return line;
                }
            }
        };
        tokio::time::timeout(std::time::Duration::from_secs(20), read)
            .await
            .expect("in time")
    }
    async fn say(c: &mut Child, text: &str) {
        c.stdin
            .as_mut()
            .unwrap()
            .write_all(text.as_bytes())
            .await
            .unwrap();
    }

    let mut main = cmd(&da, pa, &[]).spawn().unwrap();
    for _ in 0..100 {
        if tokio::net::TcpStream::connect(pa).await.is_ok() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    let mut show = cmd(&da, pa, &["link-code"]).spawn().unwrap();
    let code = until(&mut show, "Code").await;
    let code = code.split_whitespace().last().unwrap().to_owned();
    until(&mut show, "Waiting").await;

    let mut join = cmd(&db, pb, &["link", &pa.to_string()]).spawn().unwrap();
    until(&mut join, "fingerprint").await;
    say(&mut join, &format!("{code}\n")).await;
    let digits = |l: String| l.trim().to_owned();
    let is_digits = |l: &str| l.trim().len() == 7;
    let mut mine = String::new();
    while !is_digits(&mine) {
        mine = until(&mut join, "").await;
    }
    let mut theirs = String::new();
    while !is_digits(&theirs) {
        theirs = until(&mut show, "").await;
    }
    assert_eq!(digits(mine), digits(theirs));
    say(&mut show, "y\n").await;
    until(&mut show, "is linked").await;
    until(&mut join, "✓ Linked to").await;

    let out = |dir, bind, args: &[&str]| {
        let mut c = cmd(dir, bind, args);
        async move {
            let o = c.output().await.unwrap();
            String::from_utf8(o.stdout).unwrap() + &String::from_utf8(o.stderr).unwrap()
        }
    };
    let t = out(&db, pb, &["test"]).await;
    assert!(t.contains("✓ This is your server"), "{t}");
    assert!(t.contains("Connected through: Home network"), "{t}");
    let d = out(&da, pa, &["devices"]).await;
    assert!(d.contains("Store backups"), "{d}");
    // A new server key is followed, with nothing to do on the other end.
    let mut k = cmd(&da, pa, &["new-key"]).spawn().unwrap();
    say(&mut k, "y\n").await;
    until(&mut k, "Restart the server").await;
    main.kill().await.unwrap();
    let _main = cmd(&da, pa, &[]).spawn().unwrap();
    for _ in 0..100 {
        if tokio::net::TcpStream::connect(pa).await.is_ok() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    let t = out(&db, pb, &["test"]).await;
    assert!(t.contains("✓ This is your server"), "{t}");
    assert!(t.contains("✓ This device is approved"), "{t}");
    // The code is never an argument.
    let bad = out(&db, pb, &["link", "127.0.0.1", &code]).await;
    assert!(bad.contains("unexpected argument"), "{bad}");
    let r = out(&da, pa, &["revoke", "FluidMusic"]).await;
    assert!(r.contains("is cut off"), "{r}");
    let t = out(&db, pb, &["test"]).await;
    assert!(t.contains("✗ This device is approved"), "{t}");
}

/// The QR code has the server's key, so another server can't take its place.
#[tokio::test(flavor = "multi_thread")]
async fn a_scanned_code_only_links_to_its_own_server() {
    use fluidmusic_link::approve::Invite;
    use fluidmusic_server::gateway;
    let (s, other) = (server("Studio").await, server("Other").await);
    let mut i = Invite {
        // The first address doesn't answer; the scan has them all.
        addresses: vec!["http://127.0.0.1:1".into(), format!("http://{}", s.home)],
        server: s.state.links().unwrap().server().fingerprint(),
        code: s.code(),
    };
    let ask =
        |t: String| async move { gateway::begin(&t, "", "Phone", "phone", Permission::Full).await };
    let p = ask(i.to_text()).await.unwrap();
    let w = s.state.links().unwrap().waiting().unwrap().pop().unwrap();
    assert_eq!(w.digits, p.digits());
    (i.addresses, i.code) = (vec![format!("http://{}", other.home)], other.code());
    assert!(ask(i.to_text()).await.is_err());
    assert!(other.state.links().unwrap().waiting().unwrap().is_empty());
    assert!(ask("fluidmusic://link?v=2&k=1".into()).await.is_err());
}

/// What the desktop and phone apps use: plain requests to this device, the
/// encrypted channel to the server.
#[tokio::test(flavor = "multi_thread")]
async fn an_app_works_through_its_gateway() {
    use fluidmusic_server::gateway;
    let s = server("Studio").await;
    let dir = tempfile::tempdir().unwrap();
    let links = s.state.links().unwrap();
    assert!(gateway::start(dir.path().into()).is_err(), "not linked yet");
    let home = format!("http://{}", s.home);
    assert!(
        gateway::begin(&home, "K7MQ-4XRD", "Mac", "computer", Permission::Full)
            .await
            .is_err()
    );
    let p = gateway::begin(
        &home,
        &s.code().display(),
        "Mac",
        "computer",
        Permission::Full,
    )
    .await
    .unwrap();
    let w = links.waiting().unwrap().pop().unwrap();
    assert_eq!((w.digits.as_str(), w.id.as_str()), (p.digits(), p.id()));
    links.approve(&w.id, Permission::Full, By::Server).unwrap();
    assert_eq!(gateway::finish(dir.path(), p).await.unwrap(), "Studio");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let m = std::fs::metadata(dir.path().join("link.json")).unwrap();
        assert_eq!(m.permissions().mode() & 0o777, 0o600);
    }

    let g = gateway::start(dir.path().into()).unwrap();
    let http = reqwest::Client::new();
    let get = |path: &str| http.get(format!("{}{path}", g.url)).bearer_auth(&g.token);
    let h: Value = get("/api/health")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(h["name"], "Studio");
    // Another program on this device, or the server's own token, gets nothing.
    for t in ["fm_0", s.admin.as_str()] {
        let r = http
            .get(format!("{}/api/health", g.url))
            .bearer_auth(t)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 401);
    }
    // Media addresses carry the token in the query; one CORS header, not two.
    let r = http
        .get(format!("{}/api/tracks?limit=1&token={}", g.url, g.token))
        .header("Origin", "tauri://localhost")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(
        r.headers()
            .get_all("access-control-allow-origin")
            .iter()
            .count(),
        1
    );

    // A large upload and back, then deleting it, which asks for the person.
    let big: Vec<u8> = (0..5_000_000u32).map(|i| i as u8).collect();
    let url = format!("{}/api/backups/{NS}/big.fmb", g.url);
    let r = http
        .put(&url)
        .bearer_auth(&g.token)
        .body(big.clone())
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 201);
    let back = get(&format!("/api/backups/{NS}/big.fmb"))
        .send()
        .await
        .unwrap();
    assert_eq!(back.bytes().await.unwrap(), big);
    let del = || http.delete(&url).bearer_auth(&g.token);
    assert_eq!(del().send().await.unwrap().status(), 428);
    assert!(
        del()
            .header("x-confirmed", "1")
            .send()
            .await
            .unwrap()
            .status()
            .is_success()
    );

    let t: Value = get("/gateway/test")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let last = t.as_array().unwrap().last().unwrap();
    assert_eq!(last["what"], "Connected through: Home network");

    // "Never use a public address" and a changed network both reconnect.
    let r = http
        .put(format!("{}/gateway/never-public", g.url))
        .bearer_auth(&g.token)
        .json(&json!({"on": true}))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 204);
    assert_eq!(get("/api/me").send().await.unwrap().status(), 200);
    let st: Value = get("/gateway/state")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        (&st["never_public"], &st["route"]),
        (&json!(true), &json!("Home network"))
    );

    // Removed on the server: the app is told so.
    links
        .remove(st["device"].as_str().unwrap(), "this server")
        .unwrap();
    let r = get("/api/me").send().await.unwrap();
    assert_eq!(r.status(), 401);
}

#[tokio::test]
async fn a_nearby_device_may_ask_without_a_code_only_while_one_is_being_linked() {
    let s = server("Main").await;
    let ask = async |a| {
        let c = Client::open(&at(Kind::Home, a), false, Expect::Unknown, None).await?;
        Asking::start(c, keys(), None, "Phone", "phone", Permission::Full).await
    };
    assert!(matches!(ask(s.home).await, Err(Error::BadCode)));
    let code = s.code();
    let a = ask(s.home).await.unwrap();
    let links = s.state.links().unwrap();
    let w = links.waiting().unwrap();
    assert_eq!(w.len(), 1, "asking links nothing");
    assert_eq!(w[0].digits, a.digits);
    // From away a stranger can't even ask.
    assert!(ask(s.away).await.is_err());
    // It doesn't use up the code, and one address can't ask forever.
    for _ in 0..5 {
        ask(s.home).await.unwrap();
    }
    assert!(ask(s.home).await.is_err());
    let c = Client::open(&at(Kind::Home, s.home), false, Expect::Unknown, None)
        .await
        .unwrap();
    Asking::start(c, keys(), &code, "Tablet", "tablet", Permission::Full)
        .await
        .unwrap();
}

/// Removing a linked device, wherever that's done, takes it out of the synced
/// devices, and has the others change the key it had.
#[tokio::test]
async fn removing_a_device_changes_the_sync_key() {
    let s = server("Studio").await;
    let (phone, _) = s.linked("phone", Permission::Full).await;
    let (tablet, _) = s.linked("tablet", Permission::Full).await;
    let (p, t) = (
        s.open(s.home, &phone).await.unwrap(),
        s.open(s.home, &tablet).await.unwrap(),
    );
    let (d1, d2) = ("11".repeat(16), "22".repeat(16));
    let dev = |id: &str| json!({"id": id, "name": id, "public_key": "pk", "wrapped_key": "wk"});
    let _: Value = p
        .json(
            Method::POST,
            "/api/sync",
            Some(&json!({"id": NS, "data": "AAAA", "device": dev(&d1)})),
            false,
        )
        .await
        .unwrap();
    let call = async |c: &Client, m: Method, path: &str, d: &str, b: Option<Value>| {
        let mut h = axum::http::HeaderMap::new();
        h.insert("x-device", d.parse().unwrap());
        h.insert("content-type", "application/json".parse().unwrap());
        let b = b.map(|b| b.to_string()).unwrap_or_default();
        let digest = fluidmusic_link::request::digest(b.as_bytes());
        let path = format!("/api/sync/{NS}{path}");
        let r = c.send(m, &path, h, &digest, body(b), false).await.unwrap();
        (r.status(), r.headers().contains_key("x-new-key"))
    };
    let add = json!({"epoch": 1, "device": dev(&d2)});
    call(&p, Method::POST, "/devices", &d1, Some(add)).await;
    let ok = (StatusCode::OK, false);
    assert_eq!(call(&p, Method::GET, "", &d1, None).await, ok);
    assert_eq!(call(&t, Method::GET, "", &d2, None).await, ok);

    // Recovery words, typed on the tablet, outlive it.
    let words = format!("0ec0e4ed{}", "3".repeat(24));
    let add = json!({"epoch": 1, "device": dev(&words)});
    call(&p, Method::POST, "/devices", &d1, Some(add)).await;
    assert_eq!(call(&t, Method::GET, "", &words, None).await, ok);

    let links = s.state.links().unwrap();
    let id = tablet.public().id();
    links.remove(&id, "this server").unwrap();
    let wants = (StatusCode::OK, true);
    assert_eq!(call(&p, Method::GET, "", &d1, None).await, wants);
    assert_eq!(
        call(&p, Method::GET, "", &d1, None).await,
        wants,
        "until it's done"
    );
    // The new key is only for the ones that are left.
    let rotate =
        json!({"version": 1, "keys": {d1.clone(): "wk2", words.clone(): "wk2"}, "data": "BBBB"});
    let r = call(&p, Method::POST, "/rotate", &d1, Some(rotate)).await;
    assert_eq!(r, ok);
    assert_eq!(call(&p, Method::GET, "", &d1, None).await, ok);
    assert_eq!(call(&p, Method::GET, "", &words, None).await, ok);
    // Not even another way in, such as a token, brings the synced device back.
    let r = call(&p, Method::GET, "", &d2, None).await;
    assert_eq!(r.0, StatusCode::FORBIDDEN);
    // After an undo it gets a key again.
    links.undo_remove(&id, "this server").unwrap();
    assert_eq!(call(&p, Method::GET, "", &d1, None).await, wants);
}
