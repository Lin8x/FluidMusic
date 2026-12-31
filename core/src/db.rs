//! The library database: SQLite (bundled) with versioned migrations.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::credits::stored;
use crate::matching::Query;
use crate::scan::{ScannedFile, scan_dir};
use crate::tags::{Track, read_track};
use crate::{Error, Result};

mod artists;
mod deleted;
mod links;
pub use artists::{ArtistInfo, SameArtist, artist_key};
pub use deleted::BlockedSong;

/// Migrations, applied in order. `PRAGMA user_version` records how many have
/// run. Never edit a released migration; append a new one.
const MIGRATIONS: &[&str] = &[
    // 1: tracks, albums, artists
    r#"
    CREATE TABLE artists (
        id   INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE albums (
        id              INTEGER PRIMARY KEY,
        title           TEXT NOT NULL,
        album_artist_id INTEGER REFERENCES artists(id) ON DELETE SET NULL,
        year            INTEGER
    );
    CREATE INDEX albums_title ON albums(title, album_artist_id);
    CREATE TABLE tracks (
        id           INTEGER PRIMARY KEY,
        path         TEXT NOT NULL UNIQUE,
        mtime_ns     INTEGER NOT NULL,
        size         INTEGER NOT NULL,
        title        TEXT,
        artist_id    INTEGER REFERENCES artists(id) ON DELETE SET NULL,
        album_id     INTEGER REFERENCES albums(id) ON DELETE SET NULL,
        track_no     INTEGER,
        disc_no      INTEGER,
        year         INTEGER,
        genre        TEXT,
        duration_ms  INTEGER NOT NULL,
        codec        TEXT NOT NULL,
        sample_rate  INTEGER,
        bit_depth    INTEGER,
        bitrate      INTEGER
    );
    CREATE INDEX tracks_album ON tracks(album_id);
    CREATE INDEX tracks_artist ON tracks(artist_id);
    "#,
    // 2: ReplayGain. Clearing mtime makes the next scan read every file again.
    r#"
    ALTER TABLE tracks ADD COLUMN gain_track INTEGER;
    ALTER TABLE tracks ADD COLUMN gain_album INTEGER;
    UPDATE tracks SET mtime_ns = 0;
    "#,
    // 3: music videos found next to the music.
    r#"
    CREATE TABLE videos (
        id          INTEGER PRIMARY KEY,
        path        TEXT NOT NULL UNIQUE,
        mtime_ns    INTEGER NOT NULL,
        size        INTEGER NOT NULL,
        title       TEXT NOT NULL,
        artist      TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0
    );
    "#,
    // 4: tag edits kept in the library when a file can't be written (a phone's
    // shared music folders), files people hid from the library, and a few
    // settings. Clearing mtime reads every file again, so songs without tags
    // get their file name as a title.
    r#"
    CREATE TABLE tag_overrides (
        path  TEXT PRIMARY KEY,
        edits TEXT NOT NULL
    );
    CREATE TABLE hidden (
        path      TEXT PRIMARY KEY,
        title     TEXT,
        artist    TEXT,
        hidden_at INTEGER NOT NULL
    );
    CREATE TABLE meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    UPDATE tracks SET mtime_ns = 0;
    "#,
    // 5: where a song came from (the page it was downloaded from), so its
    // details can be fetched from there again.
    r#"
    ALTER TABLE tracks ADD COLUMN source TEXT;
    "#,
    // 6: artists people merged (a name from a file that belongs to another
    // artist), pairs people said aren't the same artist, and what people
    // filled in about an artist (details and a picture). All keyed by name,
    // since artist ids change when the library is scanned again.
    r#"
    CREATE TABLE artist_aliases (
        alias TEXT PRIMARY KEY,
        name  TEXT NOT NULL
    );
    CREATE TABLE artist_not_same (
        a TEXT NOT NULL,
        b TEXT NOT NULL,
        PRIMARY KEY (a, b)
    );
    CREATE TABLE artist_info (
        name    TEXT PRIMARY KEY,
        info    TEXT NOT NULL DEFAULT '{}',
        picture BLOB
    );
    "#,
    // 7: songs with several artists. A song's artist and album tags are kept
    // as they are in the file, and `track_artists` says who that is, so a
    // song shows up under each of them (see `links`). Clearing mtime reads
    // every file again, for files that list their artists one by one.
    r#"
    ALTER TABLE tracks ADD COLUMN artist_tag TEXT;
    ALTER TABLE tracks ADD COLUMN album_artist_tag TEXT;
    ALTER TABLE tracks ADD COLUMN album_tag TEXT;
    ALTER TABLE albums ADD COLUMN credit TEXT;
    CREATE TABLE track_artists (
        track_id  INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE ON UPDATE CASCADE,
        pos       INTEGER NOT NULL,
        artist_id INTEGER NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
        before    TEXT NOT NULL,
        after     TEXT NOT NULL,
        PRIMARY KEY (track_id, pos)
    ) WITHOUT ROWID;
    CREATE INDEX track_artists_artist ON track_artists(artist_id);
    UPDATE tracks SET mtime_ns = 0,
        artist_tag = (SELECT name FROM artists WHERE id = artist_id),
        album_tag = (SELECT title FROM albums WHERE id = album_id),
        album_artist_tag = (SELECT ar.name FROM albums al JOIN artists ar ON ar.id = al.album_artist_id
                            WHERE al.id = album_id AND ar.id IS NOT artist_id);
    "#,
    // 8: deleted songs people don't want back (see `deleted`).
    r#"
    CREATE TABLE blocked (
        id          INTEGER PRIMARY KEY,
        name        TEXT NOT NULL,
        title       TEXT,
        artist      TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        source      TEXT,
        fingerprint TEXT NOT NULL DEFAULT '',
        blocked_at  INTEGER NOT NULL
    );
    "#,
];

/// A file kept out of the library.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct HiddenFile {
    pub path: PathBuf,
    pub title: Option<String>,
    pub artist: Option<String>,
    /// Unix seconds.
    pub hidden_at: i64,
}

