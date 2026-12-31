//! End-to-end API tests against an in-process router (no network).

use std::path::Path;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use fluidmusic_core::db::Library;
use fluidmusic_core::tags::{Track, read_track, write_track};
use fluidmusic_server::auth::{Role, Tokens};
use fluidmusic_server::config::Config;
use fluidmusic_server::{AppState, app, stream};
use http_body_util::BodyExt;
use serde_json::Value;
use tower::ServiceExt;

fn write_wav(path: &Path, seconds: u32) {
    let (rate, ch, bits) = (44_100u32, 2u16, 16u16);
    let block = ch * bits / 8;
    let data = rate * seconds * u32::from(block);
    let mut b = Vec::new();
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + data).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&ch.to_le_bytes());
    b.extend_from_slice(&rate.to_le_bytes());
    b.extend_from_slice(&(rate * u32::from(block)).to_le_bytes());
    b.extend_from_slice(&block.to_le_bytes());
    b.extend_from_slice(&bits.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&data.to_le_bytes());
    // A ramp, so byte ranges are distinguishable.
    b.extend((0..data).map(|i| (i % 251) as u8));
    std::fs::write(path, b).unwrap();
}

struct Fixture {
    _music: tempfile::TempDir,
    _web: tempfile::TempDir,
    _backups: tempfile::TempDir,
    _data: tempfile::TempDir,
    state: AppState,
    admin: String,
    listener: String,
}

fn fixture() -> Fixture {
    let music = tempfile::tempdir().unwrap();
    for (f, title, artist, album, n) in [
        (
            "01.wav",
            "Low Tide Letters",
            "Harbor Lights",
            "Salt & Static",
            1,
        ),
        (
            "02.wav",
            "Static Bloom",
            "Harbor Lights",
            "Salt & Static",
            2,
        ),
        (
            "03.wav",
            "Orbit for Two",
            "Mira Okafor",
            "Paper Satellites",
            1,
        ),
    ] {
        let p = music.path().join(f);
        write_wav(&p, 1);
        let t = read_track(&p).unwrap();
        write_track(&Track {
            title: Some(title.into()),
            artist: Some(artist.into()),
            album: Some(album.into()),
            track_no: Some(n),
            ..t
        })
        .unwrap();
    }
    std::fs::write(music.path().join("cover.jpg"), b"made-up cover bytes").unwrap();

    let web = tempfile::tempdir().unwrap();
    std::fs::write(
        web.path().join("index.html"),
        "<!doctype html><title>FM</title>",
    )
    .unwrap();
    std::fs::write(web.path().join("app.js"), "console.log(1)").unwrap();

    let data = tempfile::tempdir().unwrap();
    let config = Config {
        libraries: vec![music.path().to_path_buf()],
        web_dir: Some(web.path().to_path_buf()),
        data_dir: data.path().to_path_buf(),
        ..Config::default()
    };
    let tokens = Tokens::open_in_memory().unwrap();
    let (_, admin) = tokens.create("admin", Role::Admin).unwrap();
    let (_, listener) = tokens.create("phone", Role::Listener).unwrap();
    let ffmpeg = stream::find_ffmpeg(None);
    let backups = tempfile::tempdir().unwrap();
    let sync = fluidmusic_server::sync::SyncStore::open_in_memory(backups.path()).unwrap();
    let state = AppState::new(
        config,
        Library::open_in_memory().unwrap(),
        tokens,
        sync,
        ffmpeg,
    );
    Fixture {
        _music: music,
        _web: web,
        _backups: backups,
        _data: data,
        state,
        admin,
        listener,
    }
}

async fn call(
    f: &Fixture,
    method: &str,
    uri: &str,
    token: Option<&str>,
    extra: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let mut req = Request::builder().method(method).uri(uri);
    if let Some(t) = token {
        req = req.header(header::AUTHORIZATION, format!("Bearer {t}"));
    }
    for (k, v) in extra {
        req = req.header(*k, *v);
    }
    let req = match body {
        Some(b) => req
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string())),
        None => req.body(Body::empty()),
    }
    .unwrap();
    let resp = app(f.state.clone()).oneshot(req).await.unwrap();
    let status = resp.status();
    let headers = resp.headers().clone();
    let bytes = resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    (status, headers, bytes)
}

