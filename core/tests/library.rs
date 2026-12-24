//! Scan + database rescan, update and removal.

mod common;

use std::fs::{self, File};
use std::time::{Duration, SystemTime};

use common::*;
use fluidmusic_core::db::Library;
use fluidmusic_core::tags::{Track, read_track, write_track};

fn bump_mtime(path: &std::path::Path) {
    // Make the change visible even on filesystems with coarse timestamps.
    let f = File::options().write(true).open(path).unwrap();
    f.set_modified(SystemTime::now() + Duration::from_secs(10))
        .unwrap();
}

fn tag(path: &std::path::Path, title: &str, artist: &str, album: &str) {
    let t = read_track(path).unwrap();
    write_track(&Track {
        title: Some(title.into()),
        artist: Some(artist.into()),
        album: Some(album.into()),
        album_artist: None,
        ..t
    })
    .unwrap();
}

/// Uses self-generated WAVs, so it runs with or without ffmpeg.
#[test]
fn rescan_adds_updates_and_removes() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    fs::create_dir_all(root.join("Album A")).unwrap();
    fs::create_dir_all(root.join(".trash")).unwrap();
    let a1 = root.join("Album A/01.wav");
    let a2 = root.join("Album A/02.wav");
    let b1 = root.join("b1.wav");
    for p in [&a1, &a2, &b1, &root.join(".trash/old.wav")] {
        write_plain_wav(p, 1);
    }
    fs::write(root.join("cover.jpg"), b"not audio").unwrap();
    tag(&a1, "One", "Test Artist", "Album A");
    tag(&a2, "Two", "Test Artist", "Album A");
    tag(&b1, "Solo", "Other Artist", "Single B");

    let db_dir = tempfile::tempdir().unwrap();
    let mut lib = Library::open(&db_dir.path().join("library.sqlite")).unwrap();

    // First scan: everything visible is added, hidden folder ignored.
    let r = lib.rescan(root).unwrap();
    assert_eq!(
        (r.added, r.updated, r.unchanged, r.removed),
        (3, 0, 0, 0),
        "{r:?}"
    );
    assert!(r.failed.is_empty(), "{:?}", r.failed);
    assert_eq!(lib.counts().unwrap(), (3, 2, 2));
    let row = lib.track_by_path(&a1).unwrap().unwrap();
    assert_eq!(row.track.title.as_deref(), Some("One"));
    assert_eq!(row.track.artist.as_deref(), Some("Test Artist"));
    assert_eq!(row.track.album.as_deref(), Some("Album A"));
    assert_eq!(row.track.album_artist.as_deref(), Some("Test Artist"));
    assert_eq!(row.track.codec, "PCM");
    assert_eq!(row.track.duration_ms, 1000);

    // Second scan: nothing changed.
    let r = lib.rescan(root).unwrap();
    assert_eq!(
        (r.added, r.updated, r.unchanged, r.removed),
        (0, 0, 3, 0),
        "{r:?}"
    );

    // Retag one file: it is updated in place (same row id).
    tag(&a2, "Two (Remastered)", "Test Artist", "Album A");
    bump_mtime(&a2);
    let id_before = lib.track_by_path(&a2).unwrap().unwrap().id;
    let r = lib.rescan(root).unwrap();
    assert_eq!(
        (r.added, r.updated, r.unchanged, r.removed),
        (0, 1, 2, 0),
        "{r:?}"
    );
    let row = lib.track_by_path(&a2).unwrap().unwrap();
    assert_eq!(row.id, id_before);
    assert_eq!(row.track.title.as_deref(), Some("Two (Remastered)"));

    // Delete a file: its row goes, and its now-empty album and artist too.
    fs::remove_file(&b1).unwrap();
    let r = lib.rescan(root).unwrap();
    assert_eq!(
        (r.added, r.updated, r.unchanged, r.removed),
        (0, 0, 2, 1),
        "{r:?}"
    );
    assert!(lib.track_by_path(&b1).unwrap().is_none());
    assert_eq!(lib.counts().unwrap(), (2, 1, 1));

    // A new file shows up.
    let a3 = root.join("Album A/03.wav");
    write_plain_wav(&a3, 1);
    let r = lib.rescan(root).unwrap();
    assert_eq!((r.added, r.unchanged), (1, 2), "{r:?}");
    // Untagged file: indexed with its file name as the title, no artist/album.
    let row = lib.track_by_path(&a3).unwrap().unwrap();
    assert_eq!(row.track.title.as_deref(), Some("03"));
    assert_eq!(row.track.artist, None);
    assert_eq!(lib.counts().unwrap(), (3, 1, 1));
}

