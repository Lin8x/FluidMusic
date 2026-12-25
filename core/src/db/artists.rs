//! Artists that are one artist under two names, and what people fill in
//! about an artist.
//!
//! The same artist often comes in under different names: "Harbor Lights"
//! from one site, "Harbor Lights - Topic" or "HarborLightsVEVO" from
//! YouTube, "Harbour Lights" from a CD. [`Library::same_artists`] finds pairs
//! that look like one artist, and [`Library::merge_artists`] puts them
//! together. A merge is remembered by name (`artist_aliases`), so songs that
//! come in later under the other name join the artist too, and the files are
//! never changed. [`Library::separate_artist`] undoes it.

use std::collections::{HashMap, HashSet};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use super::links::relink;
use super::{ARTIST_SELECT, ArtistSummary, Library, artist_from_row, prune_orphans};
use crate::Result;

/// What people filled in about an artist, by hand or from a service.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ArtistInfo {
    /// A few words about them.
    pub bio: Option<String>,
    pub genre: Option<String>,
    /// Where they're from.
    pub country: Option<String>,
    /// The year they started.
    pub started: Option<u16>,
    /// Their pages: a YouTube channel, a website, a profile on a service.
    pub links: Vec<String>,
    /// The service the details came from, like "MusicBrainz" (none: typed in).
    pub source: Option<String>,
}

impl ArtistInfo {
    /// Trims everything and leaves out empty values, overly long text and
    /// links that aren't web addresses.
    pub fn cleaned(mut self) -> Self {
        fn t(s: Option<String>, max: usize) -> Option<String> {
            s.map(|s| s.trim().chars().take(max).collect::<String>())
                .filter(|s| !s.is_empty())
        }
        self.bio = t(self.bio, 4000);
        self.genre = t(self.genre, 80);
        self.country = t(self.country, 80);
        self.source = t(self.source, 40);
        self.started = self.started.filter(|y| (1000..=2999).contains(y));
        let mut seen = HashSet::new();
        self.links = self
            .links
            .into_iter()
            .map(|l| l.trim().to_owned())
            .filter(|l| {
                (l.starts_with("https://") || l.starts_with("http://"))
                    && l.len() <= 500
                    && seen.insert(l.clone())
            })
            .take(12)
            .collect();
        self
    }
}

/// Two artists that look like one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SameArtist {
    /// The one to keep (the one with more songs).
    pub keep: ArtistSummary,
    /// The one to merge into it.
    pub merge: ArtistSummary,
    /// Why they look the same, in plain words.
    pub why: String,
}

/// Words that sites add to an artist's name: YouTube's "- Topic" and "VEVO"
/// channels, "Official", "Music".
const EXTRA_WORDS: &[&str] = &["topic", "vevo", "official", "music", "channel", "tv"];

/// An artist's name for comparing: lower case, accents, punctuation, spaces,
/// "the", "and"/"&", "feat. …" and the words sites add left out. Two names
/// with the same key are most likely the same artist.
pub fn artist_key(name: &str) -> String {
    let lower = name.to_lowercase().replace(['&', '+'], " and ");
    // "HarborLightsVEVO": the suffix is stuck to the name.
    let lower = match lower.trim().strip_suffix("vevo") {
        Some(rest) if rest.trim().chars().count() >= 2 => rest.to_owned(),
        _ => lower,
    };
    let normed = crate::import::norm(&lower);
    let words: Vec<&str> = normed.split_whitespace().collect();
    let mut kept: Vec<&str> = words.clone();
    while kept.len() > 1 && kept.last().is_some_and(|w| EXTRA_WORDS.contains(w)) {
        kept.pop();
    }
    let key: String = kept.iter().filter(|w| **w != "and").copied().collect();
    if key.is_empty() { words.concat() } else { key }
}

impl Library {
    /// What people filled in about the artist called `name`.
    pub fn artist_info(&self, name: &str) -> Result<ArtistInfo> {
        let json: Option<String> = self
            .conn
            .query_row(
                "SELECT info FROM artist_info WHERE name = ?1",
                [name],
                |r| r.get(0),
            )
            .optional()?;
        Ok(json
            .and_then(|j| serde_json::from_str(&j).ok())
            .unwrap_or_default())
    }

    /// Saves what people filled in about the artist called `name`.
    pub fn set_artist_info(&mut self, name: &str, info: &ArtistInfo) -> Result<()> {
        let json = serde_json::to_string(&info.clone().cleaned()).unwrap_or_else(|_| "{}".into());
        self.conn.execute(
            "INSERT INTO artist_info(name, info) VALUES (?1, ?2)
             ON CONFLICT(name) DO UPDATE SET info = excluded.info",
            params![name, json],
        )?;
        Ok(())
    }

