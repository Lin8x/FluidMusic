//! Backup destinations: copies of the server's data, encrypted, to a folder
//! or USB drive, S3-compatible storage (AWS, MinIO, Backblaze B2, Cloudflare
//! R2, Wasabi), WebDAV (Nextcloud) or SFTP, on a schedule.
//!
//! Each run makes one `.fmbackup` (the vault's format: zstd, then
//! XChaCha20-Poly1305 under a key from the destination's password) holding
//! consistent copies of the server's databases and every backup the apps
//! stored here (those are already encrypted by the apps). Runs are skipped
//! when nothing changed, failed runs are retried with growing gaps, and old
//! copies are removed by the retention rules. Destinations, with their
//! passwords, live in `data_dir/targets.json`, readable only by the server's
//! user; the API never returns secrets.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use chrono::{DateTime, Datelike, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::state::AppState;

type Res<T> = Result<T, String>;

fn err<E: std::fmt::Display>(what: &'static str) -> impl Fn(E) -> String {
    move |e| format!("{what}: {e}")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Destination {
    /// A folder on the server, or a USB drive mounted on it.
    Folder { path: String },
    S3 {
        /// For example https://s3.us-west-002.backblazeb2.com
        endpoint: String,
        region: String,
        bucket: String,
        access_key: String,
        #[serde(default)]
        secret_key: String,
        #[serde(default)]
        prefix: String,
        /// Path-style URLs (MinIO and most self-hosted S3).
        #[serde(default)]
        path_style: bool,
    },
    Webdav {
        /// The folder URL, for example https://cloud.example.com/remote.php/dav/files/sam/FluidMusic
        url: String,
        username: String,
        #[serde(default)]
        password: String,
    },
    Sftp {
        host: String,
        #[serde(default = "ssh_port")]
        port: u16,
        username: String,
        #[serde(default)]
        password: String,
        #[serde(default)]
        private_key: String,
        #[serde(default)]
        passphrase: String,
        /// The server's key fingerprint, recorded on first connection.
        #[serde(default)]
        fingerprint: String,
        path: String,
    },
}

fn ssh_port() -> u16 {
    22
}

impl Destination {
    /// The same destination with secrets blanked, for the API.
    pub fn redacted(&self) -> Destination {
        let mut d = self.clone();
        match &mut d {
            Destination::S3 { secret_key, .. } => *secret_key = String::new(),
            Destination::Webdav { password, .. } => *password = String::new(),
            Destination::Sftp {
                password,
                private_key,
                passphrase,
                ..
            } => {
                *password = String::new();
                *private_key = String::new();
                *passphrase = String::new();
            }
            Destination::Folder { .. } => {}
        }
        d
    }

    /// Keeps stored secrets when an edit leaves them blank.
    pub fn keep_secrets_from(&mut self, old: &Destination) {
        match (self, old) {
            (Destination::S3 { secret_key, .. }, Destination::S3 { secret_key: o, .. })
                if secret_key.is_empty() =>
            {
                *secret_key = o.clone()
            }
            (Destination::Webdav { password, .. }, Destination::Webdav { password: o, .. })
                if password.is_empty() =>
            {
                *password = o.clone()
            }
            (
                Destination::Sftp {
                    password,
                    private_key,
                    passphrase,
                    fingerprint,
                    ..
                },
                Destination::Sftp {
                    password: op,
                    private_key: ok,
                    passphrase: opp,
                    fingerprint: of,
                    ..
                },
            ) => {
                if password.is_empty() {
                    *password = op.clone();
                }
                if private_key.is_empty() {
                    *private_key = ok.clone();
                    *passphrase = opp.clone();
                }
                if fingerprint.is_empty() {
                    *fingerprint = of.clone();
                }
            }
            _ => {}
        }
    }

    pub fn label(&self) -> &'static str {
        match self {
            Destination::Folder { .. } => "Folder",
            Destination::S3 { .. } => "S3",
            Destination::Webdav { .. } => "WebDAV",
            Destination::Sftp { .. } => "SFTP",
        }
    }
}

/// When copies are made: "hourly", "daily", "weekly", or a cron expression
/// (minute hour day month weekday), in the server's UTC time.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Schedule(pub String);

impl Schedule {
    pub fn cron(&self) -> String {
        match self.0.trim() {
            "hourly" => "0 * * * *".into(),
            "daily" => "30 3 * * *".into(),
            "weekly" => "30 3 * * 0".into(),
            "manual" => String::new(),
            other => other.to_owned(),
        }
    }

