//! Which artists and album each song belongs to.
//!
//! Songs keep their artist, album and album artist tags as they are in the
//! file. [`relink`] works everything else out from them: who the song is by
//! (see [`crate::credits`]), under the names people merged or gave them, and
//! its album. Whether "Okon & Vale" is one artist or two depends on the rest
//! of the library, so it looks at every song each time, and writes only what
//! changed.

use std::collections::{HashMap, HashSet};

use rusqlite::{Transaction, params};

use crate::Result;
use crate::credits::{Piece, Splitter, render};

/// Names merged into other artists: (merged name, artist).
fn aliases(tx: &Transaction<'_>) -> Result<HashMap<String, String>> {
    let mut stmt = tx.prepare("SELECT alias, name FROM artist_aliases")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// The artists in a stored tag, under the names they have in the library.
/// Each artist once.
fn credit(tag: &str, splitter: &Splitter, aliases: &HashMap<String, String>) -> Vec<Piece> {
    let named = |n: &str| aliases.get(n).cloned();
    let mut pieces = splitter.split(tag);
    if pieces.len() > 1
        && let Some(whole) = named(tag)
    {
        // "Jamie Paige, Tobuscus" merged into someone else is that
        // artist. Merged into Jamie Paige, it's still by both.
        if !pieces.iter().any(|p| p.name == whole) {
            return vec![Piece {
                before: String::new(),
                name: whole,
                after: String::new(),
            }];
        }
    }
    for p in &mut pieces {
        if let Some(n) = named(&p.name) {
            p.name = n;
        }
    }
    let mut seen = HashSet::new();
    let mut out: Vec<Piece> = Vec::with_capacity(pieces.len());
    for p in pieces {
        if seen.insert(p.name.clone()) {
            out.push(p);
        } else if let Some(last) = out.last_mut() {
            // Keep the closing bracket of "(feat. A, B)".
            last.after.push_str(&p.after);
        }
    }
    out
}

/// What makes an album one album: its title, its (first) artist, and the
/// whole credit when it's by several.
type AlbumKey = (String, Option<i64>, Option<String>);

struct Song {
    id: i64,
    artist: Option<String>,
    album_artist: Option<String>,
    album: Option<String>,
    year: Option<u16>,
    artist_id: Option<i64>,
    album_id: Option<i64>,
}

struct Artists(HashMap<String, i64>);

impl Artists {
    fn id(&mut self, tx: &Transaction<'_>, name: &str) -> Result<i64> {
        if let Some(id) = self.0.get(name) {
            return Ok(*id);
        }
        tx.execute("INSERT INTO artists(name) VALUES (?1)", [name])?;
        let id = tx.last_insert_rowid();
        self.0.insert(name.to_owned(), id);
        Ok(id)
    }
}

/// Before songs could have several artists, "Jamie Paige" and "Jamie Paige,
/// Tobuscus" were suggested as one artist. Forgets merges of an artist into
/// a credit they share with someone, which would hide both of them.
pub(super) fn forget_shared_merges(tx: &Transaction<'_>) -> Result<()> {
    let plain = Splitter::default();
    for (alias, name) in aliases(tx)? {
        let pieces = plain.split(&name);
        if pieces.len() > 1 && pieces.iter().any(|p| p.name == alias) {
            tx.execute("DELETE FROM artist_aliases WHERE alias = ?1", [alias])?;
        }
    }
    Ok(())
}

/// Brings every song's artists and album in line with its tags and with the
/// names people merged. Artists and albums nothing belongs to any more are
/// left for `prune_orphans`.
pub(super) fn relink(tx: &Transaction<'_>) -> Result<()> {
    let aliases = aliases(tx)?;
    let songs: Vec<Song> = {
        let mut stmt = tx.prepare(
            "SELECT id, artist_tag, album_artist_tag, album_tag, year, artist_id, album_id
             FROM tracks ORDER BY id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Song {
                id: r.get(0)?,
                artist: r.get(1)?,
                album_artist: r.get(2)?,
                album: r.get(3)?,
                year: r.get(4)?,
                artist_id: r.get(5)?,
                album_id: r.get(6)?,
            })
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut links: HashMap<i64, Vec<(i64, String, String)>> = HashMap::new();
    {
        let mut stmt = tx.prepare(
            "SELECT track_id, artist_id, before, after FROM track_artists ORDER BY track_id, pos",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            links
                .entry(r.get(0)?)
                .or_default()
                .push((r.get(1)?, r.get(2)?, r.get(3)?));
        }
    }
    let mut artists = Artists({
        let mut stmt = tx.prepare("SELECT name, id FROM artists")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<rusqlite::Result<_>>()?
    });

    let tags: HashSet<&str> = songs
        .iter()
        .flat_map(|s| [s.artist.as_deref(), s.album_artist.as_deref()])
        .flatten()
        .collect();
    let splitter = Splitter::new(tags.iter().copied(), aliases.values().map(String::as_str));
    let credits: HashMap<&str, Vec<Piece>> = tags
        .into_iter()
        .map(|t| (t, credit(t, &splitter, &aliases)))
        .collect();
    let by = |tag: &Option<String>| -> &[Piece] {
        tag.as_deref()
            .and_then(|t| credits.get(t))
            .map_or(&[], Vec::as_slice)
    };

    // Who each song is by, and the album it should be on.
    let mut wanted: Vec<Option<AlbumKey>> = Vec::with_capacity(songs.len());
    for s in &songs {
        let mut want = Vec::new();
        for p in by(&s.artist) {
            want.push((artists.id(tx, &p.name)?, p.before.clone(), p.after.clone()));
        }
        let first = want.first().map(|w| w.0);
        if links.get(&s.id).map_or(&[][..], Vec::as_slice) != want {
            tx.execute("DELETE FROM track_artists WHERE track_id = ?1", [s.id])?;
            let mut add = tx.prepare_cached(
                "INSERT INTO track_artists(track_id, pos, artist_id, before, after)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for (pos, (artist, before, after)) in want.iter().enumerate() {
                add.execute(params![
                    s.id,
                    i64::try_from(pos).unwrap_or(i64::MAX),
                    artist,
                    before,
                    after
                ])?;
            }
        }
        if s.artist_id != first {
            tx.execute(
                "UPDATE tracks SET artist_id = ?2 WHERE id = ?1",
                params![s.id, first],
            )?;
        }
        wanted.push(match &s.album {
            None => None,
            // No album artist: the song's first artist, so a song with a
            // guest stays on the album.
            Some(title) => Some(match by(&s.album_artist) {
                [] => (title.clone(), first, None),
                [one] => (title.clone(), Some(artists.id(tx, &one.name)?), None),
                many => (
                    title.clone(),
                    Some(artists.id(tx, &many[0].name)?),
                    Some(render(many)),
                ),
            }),
        });
    }

    link_albums(tx, &songs, &wanted)
}

fn link_albums(tx: &Transaction<'_>, songs: &[Song], wanted: &[Option<AlbumKey>]) -> Result<()> {
    let mut key_of: HashMap<i64, AlbumKey> = HashMap::new();
    let mut no_year: HashSet<i64> = HashSet::new();
    {
        let mut stmt =
            tx.prepare("SELECT id, title, album_artist_id, credit, year IS NULL FROM albums")?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let id = r.get(0)?;
            key_of.insert(id, (r.get(1)?, r.get(2)?, r.get(3)?));
            if r.get(4)? {
                no_year.insert(id);
            }
        }
    }
    let mut id_of: HashMap<AlbumKey, i64> = HashMap::new();
    for (id, key) in &key_of {
        let e = id_of.entry(key.clone()).or_insert(*id);
        *e = (*e).min(*id);
    }

    // An album whose songs all move to the same new album is renamed instead,
    // so it keeps its id. None: its songs go different ways.
    let mut goes: HashMap<i64, Option<&AlbumKey>> = HashMap::new();
    for (s, want) in songs.iter().zip(wanted) {
        if let Some(id) = s.album_id {
            goes.entry(id)
                .and_modify(|g| {
                    if *g != want.as_ref() {
                        *g = None;
                    }
                })
                .or_insert(want.as_ref());
        }
    }
    let mut goes: Vec<_> = goes.into_iter().collect();
    goes.sort_unstable_by_key(|(id, _)| *id);
    for (id, key) in goes {
        let Some(key) = key else { continue };
        if key_of.get(&id) == Some(key) || id_of.contains_key(key) {
            continue;
        }
        tx.execute(
            "UPDATE albums SET title = ?2, album_artist_id = ?3, credit = ?4 WHERE id = ?1",
            params![id, key.0, key.1, key.2],
        )?;
        if let Some(old) = key_of.insert(id, key.clone())
            && id_of.get(&old) == Some(&id)
        {
            id_of.remove(&old);
        }
        id_of.insert(key.clone(), id);
    }

    for (s, want) in songs.iter().zip(wanted) {
        let album = match want {
            None => None,
            Some(key) => Some(match id_of.get(key) {
                Some(id) => *id,
                None => {
                    tx.execute(
                        "INSERT INTO albums(title, album_artist_id, credit) VALUES (?1, ?2, ?3)",
                        params![key.0, key.1, key.2],
                    )?;
                    let id = tx.last_insert_rowid();
                    id_of.insert(key.clone(), id);
                    no_year.insert(id);
                    id
                }
            }),
        };
        if s.album_id != album {
            tx.execute(
                "UPDATE tracks SET album_id = ?2 WHERE id = ?1",
                params![s.id, album],
            )?;
        }
        if let (Some(id), Some(year)) = (album, s.year)
            && no_year.remove(&id)
        {
            tx.execute(
                "UPDATE albums SET year = ?2 WHERE id = ?1",
                params![id, year],
            )?;
        }
    }
    Ok(())
}