/// A music video in the library.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct VideoRow {
    pub id: i64,
    #[serde(skip_serializing)]
    pub path: PathBuf,
    pub title: String,
    pub artist: Option<String>,
    pub duration_ms: u64,
    /// The song this video is for, when one matches by title and artist.
    pub track_id: Option<i64>,
}

/// Title and artist of a video: from its tags when the format has them
/// (MP4, M4V, MOV), otherwise from a file name like "Artist - Title.mkv".
pub fn video_info(path: &Path) -> (String, Option<String>, u64) {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let (mut artist, mut title) = match stem.split_once(" - ") {
        Some((a, t)) => (Some(a.trim().to_owned()), t.trim().to_owned()),
        None => (None, stem.trim().to_owned()),
    };
    let mut duration = 0;
    if let Ok(tagged) = lofty::read_from_path(path) {
        use lofty::prelude::*;
        duration = u64::try_from(tagged.properties().duration().as_millis()).unwrap_or(0);
        if let Some(tag) = tagged.primary_tag() {
            if let Some(t) = tag
                .title()
                .map(|t| t.trim().to_owned())
                .filter(|t| !t.is_empty())
            {
                title = t;
            }
            if let Some(a) = tag
                .artist()
                .map(|a| a.trim().to_owned())
                .filter(|a| !a.is_empty())
            {
                artist = Some(a);
            }
        }
    }
    (title, artist, duration)
}

/// Counts from a [`Library::rescan`].
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct RescanReport {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub removed: usize,
    /// Deleted songs that came back and were left out (see `deleted`).
    pub blocked: usize,
    /// Files that were found but whose tags could not be read, with the reason.
    /// Existing rows for these files are kept.
    pub failed: Vec<(PathBuf, String)>,
}

/// A track row joined with its artist and album names.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TrackRow {
    pub id: i64,
    pub album_id: Option<i64>,
    /// The first artist.
    pub artist_id: Option<i64>,
    /// Everyone the song is by, in the order they're named.
    pub artists: Vec<ArtistRef>,
    #[serde(flatten)]
    pub track: Track,
}

/// One of a song's artists.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ArtistRef {
    pub id: i64,
    pub name: String,
}

/// An album with totals.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AlbumSummary {
    pub id: i64,
    pub title: String,
    pub album_artist: Option<String>,
    pub album_artist_id: Option<i64>,
    pub year: Option<u16>,
    pub track_count: u32,
    pub duration_ms: u64,
    /// A track whose cover stands for the album.
    pub cover_track_id: Option<i64>,
    /// Its songs have covers of their own (it was made from a playlist). The
    /// server fills this in; here it's always false.
    pub song_covers: bool,
}

/// An artist with totals.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ArtistSummary {
    pub id: i64,
    pub name: String,
    pub album_count: u32,
    pub track_count: u32,
    /// A picture was saved for the artist (`/api/artists/{id}/picture`).
    pub has_picture: bool,
}

/// An album with its tracks.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AlbumDetail {
    pub album: AlbumSummary,
    pub tracks: Vec<TrackRow>,
}

/// An artist with their albums and the tracks they appear on.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ArtistDetail {
    pub artist: ArtistSummary,
    pub albums: Vec<AlbumSummary>,
    pub tracks: Vec<TrackRow>,
    /// What people filled in about the artist.
    pub info: ArtistInfo,
    /// Other names merged into this artist (their songs show up here).
    pub aliases: Vec<String>,
}

/// Results of [`Library::search`].
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct SearchResults {
    pub tracks: Vec<TrackRow>,
    pub albums: Vec<AlbumSummary>,
    pub artists: Vec<ArtistSummary>,
}

/// Library totals.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
pub struct LibraryStats {
    pub tracks: u64,
    pub albums: u64,
    pub artists: u64,
    pub duration_ms: u64,
}

const TRACK_SELECT: &str = "SELECT t.id, t.path, t.title, ar.name, al.title, COALESCE(al.credit, aa.name),
        t.track_no, t.disc_no, t.year, t.genre, t.duration_ms,
        t.codec, t.sample_rate, t.bit_depth, t.bitrate, t.album_id, t.artist_id,
        t.gain_track, t.gain_album, t.source,
        (SELECT group_concat(ta.artist_id || char(31) || ta.before || char(31) || a.name || char(31) || ta.after,
                             char(30) ORDER BY ta.pos)
         FROM track_artists ta JOIN artists a ON a.id = ta.artist_id WHERE ta.track_id = t.id)
     FROM tracks t
     LEFT JOIN artists ar ON ar.id = t.artist_id
     LEFT JOIN albums al ON al.id = t.album_id
     LEFT JOIN artists aa ON aa.id = al.album_artist_id";

