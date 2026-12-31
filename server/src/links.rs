//! Linked devices and servers: who may connect, what they may do, and the
//! requests waiting for approval.
//!
//! Everything lives in `links.sqlite`, which the running server and the
//! command line share. It holds public keys and hashes only. This server's
//! own secret keys are in `link-keys.json`, readable by its owner alone.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use fluidmusic_link::approve::{
    Approval, Approver, CODE_SECS, LinkCode, Permission, Statement, commitment, match_code,
    new_nonce,
};
use fluidmusic_link::channel::Host;
use fluidmusic_link::client::{Ask, Asked, Linked, Standing};
use fluidmusic_link::gate::{Pass, PassSlot};
use fluidmusic_link::keys::{
    DeviceKeys, DevicePublic, Identity, Public, SoftwareSigner, Successor,
};
use fluidmusic_link::now;
use fluidmusic_link::request::Seen;
use fluidmusic_link::routes::{Kind, Route};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::config::Config;

#[derive(Debug, thiserror::Error)]
pub enum LinkError {
    #[error("the code is wrong, used or more than 10 minutes old; make a new one")]
    BadCode,
    #[error("this isn't linking new devices right now")]
    Closed,
    #[error("this request is gone or more than 10 minutes old; start again with a new code")]
    Gone,
    #[error("no linked device like that")]
    NoDevice,
    #[error("invalid {0}")]
    Invalid(&'static str),
    #[error("servers and scripts can't have the full app; pick sync only or store backups")]
    TooMuch,
    #[error("this approval has to be signed with your recovery key")]
    NeedsRoot,
    #[error("a recovery key is already set")]
    RootSet,
    #[error(transparent)]
    Link(#[from] fluidmusic_link::Error),
    #[error("{0}: {1}")]
    File(PathBuf, std::io::Error),
    #[error("{0} is damaged; restore it from a backup")]
    Damaged(PathBuf),
    #[error(transparent)]
    Db(#[from] rusqlite::Error),
}

pub type Result<T> = std::result::Result<T, LinkError>;

const DB: &str = "links.sqlite";
/// The file with this server's secret keys.
pub const KEYS: &str = "link-keys.json";

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS requests (
        id           TEXT PRIMARY KEY,
        device       TEXT NOT NULL,
        name         TEXT NOT NULL,
        kind         TEXT NOT NULL,
        wants        TEXT NOT NULL,
        commitment   TEXT NOT NULL,
        server_nonce TEXT NOT NULL,
        digits       TEXT,
        status       TEXT NOT NULL DEFAULT 'waiting',
        expires_at   INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
        id          TEXT PRIMARY KEY,
        device      TEXT NOT NULL,
        name        TEXT NOT NULL,
        kind        TEXT NOT NULL,
        approval    TEXT NOT NULL,
        approved_by TEXT NOT NULL,
        added_at    INTEGER NOT NULL,
        last_seen   INTEGER,
        route       TEXT,
        removed_at  INTEGER
    );
    CREATE TABLE IF NOT EXISTS peers (
        server     TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        permission TEXT NOT NULL,
        routes     TEXT NOT NULL,
        added_at   INTEGER NOT NULL,
        since      INTEGER NOT NULL DEFAULT 0,
        last_ok    INTEGER,
        last_route TEXT,
        problem    TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
        id   INTEGER PRIMARY KEY,
        at   INTEGER NOT NULL,
        who  TEXT NOT NULL,
        what TEXT NOT NULL
    );
    -- Events that a device caused away from home, which the others are told.
    CREATE TABLE IF NOT EXISTS from_away (
        event  INTEGER PRIMARY KEY,
        device TEXT NOT NULL
    );
    -- The last event each device was told about.
    CREATE TABLE IF NOT EXISTS told (
        device TEXT PRIMARY KEY,
        event  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS passes (
        cert    TEXT PRIMARY KEY,
        device  TEXT NOT NULL,
        host    TEXT NOT NULL,
        expires INTEGER NOT NULL,
        old     INTEGER NOT NULL DEFAULT 0 -- when it was replaced
    );
    PRAGMA user_version = 1;
";

/// How long a removal can be taken back.
const UNDO_SECS: i64 = 7 * 24 * 60 * 60;

/// Requests without a code in ten minutes, from one address and from all.
const NEARBY_EACH: usize = 6;
const NEARBY_ALL: usize = 20;

const KINDS: [&str; 7] = [
    "phone", "tablet", "computer", "tv", "browser", "server", "script",
];

/// This server's secret keys, as stored.
#[derive(Serialize, Deserialize)]
struct Secrets {
    version: u8,
    identity: String,
    #[serde(default)]
    chain: Vec<Successor>,
    /// Keys for the servers this one is linked to, by their fingerprint. Each
    /// link has its own.
    #[serde(default)]
    peers: BTreeMap<String, PeerSecret>,
    /// Encrypts the provider keys in `away.json`, so a copy of that file alone
    /// gives nothing away.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    store: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct PeerSecret {
    identity: String,
    request: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pass: Option<Pass>,
}

/// A linked device, as the apps list it.
#[derive(Debug, Clone, Serialize)]
pub struct Device {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub permission: Permission,
    /// "Security chip" or "Software key".
    pub key: &'static str,
    pub approved_by: String,
    pub added_at: i64,
    pub last_seen: Option<i64>,
    /// How it last connected: home, vpn or public.
    pub route: Option<String>,
    #[serde(skip)]
    pub public: DevicePublic,
}

/// A device waiting for approval.
#[derive(Debug, Clone, Serialize)]
pub struct Waiting {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub wants: Permission,
    /// Must be the same on the new device's screen.
    pub digits: String,
    pub key: &'static str,
    pub expires_at: i64,
    /// What a recovery-key approval is signed over.
    pub device: DevicePublic,
}

/// A server this one is linked to.
#[derive(Debug, Clone, Serialize)]
pub struct Peer {
    pub server: String,
    pub name: String,
    pub permission: Permission,
    pub routes: Vec<Route>,
    pub since: i64,
    pub last_ok: Option<i64>,
    pub last_route: Option<String>,
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Removed {
    pub id: String,
    pub name: String,
    pub removed_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Event {
    pub at: i64,
    pub who: String,
    pub what: String,
    /// Done away from home.
    pub away: bool,
}

/// Who approves.
pub enum By<'a> {
    /// The server's own screen or command line.
    Server,
    /// A linked device, by name, with its recovery-key signature if there is
    /// a recovery key.
    Device(&'a str, Option<Approval>),
}

pub struct Links {
    db: Mutex<Connection>,
    keys_file: PathBuf,
    host: Host,
    pub seen: Seen,
    live: Mutex<HashMap<String, Vec<CancellationToken>>>,
    /// Who asked without a code, and when.
    asked: Mutex<Vec<(i64, std::net::IpAddr)>>,
}

fn key_label(d: &DevicePublic) -> &'static str {
    if d.in_chip() {
        "Security chip"
    } else {
        "Software key"
    }
}

/// A name safe to show anywhere, or an error.
fn clean_name(s: &str) -> Result<String> {
    let n: String = s.chars().filter(|c| !c.is_control()).take(60).collect();
    match n.trim() {
        "" => Err(LinkError::Invalid("name")),
        n => Ok(n.to_owned()),
    }
}

fn json<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v).expect("plain data")
}

fn from_json<T: serde::de::DeserializeOwned>(s: &str) -> rusqlite::Result<T> {
    serde_json::from_str(s).map_err(|e| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(e))
    })
}

fn permission(s: &str) -> rusqlite::Result<Permission> {
    Permission::parse(s).ok_or(rusqlite::Error::InvalidQuery)
}

/// Writes `text` so only the owner can read it, never half a file.
pub(crate) fn write_private(path: &Path, text: &str, fresh: bool) -> std::io::Result<()> {
    use std::io::Write;
    let dir = path.parent().unwrap_or(Path::new("."));
    // Temporary files are created readable by their owner only.
    let mut f = tempfile::NamedTempFile::new_in(dir)?;
    f.write_all(text.as_bytes())?;
    f.as_file().sync_all()?;
    if fresh {
        f.persist_noclobber(path)?;
    } else {
        f.persist(path)?;
    }
    Ok(())
}

impl Links {
    /// Opens the store in `data_dir`, making this server's identity the first
    /// time.
    pub fn open(data_dir: &Path) -> Result<Self> {
        let keys_file = data_dir.join(KEYS);
        std::fs::create_dir_all(data_dir).map_err(|e| LinkError::File(data_dir.into(), e))?;
        if !keys_file.exists() {
            let s = Secrets {
                version: 1,
                identity: Identity::generate()?.to_secret().to_string(),
                chain: vec![],
                peers: BTreeMap::new(),
                store: None,
            };
            match write_private(&keys_file, &json(&s), true) {
                // The command line and the server may both get here first.
                Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => {
                    return Err(LinkError::File(keys_file, e));
                }
                _ => {}
            }
        }
        let secrets = read_secrets(&keys_file)?;
        let host = Host::new(Identity::from_secret(&secrets.identity)?, secrets.chain)?;
        let db = Connection::open(data_dir.join(DB))?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.execute_batch(SCHEMA)?;
        Ok(Self {
            db: Mutex::new(db),
            keys_file,
            host,
            seen: Seen::default(),
            live: Default::default(),
            asked: Default::default(),
        })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn host(&self) -> &Host {
        &self.host
    }

    pub fn server(&self) -> Public {
        self.host.public()
    }

    // ---------- linking a new device ----------

    /// A new one-time code. It only lets a device ask.
    pub fn new_code(&self) -> Result<LinkCode> {
        let c = LinkCode::generate()?;
        let db = self.db();
        db.execute("DELETE FROM codes WHERE expires_at <= ?1", [now()])?;
        db.execute(
            "INSERT INTO codes(hash, expires_at) VALUES (?1, ?2)",
            params![c.hash(), now() + CODE_SECS],
        )?;
        Ok(c)
    }

    /// A new device asks with a code, which is used up.
    pub fn ask(&self, a: &Ask) -> Result<Asked> {
        self.ask_at(a, now())
    }

    fn ask_at(&self, a: &Ask, now: i64) -> Result<Asked> {
        let name = clean_name(&a.name)?;
        if !KINDS.contains(&a.kind.as_str()) {
            return Err(LinkError::Invalid("kind of device"));
        }
        allowed_for(&a.kind, a.wants)?;
        // Without a code, `may_ask_nearby` has already decided.
        let code = match a.code.as_str() {
            "" => None,
            c => Some(LinkCode::parse(c).map_err(|_| LinkError::BadCode)?),
        };
        let asked = Asked {
            id: crate::sync::random_hex(),
            nonce: new_nonce()?,
        };
        let db = self.db();
        // Deleting it is what makes it work once, even for two at a time.
        if let Some(code) = code {
            let used = db.execute(
                "DELETE FROM codes WHERE hash = ?1 AND expires_at > ?2",
                params![code.hash(), now],
            )?;
            if used == 0 {
                return Err(LinkError::BadCode);
            }
        }
        db.execute("DELETE FROM requests WHERE expires_at <= ?1", [now])?;
        db.execute(
            "INSERT INTO requests(id, device, name, kind, wants, commitment, server_nonce, expires_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                asked.id,
                json(&a.device),
                name,
                a.kind,
                a.wants.as_str(),
                a.commitment,
                asked.nonce,
                now + CODE_SECS
            ],
        )?;
        Ok(asked)
    }

