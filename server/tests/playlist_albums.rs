//! Playlists turned into albums, and songs added later from the same online
//! playlist. Every file here is made in a temporary folder.

use std::path::Path;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use fluidmusic_core::tags::{Track, read_track, write_track};
use fluidmusic_server::config::Config;
use fluidmusic_server::{AppState, app, open_state};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

const LIST: &str = "https://www.youtube.com/playlist?list=PLmade0up";

fn page(id: &str) -> String {
    // Video ids are 11 characters.
    format!("https://www.youtube.com/watch?v={id:_<11}")
}

/// One second of 8 kHz mono sound, different for each `seed`.
fn wav(seed: u8) -> Vec<u8> {
    let mut b = b"RIFF".to_vec();
    b.extend(36_u32.wrapping_add(16_000).to_le_bytes());
    b.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    b.extend(8_000u32.to_le_bytes());
    b.extend(16_000u32.to_le_bytes());
    b.extend(b"\x02\0\x10\0data");
    b.extend(16_000u32.to_le_bytes());
    b.extend((0..16_000u32).map(|i| (i % 251) as u8 ^ seed));
    b
}

fn song(path: &Path, seed: u8, title: &str, artist: &str, album: &str, source: Option<&str>) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, wav(seed)).unwrap();
    let t = read_track(path).unwrap();
    write_track(&Track {
        title: Some(title.into()),
        artist: Some(artist.into()),
        album: Some(album.into()),
        track_no: Some(7),
        source: source.map(Into::into),
        ..t
    })
    .unwrap();
}

struct Lib {
    data: tempfile::TempDir,
    music: tempfile::TempDir,
    s: AppState,
    token: String,
}

impl Lib {
    /// Three singles saved from the playlist's first pages, and one song from a real album.
    async fn new() -> Self {
        let (data, music) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let at = |n: &str| music.path().join(n);
        song(
            &at("a.wav"),
            1,
            "Amber",
            "Mira Vale",
            "Amber",
            Some(&page("a")),
        );
        song(
            &at("b.wav"),
            2,
            "Birch",
            "Low Tide",
            "Birch",
            Some(&page("b")),
        );
        song(
            &at("c.wav"),
            3,
            "Cedar",
            "Mira Vale",
            "Cedar",
            Some(&page("c")),
        );
        song(
            &at("s.wav"),
            4,
            "Salt",
            "Harbor Lights",
            "Coastline",
            Some(&page("s")),
        );
        #[cfg(unix)]
        fake_ytdlp(data.path());
        let s = open_state(Config {
            libraries: vec![music.path().to_path_buf()],
            data_dir: data.path().to_path_buf(),
            web_dir: None,
            ..Config::default()
        })
        .unwrap();
        let token = std::fs::read_to_string(data.path().join("admin-token")).unwrap();
        let l = Self {
            data,
            music,
            s,
            token: token.trim().to_owned(),
        };
        let (st, v) = l.call("POST", "/api/scan", "").await;
        assert_eq!(st, StatusCode::OK, "{v}");
        l
    }

