//! The library file: ids, edits and missing songs survive a new database and
//! a lost file.

mod common;

use std::fs;
use std::path::Path;

use common::*;
use fluidmusic_core::db::Library;
use fluidmusic_core::portable::{self, LibraryFile};
use fluidmusic_core::tags::{Track, read_track, write_track};

fn song(path: &Path, title: &str, artist: &str, album: &str, n: u32) {
    write_plain_wav(path, 1);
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

fn id_of(lib: &Library, title: &str) -> i64 {
    lib.tracks(u32::MAX, 0)
        .unwrap()
        .into_iter()
        .find(|t| t.track.title.as_deref() == Some(title))
        .unwrap_or_else(|| panic!("{title} not in the library"))
        .id
}

#[test]
fn ids_and_edits_survive_a_new_database_and_a_lost_file() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path().to_path_buf();
    let roots = vec![root.clone()];
    fs::create_dir_all(root.join("Harbor Lights/Salt")).unwrap();
    let a = root.join("Harbor Lights/Salt/01 Low Tide.wav");
    let b = root.join("Harbor Lights/Salt/02 Static Bloom.wav");
    let c = root.join("Mira Vale - Orbit.wav");
    song(&a, "Low Tide", "Harbor Lights", "Salt", 1);
    song(&b, "Static Bloom", "Harbor Lights", "Salt", 2);
    song(&c, "Orbit", "Mira Vale", "Paper", 1);
    fs::write(root.join("Harbor Lights/Salt/cover.jpg"), b"made-up").unwrap();

    // First run.
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(&root).unwrap();
    let mut file = LibraryFile::default();
    let r = portable::reconcile(&mut lib, &mut file, &roots, 100).unwrap();
    assert_eq!((r.added, r.restored, r.missing), (3, 0, 0), "{r:?}");
    let ids = (
        id_of(&lib, "Low Tide"),
        id_of(&lib, "Static Bloom"),
        id_of(&lib, "Orbit"),
    );
    let low = file.songs.iter().find(|s| s.id == ids.0).unwrap();
    assert_eq!(low.path, "Harbor Lights/Salt/01 Low Tide.wav");
    assert_eq!(low.artwork.as_deref(), Some("Harbor Lights/Salt/cover.jpg"));
    assert!(low.fingerprint.starts_with("sha256:"));
    assert_eq!(low.added_at, 100);

    // An edit made in FluidMusic is written to the file and recorded.
    let mut t = read_track(&b).unwrap();
    t.title = Some("Static Bloom (Live)".into());
    write_track(&t).unwrap();
    lib.refresh_file(&b).unwrap();
    file.songs
        .iter_mut()
        .find(|s| s.id == ids.1)
        .unwrap()
        .record_edits(&serde_json::json!({"title": "Static Bloom (Live)"}));
    portable::reconcile(&mut lib, &mut file, &roots, 110).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let saved = dir.path().join("library.json");
    portable::save(&saved, &file).unwrap();

    // Reinstall: a new database, and a new song that sorts first, so the
    // scan hands out different ids.
    song(
        &root.join("000 Intro.wav"),
        "Intro",
        "Mira Vale",
        "Paper",
        0,
    );
    let mut lib2 = Library::open_in_memory().unwrap();
    lib2.rescan(&root).unwrap();
    assert_ne!(id_of(&lib2, "Low Tide"), ids.0, "the test needs new ids");
    let mut file2 = portable::load(&saved).unwrap().unwrap();
    let r = portable::reconcile(&mut lib2, &mut file2, &roots, 200).unwrap();
    assert_eq!(id_of(&lib2, "Low Tide"), ids.0);
    assert_eq!(id_of(&lib2, "Static Bloom (Live)"), ids.1);
    assert_eq!(id_of(&lib2, "Orbit"), ids.2);
    assert_eq!((r.added, r.missing), (1, 0), "{r:?}");
    let intro = id_of(&lib2, "Intro");
    assert!(![ids.0, ids.1, ids.2].contains(&intro));
    assert!(r.reapply.is_empty());

    // The edited file is lost...
    fs::remove_file(&b).unwrap();
    lib2.rescan(&root).unwrap();
    let r = portable::reconcile(&mut lib2, &mut file2, &roots, 300).unwrap();
    assert_eq!(r.missing, 1);
    let gone = file2.songs.iter().find(|s| s.id == ids.1).unwrap();
    assert_eq!(gone.missing_since, Some(300));
    assert_eq!(gone.title.as_deref(), Some("Static Bloom (Live)"));

    // ...a new song arrives meanwhile and must not take its id...
    song(&root.join("Later.wav"), "Later", "Mira Vale", "Paper", 9);
    lib2.rescan(&root).unwrap();
    portable::reconcile(&mut lib2, &mut file2, &roots, 350).unwrap();
    assert_ne!(id_of(&lib2, "Later"), ids.1);

    // ...and it's downloaded again, under another name, without the edit.
    song(
        &root.join("Static Bloom (1).wav"),
        "Static Bloom",
        "Harbor Lights",
        "Salt",
        2,
    );
    lib2.rescan(&root).unwrap();
    let r = portable::reconcile(&mut lib2, &mut file2, &roots, 400).unwrap();
    assert_eq!(r.restored, 1, "{r:?}");
    assert_eq!(id_of(&lib2, "Static Bloom"), ids.1);
    assert_eq!(r.reapply.len(), 1);
    assert_eq!(r.reapply[0].title.as_deref(), Some("Static Bloom (Live)"));
    let back = file2.songs.iter().find(|s| s.id == ids.1).unwrap();
    assert_eq!(back.missing_since, None);
    assert_eq!(back.path, "Static Bloom (1).wav");
    assert_eq!(back.added_at, 100);
}
