//! Recently deleted: songs whose delete can still be undone.
//!
//! A deleted file is moved to `.fluidmusic/deleted/<key>` inside its own music
//! folder, where scans don't look, and stays there for [`KEEP_DAYS`] days. What
//! the library knew about it (its place, id, tag edits and lyrics) is kept
//! beside it in `info.json`, or in the app's own data when that folder takes no
//! such file (a phone's shared music folder), so putting it back brings its
//! likes and playlists back too.
//!
//! Some files are kept by the system instead: Android moves files of other
//! apps to its own bin once the person agrees. Then only the info is here.

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use fluidmusic_core::db::HiddenFile;
use fluidmusic_core::portable::{self, Song};
use fluidmusic_core::tags::Track;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::Admin;
use crate::delete::conflict;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// How long a deleted song can be put back.
pub const KEEP_DAYS: i64 = 30;
const DIR: &str = "deleted";
const INFO: &str = "info.json";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/deleted", get(list))
        .route("/deleted/restore", post(restore))
        .route("/deleted/remove", post(remove))
}

/// Songs deleted together, such as everything by an artist.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Batch {
    pub id: String,
    pub name: String,
}

/// What's kept about a deleted song.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Info {
    /// The music folder it was in. Only used for info kept in the app's data.
    pub folder: PathBuf,
    /// Its path inside that folder, with `/` between folders.
    pub path: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub duration_ms: u64,
    /// Unix seconds.
    pub deleted_at: i64,
    /// The song in the library file, with its id and edits.
    pub song: Option<Song>,
    /// Tag edits that were kept in the library.
    pub edits: BTreeMap<String, Value>,
    /// Set when it was hidden from the library before it was deleted.
    pub hidden_at: Option<i64>,
    /// The system keeps the file (Android's bin).
    pub system: bool,
    pub batch: Option<Batch>,
    /// Lyrics kept with the library, and those found online.
    pub lyrics: Option<String>,
    pub found_lyrics: Option<String>,
}

impl Info {
    fn name(&self) -> &str {
        self.path.rsplit('/').next().unwrap_or(&self.path)
    }

    /// Its place inside `root`, or `None` when the info names one outside it.
    fn place(&self, root: &Path) -> Option<PathBuf> {
        let rel: PathBuf = self.path.split('/').collect();
        let inside = rel.components().all(|c| matches!(c, Component::Normal(_)));
        (inside && !self.path.is_empty()).then(|| root.join(rel))
    }
}

/// A deleted song that can be put back.
struct Entry {
    key: String,
    root: PathBuf,
    info: Info,
    info_file: PathBuf,
}

impl Entry {
    /// The folder that holds its file.
    fn dir(&self) -> PathBuf {
        dir(&self.root, &self.key)
    }

    fn file(&self) -> PathBuf {
        self.dir().join(self.info.name())
    }

    /// Lets go of the file and the info. The info goes last, so a file that
    /// can't be removed stays in the list.
    fn drop_for_good(&self) -> std::io::Result<()> {
        gone_ok(std::fs::remove_file(self.file()))?;
        gone_ok(std::fs::remove_file(&self.info_file))?;
        self.tidy();
        Ok(())
    }

    /// Removes the folders this song leaves empty.
    fn tidy(&self) {
        let _ = std::fs::remove_dir(self.dir());
        let _ = std::fs::remove_dir(self.root.join(portable::DIR).join(DIR));
    }
}

fn gone_ok(r: std::io::Result<()>) -> std::io::Result<()> {
    match r {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        r => r,
    }
}

fn dir(root: &Path, key: &str) -> PathBuf {
    root.join(portable::DIR).join(DIR).join(key)
}

/// Where info goes that can't be kept beside its file.
fn own_dir(s: &AppState) -> PathBuf {
    s.inner.config.data_dir.join(DIR)
}

/// Moves a file, also to another disk mounted inside the music folder.
fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    match std::fs::rename(from, to) {
        Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices => {
            let moved = std::fs::copy(from, to).and_then(|_| std::fs::remove_file(from));
            if moved.is_err() {
                let _ = std::fs::remove_file(to);
            }
            moved
        }
        r => r,
    }
}

/// Moves the file of a song that's being deleted out of `root`, and returns
/// the key to put it back with. With `info.system`, the system has moved it
/// already, and only the info is kept.
pub(crate) fn keep(s: &AppState, root: &Path, path: &Path, info: Info) -> std::io::Result<String> {
    let entry = Entry {
        key: format!("{}-{}", info.deleted_at, &crate::sync::random_hex()[..12]),
        root: root.to_path_buf(),
        info_file: PathBuf::new(),
        info,
    };
    let bytes = serde_json::to_vec_pretty(&entry.info)?;
    let beside = entry.dir().join(INFO);
    let made = std::fs::create_dir_all(entry.dir());
    let info_file = match made.as_ref().map(|()| std::fs::write(&beside, &bytes)) {
        Ok(Ok(())) => beside,
        _ => {
            let _ = std::fs::remove_file(&beside);
            let own = own_dir(s);
            std::fs::create_dir_all(&own)?;
            let own = own.join(format!("{}.json", entry.key));
            std::fs::write(&own, &bytes)?;
            own
        }
    };
    let entry = Entry { info_file, ..entry };
    let moved = if entry.info.system {
        Ok(())
    } else {
        made.and_then(|()| move_file(path, &entry.file()))
    };
    if let Err(e) = moved {
        let _ = std::fs::remove_file(&entry.info_file);
        entry.tidy();
        return Err(e);
    }
    if entry.info.system {
        let _ = std::fs::remove_dir(entry.dir());
    }
    Ok(entry.key)
}