    async fn call(&self, method: &str, uri: &str, body: impl Into<Body>) -> (StatusCode, Value) {
        let req = Request::builder()
            .method(method)
            .uri(uri)
            .header(header::AUTHORIZATION, format!("Bearer {}", self.token))
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.into())
            .unwrap();
        let r = app(self.s.clone()).oneshot(req).await.unwrap();
        let st = r.status();
        let b = r.into_body().collect().await.unwrap().to_bytes();
        (st, serde_json::from_slice(&b).unwrap_or(Value::Null))
    }

    async fn ok(&self, method: &str, uri: &str, body: Value) -> Value {
        let (st, v) = self.call(method, uri, body.to_string()).await;
        assert!(st.is_success(), "{method} {uri}: {st} {v}");
        v
    }

    async fn track(&self, title: &str) -> Value {
        let (_, v) = self.call("GET", "/api/tracks", "").await;
        let all = v.as_array().unwrap();
        let found: Vec<_> = all.iter().filter(|t| t["title"] == title).collect();
        assert_eq!(found.len(), 1, "{title}: {v}");
        found[0].clone()
    }

    async fn id(&self, title: &str) -> i64 {
        self.track(title).await["id"].as_i64().unwrap()
    }

    /// Every album with its songs, as "number title".
    async fn albums(&self) -> Vec<(String, Vec<String>)> {
        let (_, v) = self.call("GET", "/api/albums", "").await;
        let mut out = Vec::new();
        for a in v.as_array().unwrap() {
            let (_, d) = self
                .call("GET", &format!("/api/albums/{}", a["id"]), "")
                .await;
            let songs = d["tracks"].as_array().unwrap().iter();
            out.push((
                a["title"].as_str().unwrap().to_owned(),
                songs
                    .map(|t| format!("{} {}", t["track_no"], t["title"].as_str().unwrap()))
                    .collect(),
            ));
        }
        out.sort();
        out
    }

    /// The albums whose songs have covers of their own, in the list and on their page.
    async fn with_song_covers(&self) -> Vec<String> {
        let v = self.ok("GET", "/api/albums", Value::Null).await;
        let mut out = Vec::new();
        for a in v.as_array().unwrap() {
            let d = self
                .ok("GET", &format!("/api/albums/{}", a["id"]), Value::Null)
                .await;
            assert_eq!(a["song_covers"], d["album"]["song_covers"]);
            if a["song_covers"] == true {
                out.push(a["title"].as_str().unwrap().to_owned());
            }
        }
        out
    }

    /// Makes Cedar, Amber and Birch the album "Evening Drive"; Dune is still to come.
    async fn convert(&self) -> Value {
        let ids = [
            self.id("Cedar").await,
            self.id("Amber").await,
            self.id("Birch").await,
        ];
        let body = json!({
            "title": " Evening Drive ", "artist": "Various Artists", "tracks": ids, "url": LIST,
            "pages": [
                { "url": page("c"), "track": ids[0] }, { "url": page("a"), "track": ids[1] },
                { "url": page("b"), "track": ids[2] }, { "url": page("d") },
            ],
        });
        self.ok("POST", "/api/playlist-albums", body).await
    }

    /// Adds a song as an app that downloaded it does.
    async fn save(&self, seed: u8, name: &str, from: &str) -> Value {
        let from = from
            .replace(':', "%3A")
            .replace('/', "%2F")
            .replace('?', "%3F");
        let from = from.replace('=', "%3D").replace('&', "%26");
        let name = name.replace(' ', "%20");
        let (st, v) = self
            .call(
                "POST",
                &format!("/api/songs?name={name}&from={from}"),
                wav(seed),
            )
            .await;
        assert!(st.is_success(), "{st} {v}");
        v
    }
}

fn album(title: &str, songs: &[&str]) -> (String, Vec<String>) {
    (title.into(), songs.iter().map(|s| (*s).into()).collect())
}

#[tokio::test]
async fn a_playlist_becomes_one_album_and_undo_puts_it_back() {
    let l = Lib::new().await;
    let before = l.albums().await;
    let r = l.convert().await;
    assert_eq!(r["count"], 3);
    assert_eq!(r["album"]["title"], "Evening Drive");
    let after = vec![
        album("Coastline", &["7 Salt"]),
        album("Evening Drive", &["1 Cedar", "2 Amber", "3 Birch"]),
    ];
    assert_eq!(l.albums().await, after);
    // It's in the files, so another scan keeps it, and so do other players.
    l.ok("POST", "/api/scan", json!({})).await;
    assert_eq!(l.albums().await, after);
    let file = read_track(&l.music.path().join("a.wav")).unwrap();
    assert_eq!(file.album_artist.as_deref(), Some("Various Artists"));
    assert_eq!(file.artist.as_deref(), Some("Mira Vale"));

    // Only its songs have covers of their own.
    assert_eq!(l.with_song_covers().await, ["Evening Drive"]);

    let id = r["album"]["id"].as_str().unwrap();
    l.ok(
        "POST",
        &format!("/api/playlist-albums/{id}/undo"),
        json!({}),
    )
    .await;
    assert_eq!(l.albums().await, before);
    assert!(l.with_song_covers().await.is_empty());
    let v = l
        .ok(
            "GET",
            "/api/playlist-albums?url=https://youtube.com/playlist?list=PLmade0up",
            Value::Null,
        )
        .await;
    assert_eq!(v["album"], Value::Null);
}