#[test]
fn rescan_only_removes_rows_under_its_root() {
    let one = tempfile::tempdir().unwrap();
    let two = tempfile::tempdir().unwrap();
    write_plain_wav(&one.path().join("a.wav"), 1);
    write_plain_wav(&two.path().join("b.wav"), 1);
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(one.path()).unwrap();
    lib.rescan(two.path()).unwrap();
    assert_eq!(lib.counts().unwrap().0, 2);
    fs::remove_file(one.path().join("a.wav")).unwrap();
    let r = lib.rescan(two.path()).unwrap();
    assert_eq!(r.removed, 0);
    let r = lib.rescan(one.path()).unwrap();
    assert_eq!(r.removed, 1);
    assert_eq!(lib.counts().unwrap().0, 1);
}

#[test]
fn rescan_reports_unreadable_files() {
    let music = tempfile::tempdir().unwrap();
    fs::write(music.path().join("broken.flac"), b"not really flac").unwrap();
    write_plain_wav(&music.path().join("ok.wav"), 1);
    let mut lib = Library::open_in_memory().unwrap();
    let r = lib.rescan(music.path()).unwrap();
    assert_eq!(r.added, 1);
    assert_eq!(r.failed.len(), 1);
    assert!(r.failed[0].0.ends_with("broken.flac"));
}

/// Mixed real formats from ffmpeg, if available.
#[test]
fn rescan_generated_formats() {
    let music = tempfile::tempdir().unwrap();
    let mut made = 0;
    for (i, fmt) in FORMATS.iter().enumerate() {
        if generate(music.path(), fmt, &format!("t{i}")).is_some() {
            made += 1;
        }
    }
    if made == 0 {
        println!("SKIP rescan_generated_formats: no fixtures could be generated");
        return;
    }
    let mut lib = Library::open_in_memory().unwrap();
    let r = lib.rescan(music.path()).unwrap();
    assert_eq!(r.added, made, "{r:?}");
    assert!(r.failed.is_empty(), "{:?}", r.failed);
    // All share artist "Test Artist" and album "Test Album"; WAV has no album
    // artist so it groups under the track artist.
    let (tracks, _albums, artists) = lib.counts().unwrap();
    assert_eq!(tracks as usize, made);
    assert!(artists >= 1);
}