    /// Whether a device at `from` on the home network may ask without a code:
    /// only while someone here is linking a device (`open`, or a code is
    /// waiting to be used), and not too often. It's still nothing more than a
    /// question: both screens show the digits and someone approves.
    pub fn may_ask_nearby(&self, from: std::net::IpAddr, open: bool) -> Result<()> {
        let now = now();
        let code: bool = self.db().query_row(
            "SELECT EXISTS(SELECT 1 FROM codes WHERE expires_at > ?1)",
            [now],
            |r| r.get(0),
        )?;
        if !open && !code {
            return Err(LinkError::Closed);
        }
        let mut asked = self.asked.lock().unwrap_or_else(|p| p.into_inner());
        asked.retain(|(at, _)| *at > now - CODE_SECS);
        let same = asked.iter().filter(|(_, ip)| *ip == from).count();
        if same >= NEARBY_EACH || asked.len() >= NEARBY_ALL {
            return Err(LinkError::Closed);
        }
        asked.push((now, from));
        Ok(())
    }

    /// The device shows the number it had locked in; from here both screens
    /// can show the six digits.
    pub fn reveal(&self, id: &str, device_nonce: &str) -> Result<()> {
        let db = self.db();
        let (device, locked, nonce) = db
            .query_row(
                "SELECT device, commitment, server_nonce FROM requests
                 WHERE id = ?1 AND digits IS NULL AND expires_at > ?2",
                params![id, now()],
                |r| {
                    Ok((
                        from_json::<DevicePublic>(&r.get::<_, String>(0)?)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()?
            .ok_or(LinkError::Gone)?;
        if commitment(&device, device_nonce) != locked {
            db.execute("DELETE FROM requests WHERE id = ?1", [id])?;
            return Err(LinkError::Gone);
        }
        let digits = match_code(&self.server(), &device, &nonce, device_nonce);
        db.execute(
            "UPDATE requests SET digits = ?2 WHERE id = ?1",
            params![id, digits],
        )?;
        Ok(())
    }

    /// Requests ready to be approved.
    pub fn waiting(&self) -> Result<Vec<Waiting>> {
        let db = self.db();
        let mut q = db.prepare(
            "SELECT id, name, kind, wants, digits, device, expires_at FROM requests
             WHERE status = 'waiting' AND digits IS NOT NULL AND expires_at > ?1
             ORDER BY expires_at",
        )?;
        let rows = q.query_map([now()], |r| {
            let device: DevicePublic = from_json(&r.get::<_, String>(5)?)?;
            Ok(Waiting {
                id: r.get(0)?,
                name: r.get(1)?,
                kind: r.get(2)?,
                wants: permission(&r.get::<_, String>(3)?)?,
                digits: r.get(4)?,
                key: key_label(&device),
                expires_at: r.get(6)?,
                device,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Links a waiting device. Returns its id.
    pub fn approve(&self, id: &str, permission: Permission, by: By<'_>) -> Result<String> {
        let w = self
            .waiting()?
            .into_iter()
            .find(|w| w.id == id)
            .ok_or(LinkError::Gone)?;
        allowed_for(&w.kind, permission)?;
        let root = self.root()?;
        let sign_here = || {
            Approval::by_server(
                self.host.identity(),
                &Statement {
                    device: w.device.id(),
                    server: self.server().fingerprint(),
                    permission,
                    approved_at: now(),
                    approver: Approver::Server,
                },
            )
        };
        let (approval, who) = match by {
            By::Server => (sign_here()?, "this server".to_owned()),
            By::Device(name, Some(a)) => {
                let s = a.verify(&w.device, &self.server(), root.as_ref())?;
                if s.approver != Approver::Root || s.permission != permission {
                    return Err(LinkError::NeedsRoot);
                }
                (a, name.to_owned())
            }
            By::Device(_, None) if root.is_some() => return Err(LinkError::NeedsRoot),
            By::Device(name, None) => (sign_here()?, name.to_owned()),
        };
        let device_id = w.device.id();
        let mut db = self.db();
        let tx = db.transaction()?;
        let taken = tx.execute(
            "UPDATE requests SET status = 'approved' WHERE id = ?1 AND status = 'waiting'",
            [id],
        )?;
        if taken == 0 {
            return Err(LinkError::Gone);
        }
        tx.execute(
            "INSERT OR REPLACE INTO devices(id, device, name, kind, approval, approved_by, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                device_id,
                json(&w.device),
                w.name,
                w.kind,
                json(&approval),
                who,
                now()
            ],
        )?;
        tx.commit()?;
        drop(db);
        self.record(&who, &format!("linked {} ({})", w.name, permission.label()))?;
        Ok(device_id)
    }

    pub fn deny(&self, id: &str) -> Result<()> {
        let n = self.db().execute(
            "UPDATE requests SET status = 'denied' WHERE id = ?1 AND status = 'waiting'",
            [id],
        )?;
        if n == 0 { Err(LinkError::Gone) } else { Ok(()) }
    }

    /// Where a request stands, for the device that made it.
    pub fn standing(&self, id: &str, name: &str, routes: Vec<Route>) -> Result<Standing> {
        let (status, device) = self
            .db()
            .query_row(
                "SELECT status, device FROM requests WHERE id = ?1 AND expires_at > ?2",
                params![id, now()],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?
            .ok_or(LinkError::Gone)?;
        Ok(match status.as_str() {
            "waiting" => Standing::Waiting,
            "approved" => {
                let device: DevicePublic = from_json(&device)?;
                let approval: String = self.db().query_row(
                    "SELECT approval FROM devices WHERE id = ?1 AND removed_at IS NULL",
                    [device.id()],
                    |r| r.get(0),
                )?;
                Standing::Approved {
                    approval: from_json(&approval)?,
                    root: self.root()?,
                    name: name.to_owned(),
                    routes,
                }
            }
            _ => Standing::Denied,
        })
    }

    // ---------- the recovery (root) key ----------

    pub fn root(&self) -> Result<Option<Public>> {
        let s: Option<String> = self
            .db()
            .query_row("SELECT value FROM meta WHERE key = 'root'", [], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(s.map(|s| s.parse()).transpose()?)
    }

    /// Remembers the person's root key. Only once.
    pub fn set_root(&self, key: &Public) -> Result<()> {
        let n = self.db().execute(
            "INSERT OR IGNORE INTO meta(key, value) VALUES ('root', ?1)",
            [key.to_string()],
        )?;
        if n == 0 {
            return Err(LinkError::RootSet);
        }
        Ok(())
    }

    // ---------- linked devices ----------

    const DEVICE: &str = "SELECT id, device, name, kind, approval, approved_by, added_at, last_seen, route FROM devices WHERE removed_at IS NULL";

    /// Reads a device. One whose stored approval doesn't check out isn't
    /// linked, whatever the database says.
    fn read(&self, rows: Vec<(Device, Approval)>) -> Result<Vec<Device>> {
        let (server, root) = (self.server(), self.root()?);
        let mut out = Vec::new();
        for (mut d, a) in rows {
            // After a new server key, older approvals name the old one.
            let keys = self.host.chain().iter().map(|s| &s.old).chain([&server]);
            let ok = keys
                .filter_map(|k| a.verify(&d.public, k, root.as_ref()).ok())
                .next();
            match ok {
                Some(s) if d.public.id() == d.id => {
                    d.permission = s.permission;
                    out.push(d);
                }
                _ => tracing::warn!("ignoring a linked device whose approval doesn't check out"),
            }
        }
        Ok(out)
    }

    fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<(Device, Approval)> {
        let public: DevicePublic = from_json(&r.get::<_, String>(1)?)?;
        let d = Device {
            id: r.get(0)?,
            name: r.get(2)?,
            kind: r.get(3)?,
            permission: Permission::Backups,
            key: key_label(&public),
            approved_by: r.get(5)?,
            added_at: r.get(6)?,
            last_seen: r.get(7)?,
            route: r.get(8)?,
            public,
        };
        Ok((d, from_json(&r.get::<_, String>(4)?)?))
    }

    pub fn devices(&self) -> Result<Vec<Device>> {
        let rows = {
            let db = self.db();
            let mut q = db.prepare(&format!("{} ORDER BY added_at, name", Self::DEVICE))?;
            q.query_map([], Self::row)?
                .collect::<rusqlite::Result<_>>()?
        };
        self.read(rows)
    }

    pub fn device(&self, id: &str) -> Result<Option<Device>> {
        let row = self
            .db()
            .query_row(&format!("{} AND id = ?1", Self::DEVICE), [id], Self::row)
            .optional()?;
        Ok(self.read(row.into_iter().collect())?.pop())
    }

    /// Whether `id` is still linked. Asked on every request, so removing a
    /// device from the command line works at once too.
    pub fn active(&self, id: &str) -> bool {
        self.db()
            .query_row(
                "SELECT 1 FROM devices WHERE id = ?1 AND removed_at IS NULL",
                [id],
                |_| Ok(()),
            )
            .is_ok()
    }

    pub fn connected(&self, id: &str, route: Kind) -> Result<()> {
        let route = json(&route);
        self.db().execute(
            "UPDATE devices SET last_seen = ?2, route = ?3 WHERE id = ?1",
            params![id, now(), route.trim_matches('"')],
        )?;
        Ok(())
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<()> {
        let n = self.db().execute(
            "UPDATE devices SET name = ?2 WHERE id = ?1 AND removed_at IS NULL",
            params![id, clean_name(name)?],
        )?;
        if n == 0 {
            Err(LinkError::NoDevice)
        } else {
            Ok(())
        }
    }

    /// Removes a device: its key stops working and its connections are cut.
    pub fn remove(&self, id: &str, by: &str) -> Result<()> {
        let name: Option<String> = {
            let db = self.db();
            let name = db
                .query_row(
                    "SELECT name FROM devices WHERE id = ?1 AND removed_at IS NULL",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            db.execute(
                "UPDATE devices SET removed_at = ?2 WHERE id = ?1 AND removed_at IS NULL",
                params![id, now()],
            )?;
            name
        };
        let name = name.ok_or(LinkError::NoDevice)?;
        self.cut(id);
        self.record(by, &format!("removed {name}"))
    }

    /// Devices removed in the last 7 days: (id, name, when).
    pub fn removed(&self) -> Result<Vec<Removed>> {
        let db = self.db();
        db.execute(
            "DELETE FROM devices WHERE removed_at < ?1",
            [now() - UNDO_SECS],
        )?;
        let mut q = db.prepare(
            "SELECT id, name, removed_at FROM devices WHERE removed_at IS NOT NULL
             ORDER BY removed_at DESC",
        )?;
        let rows = q.query_map([], |r| {
            Ok(Removed {
                id: r.get(0)?,
                name: r.get(1)?,
                removed_at: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Takes back a removal from the last 7 days.
    pub fn undo_remove(&self, id: &str, by: &str) -> Result<()> {
        let r = self
            .removed()?
            .into_iter()
            .find(|r| r.id == id)
            .ok_or(LinkError::NoDevice)?;
        self.db()
            .execute("UPDATE devices SET removed_at = NULL WHERE id = ?1", [id])?;
        self.record(by, &format!("linked {} again", r.name))
    }

    /// Finds a device by id, the start of an id, or its name.
    pub fn find(&self, what: &str) -> Result<Device> {
        let mut hits: Vec<Device> = self
            .devices()?
            .into_iter()
            .filter(|d| {
                d.name.eq_ignore_ascii_case(what) || (what.len() >= 4 && d.id.starts_with(what))
            })
            .collect();
        // Two with the same name: never guess which one to remove.
        if hits.len() == 1 {
            Ok(hits.remove(0))
        } else {
            Err(LinkError::NoDevice)
        }
    }

    // ---------- passes for the gate in front of this server ----------

    /// The provider's id of the pass `device` uses for `host`.
    pub fn pass(&self, device: &str, host: &str) -> Result<Option<String>> {
        Ok(self
            .db()
            .query_row(
                "SELECT cert FROM passes WHERE device = ?1 AND host = ?2 AND NOT old",
                [device, host],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Writes down a new pass. The device's older ones are due to be revoked.
    /// `test` is the server's own, for trying the gate.
    pub fn add_pass(&self, device: &str, host: &str, cert: &str, expires: i64) -> Result<()> {
        let mut db = self.db();
        let t = db.transaction()?;
        t.execute(
            "UPDATE passes SET old = ?2 WHERE device = ?1 AND old = 0",
            params![device, now()],
        )?;
        t.execute(
            "INSERT OR REPLACE INTO passes(cert, device, host, expires) VALUES (?1, ?2, ?3, ?4)",
            params![cert, device, host, expires],
        )?;
        Ok(t.commit()?)
    }

    /// Passes to revoke: those of removed devices, and replaced ones after a
    /// day, in case the device never got its new one.
    pub fn passes_to_revoke(&self, host: &str) -> Result<Vec<String>> {
        let db = self.db();
        let mut q = db.prepare(
            "SELECT cert FROM passes WHERE host = ?1 AND CASE device
             WHEN 'test' THEN old OR expires < ?2
             ELSE (old AND old < ?2 - 86400) OR device NOT IN
                 (SELECT id FROM devices WHERE removed_at IS NULL)
             END",
        )?;
        let rows = q.query_map(params![host, now()], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn passes(&self, host: &str) -> Result<Vec<String>> {
        let db = self.db();
        let mut q = db.prepare("SELECT cert FROM passes WHERE host = ?1")?;
        let rows = q.query_map([host], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn forget_pass(&self, cert: &str) -> Result<()> {
        self.db()
            .execute("DELETE FROM passes WHERE cert = ?1", [cert])?;
        Ok(())
    }

    // ---------- secrets kept for this server ----------

    /// Gives this server a new key, signed by the current one, so everything
    /// linked goes on trusting it. A running server uses it after a restart.
    pub fn new_key(&self) -> Result<Public> {
        let mut s = read_secrets(&self.keys_file)?;
        let (old, new) = (Identity::from_secret(&s.identity)?, Identity::generate()?);
        s.chain.push(Successor::new(&old, &new)?);
        s.identity = new.to_secret().to_string();
        write_private(&self.keys_file, &json(&s), false)
            .map_err(|e| LinkError::File(self.keys_file.clone(), e))?;
        self.record("this server", "made a new server key")?;
        Ok(new.public())
    }

    /// The key that encrypts provider keys, made the first time.
    pub fn store_key(&self) -> Result<[u8; 32]> {
        let read = |s: &Secrets| -> Option<[u8; 32]> {
            hex::decode(s.store.as_deref()?).ok()?.try_into().ok()
        };
        let mut s = read_secrets(&self.keys_file)?;
        if let Some(k) = read(&s) {
            return Ok(k);
        }
        let mut k = [0u8; 32];
        getrandom::fill(&mut k).map_err(|_| fluidmusic_link::Error::Random)?;
        s.store = Some(hex::encode(k));
        write_private(&self.keys_file, &json(&s), false)
            .map_err(|e| LinkError::File(self.keys_file.clone(), e))?;
        Ok(k)
    }

    // ---------- open connections ----------

    /// A token that's cancelled when `id` is removed.
    pub fn session(&self, id: &str) -> CancellationToken {
        let t = CancellationToken::new();
        let mut live = self.live.lock().unwrap_or_else(|p| p.into_inner());
        let v = live.entry(id.to_owned()).or_default();
        v.retain(|t| !t.is_cancelled());
        v.push(t.clone());
        t
    }

    fn cut(&self, id: &str) {
        let mut live = self.live.lock().unwrap_or_else(|p| p.into_inner());
        for t in live.remove(id).into_iter().flatten() {
            t.cancel();
        }
    }

    // ---------- what happened ----------

    pub fn record(&self, who: &str, what: &str) -> Result<()> {
        let db = self.db();
        db.execute(
            "INSERT INTO events(at, who, what) VALUES (?1, ?2, ?3)",
            params![now(), who, what],
        )?;
        db.execute(
            "DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - 500",
            [],
        )?;
        Ok(())
    }

    /// Newest first.
    pub fn events(&self) -> Result<Vec<Event>> {
        let db = self.db();
        let mut q = db.prepare(
            "SELECT at, who, what, event IS NOT NULL FROM events
             LEFT JOIN from_away ON event = id ORDER BY id DESC LIMIT 100",
        )?;
        let rows = q.query_map([], |r| {
            Ok(Event {
                at: r.get(0)?,
                who: r.get(1)?,
                what: r.get(2)?,
                away: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn last_event(&self) -> Result<i64> {
        let sql = "SELECT COALESCE(MAX(id), 0) FROM events";
        Ok(self.db().query_row(sql, [], |r| r.get(0))?)
    }

    /// Everything `name` did since event `since` was done away from home.
    pub fn was_away(&self, device: &str, name: &str, since: i64) -> Result<()> {
        let db = self.db();
        db.execute(
            "INSERT OR IGNORE INTO from_away(event, device)
             SELECT id, ?1 FROM events WHERE id > ?3 AND who = ?2",
            params![device, name, since],
        )?;
        db.execute(
            "DELETE FROM from_away WHERE event NOT IN (SELECT id FROM events)",
            [],
        )?;
        Ok(())
    }

    /// What other devices did away from home since `device` last asked. Each
    /// is told once, oldest first. A new device isn't told about the past.
    pub fn news(&self, device: &str) -> Result<Vec<Event>> {
        let last = self.last_event()?;
        let db = self.db();
        let told: Option<i64> = db
            .query_row("SELECT event FROM told WHERE device = ?1", [device], |r| {
                r.get(0)
            })
            .optional()?;
        let mut q = db.prepare(
            "SELECT at, who, what FROM events JOIN from_away ON event = id
             WHERE id > ?1 AND id <= ?2 AND device <> ?3 ORDER BY id",
        )?;
        let rows = q.query_map(params![told.unwrap_or(last), last, device], |r| {
            Ok(Event {
                at: r.get(0)?,
                who: r.get(1)?,
                what: r.get(2)?,
                away: true,
            })
        })?;
        let news = rows.collect::<rusqlite::Result<_>>()?;
        if told != Some(last) {
            db.execute(
                "INSERT OR REPLACE INTO told(device, event) VALUES (?1, ?2)",
                params![device, last],
            )?;
        }
        Ok(news)
    }

    // ---------- servers this one is linked to ----------

    /// New keys for linking this server to another one.
    pub fn new_peer_keys() -> Result<(Arc<DeviceKeys>, PeerKeys)> {
        let identity = Identity::generate()?;
        let request = SoftwareSigner::generate()?;
        let secret = PeerSecret {
            identity: identity.to_secret().to_string(),
            request: request.to_secret().to_string(),
            pass: None,
        };
        let keys = DeviceKeys {
            identity,
            request: Arc::new(request),
            presence: None,
            pass: Default::default(),
        };
        Ok((Arc::new(keys), PeerKeys(secret)))
    }

    pub fn add_peer(&self, l: &Linked, keys: PeerKeys) -> Result<()> {
        let id = l.server.fingerprint();
        let mut s = read_secrets(&self.keys_file)?;
        s.peers.insert(id.clone(), keys.0);
        write_private(&self.keys_file, &json(&s), false)
            .map_err(|e| LinkError::File(self.keys_file.clone(), e))?;
        self.db().execute(
            "INSERT OR REPLACE INTO peers(server, name, permission, routes, added_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                id,
                clean_name(&l.name)?,
                l.permission.as_str(),
                json(&l.routes),
                now()
            ],
        )?;
        self.record("this server", &format!("linked to {}", l.name))
    }

    pub fn peers(&self) -> Result<Vec<Peer>> {
        let db = self.db();
        let mut q = db.prepare(
            "SELECT server, name, permission, routes, since, last_ok, last_route, problem
             FROM peers ORDER BY added_at",
        )?;
        let rows = q.query_map([], |r| {
            Ok(Peer {
                server: r.get(0)?,
                name: r.get(1)?,
                permission: permission(&r.get::<_, String>(2)?)?,
                routes: from_json(&r.get::<_, String>(3)?)?,
                since: r.get(4)?,
                last_ok: r.get(5)?,
                last_route: r.get(6)?,
                problem: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn peer_keys(&self, server: &str) -> Result<Arc<DeviceKeys>> {
        let s = read_secrets(&self.keys_file)?;
        let p = s.peers.get(server).ok_or(LinkError::NoDevice)?;
        Ok(Arc::new(DeviceKeys {
            identity: Identity::from_secret(&p.identity)?,
            request: Arc::new(SoftwareSigner::from_secret(&p.request)?),
            presence: None,
            pass: PassSlot::new(p.pass.clone()),
        }))
    }

    /// Keeps this server's pass for another server's gate.
    pub fn save_peer_pass(&self, server: &str, pass: Option<Pass>) -> Result<()> {
        let mut s = read_secrets(&self.keys_file)?;
        if let Some(p) = s.peers.get_mut(server) {
            p.pass = pass;
            write_private(&self.keys_file, &json(&s), false)
                .map_err(|e| LinkError::File(self.keys_file.clone(), e))?;
        }
        Ok(())
    }

    /// Writes down how a visit to another server went.
    pub fn peer_seen(
        &self,
        server: &str,
        outcome: std::result::Result<Visit, String>,
    ) -> Result<()> {
        let db = self.db();
        match outcome {
            Ok(v) => db.execute(
                "UPDATE peers SET since = ?2, last_ok = ?3, last_route = ?4, routes = ?5, problem = NULL WHERE server = ?1",
                params![server, v.since, now(), v.route, json(&v.routes)],
            )?,
            Err(e) => db.execute(
                "UPDATE peers SET problem = ?2 WHERE server = ?1",
                params![server, e],
            )?,
        };
        Ok(())
    }

    /// Unlinks this server from another one.
    pub fn remove_peer(&self, server: &str) -> Result<()> {
        self.db()
            .execute("DELETE FROM peers WHERE server = ?1", [server])?;
        let mut s = read_secrets(&self.keys_file)?;
        if s.peers.remove(server).is_some() {
            write_private(&self.keys_file, &json(&s), false)
                .map_err(|e| LinkError::File(self.keys_file.clone(), e))?;
        }
        Ok(())
    }
}

/// Keys made for one link and not stored yet.
pub struct PeerKeys(PeerSecret);

/// A finished visit to another server.
pub struct Visit {
    pub since: i64,
    pub route: String,
    pub routes: Vec<Route>,
}

fn read_secrets(path: &Path) -> Result<Secrets> {
    let text = std::fs::read_to_string(path).map_err(|e| LinkError::File(path.into(), e))?;
    let s: Secrets =
        serde_json::from_str(&text).map_err(|_| LinkError::Damaged(path.to_owned()))?;
    if s.version != 1 {
        return Err(LinkError::Damaged(path.to_owned()));
    }
    Ok(s)
}

/// Servers and scripts never get the full app.
fn allowed_for(kind: &str, p: Permission) -> Result<()> {
    if matches!(kind, "server" | "script") && p == Permission::Full {
        return Err(LinkError::TooMuch);
    }
    Ok(())
}

// ---------- addresses ----------

/// What kind of address this is, going by the address alone.
pub fn kind_of(url: &str) -> Kind {
    let https = url.starts_with("https://");
    let Some(host) = url::Url::parse(url)
        .ok()
        .and_then(|u| u.host().map(|h| h.to_owned()))
    else {
        return Kind::Public;
    };
    match host {
        url::Host::Ipv4(ip) => ip_kind(ip.into()),
        url::Host::Ipv6(ip) => ip_kind(ip.into()),
        url::Host::Domain(d) => {
            if d.ends_with(".ts.net") && !https {
                // With https it may be Tailscale Funnel, which is public.
                Kind::Vpn
            } else if !d.contains('.')
                || [".local", ".lan", ".home.arpa", ".internal"]
                    .iter()
                    .any(|s| d.ends_with(s))
            {
                Kind::Home
            } else {
                Kind::Public
            }
        }
    }
}

pub fn ip_kind(ip: std::net::IpAddr) -> Kind {
    use std::net::IpAddr::*;
    match ip {
        // 100.64.0.0/10 is what Tailscale hands out.
        V4(a) if a.octets()[0] == 100 && a.octets()[1] & 0xc0 == 64 => Kind::Vpn,
        V4(a) if a.is_private() || a.is_loopback() || a.is_link_local() => Kind::Home,
        V6(a) => match a.to_ipv4_mapped() {
            Some(v4) => ip_kind(v4.into()),
            None if a.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0] => Kind::Vpn,
            None if a.is_loopback() || a.is_unique_local() || a.is_unicast_link_local() => {
                Kind::Home
            }
            None => Kind::Public,
        },
        V4(_) => Kind::Public,
    }
}

/// Every address this server can be reached at, best first.
pub fn routes(config: &Config) -> Vec<Route> {
    let mut out: Vec<Route> = config
        .addresses
        .iter()
        .map(|a| Route {
            kind: kind_of(a),
            url: a.trim_end_matches('/').to_owned(),
        })
        .collect();
    for url in crate::away::addresses(&config.data_dir) {
        if !out.iter().any(|r| r.url == url) {
            out.push(Route {
                kind: kind_of(&url),
                url,
            });
        }
    }
    let (ip, port) = (config.bind.ip(), config.bind.port());
    let mut add = |kind, ip: std::net::IpAddr| {
        let url = format!("http://{}", std::net::SocketAddr::new(ip, port));
        if !out.iter().any(|r| r.url == url) {
            out.push(Route { kind, url });
        }
    };
    if !ip.is_unspecified() {
        add(ip_kind(ip), ip);
    } else if !Path::new("/.dockerenv").exists() {
        // A container only knows its own inside address, which nobody can
        // reach, so there `addresses` has to say.
        for i in if_addrs::get_if_addrs().unwrap_or_default() {
            let inside = crate::nearby::is_inside(&i.name);
            if i.is_loopback() || i.is_link_local() || inside || i.ip().is_ipv6() {
                continue;
            }
            let vpn = crate::nearby::is_vpn(&i.name);
            add(if vpn { Kind::Vpn } else { ip_kind(i.ip()) }, i.ip());
        }
    }
    out.sort_by_key(|r| r.kind);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use fluidmusic_link::keys::RootKey;

    fn open() -> (tempfile::TempDir, Links) {
        let d = tempfile::tempdir().unwrap();
        let l = Links::open(d.path()).unwrap();
        (d, l)
    }

    fn ask(l: &Links, code: &LinkCode, kind: &str, wants: Permission) -> (Ask, String) {
        let (keys, _) = Links::new_peer_keys().unwrap();
        let _ = l;
        let nonce = new_nonce().unwrap();
        let device = keys.public();
        (
            Ask {
                code: code.as_str().into(),
                name: "Kitchen".into(),
                kind: kind.into(),
                wants,
                commitment: commitment(&device, &nonce),
                device,
            },
            nonce,
        )
    }

    fn waiting(l: &Links, kind: &str, wants: Permission) -> Waiting {
        let (a, n) = ask(l, &l.new_code().unwrap(), kind, wants);
        let asked = l.ask(&a).unwrap();
        l.reveal(&asked.id, &n).unwrap();
        l.waiting().unwrap().pop().unwrap()
    }

    #[test]
    fn codes_work_once_and_run_out() {
        let (_d, l) = open();
        let c = l.new_code().unwrap();
        let (a, _) = ask(&l, &c, "phone", Permission::Full);
        assert!(matches!(
            l.ask_at(&a, now() + CODE_SECS + 1),
            Err(LinkError::BadCode)
        ));
        assert!(l.ask(&a).is_ok());
        assert!(matches!(l.ask(&a), Err(LinkError::BadCode)));
        let (b, _) = ask(
            &l,
            &LinkCode::generate().unwrap(),
            "phone",
            Permission::Full,
        );
        assert!(matches!(l.ask(&b), Err(LinkError::BadCode)));
        // Asking alone links nothing, and isn't shown before the reveal.
        assert!(l.devices().unwrap().is_empty() && l.waiting().unwrap().is_empty());
    }

    #[test]
    fn a_device_that_changes_its_number_is_dropped() {
        let (_d, l) = open();
        let (a, n) = ask(&l, &l.new_code().unwrap(), "phone", Permission::Full);
        let id = l.ask(&a).unwrap().id;
        assert!(l.reveal(&id, &new_nonce().unwrap()).is_err());
        assert!(l.reveal(&id, &n).is_err(), "no second try");
    }

    #[test]
    fn servers_and_scripts_never_get_the_full_app() {
        let (_d, l) = open();
        for kind in ["server", "script"] {
            let (a, _) = ask(&l, &l.new_code().unwrap(), kind, Permission::Full);
            assert!(matches!(l.ask(&a), Err(LinkError::TooMuch)));
            let w = waiting(&l, kind, Permission::Backups);
            assert!(matches!(
                l.approve(&w.id, Permission::Full, By::Server),
                Err(LinkError::TooMuch)
            ));
            l.deny(&w.id).unwrap();
        }
    }

    #[test]
    fn approve_rename_remove() {
        let (_d, l) = open();
        let w = waiting(&l, "phone", Permission::Full);
        let id = l.approve(&w.id, Permission::Listen, By::Server).unwrap();
        assert!(l.approve(&w.id, Permission::Full, By::Server).is_err());
        l.rename(&id, "Bedroom\n").unwrap();
        let d = l.find("bedroom").unwrap();
        assert_eq!((d.permission, d.key), (Permission::Listen, "Software key"));
        let open = l.session(&id);
        l.remove(&id, "this server").unwrap();
        assert!(open.is_cancelled() && !l.active(&id));
        assert!(l.device(&id).unwrap().is_none());
        assert!(l.events().unwrap()[0].what.contains("removed Bedroom"));
        l.undo_remove(&id, "this server").unwrap();
        assert!(l.active(&id));
        l.remove(&id, "this server").unwrap();
        l.db()
            .execute(
                "UPDATE devices SET removed_at = removed_at - ?1",
                [UNDO_SECS + 1],
            )
            .unwrap();
        assert!(l.undo_remove(&id, "this server").is_err(), "8 days later");
    }

    #[test]
    fn with_a_recovery_key_a_device_must_sign_with_it() {
        let (_d, l) = open();
        let root = RootKey::generate().unwrap();
        l.set_root(&root.public()).unwrap();
        assert!(matches!(
            l.set_root(&root.public()),
            Err(LinkError::RootSet)
        ));
        let w = waiting(&l, "phone", Permission::Full);
        let sign = |root: &RootKey| {
            Approval::by_root(
                root,
                &Statement {
                    device: w.device.id(),
                    server: l.server().fingerprint(),
                    permission: Permission::Full,
                    approved_at: now(),
                    approver: Approver::Root,
                },
            )
            .unwrap()
        };
        let good = sign(&root);
        let bad = sign(&RootKey::generate().unwrap());
        for (p, a) in [
            (Permission::Full, None),
            (Permission::Full, Some(bad)),
            (Permission::Listen, Some(good.clone())),
        ] {
            assert!(l.approve(&w.id, p, By::Device("Phone", a)).is_err());
        }
        l.approve(&w.id, Permission::Full, By::Device("Phone", Some(good)))
            .unwrap();
        assert_eq!(l.devices().unwrap()[0].approved_by, "Phone");
    }

    #[test]
    fn an_edited_database_links_nothing() {
        let (_d, l) = open();
        let w = waiting(&l, "phone", Permission::Listen);
        let id = l.approve(&w.id, Permission::Listen, By::Server).unwrap();
        let (keys, _) = Links::new_peer_keys().unwrap();
        l.db()
            .execute("UPDATE devices SET device = ?1", [json(&keys.public())])
            .unwrap();
        assert!(l.device(&id).unwrap().is_none());
    }

    #[test]
    fn the_identity_stays_and_is_private() {
        let (d, l) = open();
        let again = Links::open(d.path()).unwrap();
        assert_eq!(l.server(), again.server());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let m = std::fs::metadata(d.path().join(KEYS)).unwrap();
            assert_eq!(m.permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn addresses_are_sorted_out() {
        for (u, k) in [
            ("http://192.168.1.20:8920", Kind::Home),
            ("http://nas:8920", Kind::Home),
            ("http://nas.local:8920", Kind::Home),
            ("http://100.101.102.103:8920", Kind::Vpn),
            ("http://[fd7a:115c:a1e0::1]:8920", Kind::Vpn),
            ("http://nas.tail1234.ts.net:8920", Kind::Vpn),
            ("https://nas.tail1234.ts.net", Kind::Public),
            ("https://music-api.example.com", Kind::Public),
            ("http://100.20.1.1", Kind::Public),
        ] {
            assert_eq!(kind_of(u), k, "{u}");
        }
        let c = Config {
            addresses: vec!["https://music-api.example.com/".into()],
            bind: "192.168.1.20:8920".parse().unwrap(),
            ..Default::default()
        };
        let r = routes(&c);
        assert_eq!(r[0].url, "http://192.168.1.20:8920");
        assert_eq!(r[1].url, "https://music-api.example.com");
    }
}
