//! The library database: SQLite (bundled) with versioned migrations.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, Transaction, params};

use crate::scan::{ScannedFile, scan_dir};
use crate::tags::{Track, read_track};
use crate::{Error, Result};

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
];

/// Counts from a [`Library::rescan`].
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct RescanReport {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub removed: usize,
    /// Files that were found but whose tags could not be read, with the reason.
    /// Existing rows for these files are kept.
    pub failed: Vec<(PathBuf, String)>,
}

/// A track row joined with its artist and album names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackRow {
    pub id: i64,
    pub track: Track,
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
        migrate(&mut conn)?;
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
        let files = scan_dir(root)?;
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
                Ok(track) => {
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

        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(report)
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
        Ok(self
            .conn
            .query_row(
                "SELECT t.id, t.path, t.title, ar.name, al.title, aa.name,
                        t.track_no, t.disc_no, t.year, t.genre, t.duration_ms,
                        t.codec, t.sample_rate, t.bit_depth, t.bitrate
                 FROM tracks t
                 LEFT JOIN artists ar ON ar.id = t.artist_id
                 LEFT JOIN albums al ON al.id = t.album_id
                 LEFT JOIN artists aa ON aa.id = al.album_artist_id
                 WHERE t.path = ?1",
                [p],
                |r| {
                    Ok(TrackRow {
                        id: r.get(0)?,
                        track: Track {
                            path: PathBuf::from(r.get::<_, String>(1)?),
                            title: r.get(2)?,
                            artist: r.get(3)?,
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
                        },
                    })
                },
            )
            .optional()?)
    }
}

fn migrate(conn: &mut Connection) -> Result<()> {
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
    Ok(())
}

fn artist_id(tx: &Transaction<'_>, name: Option<&str>) -> Result<Option<i64>> {
    let Some(name) = name else { return Ok(None) };
    tx.execute("INSERT OR IGNORE INTO artists(name) VALUES (?1)", [name])?;
    Ok(Some(tx.query_row(
        "SELECT id FROM artists WHERE name = ?1",
        [name],
        |r| r.get(0),
    )?))
}

fn album_id(tx: &Transaction<'_>, track: &Track) -> Result<Option<i64>> {
    let Some(title) = track.album.as_deref() else {
        return Ok(None);
    };
    // Group by album artist, falling back to the track artist.
    let aa = artist_id(
        tx,
        track.album_artist.as_deref().or(track.artist.as_deref()),
    )?;
    let found: Option<i64> = tx
        .query_row(
            "SELECT id FROM albums WHERE title = ?1 AND album_artist_id IS ?2",
            params![title, aa],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = found {
        if track.year.is_some() {
            tx.execute(
                "UPDATE albums SET year = COALESCE(year, ?2) WHERE id = ?1",
                params![id, track.year],
            )?;
        }
        return Ok(Some(id));
    }
    tx.execute(
        "INSERT INTO albums(title, album_artist_id, year) VALUES (?1, ?2, ?3)",
        params![title, aa, track.year],
    )?;
    Ok(Some(tx.last_insert_rowid()))
}

fn upsert_track(tx: &Transaction<'_>, track: &Track, file: &ScannedFile) -> Result<()> {
    let path = path_str(&file.path)?;
    let artist = artist_id(tx, track.artist.as_deref())?;
    let album = album_id(tx, track)?;
    tx.execute(
        "INSERT INTO tracks(path, mtime_ns, size, title, artist_id, album_id, track_no, disc_no,
                            year, genre, duration_ms, codec, sample_rate, bit_depth, bitrate)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
         ON CONFLICT(path) DO UPDATE SET
            mtime_ns = excluded.mtime_ns, size = excluded.size, title = excluded.title,
            artist_id = excluded.artist_id, album_id = excluded.album_id,
            track_no = excluded.track_no, disc_no = excluded.disc_no, year = excluded.year,
            genre = excluded.genre, duration_ms = excluded.duration_ms, codec = excluded.codec,
            sample_rate = excluded.sample_rate, bit_depth = excluded.bit_depth,
            bitrate = excluded.bitrate",
        params![
            path,
            file.mtime_ns,
            i64::try_from(file.size).unwrap_or(i64::MAX),
            track.title,
            artist,
            album,
            track.track_no,
            track.disc_no,
            track.year,
            track.genre,
            i64::try_from(track.duration_ms).unwrap_or(i64::MAX),
            track.codec,
            track.sample_rate,
            track.bit_depth,
            track.bitrate,
        ],
    )?;
    Ok(())
}

/// Removes albums with no tracks, then artists with no tracks or albums.
fn prune_orphans(tx: &Transaction<'_>) -> Result<()> {
    tx.execute(
        "DELETE FROM albums WHERE id NOT IN (SELECT album_id FROM tracks WHERE album_id IS NOT NULL)",
        [],
    )?;
    tx.execute(
        "DELETE FROM artists WHERE id NOT IN (SELECT artist_id FROM tracks WHERE artist_id IS NOT NULL)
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
}