    pub fn validate(&self) -> Res<()> {
        let c = self.cron();
        if c.is_empty() {
            return Ok(());
        }
        <croner::Cron as std::str::FromStr>::from_str(&c)
            .map(|_| ())
            .map_err(|e| format!("that schedule isn't valid: {e}"))
    }

    /// The next time after `after`, or None for manual.
    pub fn next(&self, after: DateTime<Utc>) -> Option<DateTime<Utc>> {
        let c = self.cron();
        if c.is_empty() {
            return None;
        }
        <croner::Cron as std::str::FromStr>::from_str(&c)
            .ok()?
            .find_next_occurrence(&after, false)
            .ok()
    }
}

/// How many copies to keep. A copy stays if any rule keeps it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct Retention {
    pub last: u32,
    pub daily: u32,
    pub weekly: u32,
    pub monthly: u32,
}

impl Default for Retention {
    fn default() -> Self {
        Retention {
            last: 3,
            daily: 7,
            weekly: 4,
            monthly: 6,
        }
    }
}

impl Retention {
    /// Which of `times` (one per copy) to keep.
    pub fn keep(&self, times: &[DateTime<Utc>]) -> HashSet<DateTime<Utc>> {
        let mut sorted: Vec<DateTime<Utc>> = times.to_vec();
        sorted.sort_by(|a, b| b.cmp(a));
        let mut keep: HashSet<DateTime<Utc>> = sorted
            .iter()
            .take(self.last.max(1) as usize)
            .copied()
            .collect();
        let mut bucket = |n: u32, key: &dyn Fn(&DateTime<Utc>) -> (i32, u32)| {
            let mut seen = Vec::new();
            for t in &sorted {
                let k = key(t);
                if !seen.contains(&k) {
                    if seen.len() as u32 >= n {
                        break;
                    }
                    seen.push(k);
                    keep.insert(*t);
                }
            }
        };
        bucket(self.daily, &|t| (t.year(), t.ordinal()));
        bucket(self.weekly, &|t| (t.iso_week().year(), t.iso_week().week()));
        bucket(self.monthly, &|t| (t.year(), t.month()));
        keep
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Run {
    pub at: i64,
    pub ok: bool,
    pub note: String,
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Target {
    pub id: String,
    pub name: String,
    pub dest: Destination,
    pub schedule: Schedule,
    #[serde(default)]
    pub retention: Retention,
    /// Backup password (8 to 64 characters). Empty means unencrypted, which
    /// the apps warn about.
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub history: Vec<Run>,
    /// SHA-256 of what was last copied, to skip runs when nothing changed.
    #[serde(default)]
    pub last_hash: String,
    #[serde(default)]
    pub failures: u32,
    #[serde(default)]
    pub retry_at: i64,
}

impl Target {
    pub fn public(&self) -> serde_json::Value {
        let last_ok = self.history.iter().find(|r| r.ok).map(|r| r.at);
        let next = Utc
            .timestamp_opt(self.history.first().map_or(crate::sync::now(), |r| r.at), 0)
            .single()
            .and_then(|t| self.schedule.next(t))
            .map(|t| t.timestamp());
        serde_json::json!({
            "id": self.id,
            "name": self.name,
            "dest": self.dest.redacted(),
            "kind": self.dest.label(),
            "schedule": self.schedule.0,
            "retention": self.retention,
            "encrypted": !self.password.is_empty(),
            "history": self.history,
            "last_ok": last_ok,
            "next": if self.retry_at > 0 { Some(self.retry_at) } else { next },
            "failing": self.failures > 0,
        })
    }
}

#[derive(Default)]
pub struct Targets {
    file: Option<PathBuf>,
    list: Mutex<Vec<Target>>,
    /// Held while a run copies, so runs don't overlap.
    pub running: tokio::sync::Mutex<()>,
}

impl Targets {
    pub fn load(data_dir: &Path) -> Targets {
        let file = data_dir.join("targets.json");
        let list = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Targets {
            file: Some(file),
            list: Mutex::new(list),
            running: Default::default(),
        }
    }

    pub fn all(&self) -> Vec<Target> {
        self.list.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    pub fn get(&self, id: &str) -> Option<Target> {
        self.all().into_iter().find(|t| t.id == id)
    }

    pub fn save_all(&self, list: Vec<Target>) -> std::io::Result<()> {
        if let Some(f) = &self.file {
            let tmp = f.with_extension("json.tmp");
            let mut opts = std::fs::OpenOptions::new();
            opts.write(true).create(true).truncate(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            use std::io::Write;
            opts.open(&tmp)?
                .write_all(&serde_json::to_vec_pretty(&list).unwrap_or_default())?;
            std::fs::rename(tmp, f)?;
        }
        *self.list.lock().unwrap_or_else(|p| p.into_inner()) = list;
        Ok(())
    }

    pub fn upsert(&self, t: Target) -> std::io::Result<()> {
        let mut list = self.all();
        match list.iter_mut().find(|x| x.id == t.id) {
            Some(x) => *x = t,
            None => list.push(t),
        }
        self.save_all(list)
    }

    pub fn remove(&self, id: &str) -> std::io::Result<bool> {
        let mut list = self.all();
        let n = list.len();
        list.retain(|t| t.id != id);
        let changed = list.len() != n;
        self.save_all(list)?;
        Ok(changed)
    }
}

// ---------- the copy itself ----------

const PREFIX: &str = "fluidmusic-server-";
const EXT: &str = ".fmbackup";

pub fn file_name(at: DateTime<Utc>) -> String {
    format!("{PREFIX}{}{EXT}", at.format("%Y-%m-%dT%H-%M-%SZ"))
}

pub fn parse_name(name: &str) -> Option<DateTime<Utc>> {
    let stamp = name.strip_prefix(PREFIX)?.strip_suffix(EXT)?;
    chrono::NaiveDateTime::parse_from_str(stamp, "%Y-%m-%dT%H-%M-%SZ")
        .ok()
        .map(|n| n.and_utc())
}

/// The payload of one copy: the databases and the apps' stored backups,
/// as `{"format": 1, "server_id": ..., "files": {path: base64}}`.
///
/// `encrypted` copies also hold this server's secret link keys, so linked
/// devices still know it after a restore.
pub fn collect(data_dir: &Path, server_id: &str, encrypted: bool) -> Res<(String, String)> {
    let snap = tempfile::tempdir().map_err(err("Temporary folder"))?;
    let written = crate::backup_databases(data_dir, snap.path())
        .map_err(|e| format!("Copying the databases: {e}"))?;
    let mut files: BTreeMap<String, String> = BTreeMap::new();
    let b64 = base64::engine::general_purpose::STANDARD;
    let mut hash_input: Vec<(String, Vec<u8>)> = Vec::new();
    for f in written {
        let name = f
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        // Stable name without the time stamp, so unchanged data hashes the same.
        let stable = name.split('-').next().unwrap_or(&name).to_owned() + ".sqlite";
        let bytes = std::fs::read(&f).map_err(err("Reading a database copy"))?;
        hash_input.push((
            stable.clone(),
            table_digest(&f).unwrap_or_else(|| bytes.clone()),
        ));
        files.insert(format!("db/{stable}"), b64.encode(&bytes));
    }
    let backups = data_dir.join("backups");
    if backups.is_dir() {
        for e in walk(&backups) {
            let rel = e
                .strip_prefix(data_dir)
                .unwrap_or(&e)
                .to_string_lossy()
                .replace('\\', "/");
            let bytes = std::fs::read(&e).map_err(err("Reading a stored backup"))?;
            hash_input.push((rel.clone(), bytes.clone()));
            files.insert(rel, b64.encode(&bytes));
        }
    }
    let keys = encrypted.then_some(crate::links::KEYS);
    for extra in ["server-id", "libraries.json"].into_iter().chain(keys) {
        if let Ok(bytes) = std::fs::read(data_dir.join(extra)) {
            hash_input.push((extra.into(), bytes.clone()));
            files.insert(extra.into(), b64.encode(&bytes));
        }
    }
    let mut h = Sha256::new();
    for (k, v) in &hash_input {
        h.update(k.as_bytes());
        h.update(Sha256::digest(v));
    }
    let payload =
        serde_json::json!({ "format": 1, "server_id": server_id, "files": files }).to_string();
    Ok((payload, hex::encode(h.finalize())))
}

/// A digest of a database's contents (not its bytes, which change with every
/// copy), so "nothing changed" is detected.
fn table_digest(db: &Path) -> Option<Vec<u8>> {
    let c = rusqlite::Connection::open_with_flags(db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .ok()?;
    let mut h = Sha256::new();
    let tables: Vec<String> = c
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .ok()?
        .query_map([], |r| r.get(0))
        .ok()?
        .filter_map(|r| r.ok())
        .collect();
    for t in tables {
        h.update(t.as_bytes());
        let mut st = c
            .prepare(&format!("SELECT * FROM \"{}\"", t.replace('"', "")))
            .ok()?;
        let n = st.column_count();
        let mut rows = st.query([]).ok()?;
        while let Ok(Some(r)) = rows.next() {
            for i in 0..n {
                let v: rusqlite::types::Value = r.get(i).ok()?;
                h.update(format!("{v:?}").as_bytes());
            }
        }
    }
    Some(h.finalize().to_vec())
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                out.extend(walk(&p));
            } else {
                out.push(p);
            }
        }
    }
    out.sort();
    out
}

// ---------- destinations ----------

fn client() -> reqwest::Client {
    crate::tls::build(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(30 * 60))
            .user_agent("FluidMusic (self-hosted music server)")
    })
    .expect("valid client")
}

fn s3_bucket(
    endpoint: &str,
    region: &str,
    bucket: &str,
    path_style: bool,
) -> Res<rusty_s3::Bucket> {
    let url = endpoint.parse().map_err(err("The S3 address"))?;
    let style = if path_style {
        rusty_s3::UrlStyle::Path
    } else {
        rusty_s3::UrlStyle::VirtualHost
    };
    rusty_s3::Bucket::new(url, style, bucket.to_owned(), region.to_owned())
        .map_err(err("The S3 bucket"))
}

fn key(prefix: &str, name: &str) -> String {
    let p = prefix.trim_matches('/');
    if p.is_empty() {
        name.to_owned()
    } else {
        format!("{p}/{name}")
    }
}

fn dav_url(base: &str, name: &str) -> String {
    format!("{}/{}", base.trim_end_matches('/'), name)
}

async fn sftp(d: &Destination) -> Res<(russh_sftp::client::SftpSession, String, String)> {
    let Destination::Sftp {
        host,
        port,
        username,
        password,
        private_key,
        passphrase,
        fingerprint,
        path,
    } = d
    else {
        return Err("not SFTP".into());
    };
    struct Check {
        expected: String,
        seen: Arc<Mutex<Option<String>>>,
    }
    impl russh::client::Handler for Check {
        type Error = russh::Error;
        async fn check_server_key(
            &mut self,
            key: &russh::keys::PublicKeyOrCertificate,
        ) -> Result<bool, Self::Error> {
            let data = match key {
                russh::keys::PublicKeyOrCertificate::PublicKey { key, .. } => {
                    key.key_data().clone()
                }
                russh::keys::PublicKeyOrCertificate::Certificate(c) => c.public_key().clone(),
            };
            let fp = data.fingerprint(russh::keys::HashAlg::Sha256).to_string();
            *self.seen.lock().unwrap_or_else(|p| p.into_inner()) = Some(fp.clone());
            // Trust on first use; afterwards the key must match.
            Ok(self.expected.is_empty() || self.expected == fp)
        }
    }
    let seen = Arc::new(Mutex::new(None));
    let config = Arc::new(russh::client::Config {
        inactivity_timeout: Some(Duration::from_secs(60)),
        ..Default::default()
    });
    let connect = russh::client::connect(
        config,
        (host.as_str(), *port),
        Check {
            expected: fingerprint.clone(),
            seen: seen.clone(),
        },
    );
    let mut session = match tokio::time::timeout(Duration::from_secs(20), connect).await {
        Err(_) => return Err(format!("Timed out connecting to {host}")),
        Ok(Err(e)) => {
            let fp = seen
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .clone()
                .unwrap_or_default();
            return Err(if !fingerprint.is_empty() && fp != *fingerprint {
                format!(
                    "The SFTP server's key changed (now {fp}). If that's expected, clear the saved fingerprint."
                )
            } else {
                format!("Connecting to {host}: {e}")
            });
        }
        Ok(Ok(s)) => s,
    };
    let fp = seen
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone()
        .unwrap_or_default();
    let mut ok = false;
    if !private_key.trim().is_empty() {
        let k = russh::keys::decode_secret_key(
            private_key,
            Some(passphrase.as_str()).filter(|p| !p.is_empty()),
        )
        .map_err(err("Reading the private key"))?;
        let hash = session
            .best_supported_rsa_hash()
            .await
            .map_err(err("Negotiating the key type"))?
            .flatten();
        ok = session
            .authenticate_publickey(
                username,
                russh::keys::PrivateKeyWithHashAlg::new(Arc::new(k), hash),
            )
            .await
            .map_err(err("Key sign-in"))?
            .success();
    }
    if !ok && !password.is_empty() {
        ok = session
            .authenticate_password(username, password)
            .await
            .map_err(err("Password sign-in"))?
            .success();
    }
    if !ok {
        return Err("The SFTP server refused the user name, password or key".into());
    }
    let ch = session
        .channel_open_session()
        .await
        .map_err(err("Opening an SSH channel"))?;
    ch.request_subsystem(true, "sftp")
        .await
        .map_err(err("Starting SFTP"))?;
    let s = russh_sftp::client::SftpSession::new(ch.into_stream())
        .await
        .map_err(err("Starting SFTP"))?;
    Ok((s, fp, path.trim_end_matches('/').to_owned()))
}

/// Writes one file to a destination.
pub async fn put(d: &Destination, name: &str, bytes: Vec<u8>) -> Res<()> {
    match d {
        Destination::Folder { path } => {
            let dir = PathBuf::from(path);
            tokio::fs::create_dir_all(&dir)
                .await
                .map_err(err("Creating the folder"))?;
            let tmp = dir.join(format!(".{name}.part"));
            tokio::fs::write(&tmp, bytes)
                .await
                .map_err(err("Writing the backup"))?;
            tokio::fs::rename(&tmp, dir.join(name))
                .await
                .map_err(err("Writing the backup"))
        }
        Destination::S3 {
            endpoint,
            region,
            bucket,
            access_key,
            secret_key,
            prefix,
            path_style,
        } => {
            let b = s3_bucket(endpoint, region, bucket, *path_style)?;
            let creds = rusty_s3::Credentials::new(access_key, secret_key);
            let k = key(prefix, name);
            let url = rusty_s3::S3Action::sign(
                &b.put_object(Some(&creds), &k),
                Duration::from_secs(3600),
            );
            let r = client()
                .put(url)
                .body(bytes)
                .send()
                .await
                .map_err(err("Uploading to S3"))?;
            if r.status().is_success() {
                Ok(())
            } else {
                Err(format!("S3 answered {}", r.status()))
            }
        }
        Destination::Webdav {
            url,
            username,
            password,
        } => {
            let c = client();
            // Make the folder (an existing folder answers 405, which is fine).
            let _ = c
                .request(
                    reqwest::Method::from_bytes(b"MKCOL").expect("method"),
                    url.trim_end_matches('/').to_owned() + "/",
                )
                .basic_auth(username, Some(password))
                .send()
                .await;
            let r = c
                .put(dav_url(url, name))
                .basic_auth(username, Some(password))
                .body(bytes)
                .send()
                .await
                .map_err(err("Uploading over WebDAV"))?;
            if r.status().is_success() {
                Ok(())
            } else {
                Err(format!("The WebDAV server answered {}", r.status()))
            }
        }
        Destination::Sftp { .. } => {
            use tokio::io::AsyncWriteExt;
            let (s, _, dir) = sftp(d).await?;
            let mut acc = String::new();
            for part in dir.split('/').filter(|p| !p.is_empty()) {
                acc = if acc.is_empty() && dir.starts_with('/') {
                    format!("/{part}")
                } else if acc.is_empty() {
                    part.to_owned()
                } else {
                    format!("{acc}/{part}")
                };
                if !s.try_exists(acc.as_str()).await.unwrap_or(false) {
                    s.create_dir(acc.as_str())
                        .await
                        .map_err(err("Creating the remote folder"))?;
                }
            }
            let path = if dir.is_empty() {
                name.to_owned()
            } else {
                format!("{dir}/{name}")
            };
            let mut f = s
                .create(path.as_str())
                .await
                .map_err(err("Creating the remote file"))?;
            f.write_all(&bytes)
                .await
                .map_err(err("Uploading over SFTP"))?;
            f.shutdown().await.map_err(err("Uploading over SFTP"))?;
            let _ = s.close().await;
            Ok(())
        }
    }
}

/// Names of FluidMusic server backups at a destination.
pub async fn list(d: &Destination) -> Res<Vec<String>> {
    let names: Vec<String> = match d {
        Destination::Folder { path } => match std::fs::read_dir(path) {
            Ok(rd) => rd
                .flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
            Err(e) => return Err(format!("Reading the folder: {e}")),
        },
        Destination::S3 {
            endpoint,
            region,
            bucket,
            access_key,
            secret_key,
            prefix,
            path_style,
        } => {
            let b = s3_bucket(endpoint, region, bucket, *path_style)?;
            let creds = rusty_s3::Credentials::new(access_key, secret_key);
            let mut action = b.list_objects_v2(Some(&creds));
            let p = prefix.trim_matches('/');
            if !p.is_empty() {
                action.with_prefix(format!("{p}/"));
            }
            let url = rusty_s3::S3Action::sign(&action, Duration::from_secs(600));
            let r = client().get(url).send().await.map_err(err("Listing S3"))?;
            if !r.status().is_success() {
                return Err(format!("S3 answered {}", r.status()));
            }
            let text = r.text().await.map_err(err("Listing S3"))?;
            let parsed = rusty_s3::actions::ListObjectsV2::parse_response(&text)
                .map_err(err("Reading the S3 list"))?;
            parsed
                .contents
                .into_iter()
                .map(|o| o.key.rsplit('/').next().unwrap_or("").to_owned())
                .collect()
        }
        Destination::Webdav {
            url,
            username,
            password,
        } => {
            let r = client()
                .request(
                    reqwest::Method::from_bytes(b"PROPFIND").expect("method"),
                    url.trim_end_matches('/').to_owned() + "/",
                )
                .basic_auth(username, Some(password))
                .header("Depth", "1")
                .send()
                .await
                .map_err(err("Listing over WebDAV"))?;
            if r.status().as_u16() == 404 {
                return Ok(vec![]);
            }
            if !r.status().is_success() {
                return Err(format!("The WebDAV server answered {}", r.status()));
            }
            let xml = r.text().await.map_err(err("Listing over WebDAV"))?;
            hrefs(&xml)
                .into_iter()
                .filter_map(|h| {
                    h.trim_end_matches('/')
                        .rsplit('/')
                        .next()
                        .map(percent_decode)
                })
                .collect()
        }
        Destination::Sftp { .. } => {
            let (s, _, dir) = sftp(d).await?;
            let names = match s
                .read_dir(if dir.is_empty() { "." } else { dir.as_str() })
                .await
            {
                Ok(rd) => rd.map(|e| e.file_name()).collect(),
                Err(_) => vec![],
            };
            let _ = s.close().await;
            names
        }
    };
    let mut out: Vec<String> = names
        .into_iter()
        .filter(|n| parse_name(n).is_some())
        .collect();
    out.sort();
    Ok(out)
}

pub async fn remove(d: &Destination, name: &str) -> Res<()> {
    if parse_name(name).is_none() {
        return Err("not a FluidMusic backup".into());
    }
    match d {
        Destination::Folder { path } => tokio::fs::remove_file(Path::new(path).join(name))
            .await
            .map_err(err("Removing an old backup")),
        Destination::S3 {
            endpoint,
            region,
            bucket,
            access_key,
            secret_key,
            prefix,
            path_style,
        } => {
            let b = s3_bucket(endpoint, region, bucket, *path_style)?;
            let creds = rusty_s3::Credentials::new(access_key, secret_key);
            let url = rusty_s3::S3Action::sign(
                &b.delete_object(Some(&creds), &key(prefix, name)),
                Duration::from_secs(600),
            );
            client()
                .delete(url)
                .send()
                .await
                .map_err(err("Removing an old backup"))?;
            Ok(())
        }
        Destination::Webdav {
            url,
            username,
            password,
        } => {
            client()
                .delete(dav_url(url, name))
                .basic_auth(username, Some(password))
                .send()
                .await
                .map_err(err("Removing an old backup"))?;
            Ok(())
        }
        Destination::Sftp { .. } => {
            let (s, _, dir) = sftp(d).await?;
            let path = if dir.is_empty() {
                name.to_owned()
            } else {
                format!("{dir}/{name}")
            };
            s.remove_file(path.as_str())
                .await
                .map_err(err("Removing an old backup"))?;
            let _ = s.close().await;
            Ok(())
        }
    }
}

/// Reads one backup back (for restoring with the CLI).
pub async fn get(d: &Destination, name: &str) -> Res<Vec<u8>> {
    if parse_name(name).is_none() {
        return Err("not a FluidMusic backup".into());
    }
    match d {
        Destination::Folder { path } => tokio::fs::read(Path::new(path).join(name))
            .await
            .map_err(err("Reading the backup")),
        Destination::S3 {
            endpoint,
            region,
            bucket,
            access_key,
            secret_key,
            prefix,
            path_style,
        } => {
            let b = s3_bucket(endpoint, region, bucket, *path_style)?;
            let creds = rusty_s3::Credentials::new(access_key, secret_key);
            let url = rusty_s3::S3Action::sign(
                &b.get_object(Some(&creds), &key(prefix, name)),
                Duration::from_secs(600),
            );
            Ok(client()
                .get(url)
                .send()
                .await
                .map_err(err("Downloading"))?
                .bytes()
                .await
                .map_err(err("Downloading"))?
                .to_vec())
        }
        Destination::Webdav {
            url,
            username,
            password,
        } => Ok(client()
            .get(dav_url(url, name))
            .basic_auth(username, Some(password))
            .send()
            .await
            .map_err(err("Downloading"))?
            .bytes()
            .await
            .map_err(err("Downloading"))?
            .to_vec()),
        Destination::Sftp { .. } => {
            use tokio::io::AsyncReadExt;
            let (s, _, dir) = sftp(d).await?;
            let path = if dir.is_empty() {
                name.to_owned()
            } else {
                format!("{dir}/{name}")
            };
            let mut f = s
                .open(path.as_str())
                .await
                .map_err(err("Opening the backup"))?;
            let mut buf = Vec::new();
            f.read_to_end(&mut buf).await.map_err(err("Downloading"))?;
            let _ = s.close().await;
            Ok(buf)
        }
    }
}

/// Checks a destination works: writes, lists and removes a small test file
/// (for SFTP also returns the key fingerprint to remember).
pub async fn test(d: &Destination) -> Res<Option<String>> {
    let name = file_name(Utc.timestamp_opt(0, 0).single().expect("epoch"));
    put(d, &name, b"FluidMusic connection test".to_vec()).await?;
    let found = list(d).await?.contains(&name);
    remove(d, &name).await?;
    if !found {
        return Err("The test file was written but couldn't be listed".into());
    }
    if let Destination::Sftp { .. } = d {
        let (s, fp, _) = sftp(d).await?;
        let _ = s.close().await;
        return Ok(Some(fp));
    }
    Ok(None)
}

fn hrefs(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = xml.to_lowercase();
    let mut i = 0;
    while let Some(start) = lower[i..].find("href>") {
        let s = i + start + 5;
        let Some(end) = lower[s..].find('<') else {
            break;
        };
        out.push(xml[s..s + end].trim().to_owned());
        i = s + end;
    }
    out
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------- running ----------

/// Makes a copy for one destination now. `force` copies even if nothing changed.
pub async fn run(s: &AppState, id: &str, force: bool) -> Res<Run> {
    let _guard = s.inner.targets.running.lock().await;
    let Some(mut t) = s.inner.targets.get(id) else {
        return Err("no such destination".into());
    };
    let now = Utc::now();
    let data_dir = s.inner.config.data_dir.clone();
    let server_id = s.inner.server_id();
    let result: Res<Run> = async {
        let encrypted = !t.password.is_empty();
        let (payload, hash) =
            tokio::task::spawn_blocking(move || collect(&data_dir, &server_id, encrypted))
                .await
                .map_err(err("Collecting"))??;
        if !force && hash == t.last_hash {
            return Ok(Run {
                at: now.timestamp(),
                ok: true,
                note: "Nothing changed, skipped".into(),
                size: 0,
            });
        }
        let password = t.password.clone();
        let file = tokio::task::spawn_blocking(move || {
            let pw = (!password.is_empty())
                .then(|| fluidmusic_vault::lock::Secret::from(password.as_str()));
            fluidmusic_vault::backup::create(&payload, pw.as_ref(), now.timestamp() as u64)
        })
        .await
        .map_err(err("Encrypting"))?
        .map_err(err("Encrypting"))?;
        let size = file.len() as u64;
        put(&t.dest, &file_name(now), file).await?;
        t.last_hash = hash;
        // Retention: remove copies no rule keeps.
        let names = list(&t.dest).await?;
        let times: Vec<DateTime<Utc>> = names.iter().filter_map(|n| parse_name(n)).collect();
        let keep = t.retention.keep(&times);
        let mut removed = 0;
        for n in &names {
            if let Some(at) = parse_name(n)
                && !keep.contains(&at)
                && remove(&t.dest, n).await.is_ok()
            {
                removed += 1;
            }
        }
        Ok(Run {
            at: now.timestamp(),
            ok: true,
            note: if removed > 0 {
                format!("Done, removed {removed} old")
            } else {
                "Done".into()
            },
            size,
        })
    }
    .await;
    let run = match result {
        Ok(r) => {
            t.failures = 0;
            t.retry_at = 0;
            r
        }
        Err(e) => {
            t.failures += 1;
            // Retry after 5 minutes, then 30, then 2 hours, then at the next scheduled time.
            let gap = [300, 1800, 7200].get(t.failures as usize - 1).copied();
            t.retry_at = gap.map_or(0, |g| now.timestamp() + g);
            tracing::warn!(target = %t.name, "backup copy failed: {e}");
            Run {
                at: now.timestamp(),
                ok: false,
                note: e,
                size: 0,
            }
        }
    };
    t.history.insert(0, run.clone());
    t.history.truncate(20);
    if let Some(cur) = s.inner.targets.get(id) {
        // Keep edits made while the copy ran; take only the run's results.
        let mut cur = cur;
        cur.history = t.history;
        cur.last_hash = t.last_hash;
        cur.failures = t.failures;
        cur.retry_at = t.retry_at;
        let _ = s.inner.targets.upsert(cur);
    }
    Ok(run)
}

/// Checks every minute whether a destination is due (its schedule, or a retry).
pub async fn scheduler(s: AppState) {
    let mut tick = tokio::time::interval(Duration::from_secs(60));
    loop {
        tick.tick().await;
        let now = Utc::now();
        for t in s.inner.targets.all() {
            let last = t.history.first().map_or(now.timestamp() - 60, |r| r.at);
            let due_sched = Utc
                .timestamp_opt(last, 0)
                .single()
                .and_then(|l| t.schedule.next(l))
                .is_some_and(|n| n <= now);
            let due_retry = t.retry_at > 0 && t.retry_at <= now.timestamp();
            if due_sched || due_retry {
                let _ = run(&s, &t.id, false).await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn names_round_trip() {
        let at = t("2026-12-06T03:30:00Z");
        let n = file_name(at);
        assert_eq!(n, "fluidmusic-server-2026-12-06T03-30-00Z.fmbackup");
        assert_eq!(parse_name(&n), Some(at));
        assert_eq!(parse_name("notes.txt"), None);
    }

    #[test]
    fn schedules() {
        let from = t("2026-12-06T10:00:00Z");
        assert_eq!(
            Schedule("daily".into()).next(from),
            Some(t("2026-12-07T03:30:00Z"))
        );
        assert_eq!(
            Schedule("hourly".into()).next(from),
            Some(t("2026-12-06T11:00:00Z"))
        );
        assert_eq!(
            Schedule("*/15 * * * *".into()).next(from),
            Some(t("2026-12-06T10:15:00Z"))
        );
        assert_eq!(Schedule("manual".into()).next(from), None);
        assert!(Schedule("not a schedule".into()).validate().is_err());
    }

    #[test]
    fn retention_keeps_daily_weekly_monthly() {
        // One copy a day for 120 days.
        let start = t("2026-08-01T03:30:00Z");
        let times: Vec<_> = (0..120)
            .map(|d| start + chrono::Duration::days(d))
            .collect();
        let keep = Retention {
            last: 3,
            daily: 7,
            weekly: 4,
            monthly: 3,
        }
        .keep(&times);
        let newest = *times.last().unwrap();
        assert!(keep.contains(&newest));
        // 7 daily (incl. the 3 newest), plus older weekly and monthly ones.
        assert!(keep.len() >= 7 && keep.len() <= 7 + 4 + 3, "{}", keep.len());
        assert!(
            keep.iter()
                .any(|k| *k < newest - chrono::Duration::days(40)),
            "a monthly copy is kept"
        );
        assert!(!keep.contains(&times[0]), "the oldest goes");
    }

    #[test]
    fn secrets_are_never_shown() {
        let d = Destination::S3 {
            endpoint: "https://s3.example.com".into(),
            region: "auto".into(),
            bucket: "b".into(),
            access_key: "AKIAEXAMPLE".into(),
            secret_key: "made-up-secret".into(),
            prefix: "".into(),
            path_style: true,
        };
        let r = serde_json::to_string(&d.redacted()).unwrap();
        assert!(!r.contains("made-up-secret"));
        let mut edited = d.redacted();
        edited.keep_secrets_from(&d);
        assert_eq!(edited, d);
    }

    #[tokio::test]
    async fn folder_destination_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let d = Destination::Folder {
            path: dir.path().join("copies").to_string_lossy().into(),
        };
        test(&d).await.unwrap();
        let name = file_name(t("2026-12-06T03:30:00Z"));
        put(&d, &name, b"x".to_vec()).await.unwrap();
        assert_eq!(list(&d).await.unwrap(), vec![name.clone()]);
        assert_eq!(get(&d, &name).await.unwrap(), b"x");
        remove(&d, &name).await.unwrap();
        assert!(list(&d).await.unwrap().is_empty());
    }

    #[test]
    fn webdav_listing() {
        let xml = r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/FluidMusic/</d:href></d:response>
            <d:response><d:href>/dav/FluidMusic/fluidmusic-server-2026-12-06T03-30-00Z.fmbackup</d:href></d:response></d:multistatus>"#;
        let names: Vec<String> = hrefs(xml)
            .iter()
            .filter_map(|h| {
                h.trim_end_matches('/')
                    .rsplit('/')
                    .next()
                    .map(percent_decode)
            })
            .collect();
        assert!(names.contains(&"fluidmusic-server-2026-12-06T03-30-00Z.fmbackup".to_string()));
    }
}
