//! Merging artists that are one artist under two names, renaming them and
//! what people fill in about them.

mod common;

use common::*;
use fluidmusic_core::db::{ArtistInfo, Library};
use fluidmusic_core::tags::{Track, read_track, write_track};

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

fn id_of(lib: &Library, name: &str) -> Option<i64> {
    lib.artists()
        .unwrap()
        .into_iter()
        .find(|a| a.name == name)
        .map(|a| a.id)
}

#[test]
fn merged_artists_stay_merged() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let files: Vec<_> = (1..=4).map(|i| root.join(format!("{i}.wav"))).collect();
    for f in &files {
        write_plain_wav(f, 1);
    }
    tag(&files[0], "Low Tide", "Harbor Lights", "Salt");
    tag(&files[1], "High Tide", "Harbor Lights", "Salt");
    tag(&files[2], "Low Tide", "Harbor Lights - Topic", "Salt");
    tag(&files[3], "Grid Lines", "Northbound Static", "Grid");

    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(root).unwrap();
    assert_eq!(lib.counts().unwrap(), (4, 3, 3));

    // Suggested as the same artist, keeping the one with more songs.
    let same = lib.same_artists().unwrap();
    assert_eq!(same.len(), 1, "{same:?}");
    assert_eq!(same[0].keep.name, "Harbor Lights");
    assert_eq!(same[0].merge.name, "Harbor Lights - Topic");

    let keep = id_of(&lib, "Harbor Lights").unwrap();
    let topic = id_of(&lib, "Harbor Lights - Topic").unwrap();
    let mut info = ArtistInfo {
        genre: Some("Indie".into()),
        ..ArtistInfo::default()
    };
    lib.set_artist_info("Harbor Lights - Topic", &info).unwrap();
    lib.set_artist_picture("Harbor Lights - Topic", Some(b"\x89PNG"))
        .unwrap();
    assert!(lib.merge_artists(topic, keep).unwrap());

    // One artist, one album, every song; details and picture carried over.
    assert_eq!(lib.counts().unwrap(), (4, 2, 2));
    let d = lib.artist(keep).unwrap().unwrap();
    assert_eq!(d.tracks.len(), 3);
    assert_eq!(d.albums.len(), 1);
    assert_eq!(d.aliases, vec!["Harbor Lights - Topic".to_owned()]);
    assert_eq!(d.info.genre.as_deref(), Some("Indie"));
    assert!(d.artist.has_picture);
    assert!(
        d.tracks
            .iter()
            .all(|t| t.track.artist.as_deref() == Some("Harbor Lights"))
    );
    assert!(lib.same_artists().unwrap().is_empty());
    // Searching the old name finds the artist.
    assert_eq!(lib.search("Topic", 10).unwrap().artists[0].id, keep);

    // A song that comes in later under the other name joins them too.
    let new = root.join("5.wav");
    write_plain_wav(&new, 1);
    tag(&new, "Undertow", "Harbor Lights - Topic", "Salt");
    lib.rescan(root).unwrap();
    assert_eq!(lib.counts().unwrap(), (5, 2, 2));
    assert_eq!(lib.artist(keep).unwrap().unwrap().tracks.len(), 4);

    // Renaming keeps the files as they are and everything with the artist.
    info.bio = Some("A band.".into());
    lib.set_artist_info("Harbor Lights", &info).unwrap();
    assert_eq!(
        lib.rename_artist(keep, "Harbour Lights").unwrap(),
        Some(keep)
    );
    let d = lib.artist(keep).unwrap().unwrap();
    assert_eq!(d.artist.name, "Harbour Lights");
    assert_eq!(d.info.bio.as_deref(), Some("A band."));
    assert_eq!(
        d.aliases,
        vec![
            "Harbor Lights".to_owned(),
            "Harbor Lights - Topic".to_owned()
        ]
    );
    assert_eq!(
        read_track(&files[0]).unwrap().artist.as_deref(),
        Some("Harbor Lights")
    );
    lib.rescan(root).unwrap();
    assert_eq!(lib.counts().unwrap(), (5, 2, 2));

    // Renaming to another artist's name merges them.
    let other = id_of(&lib, "Northbound Static").unwrap();
    assert_eq!(
        lib.rename_artist(other, "Harbour Lights").unwrap(),
        Some(keep)
    );
    assert_eq!(lib.counts().unwrap(), (5, 2, 1));

    // Separating gives the songs their own artist back at the next scan,
    // and the pair isn't suggested again.
    assert!(lib.separate_artist("Harbor Lights - Topic").unwrap());
    lib.rescan(root).unwrap();
    let topic = id_of(&lib, "Harbor Lights - Topic").unwrap();
    assert_eq!(lib.artist(topic).unwrap().unwrap().tracks.len(), 2);
    assert_eq!(lib.artist(keep).unwrap().unwrap().tracks.len(), 3);
    assert!(!lib.separate_artist("Harbor Lights - Topic").unwrap());
}

#[test]
fn not_the_same_is_remembered() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let a = root.join("a.wav");
    let b = root.join("b.wav");
    write_plain_wav(&a, 1);
    write_plain_wav(&b, 1);
    tag(&a, "Woodsmoke", "Juniper Vale", "One");
    tag(&b, "Woodsmoke", "Juniper Vale Music", "Two");
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(root).unwrap();
    let same = lib.same_artists().unwrap();
    assert_eq!(same.len(), 1);
    assert!(
        lib.not_same_artists(same[0].keep.id, same[0].merge.id)
            .unwrap()
    );
    assert!(lib.same_artists().unwrap().is_empty());
}
