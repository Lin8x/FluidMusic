//! Sync, device linking and backups storage. The server stores what clients
//! send but can't read it: sync data and keys are end-to-end encrypted by the
//! apps (see `fluidmusic-vault`), and backups are encrypted with the owner's
//! backup password.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::auth::migrate;

/// Largest sync blob accepted.
pub const MAX_BLOB: usize = 16 * 1024 * 1024;
/// How long a pairing waits for the other device.
pub const PAIRING_SECS: i64 = 10 * 60;

const MIGRATIONS: &[&str] = &[
    r#"
    CREATE TABLE spaces (
        id         TEXT PRIMARY KEY,
        version    INTEGER NOT NULL,
        epoch      INTEGER NOT NULL,
        data       BLOB NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE TABLE devices (
        space_id    TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
        id          TEXT NOT NULL,
        name        TEXT NOT NULL,
        public_key  TEXT NOT NULL,
        wrapped_key TEXT NOT NULL,
        epoch       INTEGER NOT NULL,
        added_at    INTEGER NOT NULL,
        last_seen   INTEGER,
        PRIMARY KEY (space_id, id)
    );
    CREATE TABLE pairings (
        code       TEXT PRIMARY KEY,
        public_key TEXT NOT NULL,
        name       TEXT NOT NULL,
        answer     TEXT,
        created_at INTEGER NOT NULL
    );
    CREATE TABLE backups (
        ns         TEXT NOT NULL,
        name       TEXT NOT NULL,
        size       INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (ns, name)
    );
"#,
    // Which linked device a synced device is on. Once that one is removed the
    // synced device is cut off too, and the others change the key.
    r#"
    ALTER TABLE devices ADD COLUMN link TEXT;
    ALTER TABLE devices ADD COLUMN cut INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE spaces ADD COLUMN new_key INTEGER NOT NULL DEFAULT 0;
"#,
];

pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

/// A new random 32-character hex id.
pub fn random_hex() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("operating system random source failed");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Whether a synced device's id stands for recovery words (see
/// `recovery.rs` in the vault).
fn is_recovery(id: &str) -> bool {
    id.starts_with("0ec0e4ed")
}

/// A 32-character lowercase hex id, as the apps generate.
pub fn valid_id(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Backup file names: letters, digits, dot, dash, underscore; no leading dot.
pub fn valid_backup_name(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && !s.starts_with('.')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub added_at: i64,
    pub last_seen: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct Blob {
    pub version: i64,
    pub epoch: i64,
    pub data: Vec<u8>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct BackupInfo {
    pub name: String,
    pub size: i64,
    pub created_at: i64,
}

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error("not found")]
    NotFound,
    #[error("this device isn't linked")]
    NotLinked,
    #[error("someone else changed it first")]
    Conflict { version: i64, epoch: i64 },
    #[error("already exists")]
    Exists,
    #[error("invalid request: {0}")]
    Invalid(&'static str),
    #[error(transparent)]
    Db(#[from] rusqlite::Error),
}

pub type Result<T> = std::result::Result<T, SyncError>;

pub struct NewDevice<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub public_key: &'a str,
    pub wrapped_key: &'a str,
}

fn check_device(d: &NewDevice<'_>) -> Result<()> {
    if !valid_id(d.id) {
        return Err(SyncError::Invalid("device id"));
    }
    if d.name.trim().is_empty() || d.name.chars().count() > 64 {
        return Err(SyncError::Invalid("device name"));
    }
    if d.public_key.len() > 4096 || d.wrapped_key.len() > 4096 {
        return Err(SyncError::Invalid("key size"));
    }
    Ok(())
}

pub struct SyncStore {
    conn: Connection,
    backups_dir: PathBuf,
}

impl SyncStore {
    pub fn open(db: &Path, backups_dir: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open(db)?, backups_dir)
    }

    pub fn open_in_memory(backups_dir: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?, backups_dir)
    }

    fn init(mut conn: Connection, backups_dir: &Path) -> rusqlite::Result<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        migrate(&mut conn, MIGRATIONS)?;
        Ok(Self {
            conn,
            backups_dir: backups_dir.to_path_buf(),
        })
    }

    // ---------- spaces ----------

    /// Creates a sync space with its first device.
    pub fn create(&mut self, space: &str, data: &[u8], first: &NewDevice<'_>) -> Result<i64> {
        if !valid_id(space) {
            return Err(SyncError::Invalid("sync id"));
        }
        check_device(first)?;
        if data.len() > MAX_BLOB {
            return Err(SyncError::Invalid("too large"));
        }
        let tx = self.conn.transaction()?;
        let exists: bool = tx
            .query_row("SELECT 1 FROM spaces WHERE id = ?1", [space], |_| Ok(true))
            .optional()?
            .unwrap_or(false);
        if exists {
            return Err(SyncError::Exists);
        }
        let t = now();
        tx.execute(
            "INSERT INTO spaces(id, version, epoch, data, updated_at) VALUES (?1, 1, 1, ?2, ?3)",
            params![space, data, t],
        )?;
        tx.execute(
            "INSERT INTO devices(space_id, id, name, public_key, wrapped_key, epoch, added_at, last_seen)
             VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
            params![space, first.id, first.name.trim(), first.public_key, first.wrapped_key, t],
        )?;
        tx.commit()?;
        Ok(1)
    }

    /// The space that the recovery words with this id belong to.
    pub fn find_recovery(&self, id: &str) -> Result<String> {
        self.conn
            .query_row(
                "SELECT space_id FROM devices WHERE id = ?1 AND cut = 0",
                [Some(id).filter(|i| is_recovery(i))],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(SyncError::NotFound)
    }

    /// Checks `device` is linked to `space` and records that it was seen, and
    /// through which linked device (`link`).
    pub fn touch(&self, space: &str, device: &str, link: Option<&str>) -> Result<()> {
        // Recovery words belong to a person, not to the device they're typed on.
        let link = link.filter(|_| !is_recovery(device));
        let n = self.conn.execute(
            "UPDATE devices SET last_seen = ?3, link = COALESCE(?4, link)
             WHERE space_id = ?1 AND id = ?2 AND cut = 0",
            params![space, device, now(), link],
        )?;
        if n == 0 {
            let space_exists: bool = self
                .conn
                .query_row("SELECT 1 FROM spaces WHERE id = ?1", [space], |_| Ok(true))
                .optional()?
                .unwrap_or(false);
            return Err(if space_exists {
                SyncError::NotLinked
            } else {
                SyncError::NotFound
            });
        }
        Ok(())
    }

    pub fn blob(&self, space: &str) -> Result<Blob> {
        self.conn
            .query_row(
                "SELECT version, epoch, data, updated_at FROM spaces WHERE id = ?1",
                [space],
                |r| {
                    Ok(Blob {
                        version: r.get(0)?,
                        epoch: r.get(1)?,
                        data: r.get(2)?,
                        updated_at: r.get(3)?,
                    })
                },
            )
            .optional()?
            .ok_or(SyncError::NotFound)
    }

    /// The linked devices that sync `space`.
    pub fn links(&self, space: &str) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT DISTINCT link FROM devices WHERE space_id = ?1 AND link IS NOT NULL",
        )?;
        let rows = stmt.query_map([space], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Cuts off what's on a linked device that was removed (`linked` says
    /// which still are), or lets it back in after an undo. Returns whether the
    /// devices should agree on a new key because of it.
    pub fn settle(&mut self, space: &str, linked: impl Fn(&str) -> bool) -> Result<bool> {
        let links = self.links(space)?;
        let tx = self.conn.transaction()?;
        let mut changed = 0;
        for l in links {
            changed += tx.execute(
                "UPDATE devices SET cut = ?3 WHERE space_id = ?1 AND link = ?2 AND cut <> ?3",
                params![space, l, !linked(&l)],
            )?;
        }
        if changed > 0 {
            tx.execute("UPDATE spaces SET new_key = 1 WHERE id = ?1", [space])?;
        }
        let new_key = tx
            .query_row("SELECT new_key FROM spaces WHERE id = ?1", [space], |r| {
                r.get(0)
            })
            .optional()?;
        tx.commit()?;
        new_key.ok_or(SyncError::NotFound)
    }

    /// Replaces the data if `expected_version` and `epoch` are current.
    /// Returns the new version.
    pub fn put(
        &mut self,
        space: &str,
        expected_version: i64,
        epoch: i64,
        data: &[u8],
    ) -> Result<i64> {
        if data.len() > MAX_BLOB {
            return Err(SyncError::Invalid("too large"));
        }
        let tx = self.conn.transaction()?;
        let (v, e): (i64, i64) = tx
            .query_row(
                "SELECT version, epoch FROM spaces WHERE id = ?1",
                [space],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or(SyncError::NotFound)?;
        if v != expected_version || e != epoch {
            return Err(SyncError::Conflict {
                version: v,
                epoch: e,
            });
        }
        tx.execute(
            "UPDATE spaces SET version = ?2, data = ?3, updated_at = ?4 WHERE id = ?1",
            params![space, v + 1, data, now()],
        )?;
        tx.commit()?;
        Ok(v + 1)
    }

    /// Deletes a space and its devices: sync stops everywhere.
    pub fn delete(&self, space: &str) -> Result<()> {
        if self
            .conn
            .execute("DELETE FROM spaces WHERE id = ?1", [space])?
            == 0
        {
            return Err(SyncError::NotFound);
        }
        Ok(())
    }

    // ---------- devices ----------

    pub fn devices(&self, space: &str) -> Result<Vec<DeviceInfo>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, added_at, last_seen FROM devices WHERE space_id = ?1 AND cut = 0 ORDER BY added_at, id",
        )?;
        let rows = stmt.query_map([space], |r| {
            Ok(DeviceInfo {
                id: r.get(0)?,
                name: r.get(1)?,
                added_at: r.get(2)?,
                last_seen: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// The calling device's wrapped key and the epoch it's for.
    pub fn key_for(&self, space: &str, device: &str) -> Result<(String, i64)> {
        self.conn
            .query_row(
                "SELECT wrapped_key, epoch FROM devices WHERE space_id = ?1 AND id = ?2",
                [space, device],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or(SyncError::NotLinked)
    }

    pub fn public_keys(&self, space: &str) -> Result<Vec<(String, String)>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, public_key FROM devices WHERE space_id = ?1 AND cut = 0 ORDER BY id",
        )?;
        let rows = stmt.query_map([space], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Links another device (with the key wrapped for it at the current epoch).
    pub fn add_device(&self, space: &str, epoch: i64, d: &NewDevice<'_>) -> Result<()> {
        check_device(d)?;
        let cur = self.blob(space)?.epoch;
        if cur != epoch {
            return Err(SyncError::Conflict {
                version: self.blob(space)?.version,
                epoch: cur,
            });
        }
        let n = self.conn.execute(
            "INSERT OR IGNORE INTO devices(space_id, id, name, public_key, wrapped_key, epoch, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![space, d.id, d.name.trim(), d.public_key, d.wrapped_key, epoch, now()],
        )?;
        if n == 0 {
            return Err(SyncError::Exists);
        }
        Ok(())
    }

    /// Rotates the sync key: removes `revoke`, stores a newly wrapped key for
    /// every remaining device, bumps the epoch and replaces the data. All or
    /// nothing. Returns the new (version, epoch).
    pub fn rotate(
        &mut self,
        space: &str,
        expected_version: i64,
        revoke: &[String],
        keys: &[(String, String)],
        data: &[u8],
    ) -> Result<(i64, i64)> {
        if data.len() > MAX_BLOB {
            return Err(SyncError::Invalid("too large"));
        }
        let tx = self.conn.transaction()?;
        let (v, e): (i64, i64) = tx
            .query_row(
                "SELECT version, epoch FROM spaces WHERE id = ?1",
                [space],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or(SyncError::NotFound)?;
        if v != expected_version {
            return Err(SyncError::Conflict {
                version: v,
                epoch: e,
            });
        }
        for id in revoke {
            tx.execute(
                "DELETE FROM devices WHERE space_id = ?1 AND id = ?2",
                [space, id],
            )?;
        }
        let remaining: Vec<String> = {
            let mut stmt =
                tx.prepare("SELECT id FROM devices WHERE space_id = ?1 AND cut = 0 ORDER BY id")?;
            stmt.query_map([space], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?
        };
        let mut given: Vec<&String> = keys.iter().map(|(id, _)| id).collect();
        given.sort();
        given.dedup();
        if given.len() != remaining.len() || given.iter().zip(&remaining).any(|(a, b)| *a != b) {
            return Err(SyncError::Invalid(
                "a new key is needed for every remaining device",
            ));
        }
        let ne = e + 1;
        for (id, w) in keys {
            if w.len() > 4096 {
                return Err(SyncError::Invalid("key size"));
            }
            tx.execute(
                "UPDATE devices SET wrapped_key = ?3, epoch = ?4 WHERE space_id = ?1 AND id = ?2",
                params![space, id, w, ne],
            )?;
        }
        tx.execute(
            "UPDATE spaces SET version = ?2, epoch = ?3, data = ?4, updated_at = ?5, new_key = 0 WHERE id = ?1",
            params![space, v + 1, ne, data, now()],
        )?;
        tx.commit()?;
        Ok((v + 1, ne))
    }

    // ---------- pairing ----------

    fn sweep_pairings(&self) -> rusqlite::Result<()> {
        self.conn.execute(
            "DELETE FROM pairings WHERE created_at < ?1",
            [now() - PAIRING_SECS],
        )?;
        Ok(())
    }

    /// Starts a pairing for a new device; returns a code like `K7Q2-M9XD`.
    pub fn start_pairing(&self, public_key: &str, name: &str) -> Result<String> {
        if public_key.len() > 4096 || name.trim().is_empty() || name.chars().count() > 64 {
            return Err(SyncError::Invalid("pairing"));
        }
        self.sweep_pairings()?;
        // Crockford-style alphabet without look-alikes.
        const ALPHA: &[u8] = b"23456789ABCDEFGHJKMNPQRSTVWXYZ";
        let mut b = [0u8; 8];
        getrandom::fill(&mut b).map_err(|_| SyncError::Invalid("random source"))?;
        let c: String = b
            .iter()
            .map(|x| ALPHA[*x as usize % ALPHA.len()] as char)
            .collect();
        let code = format!("{}-{}", &c[..4], &c[4..]);
        self.conn.execute(
            "INSERT INTO pairings(code, public_key, name, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![code, public_key, name.trim(), now()],
        )?;
        Ok(code)
    }

    /// The new device's public key and name, for the existing device.
    pub fn pairing(&self, code: &str) -> Result<(String, String)> {
        self.sweep_pairings()?;
        self.conn
            .query_row(
                "SELECT public_key, name FROM pairings WHERE code = ?1 AND answer IS NULL",
                [code.to_ascii_uppercase()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or(SyncError::NotFound)
    }

    pub fn answer_pairing(&self, code: &str, answer: &str) -> Result<()> {
        if answer.len() > 64 * 1024 {
            return Err(SyncError::Invalid("answer size"));
        }
        self.sweep_pairings()?;
        let n = self.conn.execute(
            "UPDATE pairings SET answer = ?2 WHERE code = ?1 AND answer IS NULL",
            params![code.to_ascii_uppercase(), answer],
        )?;
        if n == 0 {
            return Err(SyncError::NotFound);
        }
        Ok(())
    }

    /// The answer for the new device, once. `Ok(None)` while waiting.
    pub fn take_answer(&self, code: &str) -> Result<Option<String>> {
        self.sweep_pairings()?;
        let code = code.to_ascii_uppercase();
        let row: Option<Option<String>> = self
            .conn
            .query_row(
                "SELECT answer FROM pairings WHERE code = ?1",
                [&code],
                |r| r.get(0),
            )
            .optional()?;
        match row {
            None => Err(SyncError::NotFound),
            Some(None) => Ok(None),
            Some(Some(a)) => {
                self.conn
                    .execute("DELETE FROM pairings WHERE code = ?1", [&code])?;
                Ok(Some(a))
            }
        }
    }

    // ---------- backups ----------

    pub fn backup_path(&self, ns: &str, name: &str) -> Result<PathBuf> {
        if !valid_id(ns) || !valid_backup_name(name) {
            return Err(SyncError::Invalid("backup name"));
        }
        Ok(self.backups_dir.join(ns).join(name))
    }

    pub fn record_backup(&self, ns: &str, name: &str, size: i64) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO backups(ns, name, size, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![ns, name, size, now()],
        )?;
        Ok(())
    }

    pub fn backups(&self, ns: &str) -> Result<Vec<BackupInfo>> {
        let mut stmt = self
            .conn
            .prepare("SELECT name, size, created_at FROM backups WHERE ns = ?1 ORDER BY created_at DESC, name DESC")?;
        let rows = stmt.query_map([ns], |r| {
            Ok(BackupInfo {
                name: r.get(0)?,
                size: r.get(1)?,
                created_at: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Backups stored since `since`, as (namespace, name, path), for mirroring.
    pub fn backups_since(&self, since: i64) -> Result<Vec<(String, String, PathBuf)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT ns, name FROM backups WHERE created_at >= ?1 ORDER BY created_at")?;
        let rows = stmt.query_map([since], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (ns, name) = row?;
            let path = self.backups_dir.join(&ns).join(&name);
            out.push((ns, name, path));
        }
        Ok(out)
    }

    pub fn forget_backup(&self, ns: &str, name: &str) -> Result<bool> {
        Ok(self.conn.execute(
            "DELETE FROM backups WHERE ns = ?1 AND name = ?2",
            [ns, name],
        )? > 0)
    }

    // ---------- mirroring ----------

    /// Spaces changed since `since` (unix seconds), for mirroring.
    pub fn changed_spaces(&self, since: i64) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM spaces WHERE updated_at >= ?1 ORDER BY id")?;
        let rows = stmt.query_map([since], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Everything about a space, for mirroring to another server.
    pub fn export_space(&self, space: &str) -> Result<SpaceExport> {
        let b = self.blob(space)?;
        let mut stmt = self.conn.prepare(
            "SELECT id, name, public_key, wrapped_key, epoch, added_at, last_seen FROM devices WHERE space_id = ?1 AND cut = 0",
        )?;
        let devices = stmt
            .query_map([space], |r| {
                Ok(DeviceExport {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    public_key: r.get(2)?,
                    wrapped_key: r.get(3)?,
                    epoch: r.get(4)?,
                    added_at: r.get(5)?,
                    last_seen: r.get(6)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(SpaceExport {
            version: b.version,
            epoch: b.epoch,
            updated_at: b.updated_at,
            data: b.data,
            devices,
        })
    }

    /// Takes a mirrored space if it's newer than ours (higher version, or the
    /// same version changed later). Returns whether it was taken.
    pub fn import_space(&mut self, space: &str, s: &SpaceExport) -> Result<bool> {
        if !valid_id(space) || s.data.len() > MAX_BLOB {
            return Err(SyncError::Invalid("mirror"));
        }
        let tx = self.conn.transaction()?;
        let ours: Option<(i64, i64)> = tx
            .query_row(
                "SELECT version, updated_at FROM spaces WHERE id = ?1",
                [space],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        if let Some((v, u)) = ours
            && (v > s.version || (v == s.version && u >= s.updated_at))
        {
            return Ok(false);
        }
        tx.execute("DELETE FROM spaces WHERE id = ?1", [space])?;
        tx.execute(
            "INSERT INTO spaces(id, version, epoch, data, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![space, s.version, s.epoch, s.data, s.updated_at],
        )?;
        for d in &s.devices {
            tx.execute(
                "INSERT INTO devices(space_id, id, name, public_key, wrapped_key, epoch, added_at, last_seen)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![space, d.id, d.name, d.public_key, d.wrapped_key, d.epoch, d.added_at, d.last_seen],
            )?;
        }
        tx.commit()?;
        Ok(true)
    }
}

#[derive(Debug, Clone, Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct DeviceExport {
    pub id: String,
    pub name: String,
    pub public_key: String,
    pub wrapped_key: String,
    pub epoch: i64,
    pub added_at: i64,
    pub last_seen: Option<i64>,
}

#[derive(Debug, Clone, Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct SpaceExport {
    pub version: i64,
    pub epoch: i64,
    pub updated_at: i64,
    #[serde(with = "b64bytes")]
    pub data: Vec<u8>,
    pub devices: Vec<DeviceExport>,
}

mod b64bytes {
    use base64::Engine as _;
    use base64::engine::general_purpose::STANDARD as B64;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(v: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&B64.encode(v))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        let s = String::deserialize(d)?;
        B64.decode(s).map_err(serde::de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: &str = "0123456789abcdef0123456789abcdef";
    const D1: &str = "11111111111111111111111111111111";
    const D2: &str = "22222222222222222222222222222222";

    fn dev(id: &str) -> NewDevice<'_> {
        NewDevice {
            id,
            name: "Laptop",
            public_key: "pk",
            wrapped_key: "wk",
        }
    }

    fn store() -> (tempfile::TempDir, SyncStore) {
        let d = tempfile::tempdir().unwrap();
        let s = SyncStore::open_in_memory(d.path()).unwrap();
        (d, s)
    }

    #[test]
    fn versions_and_conflicts() {
        let (_d, mut s) = store();
        assert_eq!(s.create(S, b"v1", &dev(D1)).unwrap(), 1);
        assert!(matches!(
            s.create(S, b"x", &dev(D1)),
            Err(SyncError::Exists)
        ));
        s.touch(S, D1, None).unwrap();
        assert!(matches!(s.touch(S, D2, None), Err(SyncError::NotLinked)));
        assert!(matches!(
            s.touch("ffffffffffffffffffffffffffffffff", D1, None),
            Err(SyncError::NotFound)
        ));
        assert_eq!(s.put(S, 1, 1, b"v2").unwrap(), 2);
        assert!(matches!(
            s.put(S, 1, 1, b"stale"),
            Err(SyncError::Conflict {
                version: 2,
                epoch: 1
            })
        ));
        assert_eq!(s.blob(S).unwrap().data, b"v2");
        assert!(matches!(
            s.create("not-an-id", b"", &dev(D1)),
            Err(SyncError::Invalid(_))
        ));
    }

    #[test]
    fn devices_and_rotation() {
        let (_d, mut s) = store();
        s.create(S, b"v1", &dev(D1)).unwrap();
        s.add_device(S, 1, &dev(D2)).unwrap();
        assert_eq!(s.devices(S).unwrap().len(), 2);
        assert_eq!(s.key_for(S, D2).unwrap(), ("wk".into(), 1));
        // Rotation must cover every remaining device.
        assert!(matches!(
            s.rotate(S, 1, &[D2.into()], &[], b"v2"),
            Err(SyncError::Invalid(_))
        ));
        let (v, e) = s
            .rotate(S, 1, &[D2.into()], &[(D1.into(), "wk2".into())], b"v2")
            .unwrap();
        assert_eq!((v, e), (2, 2));
        assert!(matches!(s.touch(S, D2, None), Err(SyncError::NotLinked)));
        assert_eq!(s.key_for(S, D1).unwrap(), ("wk2".into(), 2));
        // Writes for the old epoch are refused.
        assert!(matches!(
            s.put(S, 2, 1, b"old key"),
            Err(SyncError::Conflict { .. })
        ));
        s.delete(S).unwrap();
        assert!(s.devices(S).unwrap().is_empty());
    }

    #[test]
    fn pairing_flow() {
        let (_d, s) = store();
        let code = s.start_pairing("newpk", "Phone").unwrap();
        assert_eq!(code.len(), 9);
        assert_eq!(s.take_answer(&code).unwrap(), None);
        assert_eq!(
            s.pairing(&code.to_lowercase()).unwrap(),
            ("newpk".into(), "Phone".into())
        );
        s.answer_pairing(&code, "sealed answer").unwrap();
        assert!(matches!(
            s.answer_pairing(&code, "again"),
            Err(SyncError::NotFound)
        ));
        assert!(matches!(s.pairing(&code), Err(SyncError::NotFound)));
        assert_eq!(
            s.take_answer(&code).unwrap().as_deref(),
            Some("sealed answer")
        );
        assert!(matches!(s.take_answer(&code), Err(SyncError::NotFound)));
    }

    #[test]
    fn mirroring_takes_newer_only() {
        let (_d, mut a) = store();
        let (_e, mut b) = store();
        a.create(S, b"v1", &dev(D1)).unwrap();
        a.put(S, 1, 1, b"v2").unwrap();
        let ex = a.export_space(S).unwrap();
        assert!(b.import_space(S, &ex).unwrap());
        assert_eq!(b.blob(S).unwrap().data, b"v2");
        assert_eq!(b.devices(S).unwrap().len(), 1);
        assert!(
            !b.import_space(S, &ex).unwrap(),
            "same state is not taken twice"
        );
        let older = SpaceExport {
            version: 1,
            ..ex.clone()
        };
        assert!(!b.import_space(S, &older).unwrap());
        let json = serde_json::to_string(&ex).unwrap();
        let back: SpaceExport = serde_json::from_str(&json).unwrap();
        assert_eq!(back, ex);
    }

    #[test]
    fn names() {
        assert!(valid_backup_name("2026-12-06T10-00-00Z.fmbackup"));
        assert!(!valid_backup_name("../etc/passwd"));
        assert!(!valid_backup_name(".hidden"));
        assert!(!valid_backup_name("a/b"));
        assert!(!valid_backup_name(""));
        assert!(valid_id(S));
        assert!(!valid_id("0123456789ABCDEF0123456789ABCDEF"));
    }
}
