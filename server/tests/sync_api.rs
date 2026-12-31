//! Sync, linking, backups and mirroring over the HTTP API (in-process).

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use fluidmusic_core::db::Library;
use fluidmusic_server::auth::{Role, Tokens};
use fluidmusic_server::config::Config;
use fluidmusic_server::sync::SyncStore;
use fluidmusic_server::{AppState, app};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

const SPACE: &str = "0123456789abcdef0123456789abcdef";
const D1: &str = "11111111111111111111111111111111";
const D2: &str = "22222222222222222222222222222222";
const NS: &str = "abcdefabcdefabcdefabcdefabcdef00";

struct F {
    _dir: tempfile::TempDir,
    state: AppState,
    admin: String,
    user: String,
}

fn fixture() -> F {
    let dir = tempfile::tempdir().unwrap();
    let tokens = Tokens::open_in_memory().unwrap();
    let (_, admin) = tokens.create("admin", Role::Admin).unwrap();
    let (_, user) = tokens.create("phone", Role::Listener).unwrap();
    let sync = SyncStore::open_in_memory(&dir.path().join("backups")).unwrap();
    let state = AppState::new(
        Config::default(),
        Library::open_in_memory().unwrap(),
        tokens,
        sync,
        None,
    );
    F {
        _dir: dir,
        state,
        admin,
        user,
    }
}

