//! The library file kept with the music, adding songs, and a reinstall that
//! finds its songs, ids and library id again.

use std::path::Path;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use fluidmusic_core::tags::{Track, read_track, write_track};
use fluidmusic_server::config::Config;
use fluidmusic_server::{AppState, app, open_state};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

fn wav(seconds: u32, seed: u8) -> Vec<u8> {
    let (rate, ch, bits) = (8_000u32, 1u16, 16u16);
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
    b.extend((0..data).map(|i| (i % 251) as u8 ^ seed));
    b
}

fn song(path: &Path, seed: u8, title: &str, artist: &str, album: &str, n: u32) {
    std::fs::write(path, wav(1, seed)).unwrap();
    let t = read_track(path).unwrap();
    write_track(&Track {
        title: Some(title.into()),
        artist: Some(artist.into()),
        album: Some(album.into()),
        track_no: Some(n),
        ..t
    })
    .unwrap();
}

fn start(data: &Path, music: &Path) -> (AppState, String) {
    let config = Config {
        libraries: vec![music.to_path_buf()],
        data_dir: data.to_path_buf(),
        web_dir: None,
        ..Config::default()
    };
    let state = open_state(config).unwrap();
    let token = std::fs::read_to_string(data.join("admin-token"))
        .unwrap()
        .trim()
        .to_owned();
    (state, token)
}