async fn json(f: &Fixture, method: &str, uri: &str, token: Option<&str>) -> (StatusCode, Value) {
    let (s, _, b) = call(f, method, uri, token, &[], None).await;
    (s, serde_json::from_slice(&b).unwrap_or(Value::Null))
}

async fn scanned() -> Fixture {
    let f = fixture();
    let (s, v) = json(&f, "POST", "/api/scan", Some(&f.admin)).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["libraries"][0]["added"], 3);
    f
}

#[tokio::test]
async fn health_is_public_everything_else_needs_a_token() {
    let f = fixture();
    let (s, v) = json(&f, "GET", "/api/health", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["ok"], true);
    assert_eq!(v["name"], "FluidMusic");
    assert_eq!(v["id"].as_str().map(str::len), Some(32));

    for uri in [
        "/api/stats",
        "/api/tracks",
        "/api/albums",
        "/api/search?q=a",
        "/api/tracks/1/stream",
    ] {
        assert_eq!(
            json(&f, "GET", uri, None).await.0,
            StatusCode::UNAUTHORIZED,
            "{uri}"
        );
        assert_eq!(
            json(&f, "GET", uri, Some("fm_nope")).await.0,
            StatusCode::UNAUTHORIZED,
            "{uri}"
        );
        let fake = format!("fm_{}", "0".repeat(64));
        assert_eq!(
            json(&f, "GET", uri, Some(&fake)).await.0,
            StatusCode::UNAUTHORIZED
        );
    }
    // Listeners can't scan or manage tokens.
    assert_eq!(
        json(&f, "POST", "/api/scan", Some(&f.listener)).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        json(&f, "GET", "/api/tokens", Some(&f.listener)).await.0,
        StatusCode::FORBIDDEN
    );
    let (s, v) = json(&f, "GET", "/api/me", Some(&f.listener)).await;
    assert_eq!((s, v["role"].as_str()), (StatusCode::OK, Some("listener")));
}