#[tokio::test]
async fn songs_saved_later_from_the_same_playlist_join_the_album() {
    let l = Lib::new().await;
    let made = l.convert().await;
    // One it was waiting for, one the playlist got since, and one from elsewhere.
    l.save(10, "Mira Vale - Dune.wav", &page("d")).await;
    let add = json!({ "url": "https://music.youtube.com/playlist?list=PLmade0up&si=x", "pages": [page("a"), page("e"), page("s")] });
    let r = l.ok("POST", "/api/playlist-albums/add", add).await;
    assert_eq!(r["album"]["album_id"], made["album"]["album_id"]);
    l.save(11, "Low Tide - Elm.wav", &page("e")).await;
    l.save(12, "Low Tide - Fern.wav", &page("f")).await;
    assert_eq!(
        l.albums().await,
        vec![
            // A song on a real album stays there.
            album("Coastline", &["7 Salt"]),
            album(
                "Evening Drive",
                &["1 Cedar", "2 Amber", "3 Birch", "4 Dune", "5 Elm"]
            ),
            album("Fern", &["null Fern"]),
        ]
    );
    // One that isn't an album.
    let other =
        json!({ "url": "https://www.youtube.com/playlist?list=PLother", "pages": [page("f")] });
    let r = l.ok("POST", "/api/playlist-albums/add", other).await;
    assert_eq!(r["album"], Value::Null);
}

#[tokio::test]
async fn songs_you_have_from_elsewhere_arent_added_twice() {
    let l = Lib::new().await;
    l.save(12, "Low Tide - Fern.wav", &page("f")).await;
    l.convert().await;
    let add = json!({ "url": LIST, "pages": [page("g")] });
    l.ok("POST", "/api/playlist-albums/add", add).await;
    // The playlist has another upload of Fern.
    let r = l
        .save(13, "Low Tide - Fern (Official Audio).wav", &page("g"))
        .await;
    assert_eq!(r["duplicate"], true);
    assert_eq!(
        l.albums().await[1],
        album(
            "Evening Drive",
            &["1 Cedar", "2 Amber", "3 Birch", "5 Fern"]
        )
    );
}

#[tokio::test]
async fn a_renamed_album_still_gets_the_playlists_songs() {
    let l = Lib::new().await;
    l.convert().await;
    for t in ["Amber", "Birch", "Cedar"] {
        let id = l.id(t).await;
        l.ok(
            "PUT",
            &format!("/api/tracks/{id}/tags"),
            json!({ "album": "Night Drive" }),
        )
        .await;
    }
    l.save(10, "Mira Vale - Dune.wav", &page("d")).await;
    assert_eq!(
        l.albums().await[1],
        album("Night Drive", &["1 Cedar", "2 Amber", "3 Birch", "4 Dune"])
    );
    assert_eq!(l.with_song_covers().await, ["Night Drive"]);
}

