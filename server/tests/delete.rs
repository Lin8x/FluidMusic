//! Deleting songs for good, and keeping them from coming back. Every file
//! here is made in a temporary folder.

use std::path::Path;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use fluidmusic_core::tags::{Track, read_track, write_track};
use fluidmusic_server::config::Config;
use fluidmusic_server::{AppState, app, open_state};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

/// One second of 8 kHz mono sound, different for each `seed`.
fn song(path: &Path, seed: u8, title: &str, source: Option<&str>) {
    let data: Vec<u8> = (0..16_000u32).map(|i| (i % 251) as u8 ^ seed).collect();
    let mut b = b"RIFF".to_vec();
    b.extend(36_u32.wrapping_add(16_000).to_le_bytes());
    b.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    b.extend(8_000u32.to_le_bytes());
    b.extend(16_000u32.to_le_bytes());
    b.extend(b"\x02\0\x10\0data");
    b.extend(16_000u32.to_le_bytes());
    b.extend(data);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, b).unwrap();
    let t = read_track(path).unwrap();
    write_track(&Track {
        title: Some(title.into()),
        artist: Some("Harbor Lights".into()),
        album: Some("Salt".into()),
        source: source.map(Into::into),
        ..t
    })
    .unwrap();
}

struct Lib {
    _data: tempfile::TempDir,
    music: tempfile::TempDir,
    s: AppState,
    token: String,
}

impl Lib {
    async fn new(songs: &[(&str, u8, &str)]) -> Self {
        let (data, music) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        for (p, seed, title) in songs {
            song(&music.path().join(p), *seed, title, None);
        }
        let s = open_state(Config {
            libraries: vec![music.path().to_path_buf()],
            data_dir: data.path().to_path_buf(),
            web_dir: None,
            ..Config::default()
        })
        .unwrap();
        let token = std::fs::read_to_string(data.path().join("admin-token")).unwrap();
        let l = Self {
            _data: data,
            music,
            s,
            token: token.trim().to_owned(),
        };
        l.scan().await;
        l
    }

    async fn call(&self, method: &str, uri: &str, body: impl Into<Body>) -> (StatusCode, Value) {
        self.call_as(&self.token, method, uri, body).await
    }

    async fn call_as(
        &self,
        token: &str,
        method: &str,
        uri: &str,
        body: impl Into<Body>,
    ) -> (StatusCode, Value) {
        let req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.into())
            .unwrap();
        let r = app(self.s.clone()).oneshot(req).await.unwrap();
        let st = r.status();
        let b = r.into_body().collect().await.unwrap().to_bytes();
        (st, serde_json::from_slice(&b).unwrap_or(Value::Null))
    }

    async fn scan(&self) {
        let (st, v) = self.call("POST", "/api/scan", "").await;
        assert_eq!(st, StatusCode::OK, "{v}");
    }

    async fn songs(&self) -> Vec<(String, i64)> {
        let (_, v) = self.call("GET", "/api/tracks", "").await;
        let mut out: Vec<_> = v
            .as_array()
            .unwrap()
            .iter()
            .map(|t| {
                (
                    t["title"].as_str().unwrap().to_owned(),
                    t["id"].as_i64().unwrap(),
                )
            })
            .collect();
        out.sort();
        out
    }

    async fn id(&self, title: &str) -> i64 {
        self.songs()
            .await
            .into_iter()
            .find(|s| s.0 == title)
            .unwrap()
            .1
    }

    async fn titles(&self) -> Vec<String> {
        self.songs().await.into_iter().map(|s| s.0).collect()
    }

    fn file(&self, p: &str) -> std::path::PathBuf {
        self.music.path().join(p)
    }
}

const LOW: &str = "Harbor Lights/Salt/01 Low Tide.wav";
const BLOOM: &str = "Harbor Lights/Bloom/02 Static Bloom.wav";