#[tokio::test]
async fn browse_and_search() {
    let f = scanned().await;
    let t = Some(f.listener.as_str());
    let (_, stats) = json(&f, "GET", "/api/stats", t).await;
    assert_eq!(
        (stats["tracks"].as_u64(), stats["albums"].as_u64()),
        (Some(3), Some(2))
    );

    let (_, albums) = json(&f, "GET", "/api/albums", t).await;
    let salt = albums
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["title"] == "Salt & Static")
        .unwrap();
    let (s, album) = json(&f, "GET", &format!("/api/albums/{}", salt["id"]), t).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(album["tracks"].as_array().unwrap().len(), 2);
    assert_eq!(album["tracks"][0]["title"], "Low Tide Letters");
    // Server file paths never reach clients.
    assert!(album["tracks"][0].get("path").is_none());
    assert_eq!(
        json(&f, "GET", "/api/albums/999", t).await.0,
        StatusCode::NOT_FOUND
    );

    let (_, artists) = json(&f, "GET", "/api/artists", t).await;
    assert_eq!(artists.as_array().unwrap().len(), 2);
    let (_, a) = json(&f, "GET", &format!("/api/artists/{}", artists[0]["id"]), t).await;
    assert!(a["artist"]["name"].is_string());

    let (_, r) = json(&f, "GET", "/api/search?q=orbit", t).await;
    assert_eq!(r["tracks"][0]["title"], "Orbit for Two");
    let (_, page) = json(&f, "GET", "/api/tracks?limit=2&offset=1", t).await;
    assert_eq!(page.as_array().unwrap().len(), 2);
    let long = "x".repeat(201);
    assert_eq!(
        json(&f, "GET", &format!("/api/search?q={long}"), t).await.0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn streams_with_ranges() {
    let f = scanned().await;
    let (_, tracks) = json(&f, "GET", "/api/tracks", Some(&f.listener)).await;
    let id = &tracks[0]["id"];
    let uri = format!("/api/tracks/{id}/stream");
    let tok = Some(f.listener.as_str());

    let (s, h, full) = call(&f, "GET", &uri, tok, &[], None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h[header::CONTENT_TYPE], "audio/wav");
    assert_eq!(h[header::ACCEPT_RANGES], "bytes");
    let len = full.len();
    assert_eq!(h[header::CONTENT_LENGTH], len.to_string().as_str());
    assert_eq!(&full[..4], b"RIFF");

    let (s, h, part) = call(&f, "GET", &uri, tok, &[("range", "bytes=100-199")], None).await;
    assert_eq!(s, StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        h[header::CONTENT_RANGE],
        format!("bytes 100-199/{len}").as_str()
    );
    assert_eq!(part, full[100..200]);

    let (s, _, tail) = call(&f, "GET", &uri, tok, &[("range", "bytes=-10")], None).await;
    assert_eq!(s, StatusCode::PARTIAL_CONTENT);
    assert_eq!(tail, full[len - 10..]);

    let (s, h, _) = call(
        &f,
        "GET",
        &uri,
        tok,
        &[("range", &format!("bytes={len}-"))],
        None,
    )
    .await;
    assert_eq!(s, StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(h[header::CONTENT_RANGE], format!("bytes */{len}").as_str());

    // Token in the query string, for <audio src>.
    let (s, _, _) = call(
        &f,
        "GET",
        &format!("{uri}?token={}", f.listener),
        None,
        &[],
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);

    let (s, _) = json(&f, "GET", &format!("{uri}?format=flac"), tok).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn transcodes_when_ffmpeg_exists() {
    let f = scanned().await;
    let (_, tracks) = json(&f, "GET", "/api/tracks", Some(&f.listener)).await;
    let uri = format!(
        "/api/tracks/{}/stream?format=mp3&bitrate=128",
        tracks[0]["id"]
    );
    let (s, h, body) = call(&f, "GET", &uri, Some(&f.listener), &[], None).await;
    if f.state.inner.ffmpeg.is_none() {
        println!("SKIP transcoding: ffmpeg is not installed");
        assert_eq!(s, StatusCode::NOT_IMPLEMENTED);
        return;
    }
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h[header::CONTENT_TYPE], "audio/mpeg");
    assert!(body.len() > 1000, "only {} bytes", body.len());
    // MP3 frame sync or ID3 header.
    assert!(body.starts_with(b"ID3") || (body[0] == 0xFF && body[1] & 0xE0 == 0xE0));
}

#[tokio::test]
async fn covers() {
    let f = scanned().await;
    let (_, tracks) = json(&f, "GET", "/api/tracks", Some(&f.listener)).await;
    let (s, h, body) = call(
        &f,
        "GET",
        &format!("/api/tracks/{}/cover", tracks[0]["id"]),
        Some(&f.listener),
        &[],
        None,
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(h[header::CONTENT_TYPE], "image/jpeg");
    assert_eq!(body, b"made-up cover bytes");
}

#[tokio::test]
async fn manage_tokens() {
    let f = fixture();
    let admin = Some(f.admin.as_str());
    let (s, _, b) = call(
        &f,
        "POST",
        "/api/tokens",
        admin,
        &[],
        Some(serde_json::json!({ "name": "living room tv" })),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let v: Value = serde_json::from_slice(&b).unwrap();
    let secret = v["token"].as_str().unwrap().to_owned();
    let id = v["info"]["id"].as_i64().unwrap();
    assert_eq!(v["info"]["role"], "listener");
    assert_eq!(
        json(&f, "GET", "/api/stats", Some(&secret)).await.0,
        StatusCode::OK
    );

    let (_, list) = json(&f, "GET", "/api/tokens", admin).await;
    assert_eq!(list.as_array().unwrap().len(), 3);
    assert!(
        !list.to_string().contains(&secret[3..]),
        "token list leaks a secret"
    );

    let (s, _, _) = call(
        &f,
        "POST",
        "/api/tokens",
        admin,
        &[],
        Some(serde_json::json!({ "name": "  " })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);

    assert_eq!(
        json(&f, "DELETE", &format!("/api/tokens/{id}"), admin)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        json(&f, "GET", "/api/stats", Some(&secret)).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        json(&f, "DELETE", &format!("/api/tokens/{id}"), admin)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn serves_web_app_with_spa_fallback() {
    let f = fixture();
    let (s, _, b) = call(&f, "GET", "/", None, &[], None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(String::from_utf8_lossy(&b).contains("<title>FM</title>"));
    let (s, _, b) = call(&f, "GET", "/app.js", None, &[], None).await;
    assert_eq!((s, b.as_slice()), (StatusCode::OK, &b"console.log(1)"[..]));
    // Client-side routes get index.html.
    let (s, _, b) = call(&f, "GET", "/albums/12", None, &[], None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(String::from_utf8_lossy(&b).contains("FM"));
    // No escaping the web folder.
    let (_, _, b) = call(&f, "GET", "/../../etc/passwd", None, &[], None).await;
    assert!(!String::from_utf8_lossy(&b).contains("root:"));
}

#[tokio::test]
async fn deleted_file_is_gone_not_500() {
    let f = scanned().await;
    let (_, tracks) = json(&f, "GET", "/api/tracks", Some(&f.listener)).await;
    let id = tracks[0]["id"].clone();
    for e in std::fs::read_dir(&f.state.inner.config.libraries[0]).unwrap() {
        let p = e.unwrap().path();
        if p.extension().is_some_and(|x| x == "wav") {
            std::fs::remove_file(p).unwrap();
        }
    }
    let (s, _) = json(
        &f,
        "GET",
        &format!("/api/tracks/{id}/stream"),
        Some(&f.listener),
    )
    .await;
    assert_eq!(s, StatusCode::GONE);
}

#[tokio::test]
async fn health_ready_and_metrics() {
    let f = scanned().await;
    let (s, _, b) = call(&f, "GET", "/healthz", None, &[], None).await;
    assert_eq!((s, b.as_slice()), (StatusCode::OK, &b"ok"[..]));
    let (s, _, b) = call(&f, "GET", "/readyz", None, &[], None).await;
    assert_eq!((s, b.as_slice()), (StatusCode::OK, &b"ready"[..]));
    // Metrics are off unless turned on; the SPA fallback answers instead.
    let (_, h, _) = call(&f, "GET", "/metrics", None, &[], None).await;
    assert!(
        !h[header::CONTENT_TYPE]
            .to_str()
            .unwrap()
            .starts_with("text/plain")
    );

    let mut config = f.state.inner.config.clone();
    config.metrics = true;
    let on = AppState::new(
        config,
        Library::open_in_memory().unwrap(),
        Tokens::open_in_memory().unwrap(),
        fluidmusic_server::sync::SyncStore::open_in_memory(f._backups.path()).unwrap(),
        None,
    );
    let req = Request::builder()
        .uri("/metrics")
        .body(Body::empty())
        .unwrap();
    let resp = app(on).oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let text = String::from_utf8(
        resp.into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    assert!(text.contains("fluidmusic_tracks 0"));
    assert!(text.contains("fluidmusic_build_info{version="));
}

#[tokio::test]
async fn server_update_is_for_admins_and_off_without_docker() {
    let f = scanned().await;
    let (s, _) = json(&f, "GET", "/api/server/update", Some(&f.listener)).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _) = json(&f, "GET", "/api/server/update", None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // The default mode only tells; updating from the app needs mode "auto".
    let (s, v) = json(&f, "POST", "/api/server/update", Some(&f.admin)).await;
    assert_eq!(s, StatusCode::CONFLICT);
    assert!(
        v["error"]
            .as_str()
            .unwrap()
            .contains("FLUIDMUSIC_UPDATE=auto")
    );
}

#[tokio::test]
async fn wrong_tokens_are_rate_limited_per_address() {
    let f = scanned().await;
    let send = |ip: [u8; 4], token: String| {
        let mut req = Request::builder()
            .uri("/api/me")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap();
        req.extensions_mut()
            .insert(axum::extract::ConnectInfo(std::net::SocketAddr::from((
                ip, 40000,
            ))));
        app(f.state.clone()).oneshot(req)
    };
    let wrong = format!("fm_{}", "0".repeat(64));
    let mut statuses = Vec::new();
    for _ in 0..31 {
        statuses.push(send([192, 0, 2, 1], wrong.clone()).await.unwrap().status());
    }
    assert_eq!(statuses[0], StatusCode::UNAUTHORIZED);
    assert_eq!(*statuses.last().unwrap(), StatusCode::TOO_MANY_REQUESTS);
    // Another address isn't affected, and the right token still works there.
    assert_eq!(
        send([192, 0, 2, 2], f.admin.clone())
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
}

#[tokio::test]
async fn imports_match_the_library() {
    let f = scanned().await;
    let csv = "Track Name,Artist Name(s),Album Name\nStatic Bloom,Harbor Lights,Salt & Static\nNot Here,Nobody,Nothing\n";
    let (s, _, b) = call(
        &f,
        "POST",
        "/api/import",
        Some(&f.listener),
        &[],
        Some(serde_json::json!({ "name": "Road Trip.csv", "text": csv })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let v: Value = serde_json::from_slice(&b).unwrap();
    let items = v["playlists"][0]["items"].as_array().unwrap();
    assert_eq!(v["playlists"][0]["name"], "Road Trip");
    assert!(items[0]["track_id"].as_i64().is_some(), "{v}");
    assert!(items[1]["track_id"].is_null());
    let (s, _, _) = call(
        &f,
        "POST",
        "/api/import",
        Some(&f.listener),
        &[],
        Some(serde_json::json!({ "name": "x.txt", "text": "" })),
    )
    .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

/// A whole export in one zip, as Exportify and Google Takeout make them.
#[tokio::test]
async fn a_zip_of_playlists_is_imported_at_once() {
    use std::io::Write as _;
    use tower::ServiceExt as _;
    let f = scanned().await;
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default();
    for (name, text) in [
        (
            "Road Trip.csv",
            "Track Name,Artist Name(s)\nStatic Bloom,Harbor Lights\n",
        ),
        ("Takeout/Gym.csv", "Video ID,Added\nabc_DEF-123,2026\n"),
        ("saved_albums.csv", "Album URI,Album Name\nx,y\n"),
        ("photo.png", "x"),
    ] {
        z.start_file(name, o).unwrap();
        z.write_all(text.as_bytes()).unwrap();
    }
    let send = |body: Vec<u8>| {
        let req = Request::post("/api/import/file?name=all.zip")
            .header("authorization", format!("Bearer {}", f.listener))
            .body(Body::from(body))
            .unwrap();
        app(f.state.clone()).oneshot(req)
    };
    let r = send(z.finish().unwrap().into_inner()).await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let b = r.into_body().collect().await.unwrap().to_bytes();
    let v: Value = serde_json::from_slice(&b).unwrap();
    let lists = v["playlists"].as_array().unwrap();
    assert_eq!(lists.len(), 2, "{v}");
    assert!(lists[0]["items"][0]["track_id"].as_i64().is_some());
    assert_eq!(lists[1]["name"], "Gym");
    assert_eq!(
        lists[1]["items"][0]["url"],
        "https://www.youtube.com/watch?v=abc_DEF-123"
    );
    let r = send(b"PK not a zip".to_vec()).await.unwrap();
    assert_eq!(r.status(), StatusCode::BAD_REQUEST);
}

/// YouTube's own player, on a page with an address, for the desktop app.
#[tokio::test]
async fn the_youtube_player_page_takes_only_video_ids() {
    let f = scanned().await;
    let ids = "abc_DEF-123,bad\"><script>,xyz_DEF-456";
    let uri = format!("/player/youtube?v={}", urlencode(ids));
    let (s, h, b) = call(&f, "GET", &uri, None, &[], None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(h.contains_key("content-security-policy"));
    let page = String::from_utf8(b).unwrap();
    assert!(
        page.contains("/embed/abc_DEF-123?autoplay=1&amp;playlist=xyz_DEF-456"),
        "{page}"
    );
    assert!(!page.contains("<script"));
    let (s, _, _) = call(&f, "GET", "/player/youtube?v=no", None, &[], None).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

fn urlencode(s: &str) -> String {
    reqwest::Url::parse_with_params("http://x/", &[("v", s)])
        .unwrap()
        .query()
        .unwrap()[2..]
        .to_owned()
}

/// Adding a music folder: unreadable folders get a clear message, not
/// "internal error", and the browser opens somewhere it can list.
#[cfg(unix)]
#[tokio::test]
async fn adding_folders_explains_unreadable_ones() {
    use std::os::unix::fs::PermissionsExt;
    let f = fixture();
    let (s, v) = json(&f, "GET", "/api/fs", Some(&f.admin)).await;
    assert_eq!(s, StatusCode::OK, "{v}");

    let dir = tempfile::tempdir().unwrap();
    let locked = dir.path().join("locked");
    std::fs::create_dir(&locked).unwrap();
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
    // Root can read anything, so there's nothing to check there.
    if std::fs::read_dir(&locked).is_err() {
        let q = format!("/api/fs?path={}", locked.display());
        let (s, v) = json(&f, "GET", &q, Some(&f.admin)).await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{v}");
        assert!(
            v["error"].as_str().unwrap().contains("isn't allowed"),
            "{v}"
        );

        let body = serde_json::json!({ "path": locked });
        let (s, _, b) = call(
            &f,
            "POST",
            "/api/libraries",
            Some(&f.admin),
            &[],
            Some(body),
        )
        .await;
        assert_eq!(s, StatusCode::FORBIDDEN, "{}", String::from_utf8_lossy(&b));
    }
    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();

    let open = dir.path().join("open");
    std::fs::create_dir(&open).unwrap();
    let body = serde_json::json!({ "path": open });
    let (s, _, b) = call(
        &f,
        "POST",
        "/api/libraries",
        Some(&f.admin),
        &[],
        Some(body),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{}", String::from_utf8_lossy(&b));
    let (_, v) = json(&f, "GET", "/api/libraries", Some(&f.admin)).await;
    assert_eq!(v["libraries"].as_array().unwrap().len(), 2, "{v}");
    assert!(v["scanning"].is_boolean(), "{v}");
    assert_eq!(v["libraries"][0]["readable"], true, "{v}");
}

#[tokio::test]
async fn saves_lyrics_into_the_file() {
    let f = scanned().await;
    let (_, tracks) = json(&f, "GET", "/api/tracks", Some(&f.listener)).await;
    let id = &tracks[0]["id"];
    let uri = format!("/api/tracks/{id}/lyrics?online=0");
    let (_, v) = json(&f, "GET", &uri, Some(&f.listener)).await;
    assert_eq!(v["lyrics"], Value::Null);

    let text = "[00:00.50]A made-up line\n[00:01.00]Another made-up line";
    let put = |token: String| {
        let f = &f;
        let uri = format!("/api/tracks/{id}/lyrics");
        async move {
            call(
                f,
                "PUT",
                &uri,
                Some(&token),
                &[],
                Some(serde_json::json!({ "text": text })),
            )
            .await
        }
    };
    // Only admins change songs.
    let (s, _, _) = put(f.listener.clone()).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, _, b) = put(f.admin.clone()).await;
    assert_eq!(s, StatusCode::OK, "{}", String::from_utf8_lossy(&b));
    let v: Value = serde_json::from_slice(&b).unwrap();
    assert_eq!(v["saved_in"], "file");

    let (_, v) = json(&f, "GET", &uri, Some(&f.listener)).await;
    assert_eq!(v["lyrics"]["source"], "file");
    assert_eq!(v["lyrics"]["synced"], text);
    assert_eq!(v["lyrics"]["plain"], "A made-up line\nAnother made-up line");
    // The song's tags are kept.
    let (_, t) = json(&f, "GET", &format!("/api/tracks/{id}"), Some(&f.listener)).await;
    assert_eq!(t["title"], tracks[0]["title"]);

    // Empty text removes them.
    let (s, _, _) = call(
        &f,
        "PUT",
        &format!("/api/tracks/{id}/lyrics"),
        Some(&f.admin),
        &[],
        Some(serde_json::json!({ "text": "" })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let (_, v) = json(&f, "GET", &uri, Some(&f.listener)).await;
    assert_eq!(v["lyrics"], Value::Null);

    // Nothing to transcribe with here: it says so.
    let (s, v) = json(
        &f,
        "GET",
        &format!("/api/tracks/{id}/lyrics/transcribe"),
        Some(&f.listener),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(v["state"], "idle");
}

#[tokio::test]
async fn merges_and_edits_artists() {
    let f = scanned().await;
    let (admin, listener) = (Some(f.admin.as_str()), Some(f.listener.as_str()));
    let (_, artists) = json(&f, "GET", "/api/artists", listener).await;
    let id = |name: &str| {
        artists
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["name"] == name)
            .unwrap()["id"]
            .as_i64()
            .unwrap()
    };
    let (harbor, mira) = (id("Harbor Lights"), id("Mira Okafor"));
    assert_eq!(artists[0]["has_picture"], false);

    // Only admins change artists or see suggestions.
    assert_eq!(
        json(&f, "GET", "/api/artists/same", listener).await.0,
        StatusCode::FORBIDDEN
    );
    let (s, same) = json(&f, "GET", "/api/artists/same", admin).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(same["same"].as_array().unwrap().len(), 0);
    let merge_uri = format!("/api/artists/{mira}/merge");
    let merge = |token, into: i64| {
        call(
            &f,
            "POST",
            &merge_uri,
            token,
            &[],
            Some(serde_json::json!({ "into": into })),
        )
    };
    assert_eq!(merge(listener, harbor).await.0, StatusCode::FORBIDDEN);
    assert_eq!(merge(admin, mira).await.0, StatusCode::BAD_REQUEST);
    let (s, _, b) = merge(admin, harbor).await;
    assert_eq!(s, StatusCode::OK);
    let v: Value = serde_json::from_slice(&b).unwrap();
    assert_eq!(v["artist"]["tracks"].as_array().unwrap().len(), 3);
    assert_eq!(v["artist"]["aliases"][0], "Mira Okafor");

    // A new name and details; the files keep theirs.
    let (s, _, b) = call(
        &f,
        "PUT",
        &format!("/api/artists/{harbor}"),
        admin,
        &[],
        Some(serde_json::json!({
            "name": "Harbour Lights",
            "info": { "genre": "Indie", "links": ["https://example.com/hl", "nope"] }
        })),
    )
    .await;
    assert_eq!(s, StatusCode::OK);
    let v: Value = serde_json::from_slice(&b).unwrap();
    assert_eq!(v["artist"]["artist"]["name"], "Harbour Lights");
    assert_eq!(v["artist"]["info"]["genre"], "Indie");
    assert_eq!(
        v["artist"]["info"]["links"],
        serde_json::json!(["https://example.com/hl"])
    );
    let (_, r) = json(&f, "GET", "/api/search?q=okafor", listener).await;
    assert_eq!(r["artists"][0]["name"], "Harbour Lights");
    assert_eq!(
        json(
            &f,
            "GET",
            &format!("/api/artists/{harbor}/picture"),
            listener
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );

    // Separating puts Mira Okafor's song back under her name after a scan.
    let (s, _, _) = call(
        &f,
        "DELETE",
        &format!("/api/artists/{harbor}/aliases?name=Mira%20Okafor"),
        admin,
        &[],
        None,
    )
    .await;
    assert_eq!(s, StatusCode::ACCEPTED);
    let (_, _) = json(&f, "POST", "/api/scan", admin).await;
    let (_, artists) = json(&f, "GET", "/api/artists", listener).await;
    let names: Vec<&str> = artists
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["Harbour Lights", "Mira Okafor"]);
}

#[tokio::test]
async fn an_artist_takes_another_name() {
    let f = scanned().await;
    let (admin, listener) = (Some(f.admin.as_str()), Some(f.listener.as_str()));
    let (_, artists) = json(&f, "GET", "/api/artists", listener).await;
    let harbor = artists
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["name"] == "Harbor Lights")
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let uri = format!("/api/artists/{harbor}/aliases");
    let add = |token, name: &str| {
        call(
            &f,
            "POST",
            &uri,
            token,
            &[],
            Some(serde_json::json!({ "name": name })),
        )
    };
    assert_eq!(add(listener, "Ocean Lamps").await.0, StatusCode::FORBIDDEN);
    assert_eq!(add(admin, " ").await.0, StatusCode::BAD_REQUEST);
    assert_eq!(add(admin, "Harbor Lights").await.0, StatusCode::BAD_REQUEST);
    let (s, _, b) = add(admin, "Ocean Lamps").await;
    assert_eq!(s, StatusCode::OK);
    let v: Value = serde_json::from_slice(&b).unwrap();
    assert_eq!(v["artist"]["aliases"], serde_json::json!(["Ocean Lamps"]));
    // An artist in the library is merged in.
    let (s, _, b) = add(admin, "Mira Okafor").await;
    assert_eq!(s, StatusCode::OK);
    let v: Value = serde_json::from_slice(&b).unwrap();
    assert_eq!(v["artist"]["tracks"].as_array().unwrap().len(), 3);
}

/// A state like the fixture's, with a changed config.
fn with_config(f: &Fixture, edit: impl FnOnce(&mut Config)) -> AppState {
    let mut config = f.state.inner.config.clone();
    edit(&mut config);
    AppState::new(
        config,
        Library::open_in_memory().unwrap(),
        Tokens::open_in_memory().unwrap(),
        fluidmusic_server::sync::SyncStore::open_in_memory(f._backups.path()).unwrap(),
        None,
    )
}

fn from(peer: [u8; 4], uri: &str, headers: &[(&str, &str)]) -> Request<Body> {
    let mut req = Request::builder().uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let mut req = req
        .header(
            header::AUTHORIZATION,
            format!("Bearer fm_{}", "0".repeat(64)),
        )
        .body(Body::empty())
        .unwrap();
    req.extensions_mut()
        .insert(axum::extract::ConnectInfo(std::net::SocketAddr::from((
            peer, 40000,
        ))));
    req
}

#[tokio::test]
async fn spoofed_forwarding_headers_dont_dodge_the_rate_limit() {
    let f = scanned().await;
    // No trusted proxies: a client rotating X-Forwarded-For is still one address.
    let mut last = StatusCode::OK;
    for i in 0..31 {
        let fake = format!("203.0.113.{i}");
        let req = from(
            [198, 51, 100, 7],
            "/api/me",
            &[("x-forwarded-for", &fake), ("cf-connecting-ip", &fake)],
        );
        last = app(f.state.clone()).oneshot(req).await.unwrap().status();
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn trusted_proxy_headers_find_each_client() {
    let f = scanned().await;
    let s = with_config(&f, |c| c.trusted_proxies = vec!["172.20.0.2".into()]);
    // Many clients behind one tunnel: one noisy client doesn't lock out the rest.
    let mut last = StatusCode::OK;
    for _ in 0..31 {
        let req = from(
            [172, 20, 0, 2],
            "/api/me",
            &[("cf-connecting-ip", "203.0.113.50")],
        );
        last = app(s.clone()).oneshot(req).await.unwrap().status();
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
    let other = from(
        [172, 20, 0, 2],
        "/api/me",
        &[("cf-connecting-ip", "203.0.113.51")],
    );
    assert_eq!(
        app(s.clone()).oneshot(other).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
async fn api_answers_are_never_cached() {
    let f = scanned().await;
    let (_, h, _) = call(&f, "GET", "/api/health", None, &[], None).await;
    assert_eq!(h[header::CACHE_CONTROL], "no-store");
    let (_, h, _) = call(&f, "GET", "/api/me", None, &[], None).await;
    assert_eq!(h[header::CACHE_CONTROL], "no-store");
}

#[tokio::test]
async fn remote_listener_hides_metrics_and_needs_the_same_tokens() {
    use fluidmusic_server::app_for;
    use fluidmusic_server::trust::Listener;
    let f = scanned().await;
    let s = with_config(&f, |c| c.metrics = true);
    let get = |uri: &str| Request::builder().uri(uri).body(Body::empty()).unwrap();
    let lan = app_for(s.clone(), Listener::Lan);
    let remote = app_for(s.clone(), Listener::Remote);
    assert_eq!(
        lan.clone().oneshot(get("/metrics")).await.unwrap().status(),
        StatusCode::OK
    );
    assert_eq!(
        remote
            .clone()
            .oneshot(get("/metrics"))
            .await
            .unwrap()
            .status(),
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        remote
            .clone()
            .oneshot(get("/healthz"))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    // Claiming to be local through the remote listener gets nothing.
    let req = Request::builder()
        .uri("/api/me")
        .header("x-forwarded-for", "127.0.0.1")
        .header("x-real-ip", "127.0.0.1")
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        remote.oneshot(req).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
}