async fn call(
    s: &AppState,
    token: &str,
    method: &str,
    uri: &str,
    body: Body,
    json_body: bool,
) -> (StatusCode, Value) {
    let mut req = Request::builder()
        .method(method)
        .uri(uri)
        .header(header::AUTHORIZATION, format!("Bearer {token}"));
    if json_body {
        req = req.header(header::CONTENT_TYPE, "application/json");
    }
    let resp = app(s.clone())
        .oneshot(req.body(body).unwrap())
        .await
        .unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn get(s: &AppState, t: &str, uri: &str) -> (StatusCode, Value) {
    call(s, t, "GET", uri, Body::empty(), false).await
}

async fn send(s: &AppState, t: &str, method: &str, uri: &str, v: Value) -> (StatusCode, Value) {
    call(s, t, method, uri, Body::from(v.to_string()), true).await
}

fn ids_by_title(v: &Value) -> Vec<(String, i64)> {
    let mut out: Vec<(String, i64)> = v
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

#[tokio::test(flavor = "multi_thread")]
async fn library_file_survives_a_reinstall() {
    let music = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(music.path().join("Harbor Lights/Salt")).unwrap();
    song(
        &music.path().join("Harbor Lights/Salt/01.wav"),
        1,
        "Low Tide",
        "Harbor Lights",
        "Salt",
        1,
    );
    song(
        &music.path().join("Harbor Lights/Salt/02.wav"),
        2,
        "Static Bloom",
        "Harbor Lights",
        "Salt",
        2,
    );

    let (s, t) = start(data.path(), music.path());
    let library_id = s.inner.server_id();
    let (st, v) = send(&s, &t, "POST", "/api/scan", json!({})).await;
    assert_eq!(st, StatusCode::OK, "{v}");

    // The library file is next to the music.
    let lf = music.path().join(".fluidmusic/fluidmusic-library.json");
    let file: Value = serde_json::from_slice(&std::fs::read(&lf).unwrap()).unwrap();
    assert_eq!(file["format"], "fluidmusic-library");
    assert_eq!(file["library_id"], library_id.as_str());
    assert_eq!(file["songs"].as_array().unwrap().len(), 2);
    let (st, v) = get(&s, &t, "/api/library-file").await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["path"], lf.to_string_lossy().as_ref());
    assert_eq!(
        (v["songs"].as_u64(), v["custom"].as_bool()),
        (Some(2), Some(false))
    );
    assert_eq!(v["add_to"], music.path().to_string_lossy().as_ref());

    // Adding a song files it by artist and album.
    let new = tempfile::tempdir().unwrap();
    let up = new.path().join("download.wav");
    song(&up, 3, "Quiet Ferry", "Paper Lanterns", "Night Ferry", 4);
    let bytes = std::fs::read(&up).unwrap();
    let (st, v) = call(
        &s,
        &t,
        "POST",
        "/api/songs?name=download.wav",
        Body::from(bytes.clone()),
        false,
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    assert_eq!(v["path"], "Paper Lanterns/Night Ferry/04 Quiet Ferry.wav");
    assert_eq!(v["duplicate"], false);
    assert!(
        music
            .path()
            .join("Paper Lanterns/Night Ferry/04 Quiet Ferry.wav")
            .is_file()
    );
    assert_eq!(v["track"]["title"], "Quiet Ferry");
    // The same file again is recognised, not copied twice.
    let (st, v) = call(
        &s,
        &t,
        "POST",
        "/api/songs?name=again.wav",
        Body::from(bytes),
        false,
    )
    .await;
    assert_eq!(
        (st, v["duplicate"].as_bool()),
        (StatusCode::OK, Some(true)),
        "{v}"
    );
    assert!(
        !music
            .path()
            .join("Paper Lanterns/Night Ferry/04 Quiet Ferry (2).wav")
            .exists()
    );
    // Only songs.
    let (st, _) = call(
        &s,
        &t,
        "POST",
        "/api/songs?name=notes.txt",
        Body::from("hi"),
        false,
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = call(
        &s,
        &t,
        "POST",
        "/api/songs?name=bad.mp3",
        Body::from("not audio"),
        false,
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(
        std::fs::read_dir(music.path().join(".fluidmusic/incoming"))
            .unwrap()
            .count(),
        0,
        "nothing left behind"
    );

    // An edit is remembered in the library file.
    let (_, tracks) = get(&s, &t, "/api/tracks").await;
    let before = ids_by_title(&tracks);
    assert_eq!(before.len(), 3);
    let bloom = before.iter().find(|(n, _)| n == "Static Bloom").unwrap().1;
    let (st, v) = send(
        &s,
        &t,
        "PUT",
        &format!("/api/tracks/{bloom}/tags"),
        json!({"title": "Static Bloom (Live)"}),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let file: Value = serde_json::from_slice(&std::fs::read(&lf).unwrap()).unwrap();
    let rec = file["songs"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["id"] == bloom)
        .unwrap()
        .clone();
    assert_eq!(rec["edits"]["title"], "Static Bloom (Live)");
    assert_eq!(rec["path"], "Harbor Lights/Salt/02.wav");

    // Keep it in another folder (a synced folder, say).
    let synced = tempfile::tempdir().unwrap();
    let (st, v) = send(
        &s,
        &t,
        "PUT",
        "/api/library-file",
        json!({"location": synced.path()}),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let moved = std::fs::canonicalize(synced.path())
        .unwrap()
        .join("fluidmusic-library.json");
    assert!(moved.is_file());
    assert_eq!(v["custom"], true);
    let pointer: Value = serde_json::from_slice(
        &std::fs::read(music.path().join(".fluidmusic/library-location.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(pointer["path"], moved.to_string_lossy().as_ref());
    let (st, _) = send(
        &s,
        &t,
        "PUT",
        "/api/library-file",
        json!({"location": "/no/such/folder"}),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = send(
        &s,
        &t,
        "PUT",
        "/api/library-file",
        json!({"add_to": "/somewhere/else"}),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // The song file is lost and the app is reinstalled (its data is gone).
    std::fs::remove_file(music.path().join("Harbor Lights/Salt/01.wav")).unwrap();
    drop(s);
    let data2 = tempfile::tempdir().unwrap();
    let (s2, t2) = start(data2.path(), music.path());
    assert_ne!(s2.inner.server_id(), library_id);
    let (st, _) = send(&s2, &t2, "POST", "/api/scan", json!({})).await;
    assert_eq!(st, StatusCode::OK);
    // The same library id, so likes and playlists in profiles still match...
    assert_eq!(s2.inner.server_id(), library_id);
    let (_, v) = get(&s2, &t2, "/api/health").await;
    assert_eq!(v["id"], library_id.as_str());
    // ...and the same song ids.
    let (_, tracks) = get(&s2, &t2, "/api/tracks").await;
    let after = ids_by_title(&tracks);
    let expected: Vec<(String, i64)> = before
        .iter()
        .filter(|(n, _)| n != "Low Tide")
        .map(|(n, id)| {
            (
                if n == "Static Bloom" {
                    "Static Bloom (Live)".into()
                } else {
                    n.clone()
                },
                *id,
            )
        })
        .collect();
    let mut expected = expected;
    expected.sort();
    assert_eq!(after, expected);
    // It found the library file in the synced folder through the pointer,
    // and still knows the lost song.
    let (_, v) = get(&s2, &t2, "/api/library-file").await;
    assert_eq!(v["missing"], 1, "{v}");

    // The lost song is put back (downloaded again): it gets its old id.
    let low = before.iter().find(|(n, _)| n == "Low Tide").unwrap().1;
    song(
        &music.path().join("Low Tide.wav"),
        1,
        "Low Tide",
        "Harbor Lights",
        "Salt",
        1,
    );
    send(&s2, &t2, "POST", "/api/scan", json!({})).await;
    let (_, tracks) = get(&s2, &t2, "/api/tracks").await;
    assert!(ids_by_title(&tracks).contains(&("Low Tide".into(), low)));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_songs_visual_is_kept_in_the_library_file() {
    let music = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    song(
        &music.path().join("01.wav"),
        1,
        "Low Tide",
        "Harbor Lights",
        "Salt",
        1,
    );
    let (s, t) = start(data.path(), music.path());
    let (st, v) = send(&s, &t, "POST", "/api/scan", json!({})).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, v) = get(&s, &t, "/api/tracks?limit=10").await;
    let id = v.as_array().unwrap()[0]["id"].as_i64().unwrap();

    // Nothing chosen yet, and the file doesn't mention it.
    let (st, v) = get(&s, &t, "/api/visuals").await;
    assert_eq!((st, v["visuals"].clone()), (StatusCode::OK, json!({})));
    let lf = music.path().join(".fluidmusic/fluidmusic-library.json");
    assert!(!std::fs::read_to_string(&lf).unwrap().contains("\"visual\""));

    let (st, v) = send(
        &s,
        &t,
        "PUT",
        &format!("/api/tracks/{id}/visual"),
        json!({ "visual": "pulse" }),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["visual"], "Pulse");
    let (_, v) = get(&s, &t, "/api/visuals").await;
    assert_eq!(v["visuals"][id.to_string()], "Pulse");
    let file: Value = serde_json::from_slice(&std::fs::read(&lf).unwrap()).unwrap();
    assert_eq!(file["songs"][0]["visual"], "Pulse");

    let (st, _) = send(
        &s,
        &t,
        "PUT",
        &format!("/api/tracks/{id}/visual"),
        json!({ "visual": "Lasers" }),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, _) = send(
        &s,
        &t,
        "PUT",
        "/api/tracks/9999/visual",
        json!({ "visual": "Bars" }),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // A reinstall (new app data) gets the song's visual back from the file.
    drop(s);
    let data2 = tempfile::tempdir().unwrap();
    let (s, t) = start(data2.path(), music.path());
    let (st, _) = send(&s, &t, "POST", "/api/scan", json!({})).await;
    assert_eq!(st, StatusCode::OK);
    let (_, v) = get(&s, &t, "/api/visuals").await;
    assert_eq!(
        v["visuals"][id.to_string()],
        "Pulse",
        "{v} {}",
        std::fs::read_to_string(&lf).unwrap()
    );

    // Back to the app's own setting.
    let (st, v) = send(
        &s,
        &t,
        "PUT",
        &format!("/api/tracks/{id}/visual"),
        json!({ "visual": null }),
    )
    .await;
    assert_eq!((st, v["visual"].clone()), (StatusCode::OK, Value::Null));
    let (_, v) = get(&s, &t, "/api/visuals").await;
    assert_eq!(v["visuals"], json!({}));
}

#[tokio::test(flavor = "multi_thread")]
async fn edits_and_hidden_files_work_when_files_cant_be_written() {
    let music = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    // A WAV with an .mp3 name: it plays and is read, but its tags can't be written.
    std::fs::write(
        music.path().join("Night Drive - Harbor Lights.mp3"),
        wav(1, 7),
    )
    .unwrap();
    std::fs::write(music.path().join("voice memo.wav"), wav(1, 9)).unwrap();
    let (s, t) = start(data.path(), music.path());
    let (st, v) = send(&s, &t, "POST", "/api/scan", json!({})).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, tracks) = get(&s, &t, "/api/tracks").await;
    let ids = ids_by_title(&tracks);
    assert_eq!(
        ids.iter().map(|x| x.0.as_str()).collect::<Vec<_>>(),
        ["Harbor Lights", "voice memo"],
        "untagged songs are named from their file"
    );
    let song_id = ids[0].1;
    let memo = ids[1].1;

    // The edit can't go into the file, so the library keeps it.
    let (st, v) = send(
        &s,
        &t,
        "PUT",
        &format!("/api/tracks/{song_id}/tags"),
        json!({"title": "Harbor Lights (Night Drive)", "album": "Salt", "year": 2019}),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["saved_in"], "library");
    assert_eq!(v["track"]["title"], "Harbor Lights (Night Drive)");
    assert_eq!(v["track"]["album"], "Salt");
    let (_, albums) = get(&s, &t, "/api/albums").await;
    let mut titles: Vec<_> = albums
        .as_array()
        .unwrap()
        .iter()
        .map(|a| (a["title"].as_str().unwrap(), a["single"].as_bool().unwrap()))
        .collect();
    titles.sort();
    // The untagged memo still gets an album of its own: a single.
    assert_eq!(titles, [("Salt", false), ("voice memo", true)]);
    // A rescan keeps it.
    send(&s, &t, "POST", "/api/scan", json!({})).await;
    let (_, v) = get(&s, &t, &format!("/api/tracks/{song_id}")).await;
    assert_eq!(v["title"], "Harbor Lights (Night Drive)", "{v}");

    // Hide the voice memo: it leaves the library and stays out.
    let (st, v) = send(&s, &t, "POST", "/api/hidden", json!({"track_id": memo})).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    send(&s, &t, "POST", "/api/scan", json!({})).await;
    let (_, tracks) = get(&s, &t, "/api/tracks").await;
    assert_eq!(tracks.as_array().unwrap().len(), 1);
    let (_, hidden) = get(&s, &t, "/api/hidden").await;
    let list = hidden["hidden"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["name"], "voice memo.wav");
    let memo_path = list[0]["path"].as_str().unwrap().to_owned();
    let lf = music.path().join(".fluidmusic/fluidmusic-library.json");
    let file: Value = serde_json::from_slice(&std::fs::read(&lf).unwrap()).unwrap();
    assert_eq!(file["hidden"][0]["path"], "voice memo.wav", "{file}");

    // A reinstall hides it again.
    drop(s);
    let data2 = tempfile::tempdir().unwrap();
    let (s2, t2) = start(data2.path(), music.path());
    send(&s2, &t2, "POST", "/api/scan", json!({})).await;
    let (_, tracks) = get(&s2, &t2, "/api/tracks").await;
    assert_eq!(tracks.as_array().unwrap().len(), 1, "{tracks}");
    let (_, v) = get(&s2, &t2, &format!("/api/tracks/{song_id}")).await;
    assert_eq!(
        v["title"], "Harbor Lights (Night Drive)",
        "the edit came back: {v}"
    );

    // Unhide it: it's back at once.
    let uri = format!(
        "/api/hidden?path={}",
        url::form_urlencoded::byte_serialize(memo_path.as_bytes()).collect::<String>()
    );
    let (st, v) = call(&s2, &t2, "DELETE", &uri, Body::empty(), false).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, tracks) = get(&s2, &t2, "/api/tracks").await;
    assert_eq!(tracks.as_array().unwrap().len(), 2);
    let (_, hidden) = get(&s2, &t2, "/api/hidden").await;
    assert!(hidden["hidden"].as_array().unwrap().is_empty());
}