const TRACK_ORDER: &str = "ORDER BY aa.name COLLATE NOCASE, al.title COLLATE NOCASE,
        t.disc_no, t.track_no, t.title COLLATE NOCASE, t.id";

fn track_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<TrackRow> {
    let (credit, artists) = credit_from(&r.get::<_, Option<String>>(20)?.unwrap_or_default());
    Ok(TrackRow {
        artists,
        id: r.get(0)?,
        album_id: r.get(15)?,
        artist_id: r.get(16)?,
        track: Track {
            path: PathBuf::from(r.get::<_, String>(1)?),
            title: r.get(2)?,
            artist: credit.or(r.get(3)?),
            artists: Vec::new(),
            album: r.get(4)?,
            album_artist: r.get(5)?,
            track_no: r.get(6)?,
            disc_no: r.get(7)?,
            year: r.get(8)?,
            genre: r.get(9)?,
            duration_ms: r.get::<_, i64>(10)?.try_into().unwrap_or(0),
            codec: r.get(11)?,
            sample_rate: r.get(12)?,
            bit_depth: r.get(13)?,
            bitrate: r.get(14)?,
            gain_track: r.get(17)?,
            gain_album: r.get(18)?,
            source: r.get(19)?,
        },
    })
}

/// A song's credit ("Jamie Paige, Tobuscus") and artists, from the packed
/// column of [`TRACK_SELECT`].
fn credit_from(packed: &str) -> (Option<String>, Vec<ArtistRef>) {
    let mut credit = String::new();
    let mut artists = Vec::new();
    for one in packed.split('\u{1e}') {
        let mut f = one.split('\u{1f}');
        let (Some(id), Some(before), Some(name), Some(after)) =
            (f.next(), f.next(), f.next(), f.next())
        else {
            continue;
        };
        credit.extend([before, name, after]);
        if let Ok(id) = id.parse() {
            artists.push(ArtistRef {
                id,
                name: name.to_owned(),
            });
        }
    }
    (Some(credit).filter(|c| !c.is_empty()), artists)
}

const ALBUM_SELECT: &str =
    "SELECT al.id, al.title, COALESCE(al.credit, aa.name), al.album_artist_id, al.year,
        COUNT(t.id), COALESCE(SUM(t.duration_ms), 0), MIN(t.id)
     FROM albums al
     LEFT JOIN artists aa ON aa.id = al.album_artist_id
     LEFT JOIN tracks t ON t.album_id = al.id";

fn album_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<AlbumSummary> {
    Ok(AlbumSummary {
        id: r.get(0)?,
        title: r.get(1)?,
        album_artist: r.get(2)?,
        album_artist_id: r.get(3)?,
        year: r.get(4)?,
        track_count: r.get(5)?,
        duration_ms: r.get::<_, i64>(6)?.try_into().unwrap_or(0),
        cover_track_id: r.get(7)?,
        song_covers: false,
    })
}

const ARTIST_SELECT: &str = "SELECT ar.id, ar.name,
        (SELECT COUNT(*) FROM albums al WHERE al.album_artist_id = ar.id),
        (SELECT COUNT(*) FROM track_artists ta WHERE ta.artist_id = ar.id),
        EXISTS(SELECT 1 FROM artist_info i WHERE i.name = ar.name AND i.picture IS NOT NULL)
     FROM artists ar";

fn artist_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<ArtistSummary> {
    Ok(ArtistSummary {
        id: r.get(0)?,
        name: r.get(1)?,
        album_count: r.get(2)?,
        track_count: r.get(3)?,
        has_picture: r.get(4)?,
    })
}

/// What search looks at in one song, album or artist.
struct Searchable {
    id: i64,
    /// Title or name, artists, and the album or other names. Several names in
    /// one field are split by the unit separator.
    fields: [String; 3],
}

/// The ids of the rows that match what was typed, best first, then by
/// artist, album and the order they were added in.
fn best_of(rows: &[Searchable], q: &Query, typed: &str, fuzzy: bool, limit: u32) -> Vec<i64> {
    let mut found: Vec<(&Searchable, f64)> = rows
        .iter()
        .filter_map(|r| {
            let [title, artists, more] = &r.fields;
            // Exactly what was typed always counts, even inside a word, or
            // when it's all punctuation.
            let has = |f: &String| f.to_lowercase().contains(typed);
            let literal = r.fields.iter().any(has).then_some(0.5);
            let words = q.find(title, artists, more, fuzzy);
            let score = words.into_iter().chain(literal).reduce(f64::max)?;
            Some((r, (score * 50.0).round()))
        })
        .collect();
    let order = |r: &Searchable| (r.fields[1].to_lowercase(), r.fields[2].to_lowercase(), r.id);
    found.sort_by(|a, b| {
        b.1.total_cmp(&a.1)
            .then_with(|| order(a.0).cmp(&order(b.0)))
    });
    found.truncate(limit as usize);
    found.into_iter().map(|(r, _)| r.id).collect()
}

/// The FluidMusic library database.
pub struct Library {
    conn: Connection,
}

fn path_str(path: &Path) -> Result<&str> {
    path.to_str()
        .ok_or_else(|| Error::NonUtf8Path(path.to_path_buf()))
}

