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

fn songs_of(lib: &Library, name: &str) -> Vec<String> {
    let id = id_of(lib, name).unwrap_or_else(|| panic!("no artist {name}"));
    let mut t: Vec<String> = lib
        .artist(id)
        .unwrap()
        .unwrap()
        .tracks
        .into_iter()
        .filter_map(|t| t.track.title)
        .collect();
    t.sort();
    t
}

fn artist_names(lib: &Library) -> Vec<String> {
    lib.artists().unwrap().into_iter().map(|a| a.name).collect()
}

#[test]
fn songs_are_under_every_artist() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let file = |n: &str, title: &str, artist: &str, album: &str| {
        let f = root.join(format!("{n}.wav"));
        write_plain_wav(&f, 1);
        tag(&f, title, artist, album);
        f
    };
    file("1", "Solo", "Jamie Paige", "Tape");
    let both = file("2", "Together", "Jamie Paige, Tobuscus", "Tape");
    file("3", "Loud", "Tyler, The Creator", "Igloo");
    file("4", "Quiet", "Okon & Vale", "Hush");
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(root).unwrap();

    assert_eq!(
        artist_names(&lib),
        [
            "Jamie Paige",
            "Okon & Vale",
            "Tobuscus",
            "Tyler, The Creator"
        ]
    );
    assert_eq!(songs_of(&lib, "Jamie Paige"), ["Solo", "Together"]);
    assert_eq!(songs_of(&lib, "Tobuscus"), ["Together"]);
    // The song still reads as tagged, names both, and stays on the album.
    let t = lib.track_by_path(&both).unwrap().unwrap();
    assert_eq!(t.track.artist.as_deref(), Some("Jamie Paige, Tobuscus"));
    let names: Vec<_> = t.artists.iter().map(|a| a.name.as_str()).collect();
    assert_eq!(names, ["Jamie Paige", "Tobuscus"]);
    assert_eq!(lib.albums().unwrap().len(), 3);
    assert_eq!(lib.artists().unwrap()[0].track_count, 2);
    for q in ["tobuscus", "Jamie Paige, Tob"] {
        let titles: Vec<_> = lib.search(q, 10).unwrap().tracks;
        assert_eq!(titles.len(), 1, "{q}");
    }
    assert!(lib.same_artists().unwrap().is_empty());

    // A song by Okon alone says "Okon & Vale" are two artists; without it
    // they're one again.
    let okon = file("5", "Alone", "Okon", "Hush");
    lib.rescan(root).unwrap();
    assert_eq!(songs_of(&lib, "Okon"), ["Alone", "Quiet"]);
    assert_eq!(songs_of(&lib, "Vale"), ["Quiet"]);
    assert!(id_of(&lib, "Okon & Vale").is_none());
    std::fs::remove_file(okon).unwrap();
    lib.rescan(root).unwrap();
    assert_eq!(songs_of(&lib, "Okon & Vale"), ["Quiet"]);
    assert!(id_of(&lib, "Vale").is_none());

    // Renaming one of them renames them in the credit.
    let id = id_of(&lib, "Tobuscus").unwrap();
    lib.rename_artist(id, "Toby").unwrap();
    let t = lib.track_by_path(&both).unwrap().unwrap();
    assert_eq!(t.track.artist.as_deref(), Some("Jamie Paige, Toby"));
    // Merging them leaves the song there once.
    let jamie = id_of(&lib, "Jamie Paige").unwrap();
    lib.merge_artists(id, jamie).unwrap();
    assert_eq!(songs_of(&lib, "Jamie Paige"), ["Solo", "Together"]);
    let t = lib.track_by_path(&both).unwrap().unwrap();
    assert_eq!(t.track.artist.as_deref(), Some("Jamie Paige"));

    // Changing the tag moves the song.
    tag(&both, "Together", "Someone Else", "Tape");
    lib.refresh_file(&both).unwrap();
    assert_eq!(songs_of(&lib, "Jamie Paige"), ["Solo"]);
}