async fn call(
    f: &F,
    method: &str,
    uri: &str,
    tok: &str,
    headers: &[(&str, String)],
    body: Body,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let mut r = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {tok}"));
    for (k, v) in headers {
        r = r.header(*k, v);
    }
    let resp = app(f.state.clone())
        .oneshot(r.body(body).unwrap())
        .await
        .unwrap();
    let (s, h) = (resp.status(), resp.headers().clone());
    (
        s,
        h,
        resp.into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
}

async fn jcall(
    f: &F,
    method: &str,
    uri: &str,
    tok: &str,
    dev: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut h = vec![];
    if let Some(d) = dev {
        h.push(("x-device", d.to_string()));
    }
    let b = match body {
        Some(v) => {
            h.push(("content-type", "application/json".to_string()));
            Body::from(v.to_string())
        }
        None => Body::empty(),
    };
    let (s, _, bytes) = call(f, method, uri, tok, &h, b).await;
    (s, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

fn device(id: &str, name: &str) -> Value {
    json!({ "id": id, "name": name, "public_key": format!("pk-{name}"), "wrapped_key": format!("wk-{name}") })
}

#[tokio::test]
async fn sync_round_trip_with_conflicts() {
    let f = fixture();
    let t = f.user.clone();
    let (s, v) = jcall(&f, "POST", "/api/sync", &t, None, Some(json!({ "id": SPACE, "data": B64.encode(b"sealed v1"), "device": device(D1, "Laptop") }))).await;
    assert_eq!(s, StatusCode::CREATED, "{v}");

    // Unlinked devices can't read.
    assert_eq!(
        jcall(&f, "GET", &format!("/api/sync/{SPACE}"), &t, Some(D2), None)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        jcall(&f, "GET", &format!("/api/sync/{SPACE}"), &t, None, None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );

    let (s, h, body) = call(
        &f,
        "GET",
        &format!("/api/sync/{SPACE}"),
        &t,
        &[("x-device", D1.into())],
        Body::empty(),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        (
            h["x-version"].to_str().unwrap(),
            h["x-epoch"].to_str().unwrap()
        ),
        ("1", "1")
    );
    assert_eq!(body, b"sealed v1");

    let hdrs = [
        ("x-device", D1.to_string()),
        ("x-version", "1".to_string()),
        ("x-epoch", "1".to_string()),
    ];
    let (s, _, b) = call(
        &f,
        "PUT",
        &format!("/api/sync/{SPACE}"),
        &t,
        &hdrs,
        Body::from("sealed v2"),
    )
    .await;
    assert_eq!(s, StatusCode::OK, "{}", String::from_utf8_lossy(&b));
    // Same expected version again: conflict with the current version.
    let (s, _, b) = call(
        &f,
        "PUT",
        &format!("/api/sync/{SPACE}"),
        &t,
        &hdrs,
        Body::from("stale"),
    )
    .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let v: Value = serde_json::from_slice(&b).unwrap();
    assert_eq!(v["version"], 2);
}

#[tokio::test]
async fn recovery_words_find_their_data() {
    let f = fixture();
    let find =
        async |id: &str| jcall(&f, "GET", "/api/sync/recover", &f.user, Some(id), None).await;
    let (sync, first) = ("a".repeat(32), "b".repeat(32));
    let body = json!({"id": sync, "data": "AAAA", "device": device(&first, "Laptop")});
    let r = jcall(&f, "POST", "/api/sync", &f.user, None, Some(body)).await;
    assert_eq!(r.0, StatusCode::CREATED);
    let words = format!("0ec0e4ed{}", "c".repeat(24));
    assert_eq!(find(&words).await.0, StatusCode::NOT_FOUND);
    let body = json!({"epoch": 1, "device": device(&words, "Recovery words")});
    let uri = format!("/api/sync/{sync}/devices");
    let r = jcall(&f, "POST", &uri, &f.user, Some(&first), Some(body)).await;
    assert_eq!(r.0, StatusCode::CREATED);
    assert_eq!(
        find(&words).await,
        (StatusCode::OK, json!({ "sync": sync }))
    );
    // A device's id finds nothing: only recovery words do.
    assert_eq!(find(&first).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn link_a_device_then_revoke_it() {
    let f = fixture();
    let t = f.user.clone();
    jcall(
        &f,
        "POST",
        "/api/sync",
        &t,
        None,
        Some(json!({ "id": SPACE, "data": B64.encode(b"v1"), "device": device(D1, "Laptop") })),
    )
    .await;

    // New device starts a pairing; the existing one reads and answers it.
    let (s, v) = jcall(
        &f,
        "POST",
        "/api/pair",
        &t,
        None,
        Some(json!({ "public_key": "pk-Phone", "name": "Phone" })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let code = v["code"].as_str().unwrap().to_string();
    assert_eq!(
        jcall(
            &f,
            "GET",
            &format!("/api/pair/{code}/answer"),
            &t,
            None,
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (_, p) = jcall(&f, "GET", &format!("/api/pair/{code}"), &t, None, None).await;
    assert_eq!(p["name"], "Phone");
    let (s, _) = jcall(
        &f,
        "POST",
        &format!("/api/sync/{SPACE}/devices"),
        &t,
        Some(D1),
        Some(json!({ "epoch": 1, "device": device(D2, "Phone") })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    jcall(
        &f,
        "POST",
        &format!("/api/pair/{code}/answer"),
        &t,
        None,
        Some(json!({ "answer": "sealed hello" })),
    )
    .await;
    let (_, a) = jcall(
        &f,
        "GET",
        &format!("/api/pair/{code}/answer"),
        &t,
        None,
        None,
    )
    .await;
    assert_eq!(a["answer"], "sealed hello");

    let (_, k) = jcall(
        &f,
        "GET",
        &format!("/api/sync/{SPACE}/key"),
        &t,
        Some(D2),
        None,
    )
    .await;
    assert_eq!(k["wrapped_key"], "wk-Phone");
    let (_, devs) = jcall(
        &f,
        "GET",
        &format!("/api/sync/{SPACE}/devices"),
        &t,
        Some(D2),
        None,
    )
    .await;
    assert_eq!(devs.as_array().unwrap().len(), 2);
    let (_, pks) = jcall(
        &f,
        "GET",
        &format!("/api/sync/{SPACE}/public-keys"),
        &t,
        Some(D1),
        None,
    )
    .await;
    assert_eq!(pks.as_array().unwrap().len(), 2);

    // Revoke the phone: new key for the laptop only, new epoch.
    let (s, r) = jcall(&f, "POST", &format!("/api/sync/{SPACE}/rotate"), &t, Some(D1), Some(json!({
        "version": 1, "revoke": [D2], "keys": { D1: "wk-Laptop-2" }, "data": B64.encode(b"v2 under new key")
    }))).await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["epoch"], 2);
    assert_eq!(
        jcall(&f, "GET", &format!("/api/sync/{SPACE}"), &t, Some(D2), None)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let (_, k) = jcall(
        &f,
        "GET",
        &format!("/api/sync/{SPACE}/key"),
        &t,
        Some(D1),
        None,
    )
    .await;
    assert_eq!(
        (k["wrapped_key"].as_str(), k["epoch"].as_i64()),
        (Some("wk-Laptop-2"), Some(2))
    );

    assert_eq!(
        jcall(
            &f,
            "DELETE",
            &format!("/api/sync/{SPACE}"),
            &t,
            Some(D1),
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        jcall(&f, "GET", &format!("/api/sync/{SPACE}"), &t, Some(D1), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn backups_upload_list_download_delete() {
    let f = fixture();
    let t = f.user.clone();
    let data = vec![7u8; 300_000];
    let (s, _, _) = call(
        &f,
        "PUT",
        &format!("/api/backups/{NS}/2026-12-06.fmbackup"),
        &t,
        &[],
        Body::from(data.clone()),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let (_, list) = jcall(&f, "GET", &format!("/api/backups/{NS}"), &t, None, None).await;
    assert_eq!(list[0]["name"], "2026-12-06.fmbackup");
    assert_eq!(list[0]["size"], 300_000);
    let (s, _, got) = call(
        &f,
        "GET",
        &format!("/api/backups/{NS}/2026-12-06.fmbackup"),
        &t,
        &[],
        Body::empty(),
    )
    .await;
    assert_eq!((s, got.len()), (StatusCode::OK, data.len()));
    // Path tricks are refused.
    let (s, _, _) = call(
        &f,
        "PUT",
        &format!("/api/backups/{NS}/..%2Fescape"),
        &t,
        &[],
        Body::from("x"),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, _, _) = call(&f, "GET", "/api/backups/not-an-id", &t, &[], Body::empty()).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert_eq!(
        jcall(
            &f,
            "DELETE",
            &format!("/api/backups/{NS}/2026-12-06.fmbackup"),
            &t,
            None,
            None
        )
        .await
        .0,
        StatusCode::NO_CONTENT
    );
    let (_, list) = jcall(&f, "GET", &format!("/api/backups/{NS}"), &t, None, None).await;
    assert_eq!(list.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn mirroring_needs_an_admin_token() {
    let f = fixture();
    let export = json!({ "version": 3, "epoch": 1, "updated_at": 1, "data": B64.encode(b"mirrored"), "devices": [{
        "id": D1, "name": "Laptop", "public_key": "pk", "wrapped_key": "wk", "epoch": 1, "added_at": 1, "last_seen": null
    }]});
    assert_eq!(
        jcall(
            &f,
            "PUT",
            &format!("/api/mirror/sync/{SPACE}"),
            &f.user,
            None,
            Some(export.clone())
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let (s, v) = jcall(
        &f,
        "PUT",
        &format!("/api/mirror/sync/{SPACE}"),
        &f.admin,
        None,
        Some(export),
    )
    .await;
    assert_eq!((s, v["taken"].as_bool()), (StatusCode::OK, Some(true)));
    let (_, h, body) = call(
        &f,
        "GET",
        &format!("/api/sync/{SPACE}"),
        &f.user,
        &[("x-device", D1.into())],
        Body::empty(),
    )
    .await;
    assert_eq!(
        (h["x-version"].to_str().unwrap(), body.as_slice()),
        ("3", &b"mirrored"[..])
    );
}

/// Two real servers on loopback: A mirrors a sync space and a backup to B.
#[tokio::test]
async fn mirrors_to_another_server() {
    use fluidmusic_server::mirror::{MirrorConfig, push};
    let a = fixture();
    let b = fixture();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let b_state = b.state.clone();
    tokio::spawn(async move { axum::serve(listener, app(b_state)).await.unwrap() });

    jcall(
        &a,
        "POST",
        "/api/sync",
        &a.user,
        None,
        Some(json!({ "id": SPACE, "data": B64.encode(b"v1"), "device": device(D1, "Laptop") })),
    )
    .await;
    call(
        &a,
        "PUT",
        &format!("/api/backups/{NS}/one.fmbackup"),
        &a.user,
        &[],
        Body::from(vec![1u8; 5000]),
    )
    .await;

    let m = MirrorConfig {
        url: format!("http://{addr}"),
        token: b.admin.clone(),
    };
    let r = push(&a.state, &m, 0).await;
    assert!(r.errors.is_empty(), "{:?}", r.errors);
    assert_eq!((r.spaces, r.backups), (1, 1));

    let (_, h, body) = call(
        &b,
        "GET",
        &format!("/api/sync/{SPACE}"),
        &b.user,
        &[("x-device", D1.into())],
        Body::empty(),
    )
    .await;
    assert_eq!(
        (h["x-version"].to_str().unwrap(), body.as_slice()),
        ("1", &b"v1"[..])
    );
    let (_, list) = jcall(
        &b,
        "GET",
        &format!("/api/backups/{NS}"),
        &b.user,
        None,
        None,
    )
    .await;
    assert_eq!(list[0]["size"], 5000);

    // A wrong token is reported, not ignored.
    let bad = MirrorConfig {
        url: format!("http://{addr}"),
        token: a.admin.clone(),
    };
    assert!(!push(&a.state, &bad, 0).await.errors.is_empty());
}

#[test]
fn backs_up_server_databases() {
    let data = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    {
        let t = Tokens::open(&data.path().join("server.sqlite")).unwrap();
        t.create("admin", Role::Admin).unwrap();
        Library::open(&data.path().join("library.sqlite")).unwrap();
    }
    let files = fluidmusic_server::backup_databases(data.path(), out.path()).unwrap();
    assert_eq!(files.len(), 2);
    let copy = Tokens::open(
        files
            .iter()
            .find(|f| f.to_string_lossy().contains("server-"))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(copy.count().unwrap(), 1);
}
