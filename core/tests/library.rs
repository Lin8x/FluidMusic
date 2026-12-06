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
    // Untagged file: indexed with no title/artist/album.
    let row = lib.track_by_path(&a3).unwrap().unwrap();
    assert_eq!(row.track.title, None);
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
