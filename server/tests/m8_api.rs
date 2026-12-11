//! Discovery (against a fake Openverse on loopback) and remote playback.

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use axum::routing::get;
use axum::{Json, Router};
use fluidmusic_core::db::Library;
use fluidmusic_server::auth::{Role, Tokens};
use fluidmusic_server::config::Config;
use fluidmusic_server::sync::SyncStore;
use fluidmusic_server::{AppState, app};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

const P1: &str = "11111111111111111111111111111111";

async fn fake_openverse() -> String {
    let r = Router::new().route(
        "/v1/audio/",
        get(|q: axum::extract::Query<std::collections::HashMap<String, String>>| async move {
            let term = q.get("q").cloned().unwrap_or_default();
            Json(json!({ "results": [
                { "title": format!("{term} Song"), "creator": "Kestrel Bay", "license": "by-sa", "license_version": "4.0",
                  "source": "jamendo", "url": "https://prod-1.storage.jamendo.com/?trackid=1&format=mp32",
                  "foreign_landing_url": "https://www.jamendo.com/track/1", "duration": 242000, "genres": ["jazz"],
                  "thumbnail": "https://api.openverse.org/v1/audio/x/thumb/" },
                // Pointing at an internal address: must be dropped.
                { "title": "Sneaky", "creator": "x", "license": "by", "source": "jamendo",
                  "url": "http://127.0.0.1:8920/admin", "duration": 200000 },
                // Too short to be a song.
                { "title": "Beep", "creator": "x", "license": "cc0", "source": "jamendo",
                  "url": "https://prod-1.storage.jamendo.com/?trackid=2", "duration": 3000 },
                // Cover on a host that isn't allowed: kept without a cover.
                { "title": "No cover", "creator": "y", "license": "by", "source": "ccmixter",
                  "url": "https://ccmixter.org/content/y/z.mp3", "duration": 180000, "thumbnail": "https://192.168.1.5/t.jpg" }
            ]}))
        }),
    );
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(l, r).await.unwrap() });
    format!("http://{addr}/v1/audio/")
}

fn state(endpoint: String) -> (tempfile::TempDir, AppState, String) {
    let dir = tempfile::tempdir().unwrap();
    let tokens = Tokens::open_in_memory().unwrap();
    let (_, tok) = tokens.create("phone", Role::Listener).unwrap();
    let mut config = Config::default();
    config.discovery.endpoint = endpoint;
    config.discovery.archive = "off".into();
    let sync = SyncStore::open_in_memory(dir.path()).unwrap();
    (
        dir,
        AppState::new(
            config,
            Library::open_in_memory().unwrap(),
            tokens,
            sync,
            None,
        ),
        tok,
    )
}