/// Every deleted song that can still be put back, newest first. The ones kept
/// for long enough are let go of here.
fn entries(s: &AppState) -> Vec<Entry> {
    let roots = crate::library::roots(s);
    let read = |p: &Path| -> Option<Info> { serde_json::from_slice(&std::fs::read(p).ok()?).ok() };
    let mut out = Vec::new();
    for root in &roots {
        let Ok(rd) = std::fs::read_dir(root.join(portable::DIR).join(DIR)) else {
            continue;
        };
        for d in rd.flatten() {
            let info_file = d.path().join(INFO);
            if let Some(info) = read(&info_file) {
                out.push(Entry {
                    key: d.file_name().to_string_lossy().into_owned(),
                    root: root.clone(),
                    info,
                    info_file,
                });
            }
        }
    }
    for d in std::fs::read_dir(own_dir(s))
        .into_iter()
        .flatten()
        .flatten()
    {
        let info_file = d.path();
        let Some(info) = read(&info_file) else {
            continue;
        };
        if let (Some(key), true) = (info_file.file_stem(), roots.contains(&info.folder)) {
            out.push(Entry {
                key: key.to_string_lossy().into_owned(),
                root: info.folder.clone(),
                info,
                info_file,
            });
        }
    }
    let oldest = crate::sync::now() - KEEP_DAYS * 24 * 60 * 60;
    out.retain(|e| {
        if e.info.deleted_at < oldest {
            if let Err(err) = e.drop_for_good() {
                tracing::warn!("couldn't clear a song deleted long ago: {err}");
            }
            return false;
        }
        e.info.place(&e.root).is_some() && (e.info.system || e.file().is_file())
    });
    out.sort_by(|a, b| (b.info.deleted_at, &a.info.path).cmp(&(a.info.deleted_at, &b.info.path)));
    out
}

/// Lets go of songs deleted more than [`KEEP_DAYS`] days ago.
pub(crate) async fn clear_old(s: &AppState) {
    let s = s.clone();
    let _ = tokio::task::spawn_blocking(move || entries(&s).len()).await;
}

/// `GET /api/deleted`: deleted songs that can still be put back.
async fn list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let list = tokio::task::spawn_blocking(move || entries(&s)).await?;
    let list: Vec<Value> = list
        .iter()
        .map(|e| {
            json!({
                "id": e.key,
                "name": e.info.name(),
                "title": e.info.title,
                "artist": e.info.artist,
                "duration_ms": e.info.duration_ms,
                "deleted_at": e.info.deleted_at,
                "expires_at": e.info.deleted_at + KEEP_DAYS * 24 * 60 * 60,
                "batch": e.info.batch,
                // Where the system puts it back, when it's the one keeping it.
                "system_path": e.info.system.then(|| e.info.place(&e.root)).flatten(),
            })
        })
        .collect();
    Ok(Json(json!({ "deleted": list, "days": KEEP_DAYS })))
}

#[derive(Deserialize)]
struct Keys {
    ids: Vec<String>,
}

fn chosen(s: &AppState, keys: &Keys) -> Vec<Entry> {
    entries(s)
        .into_iter()
        .filter(|e| keys.ids.contains(&e.key))
        .collect()
}

fn failed(e: &Entry, err: &ApiError) -> Value {
    json!({ "id": e.key, "status": err.status.as_u16(), "error": err.message })
}

/// `POST /api/deleted/remove`: removes the files of deleted songs for good.
async fn remove(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<Keys>,
) -> ApiResult<Json<Value>> {
    let _scan = s.inner.scan_lock.lock().await;
    let s2 = s.clone();
    tokio::task::spawn_blocking(move || {
        let mut errors = Vec::new();
        for e in chosen(&s2, &b) {
            if let Err(err) = e.drop_for_good() {
                errors.push(failed(
                    &e,
                    &conflict(format!("the file couldn't be deleted: {err}")),
                ));
            }
        }
        Ok(Json(json!({ "failed": errors })))
    })
    .await?
}

/// `POST /api/deleted/restore`: puts deleted songs back where they were, with
/// the ids their likes and playlists use.
async fn restore(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<Keys>,
) -> ApiResult<Json<Value>> {
    // On its own task, so an app that closes halfway doesn't leave files back
    // in place that the library doesn't know about.
    tokio::spawn(async move { put_back(&s, b).await }).await?
}