#[test]
fn browse_and_search() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let files = [
        (
            "a1.wav",
            "Low Tide Letters",
            "Harbor Lights",
            "Salt & Static",
            1,
        ),
        (
            "a2.wav",
            "Static Bloom",
            "Harbor Lights",
            "Salt & Static",
            2,
        ),
        (
            "b1.wav",
            "Orbit for Two",
            "Mira Okafor",
            "Paper Satellites",
            1,
        ),
        (
            "c1.wav",
            "100% Pure_Tone",
            "Mira Okafor",
            "Glass Orchard",
            1,
        ),
    ];
    for (f, title, artist, album, n) in files {
        let p = root.join(f);
        write_plain_wav(&p, 1);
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
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(root).unwrap();

    let stats = lib.stats().unwrap();
    assert_eq!((stats.tracks, stats.albums, stats.artists), (4, 3, 2));
    assert_eq!(stats.duration_ms, 4000);

    let albums = lib.albums().unwrap();
    let titles: Vec<_> = albums.iter().map(|a| a.title.as_str()).collect();
    assert_eq!(
        titles,
        ["Salt & Static", "Glass Orchard", "Paper Satellites"]
    );
    let salt = &albums[0];
    assert_eq!(salt.track_count, 2);
    assert_eq!(salt.album_artist.as_deref(), Some("Harbor Lights"));

    let fluidmusic_core::db::AlbumDetail { album, tracks } = lib.album(salt.id).unwrap().unwrap();
    assert_eq!(album.duration_ms, 2000);
    let names: Vec<_> = tracks
        .iter()
        .map(|t| t.track.title.clone().unwrap())
        .collect();
    assert_eq!(names, ["Low Tide Letters", "Static Bloom"]);
    assert!(lib.album(9999).unwrap().is_none());

    let artists = lib.artists().unwrap();
    assert_eq!(artists.len(), 2);
    let mira = artists.iter().find(|a| a.name == "Mira Okafor").unwrap();
    let d = lib.artist(mira.id).unwrap().unwrap();
    let (mira_albums, mira_tracks) = (d.albums, d.tracks);
    assert_eq!((mira_albums.len(), mira_tracks.len()), (2, 2));

    let r = lib.search("static", 50).unwrap();
    assert_eq!(r.tracks.len(), 2); // "Static Bloom" + album "Salt & Static"
    assert_eq!(r.albums.len(), 1);
    assert!(r.artists.is_empty());
    let r = lib.search("mira", 50).unwrap();
    assert_eq!((r.artists.len(), r.albums.len(), r.tracks.len()), (1, 2, 2));
    // LIKE wildcards are matched literally.
    assert_eq!(lib.search("100%", 50).unwrap().tracks.len(), 1);
    assert_eq!(lib.search("e_T", 50).unwrap().tracks.len(), 1);
    assert_eq!(lib.search("%", 50).unwrap().tracks.len(), 1);
    assert!(lib.search("   ", 50).unwrap().tracks.is_empty());
    // The title and artist together, half typed, or with a typo.
    let first = |q: &str| {
        let r = lib.search(q, 50).unwrap();
        r.tracks.first().and_then(|t| t.track.title.clone())
    };
    for q in [
        "static bloom",
        "Static Bloom harbor lights",
        "harbor static bl",
        "statc bloom",
        "staticbloom",
        "satic blom harbor",
    ] {
        assert_eq!(first(q).as_deref(), Some("Static Bloom"), "{q}");
    }
    assert_eq!(first("static zebra"), None);
    assert_eq!(lib.search("mira okafro", 50).unwrap().artists.len(), 1);
    assert_eq!(lib.search("static", 1).unwrap().tracks.len(), 1);

    let page = lib.tracks(2, 1).unwrap();
    assert_eq!(page.len(), 2);
    let one = lib.track(page[0].id).unwrap().unwrap();
    assert_eq!(one, page[0]);
    // The path is never serialized.
    let json = serde_json::to_string(&one).unwrap();
    assert!(!json.contains(root.to_str().unwrap()), "{json}");
    assert!(json.contains("\"title\""));
}

#[test]
fn finds_music_videos_and_links_them_to_songs() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let song = root.join("01.wav");
    write_plain_wav(&song, 1);
    tag(&song, "Low Tide Letters", "Harbor Lights", "Salt & Static");
    // Not a real video: the name gives artist and title.
    fs::write(
        root.join("Harbor Lights - Low Tide Letters (Official Video).mkv"),
        b"made-up",
    )
    .unwrap();
    fs::write(root.join("Someone - Unknown Song.webm"), b"made-up").unwrap();
    let db_dir = tempfile::tempdir().unwrap();
    let mut lib = Library::open(&db_dir.path().join("library.sqlite")).unwrap();
    lib.rescan(root).unwrap();
    let v = lib.videos().unwrap();
    assert_eq!(v.len(), 2);
    let linked = v
        .iter()
        .find(|v| v.artist.as_deref() == Some("Harbor Lights"))
        .unwrap();
    let song_id = lib.track_by_path(&song).unwrap().unwrap().id;
    assert_eq!(linked.track_id, Some(song_id));
    assert!(v.iter().any(|v| v.track_id.is_none()));
    // Removing a video file removes it on the next scan.
    fs::remove_file(root.join("Someone - Unknown Song.webm")).unwrap();
    lib.rescan(root).unwrap();
    assert_eq!(lib.videos().unwrap().len(), 1);
}