#[test]
fn a_name_with_a_comma_can_be_put_back_together() {
    let music = tempfile::tempdir().unwrap();
    let f = music.path().join("a.wav");
    write_plain_wav(&f, 1);
    tag(&f, "One", "Foo, Bar", "Album");
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(music.path()).unwrap();
    assert_eq!(artist_names(&lib), ["Bar", "Foo"]);
    let foo = id_of(&lib, "Foo").unwrap();
    assert_eq!(lib.rename_artist(foo, "Foo, Bar").unwrap(), Some(foo));
    assert_eq!(artist_names(&lib), ["Foo, Bar"]);
    assert_eq!(songs_of(&lib, "Foo, Bar"), ["One"]);
}

#[test]
fn files_that_list_their_artists_are_taken_at_their_word() {
    use lofty::prelude::*;
    use lofty::tag::{ItemKey, ItemValue, Tag, TagItem, TagType};
    let music = tempfile::tempdir().unwrap();
    let f = music.path().join("a.wav");
    write_plain_wav(&f, 1);
    let mut t = Tag::new(TagType::Id3v2);
    t.set_title("One".into());
    for a in ["Foo, Bar", "Baz"] {
        t.push(TagItem::new(
            ItemKey::TrackArtist,
            ItemValue::Text(a.into()),
        ));
    }
    t.save_to_path(&f, lofty::config::WriteOptions::default())
        .unwrap();
    let read = read_track(&f).unwrap();
    assert_eq!(read.artists, ["Foo, Bar", "Baz"]);
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(music.path()).unwrap();
    assert_eq!(artist_names(&lib), ["Baz", "Foo, Bar"]);

    // Editing something else keeps the list; editing the artist replaces it.
    write_track(&Track {
        title: Some("Two".into()),
        ..read.clone()
    })
    .unwrap();
    assert_eq!(read_track(&f).unwrap().artists, ["Foo, Bar", "Baz"]);
    tag(&f, "Two", "Solo", "Album");
    let again = read_track(&f).unwrap();
    assert_eq!(again.artist.as_deref(), Some("Solo"));
    assert!(again.artists.is_empty(), "{:?}", again.artists);
}

#[test]
fn a_name_with_no_songs_yet_can_join_an_artist() {
    let music = tempfile::tempdir().unwrap();
    let root = music.path();
    let a = root.join("a.wav");
    write_plain_wav(&a, 1);
    tag(&a, "Low Tide", "Harbor Lights", "Salt");
    let mut lib = Library::open_in_memory().unwrap();
    lib.rescan(root).unwrap();
    let keep = id_of(&lib, "Harbor Lights").unwrap();

    // A completely different name from another platform, nothing saved yet.
    assert!(lib.alias_artist("Ocean Lamps", keep).unwrap());
    assert!(!lib.alias_artist("Harbor Lights", keep).unwrap());
    assert!(!lib.alias_artist("Ocean Lamps", 9999).unwrap());
    assert_eq!(
        lib.artist(keep).unwrap().unwrap().aliases,
        vec!["Ocean Lamps".to_owned()]
    );

    // A song saved later under that name joins the artist.
    let b = root.join("b.wav");
    write_plain_wav(&b, 1);
    tag(&b, "Undertow", "Ocean Lamps", "Single");
    lib.rescan(root).unwrap();
    assert_eq!(id_of(&lib, "Ocean Lamps"), None);
    assert_eq!(lib.artist(keep).unwrap().unwrap().tracks.len(), 2);

    // A name that is in the library is merged.
    let c = root.join("c.wav");
    write_plain_wav(&c, 1);
    tag(&c, "Grid Lines", "Northbound Static", "Grid");
    lib.rescan(root).unwrap();
    assert!(lib.alias_artist("Northbound Static", keep).unwrap());
    assert_eq!(id_of(&lib, "Northbound Static"), None);
    assert_eq!(lib.artist(keep).unwrap().unwrap().tracks.len(), 3);
}