/// A file that's back in the music folder.
struct Back {
    entry: Entry,
    path: PathBuf,
    track: Track,
}

async fn put_back(s: &AppState, b: Keys) -> ApiResult<Json<Value>> {
    let _scan = s.inner.scan_lock.lock().await;
    let s2 = s.clone();
    let (back, mut errors) = tokio::task::spawn_blocking(move || {
        let (mut back, mut errors) = (Vec::new(), Vec::new());
        let mut left = b.ids.clone();
        for e in chosen(&s2, &b) {
            left.retain(|k| *k != e.key);
            match move_back(&e) {
                Ok(path) => back.push(Back {
                    track: fluidmusic_core::tags::read_track(&path).unwrap_or_default(),
                    path,
                    entry: e,
                }),
                Err(err) => errors.push(failed(&e, &err)),
            }
        }
        for key in left {
            errors.push(json!({
                "id": key,
                "status": 404,
                "error": "it isn't in Recently deleted any more",
            }));
        }
        (back, errors)
    })
    .await?;
    if back.is_empty() {
        return Ok(Json(json!({ "restored": [], "failed": errors })));
    }
    for b in &back {
        let i = &b.entry.info;
        for (text, to) in [
            (&i.lyrics, crate::lyrics::kept_path(s, &b.path)),
            (&i.found_lyrics, crate::lyrics::found_path(s, &b.path)),
        ] {
            let Some(text) = text else { continue };
            let wrote = to.parent().map_or(Ok(()), std::fs::create_dir_all);
            if let Err(e) = wrote.and_then(|()| std::fs::write(&to, text)) {
                tracing::warn!("couldn't put a song's lyrics back: {e}");
            }
        }
    }
    let restored: Vec<String> = back.iter().map(|b| b.entry.key.clone()).collect();
    let songs: Vec<(PathBuf, PathBuf, Song)> = back
        .iter()
        .filter_map(|b| {
            let song = b.entry.info.song.clone()?;
            Some((b.entry.root.clone(), b.path.clone(), song))
        })
        .collect();
    let back = s
        .with_library(move |l| {
            // A song kept from coming back is wanted again.
            let kept_away = l.blocked()?;
            for b in &back {
                for x in kept_away.iter().filter(|x| x.is(&b.path, &b.track)) {
                    l.unblock(x.id)?;
                }
                let i = &b.entry.info;
                if !i.edits.is_empty() {
                    l.set_override(&b.path, &i.edits)?;
                }
                if let Some(hidden_at) = i.hidden_at {
                    l.hide(&HiddenFile {
                        path: b.path.clone(),
                        title: i.title.clone(),
                        artist: i.artist.clone(),
                        hidden_at,
                    })?;
                }
            }
            if let [b] = back.as_slice() {
                // The file is back whatever its tags say; the next scan reads it.
                if let Err(e) = l.refresh_file(&b.path) {
                    tracing::warn!("couldn't read a restored song: {e}");
                }
            } else {
                // One look at the whole folder is quicker than one per song.
                let roots: std::collections::BTreeSet<&PathBuf> =
                    back.iter().map(|b| &b.entry.root).collect();
                for root in roots {
                    l.rescan(root)?;
                }
            }
            Ok(back)
        })
        .await?;
    for b in &back {
        let _ = std::fs::remove_file(&b.entry.info_file);
        b.entry.tidy();
    }
    // The library file knows the songs' ids, so bringing it in line hands
    // them back.
    let now = crate::sync::now();
    let change: crate::libfile::Change = Box::new(move |f| {
        for (root, path, song) in songs {
            portable::restore_song(f, song, &root, &path, now);
        }
    });
    if let Err(e) = crate::libfile::sync_with(s, Some(change)).await {
        tracing::warn!(
            "can't record the restored songs in the library file: {}",
            e.message
        );
    }
    errors.sort_by_key(|e| e["id"].as_str().map(str::to_owned));
    Ok(Json(json!({ "restored": restored, "failed": errors })))
}

/// Moves a deleted song's file back where it was, or beside a file that has
/// taken its place since.
fn move_back(e: &Entry) -> ApiResult<PathBuf> {
    let to = e
        .info
        .place(&e.root)
        .ok_or_else(|| conflict("it isn't known where that song was"))?;
    if !e.root.is_dir() {
        return Err(conflict(
            "that song's music folder can't be found right now, so it wasn't put back",
        ));
    }
    if e.info.system {
        return if to.is_file() {
            Ok(to)
        } else {
            Err(conflict(
                "your phone keeps this file. Put it back from FluidMusic on that phone",
            ))
        };
    }
    let to = crate::libfile::free_path(&to);
    let moved = to
        .parent()
        .map_or(Ok(()), std::fs::create_dir_all)
        .and_then(|()| move_file(&e.file(), &to));
    match moved {
        Ok(()) => Ok(to),
        Err(err) if err.kind() == std::io::ErrorKind::PermissionDenied => Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "FluidMusic isn't allowed to save files in that folder",
        )),
        Err(err) => Err(conflict(format!("the file couldn't be put back: {err}"))),
    }
}