#[tokio::test]
async fn an_album_needs_a_name_and_songs() {
    let l = Lib::new().await;
    for body in [
        json!({ "title": " ", "artist": "x", "tracks": [1] }),
        json!({ "title": "x", "artist": "x", "tracks": [] }),
        json!({ "title": "x", "artist": "x", "tracks": [999_999] }),
    ] {
        let (st, _) = l
            .call("POST", "/api/playlist-albums", body.to_string())
            .await;
        assert_eq!(st, StatusCode::BAD_REQUEST);
    }
    let (st, _) = l.call("POST", "/api/playlist-albums/nope/undo", "").await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

/// A stand-in for yt-dlp: the playlist holds songs a, d and s, and any
/// song it's asked for is one second of sound named Dune.
#[cfg(unix)]
fn fake_ytdlp(data: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let dir = data.join("tools");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("yt-dlp.json"), r#"{"on":true,"version":"1"}"#).unwrap();
    std::fs::write(dir.join("next.wav"), wav(10)).unwrap();
    let entries: Vec<Value> = ["a", "d", "s"]
        .iter()
        .map(|p| json!({ "url": page(p), "title": p }))
        .collect();
    let list = json!({ "title": "Evening Drive", "playlist_count": 3, "entries": entries });
    std::fs::write(dir.join("list.json"), list.to_string()).unwrap();
    let script = r#"#!/bin/sh
here=$(dirname "$0")
while [ $# -gt 0 ]; do
  case "$1" in
    -J) exec cat "$here/list.json" ;;
    -o) out=$(echo "$2" | sed 's/%(ext)s/wav/'); shift ;;
  esac
  url=$1
  shift
done
cp "$here/next.wav" "$out"
echo "FMDONE {\"filepath\":\"$out\",\"title\":\"Dune\",\"artist\":\"Mira Vale\",\"webpage_url\":\"$url\"}"
"#;
    let tool = dir.join("yt-dlp");
    std::fs::write(&tool, script).unwrap();
    std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// Downloading the playlist again after it became an album: only the new song
/// is fetched, and it goes on that album.
#[cfg(unix)]
#[tokio::test]
async fn downloading_the_playlist_again_adds_to_the_album() {
    let l = Lib::new().await;
    assert!(l.data.path().join("tools/yt-dlp").exists());
    let made = l.convert().await;
    let r = l
        .ok("POST", "/api/downloads/playlist", json!({ "url": LIST }))
        .await;
    assert_eq!(r["count"], 3, "{r}");
    assert_eq!(r["already"], 2, "{r}");
    assert_eq!(r["album"]["album_id"], made["album"]["album_id"]);
    for _ in 0..200 {
        let (_, v) = l.call("GET", "/api/downloads", "").await;
        let jobs = v["jobs"].as_array().unwrap();
        assert!(jobs.iter().all(|j| j["state"] != "failed"), "{v}");
        if jobs.iter().all(|j| j["state"] == "done") {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(
        l.albums().await,
        vec![
            album("Coastline", &["7 Salt"]),
            album(
                "Evening Drive",
                &["1 Cedar", "2 Amber", "3 Birch", "4 Dune"]
            ),
        ]
    );
}

/// Several songs at once: ones you have, or that are already on the list, are
/// skipped, and one that can't be looked up by name is refused.
#[cfg(unix)]
#[tokio::test]
async fn downloading_several_songs_skips_the_ones_you_have() {
    let l = Lib::new().await;
    let songs = json!([
        // The same page, and the same name by the same artist.
        { "title": "Amber", "artist": "Mira Vale", "url": page("a") },
        { "title": "Birch (Official Video)", "artist": "Low Tide - Topic", "url": page("x") },
        { "title": "Dune", "artist": "Mira Vale", "url": page("d") },
        { "title": "Dune", "artist": "Mira Vale", "url": page("d") },
        { "title": " " },
    ]);
    let r = l
        .ok("POST", "/api/downloads/songs", json!({ "songs": songs }))
        .await;
    assert_eq!((&r["count"], &r["already"]), (&json!(1), &json!(2)), "{r}");
    assert_eq!(r["jobs"][0]["title"], "Dune");
    assert_eq!(r["lookups"], json!([]));
    for _ in 0..200 {
        let (_, v) = l.call("GET", "/api/downloads", "").await;
        if v["jobs"][0]["state"] == "done" {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    l.track("Dune").await;
    let many: Vec<Value> = (0..1001)
        .map(|i| json!({ "title": i.to_string() }))
        .collect();
    let (st, _) = l
        .call(
            "POST",
            "/api/downloads/songs",
            json!({ "songs": many }).to_string(),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let r = l.ok("DELETE", "/api/downloads", json!({})).await;
    assert_eq!(r["removed"], 0);
}

/// Stopped for now, a download waits until it's continued. A failed one can
/// be started again with all the others.
#[cfg(unix)]
#[tokio::test]
async fn downloads_stop_continue_and_try_again() {
    let l = Lib::new().await;
    let state = |want: &'static str| {
        let l = &l;
        async move {
            for _ in 0..200 {
                let (_, v) = l.call("GET", "/api/downloads", "").await;
                if v["jobs"][0]["state"] == want {
                    return v;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            panic!("never {want}");
        }
    };
    l.ok("POST", "/api/downloads/pause", json!({ "paused": true }))
        .await;
    let song = l.data.path().join("tools/next.wav");
    let away = l.data.path().join("tools/away.wav");
    std::fs::rename(&song, &away).unwrap();
    l.ok("POST", "/api/downloads", json!({ "url": page("d") }))
        .await;
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    let v = state("queued").await;
    assert_eq!(v["paused"], true, "{v}");
    l.ok("POST", "/api/downloads/pause", json!({ "paused": false }))
        .await;
    let v = state("failed").await;
    assert_eq!(v["paused"], false, "{v}");
    std::fs::rename(&away, &song).unwrap();
    let r = l.ok("POST", "/api/downloads/retry", json!({})).await;
    assert_eq!(r["count"], 1, "{r}");
    let v = state("done").await;
    assert_eq!(v["jobs"].as_array().unwrap().len(), 1, "{v}");
    l.track("Dune").await;
}