    /// The artist's picture (JPEG or PNG), when one was saved.
    pub fn artist_picture(&self, name: &str) -> Result<Option<Vec<u8>>> {
        Ok(self
            .conn
            .query_row(
                "SELECT picture FROM artist_info WHERE name = ?1",
                [name],
                |r| r.get::<_, Option<Vec<u8>>>(0),
            )
            .optional()?
            .flatten())
    }

    /// Saves (or, with `None`, removes) the artist's picture.
    pub fn set_artist_picture(&mut self, name: &str, picture: Option<&[u8]>) -> Result<()> {
        self.conn.execute(
            "INSERT INTO artist_info(name, picture) VALUES (?1, ?2)
             ON CONFLICT(name) DO UPDATE SET picture = excluded.picture",
            params![name, picture],
        )?;
        Ok(())
    }

    /// Other names merged into the artist called `name`.
    pub fn aliases_of(&self, name: &str) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT alias FROM artist_aliases WHERE name = ?1 ORDER BY alias COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([name], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    fn artist_name(&self, id: i64) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT name FROM artists WHERE id = ?1", [id], |r| r.get(0))
            .optional()?)
    }

    /// Puts artist `from` into artist `into`: their songs and albums become
    /// `into`'s (albums with the same title become one album), and songs that
    /// come in later under `from`'s name do too. What was filled in about
    /// `from` is kept when `into` has nothing. Returns false when either
    /// artist doesn't exist or they're the same one.
    pub fn merge_artists(&mut self, from: i64, into: i64) -> Result<bool> {
        if from == into {
            return Ok(false);
        }
        let (Some(from_name), Some(into_name)) = (self.artist_name(from)?, self.artist_name(into)?)
        else {
            return Ok(false);
        };
        let tx = self.conn.transaction()?;
        // Names merged into `from` now belong to `into`, and so does `from`.
        tx.execute(
            "UPDATE artist_aliases SET name = ?2 WHERE name = ?1",
            params![from_name, into_name],
        )?;
        tx.execute(
            "INSERT INTO artist_aliases(alias, name) VALUES (?1, ?2)
             ON CONFLICT(alias) DO UPDATE SET name = excluded.name",
            params![from_name, into_name],
        )?;
        tx.execute("DELETE FROM artist_aliases WHERE alias = name", [])?;

        // Keep what was filled in about `from` where `into` has nothing.
        tx.execute(
            "INSERT OR IGNORE INTO artist_info(name, info, picture) VALUES (?1, '{}', NULL)",
            [&into_name],
        )?;
        tx.execute(
            "UPDATE artist_info SET
                info = CASE WHEN info = '{}' OR info = ''
                    THEN COALESCE((SELECT info FROM artist_info WHERE name = ?1), info) ELSE info END,
                picture = COALESCE(picture, (SELECT picture FROM artist_info WHERE name = ?1))
             WHERE name = ?2",
            params![from_name, into_name],
        )?;
        tx.execute("DELETE FROM artist_info WHERE name = ?1", [&from_name])?;
        tx.execute(
            "DELETE FROM artist_not_same WHERE a = ?1 OR b = ?1",
            [&from_name],
        )?;
        // Songs and albums move over; `from` is left with nothing and goes.
        relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(true)
    }

    /// Counts the name `name` as artist `into`, for an artist who has no
    /// songs in the library yet (a page found online, another platform's
    /// spelling): songs that come in under that name join `into`. When an
    /// artist called `name` is in the library, the two are merged. Returns
    /// false when `into` doesn't exist or already goes by that name.
    pub fn alias_artist(&mut self, name: &str, into: i64) -> Result<bool> {
        let name = name.trim();
        let Some(into_name) = self.artist_name(into)? else {
            return Ok(false);
        };
        if name.is_empty() || name == into_name {
            return Ok(false);
        }
        let existing: Option<i64> = self
            .conn
            .query_row("SELECT id FROM artists WHERE name = ?1", [name], |r| {
                r.get(0)
            })
            .optional()?;
        if let Some(from) = existing {
            return self.merge_artists(from, into);
        }
        let tx = self.conn.transaction()?;
        tx.execute(
            "UPDATE artist_aliases SET name = ?2 WHERE name = ?1",
            params![name, into_name],
        )?;
        tx.execute(
            "INSERT INTO artist_aliases(alias, name) VALUES (?1, ?2)
             ON CONFLICT(alias) DO UPDATE SET name = excluded.name",
            params![name, into_name],
        )?;
        tx.execute("DELETE FROM artist_aliases WHERE alias = name", [])?;
        tx.execute("DELETE FROM artist_not_same WHERE a = ?1 OR b = ?1", [name])?;
        relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(true)
    }

    /// Gives the artist another name. Their files aren't changed: songs
    /// tagged with the old name show the new one. When another artist already
    /// has that name, the two are merged. Returns the artist's id afterwards,
    /// or None when there's no such artist.
    pub fn rename_artist(&mut self, id: i64, name: &str) -> Result<Option<i64>> {
        let name = name.trim();
        let Some(old) = self.artist_name(id)? else {
            return Ok(None);
        };
        if name.is_empty() || name == old {
            return Ok(Some(id));
        }
        let other: Option<i64> = self
            .conn
            .query_row("SELECT id FROM artists WHERE name = ?1", [name], |r| {
                r.get(0)
            })
            .optional()?;
        if let Some(other) = other {
            self.merge_artists(id, other)?;
            return Ok(Some(other));
        }
        let tx = self.conn.transaction()?;
        tx.execute(
            "UPDATE artists SET name = ?2 WHERE id = ?1",
            params![id, name],
        )?;
        // The new name is a real artist name now, not a merged one.
        tx.execute("DELETE FROM artist_aliases WHERE alias = ?1", [name])?;
        tx.execute(
            "UPDATE artist_aliases SET name = ?2 WHERE name = ?1",
            params![old, name],
        )?;
        tx.execute(
            "INSERT INTO artist_aliases(alias, name) VALUES (?1, ?2)
             ON CONFLICT(alias) DO UPDATE SET name = excluded.name",
            params![old, name],
        )?;
        tx.execute("DELETE FROM artist_info WHERE name = ?1", [name])?;
        tx.execute(
            "UPDATE artist_info SET name = ?2 WHERE name = ?1",
            params![old, name],
        )?;
        tx.execute(
            "UPDATE artist_not_same SET a = ?2 WHERE a = ?1",
            params![old, name],
        )?;
        tx.execute(
            "UPDATE OR IGNORE artist_not_same SET b = ?2 WHERE b = ?1",
            params![old, name],
        )?;
        relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(Some(id))
    }

    /// Undoes a merge: songs tagged `alias` get their own artist again at the
    /// next scan (the songs of the artist it was merged into are read again).
    /// Returns false when `alias` wasn't merged into anyone.
    pub fn separate_artist(&mut self, alias: &str) -> Result<bool> {
        let tx = self.conn.transaction()?;
        let into: Option<String> = tx
            .query_row(
                "SELECT name FROM artist_aliases WHERE alias = ?1",
                [alias],
                |r| r.get(0),
            )
            .optional()?;
        let Some(into) = into else {
            return Ok(false);
        };
        tx.execute("DELETE FROM artist_aliases WHERE alias = ?1", [alias])?;
        // Reading the files again puts each song under the name in its tags.
        tx.execute(
            "UPDATE tracks SET mtime_ns = 0
             WHERE id IN (SELECT ta.track_id FROM track_artists ta JOIN artists ar
                          ON ar.id = ta.artist_id WHERE ar.name = ?1)
                OR album_id IN (SELECT al.id FROM albums al JOIN artists ar
                                ON ar.id = al.album_artist_id WHERE ar.name = ?1)",
            [&into],
        )?;
        // And they shouldn't be suggested as the same again.
        tx.execute(
            "INSERT OR IGNORE INTO artist_not_same(a, b) VALUES (?1, ?2)",
            params![alias.min(into.as_str()), alias.max(into.as_str())],
        )?;
        tx.commit()?;
        Ok(true)
    }

    /// Remembers that two artists aren't the same, so they aren't suggested
    /// again.
    pub fn not_same_artists(&mut self, a: i64, b: i64) -> Result<bool> {
        let (Some(a), Some(b)) = (self.artist_name(a)?, self.artist_name(b)?) else {
            return Ok(false);
        };
        let (a, b) = if a <= b { (a, b) } else { (b, a) };
        self.conn.execute(
            "INSERT OR IGNORE INTO artist_not_same(a, b) VALUES (?1, ?2)",
            params![a, b],
        )?;
        Ok(true)
    }

    /// Pairs of artists that look like one artist under two names: the same
    /// name once spelling, "The", "&", "VEVO", "- Topic" and the like are left
    /// out, or one name inside the other and a song with the same name.
    /// Pairs people said aren't the same are left out.
    pub fn same_artists(&self) -> Result<Vec<SameArtist>> {
        let artists: Vec<ArtistSummary> = {
            let sql = format!("{ARTIST_SELECT} ORDER BY ar.id");
            let mut stmt = self.conn.prepare(&sql)?;
            let rows = stmt.query_map([], artist_from_row)?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let not_same: HashSet<(String, String)> = {
            let mut stmt = self.conn.prepare("SELECT a, b FROM artist_not_same")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut songs: HashMap<i64, HashSet<String>> = HashMap::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT ta.artist_id, t.title FROM track_artists ta JOIN tracks t ON t.id = ta.track_id WHERE t.title IS NOT NULL")?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
            for row in rows {
                let (id, title) = row?;
                let t = crate::import::norm(&title);
                if !t.is_empty() {
                    songs.entry(id).or_default().insert(t);
                }
            }
        }
        // Artists on a song together are two artists.
        let together: HashSet<(i64, i64)> = {
            let mut stmt = self.conn.prepare(
                "SELECT DISTINCT a.artist_id, b.artist_id FROM track_artists a
                 JOIN track_artists b ON b.track_id = a.track_id AND a.artist_id < b.artist_id",
            )?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let keys: Vec<String> = artists.iter().map(|a| artist_key(&a.name)).collect();
        let mut out = Vec::new();
        let mut paired: HashSet<i64> = HashSet::new();
        for i in 0..artists.len() {
            for j in (i + 1)..artists.len() {
                let (a, b) = (&artists[i], &artists[j]);
                let (ka, kb) = (&keys[i], &keys[j]);
                if ka.is_empty()
                    || kb.is_empty()
                    || together.contains(&(a.id.min(b.id), a.id.max(b.id)))
                {
                    continue;
                }
                let pair = if a.name <= b.name {
                    (a.name.clone(), b.name.clone())
                } else {
                    (b.name.clone(), a.name.clone())
                };
                if not_same.contains(&pair) {
                    continue;
                }
                let why = if ka == kb {
                    "Their names are the same apart from spelling, capitals or words like “Topic” and “VEVO”".to_owned()
                } else {
                    let (short, long) = if ka.len() <= kb.len() {
                        (ka, kb)
                    } else {
                        (kb, ka)
                    };
                    let shared = match (songs.get(&a.id), songs.get(&b.id)) {
                        (Some(x), Some(y)) => x.intersection(y).next().cloned(),
                        _ => None,
                    };
                    match shared {
                        Some(_)
                            if short.chars().count() >= 4 && long.starts_with(short.as_str()) =>
                        {
                            "One name is part of the other, and they have a song with the same name"
                                .to_owned()
                        }
                        _ => continue,
                    }
                };
                // Suggest each artist once at a time; the rest show up after.
                if paired.contains(&a.id) || paired.contains(&b.id) {
                    continue;
                }
                paired.insert(a.id);
                paired.insert(b.id);
                let (keep, merge) =
                    if (b.track_count, b.album_count) > (a.track_count, a.album_count) {
                        (b.clone(), a.clone())
                    } else {
                        (a.clone(), b.clone())
                    };
                out.push(SameArtist { keep, merge, why });
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_leave_out_what_sites_add() {
        let k = artist_key;
        assert_eq!(k("Harbor Lights"), k("harbor lights"));
        assert_eq!(k("Harbor Lights"), k("HarborLights"));
        assert_eq!(k("Harbor Lights"), k("Harbor Lights - Topic"));
        assert_eq!(k("Harbor Lights"), k("HarborLightsVEVO"));
        assert_eq!(k("Harbor Lights"), k("Harbor Lights (Official)"));
        assert_eq!(k("Harbor Lights"), k("The Harbor Lights"));
        assert_eq!(k("Juniper & Vale"), k("Juniper and Vale"));
        assert_eq!(k("Björk Sample"), k("Bjork Sample"));
        assert_eq!(k("Northbound feat. Someone"), k("Northbound"));
        assert_ne!(k("Harbor Lights"), k("Harbor Light Show"));
        // A name that's only an extra word stays itself.
        assert_eq!(k("Music"), "music");
        assert_eq!(k("VEVO"), "vevo");
    }

    #[test]
    fn info_is_cleaned() {
        let i = ArtistInfo {
            bio: Some("  Plays songs.  ".into()),
            genre: Some("   ".into()),
            started: Some(12),
            links: vec![
                "https://example.com/a".into(),
                "javascript:alert(1)".into(),
                "https://example.com/a".into(),
            ],
            ..ArtistInfo::default()
        }
        .cleaned();
        assert_eq!(i.bio.as_deref(), Some("Plays songs."));
        assert_eq!(i.genre, None);
        assert_eq!(i.started, None);
        assert_eq!(i.links, vec!["https://example.com/a".to_owned()]);
    }
}