#[tokio::test(flavor = "multi_thread")]
async fn deleting_removes_the_file_and_only_that_file() {
    let l = Lib::new(&[(LOW, 1, "Low Tide"), (BLOOM, 2, "Static Bloom")]).await;
    let id = l.id("Static Bloom").await;
    let (st, v) = l.call("DELETE", &format!("/api/tracks/{id}"), "").await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v, json!({ "deleted": true, "blocked": false }));
    assert!(!l.file(BLOOM).exists());
    // Its album folder is empty now; the artist's still holds another album.
    assert!(!l.file("Harbor Lights/Bloom").exists());
    assert!(l.file(LOW).exists());
    assert_eq!(l.titles().await, ["Low Tide"]);
    let (_, v) = l.call("GET", "/api/library-file", "").await;
    assert_eq!((&v["songs"], &v["missing"]), (&json!(1), &json!(0)), "{v}");
    let (st, _) = l.call("DELETE", &format!("/api/tracks/{id}"), "").await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // It may come back, but never under its old id, and nor may another song:
    // likes and playlists that still name that id would pick it up.
    song(&l.file(BLOOM), 2, "Static Bloom", None);
    song(&l.file("new.wav"), 3, "Night Ferry", None);
    l.scan().await;
    assert_eq!(
        l.titles().await,
        ["Low Tide", "Night Ferry", "Static Bloom"]
    );
    assert!(l.songs().await.iter().all(|s| s.1 != id));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_blocked_song_stays_away_until_its_allowed() {
    let l = Lib::new(&[(LOW, 1, "Low Tide"), (BLOOM, 2, "Static Bloom")]).await;
    let bytes = std::fs::read(l.file(BLOOM)).unwrap();
    let id = l.id("Static Bloom").await;
    let (st, v) = l
        .call("DELETE", &format!("/api/tracks/{id}?block=true"), "")
        .await;
    assert_eq!((st, &v["blocked"]), (StatusCode::OK, &json!(true)));

    // The same file under another name (a synced folder), and another file of
    // the same song.
    std::fs::write(l.file("copy.wav"), &bytes).unwrap();
    song(&l.file("other.wav"), 9, "static  bloom", None);
    l.scan().await;
    assert_eq!(l.titles().await, ["Low Tide"]);

    // Adding it by hand says why it can't.
    let (st, v) = l
        .call("POST", "/api/songs?name=Static%20Bloom.wav", bytes.clone())
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert!(
        v["error"]
            .as_str()
            .unwrap()
            .contains("keep it from coming back"),
        "{v}"
    );
    // Another song is fine.
    let tmp = tempfile::tempdir().unwrap();
    song(&tmp.path().join("x.wav"), 4, "Night Ferry", None);
    let other = std::fs::read(tmp.path().join("x.wav")).unwrap();
    let (st, v) = l.call("POST", "/api/songs?name=x.wav", other).await;
    assert_eq!(st, StatusCode::CREATED, "{v}");

    let (_, v) = l.call("GET", "/api/blocked", "").await;
    assert_eq!(v["blocked"][0]["title"], "Static Bloom");
    let n = v["blocked"][0]["id"].as_i64().unwrap();
    let (st, _) = l.call("DELETE", &format!("/api/blocked/{n}"), "").await;
    assert_eq!(st, StatusCode::OK);
    l.scan().await;
    assert_eq!(l.songs().await.len(), 4);
    let (_, v) = l.call("GET", "/api/blocked", "").await;
    assert_eq!(v["blocked"], json!([]));
}

#[tokio::test(flavor = "multi_thread")]
async fn hidden_files_can_be_deleted_but_no_other_path() {
    let l = Lib::new(&[(LOW, 1, "Low Tide"), (BLOOM, 2, "Static Bloom")]).await;
    let id = l.id("Static Bloom").await;
    let (st, _) = l
        .call("POST", "/api/hidden", json!({ "track_id": id }).to_string())
        .await;
    assert_eq!(st, StatusCode::OK);
    let uri = |p: &str| {
        let p = l.file(p).to_string_lossy().replace(' ', "%20");
        format!("/api/hidden/file?path={p}&block=true")
    };
    // A song that isn't hidden, and a file that isn't music.
    std::fs::write(l.file("notes.txt"), "keep me").unwrap();
    for p in [LOW, "notes.txt"] {
        let (st, _) = l.call("DELETE", &uri(p), "").await;
        assert_eq!(st, StatusCode::NOT_FOUND);
        assert!(l.file(p).exists());
    }
    let (st, v) = l.call("DELETE", &uri(BLOOM), "").await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert!(!l.file(BLOOM).exists());
    let (_, v) = l.call("GET", "/api/hidden", "").await;
    assert_eq!(v["hidden"], json!([]));
    let (_, v) = l.call("GET", "/api/blocked", "").await;
    assert_eq!(v["blocked"][0]["title"], "Static Bloom");
}