#[test]
fn untagged_and_mislabelled_files_still_become_songs() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    // A WAV saved with an .mp3 name, the way some download sites do it.
    let wrong = root.join("Night Drive - Harbor Lights.mp3");
    write_plain_wav(&wrong, 1);
    write_plain_wav(&root.join("07. Low Tide.wav"), 1);
    let mut lib = Library::open_in_memory().unwrap();
    let r = lib.rescan(root).unwrap();
    assert_eq!(r.added, 2, "{r:?}");
    assert!(r.failed.is_empty(), "{:?}", r.failed);
    let row = lib.track_by_path(&wrong).unwrap().unwrap();
    assert_eq!(row.track.title.as_deref(), Some("Harbor Lights"));
    assert_eq!(row.track.artist.as_deref(), Some("Night Drive"));
    assert_eq!(row.track.codec, "PCM");
    let row = lib
        .track_by_path(&root.join("07. Low Tide.wav"))
        .unwrap()
        .unwrap();
    assert_eq!(row.track.title.as_deref(), Some("Low Tide"));
}

#[test]
fn hidden_files_stay_out_until_unhidden() {
    use fluidmusic_core::db::HiddenFile;
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let memo = root.join("voice memo.wav");
    write_plain_wav(&memo, 1);
    write_plain_wav(&root.join("song.wav"), 1);
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(root).unwrap();
    assert_eq!(lib.counts().unwrap().0, 2);
    lib.hide(&HiddenFile {
        path: memo.clone(),
        title: Some("voice memo".into()),
        artist: None,
        hidden_at: 1,
    })
    .unwrap();
    assert_eq!(lib.counts().unwrap().0, 1);
    bump_mtime(&memo);
    lib.rescan(root).unwrap();
    assert!(lib.track_by_path(&memo).unwrap().is_none());
    assert!(lib.refresh_file(&memo).unwrap().is_none());
    assert_eq!(lib.hidden().unwrap().len(), 1);
    assert!(lib.unhide(&memo).unwrap());
    assert!(lib.track_by_path(&memo).unwrap().is_some());
    assert!(lib.hidden().unwrap().is_empty());
}

#[test]
fn kept_edits_apply_when_a_file_cant_be_written() {
    let music = tempfile::tempdir().unwrap();
    let song = music.path().join("track.wav");
    write_plain_wav(&song, 1);
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(music.path()).unwrap();
    let edits: std::collections::BTreeMap<String, serde_json::Value> = [
        ("title".to_owned(), serde_json::json!("Real Title")),
        ("album".to_owned(), serde_json::json!("Real Album")),
    ]
    .into();
    lib.set_override(&song, &edits).unwrap();
    lib.refresh_file(&song).unwrap();
    let row = lib.track_by_path(&song).unwrap().unwrap();
    assert_eq!(row.track.title.as_deref(), Some("Real Title"));
    assert_eq!(row.track.album.as_deref(), Some("Real Album"));
    // A rescan that reads the file again keeps them.
    bump_mtime(&song);
    lib.rescan(music.path()).unwrap();
    let row = lib.track_by_path(&song).unwrap().unwrap();
    assert_eq!(row.track.title.as_deref(), Some("Real Title"));
    lib.clear_override(&song).unwrap();
    lib.refresh_file(&song).unwrap();
    let row = lib.track_by_path(&song).unwrap().unwrap();
    assert_eq!(row.track.title.as_deref(), Some("track"));
}