impl Library {
    /// Opens (or creates) the database at `path` and runs pending migrations.
    pub fn open(path: &Path) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    /// Opens a fresh in-memory database (for tests and previews).
    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        if migrate(&mut conn)? {
            let tx = conn.transaction()?;
            links::forget_shared_merges(&tx)?;
            links::relink(&tx)?;
            prune_orphans(&tx)?;
            tx.commit()?;
        }
        Ok(Self { conn })
    }

    /// The schema version (number of migrations applied).
    pub fn schema_version(&self) -> Result<u32> {
        Ok(self
            .conn
            .pragma_query_value(None, "user_version", |r| r.get(0))?)
    }

    /// Scans `root` and brings the database in line with it:
    /// new files are added, files whose mtime or size changed are re-read and
    /// updated, and rows for files under `root` that no longer exist are removed.
    pub fn rescan(&mut self, root: &Path) -> Result<RescanReport> {
        let hidden: HashSet<String> = self.hidden_paths()?;
        let blocked = self.blocked()?;
        let overrides = self.overrides()?;
        let files: Vec<ScannedFile> = scan_dir(root)?
            .into_iter()
            .filter(|f| f.path.to_str().is_none_or(|p| !hidden.contains(p)))
            .collect();
        let mut report = RescanReport::default();
        let tx = self.conn.transaction()?;

        // Existing rows under root, keyed by path.
        let mut existing: HashMap<String, (i64, u64)> = HashMap::new();
        {
            let mut stmt = tx.prepare("SELECT path, mtime_ns, size FROM tracks")?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })?;
            for row in rows {
                let (p, m, s) = row?;
                if Path::new(&p).starts_with(root) {
                    existing.insert(p, (m, u64::try_from(s).unwrap_or(0)));
                }
            }
        }

        let mut seen: HashSet<String> = HashSet::new();
        for file in &files {
            let Some(p) = file.path.to_str() else {
                report
                    .failed
                    .push((file.path.clone(), "path is not valid UTF-8".into()));
                continue;
            };
            seen.insert(p.to_owned());
            let old = existing.get(p);
            if old == Some(&(file.mtime_ns, file.size)) {
                report.unchanged += 1;
                continue;
            }
            match read_track(&file.path) {
                // A deleted song that came back (from a synced folder or a
                // backup). Copies already in the library stay.
                Ok(track) if old.is_none() && blocked.iter().any(|b| b.is(&file.path, &track)) => {
                    report.blocked += 1;
                }
                Ok(mut track) => {
                    if let Some(edits) = overrides.get(p) {
                        crate::portable::apply_edits(edits, &mut track);
                    }
                    upsert_track(&tx, &track, file)?;
                    if old.is_some() {
                        report.updated += 1;
                    } else {
                        report.added += 1;
                    }
                }
                Err(e) => report.failed.push((file.path.clone(), e.to_string())),
            }
        }

        for p in existing.keys().filter(|p| !seen.contains(*p)) {
            report.removed += tx.execute("DELETE FROM tracks WHERE path = ?1", [p])?;
        }

        if report.added + report.updated + report.removed > 0 {
            links::relink(&tx)?;
        }
        prune_orphans(&tx)?;
        sync_videos(&tx, root)?;
        tx.commit()?;
        Ok(report)
    }

    /// Music videos, each linked to its song when one matches.
    pub fn videos(&self) -> Result<Vec<VideoRow>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, path, title, artist, duration_ms FROM videos ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE")?;
        let mut rows: Vec<VideoRow> = stmt
            .query_map([], |r| {
                Ok(VideoRow {
                    id: r.get(0)?,
                    path: PathBuf::from(r.get::<_, String>(1)?),
                    title: r.get(2)?,
                    artist: r.get(3)?,
                    duration_ms: r.get::<_, i64>(4)?.try_into().unwrap_or(0),
                    track_id: None,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        if !rows.is_empty() {
            let items: Vec<crate::import::Item> = rows
                .iter()
                .map(|v| crate::import::Item {
                    title: v.title.clone(),
                    artist: v.artist.clone(),
                    album: None,
                    ..Default::default()
                })
                .collect();
            let lib = self.tracks(u32::MAX, 0)?;
            for (v, m) in rows
                .iter_mut()
                .zip(crate::import::match_items(&items, &lib))
            {
                v.track_id = m.track_id;
            }
        }
        Ok(rows)
    }

    pub fn video(&self, id: i64) -> Result<Option<VideoRow>> {
        Ok(self.videos()?.into_iter().find(|v| v.id == id))
    }

    /// Every track's path (for counting songs per folder).
    pub fn track_paths(&self) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare("SELECT path FROM tracks")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    /// Forgets every track under `root` (when a music folder is removed).
    /// Returns how many were removed. Files aren't touched.
    pub fn forget_root(&mut self, root: &Path) -> Result<usize> {
        let tx = self.conn.transaction()?;
        let paths: Vec<String> = {
            let mut stmt = tx.prepare("SELECT path FROM tracks")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            rows.filter_map(|r| r.ok())
                .filter(|p| Path::new(p).starts_with(root))
                .collect()
        };
        let mut n = 0;
        for p in &paths {
            n += tx.execute("DELETE FROM tracks WHERE path = ?1", [p])?;
        }
        let videos: Vec<String> = {
            let mut stmt = tx.prepare("SELECT path FROM videos")?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            rows.filter_map(|r| r.ok())
                .filter(|p| Path::new(p).starts_with(root))
                .collect()
        };
        for p in &videos {
            tx.execute("DELETE FROM videos WHERE path = ?1", [p])?;
        }
        links::relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(n)
    }

    /// Reads one file again (after its tags were edited) and updates its row.
    pub fn refresh_file(&mut self, path: &Path) -> Result<Option<TrackRow>> {
        if self.hidden_paths()?.contains(path_str(path)?) {
            return Ok(None);
        }
        let file = scanned(path)?;
        let mut track = read_track(path)?;
        if let Some(edits) = self.overrides()?.get(path_str(path)?) {
            crate::portable::apply_edits(edits, &mut track);
        }
        let tx = self.conn.transaction()?;
        upsert_track(&tx, &track, &file)?;
        links::relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        self.track_by_path(path)
    }

    /// Reads these files again, like [`refresh_file`](Self::refresh_file) but
    /// all at once. A file that can't be read keeps the song it has; those are
    /// returned.
    pub fn refresh_files(&mut self, paths: &[PathBuf]) -> Result<Vec<PathBuf>> {
        let hidden = self.hidden_paths()?;
        let overrides = self.overrides()?;
        let mut failed = Vec::new();
        let tx = self.conn.transaction()?;
        for path in paths {
            let name = path_str(path)?;
            if hidden.contains(name) {
                continue;
            }
            let (Ok(file), Ok(mut track)) = (scanned(path), read_track(path)) else {
                failed.push(path.clone());
                continue;
            };
            if let Some(edits) = overrides.get(name) {
                crate::portable::apply_edits(edits, &mut track);
            }
            upsert_track(&tx, &track, &file)?;
        }
        links::relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(failed)
    }

    /// Tag edits kept in the library for files that couldn't be written, by path.
    pub fn overrides(
        &self,
    ) -> Result<HashMap<String, std::collections::BTreeMap<String, serde_json::Value>>> {
        let mut stmt = self.conn.prepare("SELECT path, edits FROM tag_overrides")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut out = HashMap::new();
        for row in rows {
            let (p, e) = row?;
            if let Ok(map) = serde_json::from_str(&e) {
                out.insert(p, map);
            }
        }
        Ok(out)
    }

    /// Keeps tag edits for `path` in the library (merged with any kept
    /// before), for a file that can't be written. They're applied whenever
    /// the file is read.
    pub fn set_override(
        &mut self,
        path: &Path,
        edits: &std::collections::BTreeMap<String, serde_json::Value>,
    ) -> Result<()> {
        let p = path_str(path)?;
        let mut all = self.overrides()?.remove(p).unwrap_or_default();
        for (k, v) in edits {
            all.insert(k.clone(), v.clone());
        }
        self.conn.execute(
            "INSERT INTO tag_overrides(path, edits) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET edits = excluded.edits",
            params![p, serde_json::to_string(&all).unwrap_or_default()],
        )?;
        Ok(())
    }

    /// Forgets the kept edits for `path` (after they were written to the file).
    pub fn clear_override(&mut self, path: &Path) -> Result<()> {
        self.conn.execute(
            "DELETE FROM tag_overrides WHERE path = ?1",
            [path_str(path)?],
        )?;
        Ok(())
    }

    fn hidden_paths(&self) -> Result<HashSet<String>> {
        let mut stmt = self.conn.prepare("SELECT path FROM hidden")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.filter_map(|r| r.ok()).collect())
    }

    /// Files kept out of the library, newest first.
    pub fn hidden(&self) -> Result<Vec<HiddenFile>> {
        let mut stmt = self.conn.prepare(
            "SELECT path, title, artist, hidden_at FROM hidden ORDER BY hidden_at DESC, path",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(HiddenFile {
                path: PathBuf::from(r.get::<_, String>(0)?),
                title: r.get(1)?,
                artist: r.get(2)?,
                hidden_at: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Keeps a file out of the library: its song is removed now, and scans
    /// skip it until it's unhidden. The file isn't touched.
    pub fn hide(&mut self, h: &HiddenFile) -> Result<()> {
        let p = path_str(&h.path)?.to_owned();
        let tx = self.conn.transaction()?;
        tx.execute(
            "INSERT INTO hidden(path, title, artist, hidden_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(path) DO UPDATE SET title = excluded.title, artist = excluded.artist,
                hidden_at = excluded.hidden_at",
            params![p, h.title, h.artist, h.hidden_at],
        )?;
        tx.execute("DELETE FROM tracks WHERE path = ?1", [&p])?;
        links::relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Lets a hidden file back into the library (it's read again at once
    /// when it still exists). Returns whether it was hidden.
    pub fn unhide(&mut self, path: &Path) -> Result<bool> {
        let n = self
            .conn
            .execute("DELETE FROM hidden WHERE path = ?1", [path_str(path)?])?;
        if n > 0 && path.is_file() {
            let _ = self.refresh_file(path);
        }
        Ok(n > 0)
    }

    /// A small setting kept in the library.
    pub fn meta(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
            .optional()?)
    }

    pub fn set_meta(&mut self, key: &str, value: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO meta(key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    /// Every track's id, path, modification time (ns) and size.
    pub fn track_files(&self) -> Result<Vec<(i64, PathBuf, i64, u64)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, path, mtime_ns, size FROM tracks ORDER BY id")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                PathBuf::from(r.get::<_, String>(1)?),
                r.get::<_, i64>(2)?,
                u64::try_from(r.get::<_, i64>(3)?).unwrap_or(0),
            ))
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Gives track `from` the id `to`, so likes and playlists that name `to`
    /// find it again. Does nothing and returns false when `to` is taken or
    /// `from` doesn't exist.
    pub fn reassign_id(&mut self, from: i64, to: i64) -> Result<bool> {
        if from == to || to <= 0 {
            return Ok(false);
        }
        let tx = self.conn.transaction()?;
        let taken: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM tracks WHERE id = ?1)",
            [to],
            |r| r.get(0),
        )?;
        if taken {
            return Ok(false);
        }
        let n = tx.execute("UPDATE tracks SET id = ?1 WHERE id = ?2", [to, from])?;
        tx.commit()?;
        Ok(n == 1)
    }

    /// The largest track id in use (0 when empty).
    pub fn max_track_id(&self) -> Result<i64> {
        Ok(self
            .conn
            .query_row("SELECT COALESCE(MAX(id), 0) FROM tracks", [], |r| r.get(0))?)
    }

    /// Number of rows in `tracks`, `albums` and `artists`.
    pub fn counts(&self) -> Result<(u64, u64, u64)> {
        let c = |t: &str| -> Result<u64> {
            Ok(self
                .conn
                .query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| {
                    r.get::<_, i64>(0)
                })?
                .try_into()
                .unwrap_or(0))
        };
        Ok((c("tracks")?, c("albums")?, c("artists")?))
    }

    /// Looks up a track by path.
    pub fn track_by_path(&self, path: &Path) -> Result<Option<TrackRow>> {
        let p = path_str(path)?;
        let sql = format!("{TRACK_SELECT} WHERE t.path = ?1");
        Ok(self.conn.query_row(&sql, [p], track_from_row).optional()?)
    }

    /// Looks up a track by id.
    pub fn track(&self, id: i64) -> Result<Option<TrackRow>> {
        let sql = format!("{TRACK_SELECT} WHERE t.id = ?1");
        Ok(self.conn.query_row(&sql, [id], track_from_row).optional()?)
    }

    /// All tracks, ordered by album artist, album, disc and track number.
    pub fn tracks(&self, limit: u32, offset: u32) -> Result<Vec<TrackRow>> {
        let sql = format!("{TRACK_SELECT} {TRACK_ORDER} LIMIT ?1 OFFSET ?2");
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(params![limit, offset], track_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// All albums, ordered by album artist then title.
    pub fn albums(&self) -> Result<Vec<AlbumSummary>> {
        let sql = format!(
            "{ALBUM_SELECT} GROUP BY al.id ORDER BY aa.name COLLATE NOCASE, al.title COLLATE NOCASE"
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map([], album_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// One album and its tracks in disc/track order.
    pub fn album(&self, id: i64) -> Result<Option<AlbumDetail>> {
        let sql = format!("{ALBUM_SELECT} WHERE al.id = ?1 GROUP BY al.id");
        let Some(album) = self.conn.query_row(&sql, [id], album_from_row).optional()? else {
            return Ok(None);
        };
        let sql = format!("{TRACK_SELECT} WHERE t.album_id = ?1 {TRACK_ORDER}");
        let mut stmt = self.conn.prepare(&sql)?;
        let tracks = stmt
            .query_map([id], track_from_row)?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Some(AlbumDetail { album, tracks }))
    }

    /// All artists, ordered by name.
    pub fn artists(&self) -> Result<Vec<ArtistSummary>> {
        let sql = format!("{ARTIST_SELECT} ORDER BY ar.name COLLATE NOCASE");
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map([], artist_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// One artist, their albums, and tracks they appear on.
    pub fn artist(&self, id: i64) -> Result<Option<ArtistDetail>> {
        let sql = format!("{ARTIST_SELECT} WHERE ar.id = ?1");
        let Some(artist) = self
            .conn
            .query_row(&sql, [id], artist_from_row)
            .optional()?
        else {
            return Ok(None);
        };
        let sql = format!(
            "{ALBUM_SELECT} WHERE al.album_artist_id = ?1 GROUP BY al.id ORDER BY al.year, al.title COLLATE NOCASE"
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let albums = stmt
            .query_map([id], album_from_row)?
            .collect::<rusqlite::Result<_>>()?;
        let sql = format!(
            "{TRACK_SELECT} WHERE t.id IN (SELECT track_id FROM track_artists WHERE artist_id = ?1) {TRACK_ORDER}"
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let tracks = stmt
            .query_map([id], track_from_row)?
            .collect::<rusqlite::Result<_>>()?;
        let info = self.artist_info(&artist.name)?;
        let aliases = self.aliases_of(&artist.name)?;
        Ok(Some(ArtistDetail {
            artist,
            albums,
            tracks,
            info,
            aliases,
        }))
    }

    /// Search over track titles, albums and artists, best match first. The
    /// words can be in any order and spread over the title, artist and album,
    /// and the last one can be half typed. Typos are only allowed for when
    /// nothing is spelled that way. At most `limit` results of each kind.
    pub fn search(&self, query: &str, limit: u32) -> Result<SearchResults> {
        let typed = query.trim().to_lowercase();
        if typed.is_empty() {
            return Ok(SearchResults::default());
        }
        let q = Query::new(&typed);
        let songs = self.searchable(
            "SELECT t.id, t.title,
                COALESCE(t.artist_tag, '') || char(31) || COALESCE(
                    (SELECT group_concat(a.name, char(31)) FROM track_artists ta
                     JOIN artists a ON a.id = ta.artist_id WHERE ta.track_id = t.id), ''),
                al.title
             FROM tracks t
             LEFT JOIN albums al ON al.id = t.album_id",
        )?;
        let albums = self.searchable(
            "SELECT al.id, al.title, COALESCE(al.credit || char(31), '') || COALESCE(aa.name, ''), NULL
             FROM albums al LEFT JOIN artists aa ON aa.id = al.album_artist_id",
        )?;
        let artists = self.searchable(
            "SELECT ar.id, ar.name, NULL,
                (SELECT group_concat(alias, char(31)) FROM artist_aliases WHERE name = ar.name)
             FROM artists ar",
        )?;
        let find =
            |fuzzy| [&songs, &albums, &artists].map(|rows| best_of(rows, &q, &typed, fuzzy, limit));
        let mut found = find(false);
        if found.iter().all(Vec::is_empty) {
            found = find(true);
        }
        let [songs, albums, artists] = found;
        Ok(SearchResults {
            tracks: self.by_ids(
                &format!("{TRACK_SELECT} WHERE t.id = ?1"),
                &songs,
                track_from_row,
            )?,
            albums: self.by_ids(
                &format!("{ALBUM_SELECT} WHERE al.id = ?1 GROUP BY al.id"),
                &albums,
                album_from_row,
            )?,
            artists: self.by_ids(
                &format!("{ARTIST_SELECT} WHERE ar.id = ?1"),
                &artists,
                artist_from_row,
            )?,
        })
    }

    /// The words of each row to search in: id, title, artists, and the album
    /// or other names.
    fn searchable(&self, sql: &str) -> Result<Vec<Searchable>> {
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Searchable {
                    id: r.get(0)?,
                    fields: [
                        r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                        r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                        r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                    ],
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(rows)
    }

    /// The rows with these ids, in this order.
    fn by_ids<T>(
        &self,
        sql: &str,
        ids: &[i64],
        row: fn(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
    ) -> Result<Vec<T>> {
        let mut stmt = self.conn.prepare(sql)?;
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.extend(stmt.query_row([id], row).optional()?);
        }
        Ok(out)
    }

    /// Library totals.
    pub fn stats(&self) -> Result<LibraryStats> {
        let (tracks, albums, artists) = self.counts()?;
        let duration: i64 = self.conn.query_row(
            "SELECT COALESCE(SUM(duration_ms), 0) FROM tracks",
            [],
            |r| r.get(0),
        )?;
        Ok(LibraryStats {
            tracks,
            albums,
            artists,
            duration_ms: duration.try_into().unwrap_or(0),
        })
    }
}

/// Runs pending migrations. Returns whether there were any.
fn migrate(conn: &mut Connection) -> Result<bool> {
    let current: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(
            None,
            "user_version",
            u32::try_from(i + 1).unwrap_or(u32::MAX),
        )?;
        tx.commit()?;
    }
    Ok((current as usize) < MIGRATIONS.len())
}

/// A file as a scan finds it.
fn scanned(path: &Path) -> Result<crate::scan::ScannedFile> {
    let meta = std::fs::metadata(path)?;
    Ok(crate::scan::ScannedFile {
        path: path.to_path_buf(),
        mtime_ns: meta
            .modified()
            .ok()
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| i64::try_from(d.as_nanos()).unwrap_or(i64::MAX)),
        size: meta.len(),
    })
}

/// Saves a song's row. Its artists and album are worked out by
/// [`links::relink`], which has to run afterwards.
fn upsert_track(tx: &Transaction<'_>, track: &Track, file: &ScannedFile) -> Result<()> {
    let path = path_str(&file.path)?;
    tx.execute(
        "INSERT INTO tracks(path, mtime_ns, size, title, artist_tag, album_artist_tag, album_tag,
                            track_no, disc_no, year, genre, duration_ms, codec, sample_rate, bit_depth,
                            bitrate, gain_track, gain_album, source)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
         ON CONFLICT(path) DO UPDATE SET
            mtime_ns = excluded.mtime_ns, size = excluded.size, title = excluded.title,
            artist_tag = excluded.artist_tag, album_artist_tag = excluded.album_artist_tag,
            album_tag = excluded.album_tag,
            track_no = excluded.track_no, disc_no = excluded.disc_no, year = excluded.year,
            genre = excluded.genre, duration_ms = excluded.duration_ms, codec = excluded.codec,
            sample_rate = excluded.sample_rate, bit_depth = excluded.bit_depth,
            bitrate = excluded.bitrate, gain_track = excluded.gain_track,
            gain_album = excluded.gain_album, source = excluded.source",
        params![
            path,
            file.mtime_ns,
            i64::try_from(file.size).unwrap_or(i64::MAX),
            track.title,
            stored(track.artist.as_deref(), &track.artists),
            stored(track.album_artist.as_deref(), &[]),
            track.album,
            track.track_no,
            track.disc_no,
            track.year,
            track.genre,
            i64::try_from(track.duration_ms).unwrap_or(i64::MAX),
            track.codec,
            track.sample_rate,
            track.bit_depth,
            track.bitrate,
            track.gain_track,
            track.gain_album,
            track.source,
        ],
    )?;
    Ok(())
}

/// Brings the `videos` table under `root` in line with the files there.
fn sync_videos(tx: &Transaction<'_>, root: &Path) -> Result<()> {
    let files = crate::scan::scan_videos(root)?;
    let mut existing: HashMap<String, (i64, i64)> = HashMap::new();
    {
        let mut stmt = tx.prepare("SELECT path, mtime_ns, size FROM videos")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        for row in rows {
            let (p, m, s) = row?;
            if Path::new(&p).starts_with(root) {
                existing.insert(p, (m, s));
            }
        }
    }
    let mut seen = HashSet::new();
    for f in &files {
        let Some(p) = f.path.to_str() else { continue };
        seen.insert(p.to_owned());
        let size = i64::try_from(f.size).unwrap_or(i64::MAX);
        if existing.get(p) == Some(&(f.mtime_ns, size)) {
            continue;
        }
        let (title, artist, duration) = video_info(&f.path);
        tx.execute(
            "INSERT INTO videos(path, mtime_ns, size, title, artist, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(path) DO UPDATE SET mtime_ns = excluded.mtime_ns, size = excluded.size,
                title = excluded.title, artist = excluded.artist, duration_ms = excluded.duration_ms",
            params![p, f.mtime_ns, size, title, artist, i64::try_from(duration).unwrap_or(0)],
        )?;
    }
    for p in existing.keys().filter(|p| !seen.contains(*p)) {
        tx.execute("DELETE FROM videos WHERE path = ?1", [p])?;
    }
    Ok(())
}

/// Removes albums with no tracks, then artists with no tracks or albums.
fn prune_orphans(tx: &Transaction<'_>) -> Result<()> {
    tx.execute(
        "DELETE FROM albums WHERE id NOT IN (SELECT album_id FROM tracks WHERE album_id IS NOT NULL)",
        [],
    )?;
    tx.execute(
        "DELETE FROM artists WHERE id NOT IN (SELECT artist_id FROM track_artists)
           AND id NOT IN (SELECT artist_id FROM tracks WHERE artist_id IS NOT NULL)
           AND id NOT IN (SELECT album_artist_id FROM albums WHERE album_artist_id IS NOT NULL)",
        [],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_run_once() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("lib.sqlite");
        let lib = Library::open(&db).unwrap();
        assert_eq!(lib.schema_version().unwrap() as usize, MIGRATIONS.len());
        drop(lib);
        // Reopening does not re-run migrations (they would fail on CREATE TABLE).
        let lib = Library::open(&db).unwrap();
        assert_eq!(lib.schema_version().unwrap() as usize, MIGRATIONS.len());
        assert_eq!(lib.counts().unwrap(), (0, 0, 0));
    }

    /// A library from before songs could have several artists.
    #[test]
    fn collabs_are_separated_when_upgrading() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("lib.sqlite");
        let conn = Connection::open(&db).unwrap();
        for sql in &MIGRATIONS[..6] {
            conn.execute_batch(sql).unwrap();
        }
        conn.pragma_update(None, "user_version", 6).unwrap();
        conn.execute_batch(
            "INSERT INTO artists VALUES (1, 'Jamie Paige'), (2, 'Jamie Paige, Tobuscus'), (3, 'Various');
             INSERT INTO albums VALUES (1, 'Solo', 1, 2020), (2, 'Both', 2, 2021), (3, 'Hits', 3, NULL);
             INSERT INTO tracks(id, path, mtime_ns, size, title, artist_id, album_id, duration_ms, codec) VALUES
                (1, '/m/1', 5, 1, 'One', 1, 1, 1, 'MP3'),
                (2, '/m/2', 5, 1, 'Two', 2, 2, 1, 'MP3'),
                (3, '/m/3', 5, 1, 'Three', 2, 3, 1, 'MP3'),
                (4, '/m/4', 5, 1, 'Four', NULL, NULL, 1, 'MP3');
             INSERT INTO artist_aliases VALUES ('Jamie Paige', 'Jamie Paige, Tobuscus');",
        )
        .unwrap();
        drop(conn);
        let lib = Library::open(&db).unwrap();
        let names: Vec<_> = lib.artists().unwrap();
        let names: Vec<_> = names
            .iter()
            .map(|a| (a.name.as_str(), a.track_count))
            .collect();
        assert_eq!(names, [("Jamie Paige", 3), ("Tobuscus", 2), ("Various", 0)]);
        // Albums keep their ids, and the shared one is by the first artist.
        let albums = lib.albums().unwrap();
        let mut ids: Vec<_> = albums
            .iter()
            .map(|a| (a.id, a.album_artist.as_deref()))
            .collect();
        ids.sort_unstable();
        assert_eq!(
            ids,
            [
                (1, Some("Jamie Paige")),
                (2, Some("Jamie Paige")),
                (3, Some("Various"))
            ]
        );
        assert_eq!(
            lib.track(3).unwrap().unwrap().track.artist.as_deref(),
            Some("Jamie Paige, Tobuscus")
        );
        assert_eq!(lib.track(4).unwrap().unwrap().artists, []);
    }
}