async fn call(
    s: &AppState,
    method: &str,
    uri: &str,
    tok: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut r = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {tok}"));
    let b = match body {
        Some(v) => {
            r = r.header("content-type", "application/json");
            Body::from(v.to_string())
        }
        None => Body::empty(),
    };
    let resp = app(s.clone()).oneshot(r.body(b).unwrap()).await.unwrap();
    let st = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    (st, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn discovery_sends_only_terms_and_drops_unsafe_results() {
    let (_d, s, tok) = state(fake_openverse().await);
    let (st, v) = call(
        &s,
        "GET",
        "/api/discover?genres=Jazz,%3Cb%3EFolk&artists=Juniper%20Vale&limit=10",
        &tok,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let titles: Vec<&str> = v["suggestions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["title"].as_str().unwrap())
        .collect();
    assert!(titles.contains(&"Jazz Song"), "{titles:?}");
    assert!(
        !titles.contains(&"Sneaky") && !titles.contains(&"Beep"),
        "{titles:?}"
    );
    let first = &v["suggestions"][0];
    assert_eq!(first["license"], "CC BY-SA 4.0");
    assert_eq!(first["because"], "Because you play Jazz");
    assert_eq!(first["has_cover"], true);
    let nocover = v["suggestions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["title"] == "No cover")
        .unwrap();
    assert_eq!(nocover["has_cover"], false);
    // Every lookup is reported, with only the term that was sent.
    let what: Vec<&str> = v["lookups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["what"].as_str().unwrap())
        .collect();
    assert_eq!(
        what,
        ["genre: Jazz", "genre: bFolk", "artist: Juniper Vale"]
    );
    // The stream proxy only knows ids it handed out.
    let (st, _) = call(
        &s,
        "GET",
        "/api/discover/stream/0123456789abcdef0123456789abcdef",
        &tok,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = call(&s, "GET", "/api/discover", &tok, None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn discovery_can_be_turned_off() {
    let (_d, s, tok) = {
        let dir = tempfile::tempdir().unwrap();
        let tokens = Tokens::open_in_memory().unwrap();
        let (_, tok) = tokens.create("phone", Role::Listener).unwrap();
        let mut config = Config::default();
        config.discovery.enabled = false;
        let sync = SyncStore::open_in_memory(dir.path()).unwrap();
        (
            dir,
            AppState::new(
                config,
                Library::open_in_memory().unwrap(),
                tokens,
                sync,
                None,
            ),
            tok,
        )
    };
    let (st, _) = call(&s, "GET", "/api/discover?genres=Jazz", &tok, None).await;
    assert_eq!(st, StatusCode::NOT_IMPLEMENTED);
}

#[tokio::test]
async fn play_on_another_device() {
    let (_d, s, tok) = state("http://127.0.0.1:1/".into());
    // The TV registers and reports.
    let (st, _) = call(
        &s,
        "POST",
        "/api/players",
        &tok,
        Some(json!({ "id": P1, "name": "Living room TV", "kind": "tv" })),
    )
    .await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let (_, list) = call(&s, "GET", "/api/players", &tok, None).await;
    assert_eq!(list[0]["name"], "Living room TV");
    // A phone tells it what to play.
    let (st, v) = call(
        &s,
        "POST",
        &format!("/api/players/{P1}/commands"),
        &tok,
        Some(json!({ "action": "load", "track_ids": [3, 4], "index": 1, "position_ms": 15000 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, cmds) = call(
        &s,
        "GET",
        &format!("/api/players/{P1}/commands?after=0&wait=0"),
        &tok,
        None,
    )
    .await;
    assert_eq!(cmds[0]["action"], "load");
    assert_eq!(cmds[0]["track_ids"], json!([3, 4]));
    let seq = cmds[0]["seq"].as_u64().unwrap();
    let (_, none) = call(
        &s,
        "GET",
        &format!("/api/players/{P1}/commands?after={seq}&wait=0"),
        &tok,
        None,
    )
    .await;
    assert_eq!(none.as_array().unwrap().len(), 0);
    // The TV reports what it's doing; the phone sees it.
    let (st, _) = call(&s, "PUT", &format!("/api/players/{P1}/state"), &tok, Some(json!({ "track_id": 4, "title": "Static Bloom", "artist": "Harbor Lights", "position_ms": 15000, "duration_ms": 26000, "playing": true, "volume": 0.6 }))).await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let (_, p) = call(&s, "GET", &format!("/api/players/{P1}"), &tok, None).await;
    assert_eq!(p["state"]["title"], "Static Bloom");
    assert_eq!(p["state"]["playing"], true);
    // Bad commands and unknown players.
    let (st, _) = call(
        &s,
        "POST",
        &format!("/api/players/{P1}/commands"),
        &tok,
        Some(json!({ "action": "explode" })),
    )
    .await;
    assert!(st.is_client_error());
    let (st, _) = call(
        &s,
        "POST",
        "/api/players/22222222222222222222222222222222/commands",
        &tok,
        Some(json!({ "action": "play" })),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    call(&s, "DELETE", &format!("/api/players/{P1}"), &tok, None).await;
    let (_, list) = call(&s, "GET", "/api/players", &tok, None).await;
    assert_eq!(list.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn search_finds_free_songs_and_only_admins_save_them() {
    let (_d, s, tok) = state(fake_openverse().await);
    let (st, v) = call(
        &s,
        "GET",
        "/api/discover/search?q=Low%20%3Cb%3ETide",
        &tok,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let found = v["suggestions"].as_array().unwrap();
    assert!(found.iter().any(|x| x["title"] == "Low bTide Song"), "{v}");
    assert!(!found.iter().any(|x| x["title"] == "Sneaky"), "{v}");
    assert_eq!(v["lookups"][0]["what"], "search: Low bTide");
    let id = found[0]["id"].as_str().unwrap().to_owned();

    // Nothing to search for.
    let (st, _) = call(&s, "GET", "/api/discover/search?q=%3C%3E", &tok, None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Saving adds files to the music folder: admins only.
    let (st, _) = call(&s, "POST", &format!("/api/discover/save/{id}"), &tok, None).await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (_, admin) = s
        .inner
        .tokens
        .lock()
        .unwrap()
        .create("owner", Role::Admin)
        .unwrap();
    let (st, _) = call(
        &s,
        "POST",
        "/api/discover/save/0123456789abcdef0123456789abcdef",
        &admin,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    // A known song with no music folder to save into.
    let (st, v) = call(
        &s,
        "POST",
        &format!("/api/discover/save/{id}"),
        &admin,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT, "{v}");
}