#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_forgotten_when_the_folder_is_away_or_for_guests() {
    let l = Lib::new(&[(LOW, 1, "Low Tide")]).await;
    let id = l.id("Low Tide").await;
    let uri = format!("/api/tracks/{id}");
    let (st, _) = l.call_as("not-a-token", "DELETE", &uri, "").await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert!(l.file(LOW).exists());

    // An unplugged drive: the whole music folder is gone for now.
    let away = l.music.path().with_extension("away");
    std::fs::rename(l.music.path(), &away).unwrap();
    let (st, v) = l.call("DELETE", &uri, "").await;
    std::fs::rename(&away, l.music.path()).unwrap();
    assert_eq!(st, StatusCode::CONFLICT, "{v}");
    assert_eq!(l.titles().await, ["Low Tide"]);
    assert!(l.file(LOW).exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn only_admins_learn_where_a_file_is() {
    let l = Lib::new(&[(LOW, 1, "Low Tide")]).await;
    let uri = format!("/api/tracks/{}/file", l.id("Low Tide").await);
    let (st, v) = l.call("GET", &uri, "").await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["path"], l.file(LOW).to_string_lossy().as_ref());
    let (_, v) = l
        .call(
            "POST",
            "/api/tokens",
            json!({ "name": "guest", "admin": false }).to_string(),
        )
        .await;
    let guest = v["token"].as_str().expect("a guest token").to_owned();
    for (method, uri) in [("GET", uri.clone()), ("DELETE", uri.replace("/file", ""))] {
        let (st, _) = l.call_as(&guest, method, &uri, "").await;
        assert_eq!(st, StatusCode::FORBIDDEN);
    }
    assert!(l.file(LOW).exists());
}

/// Changes who the song at `path` is by.
fn by(path: &Path, artist: &str) {
    let t = read_track(path).unwrap();
    write_track(&Track {
        artist: Some(artist.into()),
        ..t
    })
    .unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn an_artists_songs_go_together_and_the_artist_with_them() {
    const BOTH: &str = "Harbor Lights/Salt/03 Both.wav";
    const OTHER: &str = "Mira Vale/Alone.wav";
    let l = Lib::new(&[
        (LOW, 1, "Low Tide"),
        (BLOOM, 2, "Static Bloom"),
        (BOTH, 3, "Both"),
        (OTHER, 4, "Alone"),
    ])
    .await;
    by(&l.file(BOTH), "Harbor Lights, Mira Vale");
    let other = read_track(&l.file(OTHER)).unwrap();
    write_track(&Track {
        artist: Some("Mira Vale".into()),
        album: Some("Vale".into()),
        ..other
    })
    .unwrap();
    l.scan().await;
    let artist = |v: &Value, name: &str| {
        v.as_array()
            .unwrap()
            .iter()
            .find(|a| a["name"] == name)
            .cloned()
    };
    let (_, all) = l.call("GET", "/api/artists", "").await;
    let id = artist(&all, "Harbor Lights").unwrap()["id"].clone();
    let (_, d) = l.call("GET", &format!("/api/artists/{id}"), "").await;
    let ids: Vec<i64> = d["tracks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["id"].as_i64().unwrap())
        .collect();
    assert_eq!(ids.len(), 3, "{d}");

    let (st, v) = l
        .call(
            "POST",
            "/api/tracks/delete",
            json!({ "ids": ids, "block": true }).to_string(),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v, json!({ "deleted": ids, "failed": [] }));
    assert!(!l.file("Harbor Lights").exists());
    // The song with Mira Vale is gone from her page too; hers alone stays.
    assert_eq!(l.titles().await, ["Alone"]);
    let (_, all) = l.call("GET", "/api/artists", "").await;
    assert!(artist(&all, "Harbor Lights").is_none(), "{all}");
    assert_eq!(artist(&all, "Mira Vale").unwrap()["track_count"], 1);
    let (_, v) = l.call("GET", "/api/blocked", "").await;
    assert_eq!(v["blocked"].as_array().unwrap().len(), 3);
    let (_, v) = l.call("GET", "/api/library-file", "").await;
    assert_eq!((&v["songs"], &v["missing"]), (&json!(1), &json!(0)), "{v}");
    l.scan().await;
    assert_eq!(l.titles().await, ["Alone"]);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_song_that_cant_be_deleted_doesnt_stop_the_others() {
    let l = Lib::new(&[(LOW, 1, "Low Tide"), (BLOOM, 2, "Static Bloom")]).await;
    let (low, bloom) = (l.id("Low Tide").await, l.id("Static Bloom").await);
    let body = json!({ "ids": [low, bloom, 9999] }).to_string();
    let (st, _) = l
        .call_as("not-a-token", "POST", "/api/tracks/delete", body.clone())
        .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert!(l.file(LOW).exists());

    // A folder in the file's place can't be removed as a file.
    std::fs::remove_file(l.file(LOW)).unwrap();
    std::fs::create_dir(l.file(LOW)).unwrap();
    let (st, v) = l.call("POST", "/api/tracks/delete", body).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    // One that's not in the library any more counts as deleted.
    assert_eq!(v["deleted"], json!([bloom, 9999]));
    assert_eq!(v["failed"][0]["id"], json!(low));
    assert!(
        v["failed"][0]["error"]
            .as_str()
            .unwrap()
            .contains("couldn't be deleted")
    );
    assert!(!l.file(BLOOM).exists());
    assert_eq!(l.titles().await, ["Low Tide"]);
    let (_, v) = l.call("GET", "/api/blocked", "").await;
    assert_eq!(v["blocked"], json!([]));
}
