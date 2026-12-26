//! Songs people deleted for good, and the ones they never want back.
//!
//! Deleting takes the song's row out of the library after its file is gone.
//! When someone also asks to keep it from coming back, it's remembered here
//! (`blocked`), and scans, uploads and downloads leave it out until it's
//! allowed again.

use std::path::Path;

use rusqlite::params;
use serde::{Deserialize, Serialize};

use super::{Library, links, path_str, prune_orphans};
use crate::Result;
use crate::tags::Track;

/// A deleted song that's kept from coming back.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct BlockedSong {
    /// Its number in this library's list (not the song's old id).
    #[serde(skip)]
    pub id: i64,
    /// The deleted file's name, for songs without a title.
    pub name: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub duration_ms: u64,
    /// The page it was downloaded from.
    pub source: Option<String>,
    /// The deleted file's [`crate::portable::fingerprint`], or empty.
    pub fingerprint: String,
    /// Unix seconds.
    pub blocked_at: i64,
}

fn same_words(a: Option<&str>, b: Option<&str>) -> bool {
    let norm = |s: &str| {
        s.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
    };
    match (a.map(norm), b.map(norm)) {
        (Some(a), Some(b)) => !a.is_empty() && a == b,
        _ => false,
    }
}

impl BlockedSong {
    /// Whether the file at `path`, holding `t`, is this song: the same file,
    /// from the same page, or the same title, artist and length.
    pub fn is(&self, path: &Path, t: &Track) -> bool {
        (self.source.is_some() && self.source == t.source)
            || (same_words(self.title.as_deref(), t.title.as_deref())
                && same_words(self.artist.as_deref(), t.artist.as_deref())
                && self.duration_ms.abs_diff(t.duration_ms) <= 2000)
            || (!self.fingerprint.is_empty()
                && crate::portable::fingerprint(path).is_ok_and(|f| f == self.fingerprint))
    }
}

impl Library {
    /// Takes the songs at `paths` out of the library, with everything kept
    /// about their files (tag edits, being hidden). Call it once the files
    /// are deleted, or the next scan brings the songs back.
    pub fn forget_files(&mut self, paths: &[&Path]) -> Result<()> {
        let tx = self.conn.transaction()?;
        for path in paths {
            let p = path_str(path)?;
            for table in ["tracks", "hidden", "tag_overrides"] {
                tx.execute(&format!("DELETE FROM {table} WHERE path = ?1"), [p])?;
            }
        }
        links::relink(&tx)?;
        prune_orphans(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Keeps a song from coming back into the library.
    pub fn block(&mut self, b: &BlockedSong) -> Result<()> {
        self.conn.execute(
            "INSERT INTO blocked(name, title, artist, duration_ms, source, fingerprint, blocked_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                b.name,
                b.title,
                b.artist,
                i64::try_from(b.duration_ms).unwrap_or(i64::MAX),
                b.source,
                b.fingerprint,
                b.blocked_at
            ],
        )?;
        Ok(())
    }

    /// Lets a blocked song in again. Returns whether it was blocked.
    pub fn unblock(&mut self, id: i64) -> Result<bool> {
        Ok(self
            .conn
            .execute("DELETE FROM blocked WHERE id = ?1", [id])?
            > 0)
    }

    /// Songs kept from coming back, newest first.
    pub fn blocked(&self) -> Result<Vec<BlockedSong>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, title, artist, duration_ms, source, fingerprint, blocked_at
             FROM blocked ORDER BY blocked_at DESC, id DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(BlockedSong {
                id: r.get(0)?,
                name: r.get(1)?,
                title: r.get(2)?,
                artist: r.get(3)?,
                duration_ms: u64::try_from(r.get::<_, i64>(4)?).unwrap_or(0),
                source: r.get(5)?,
                fingerprint: r.get(6)?,
                blocked_at: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}
