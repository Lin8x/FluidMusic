//! Deleting songs, and keeping deleted songs from coming back.
//!
//! Hiding (`/api/hidden`) leaves the file where it is; this takes the file out
//! of the music folder. It's kept for a while so it can be put back (see
//! `trash`), and the apps always ask first. Only files the
//! library lists (its songs and its hidden files) can be deleted, never a
//! path an app makes up. With `block`, the song is also remembered, so a
//! download, an upload or a synced folder doesn't bring it back until it's
//! allowed again.

use std::path::{Path as FsPath, PathBuf};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use fluidmusic_core::db::{BlockedSong, TrackRow};
use fluidmusic_core::tags::Track;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::api::Admin;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use crate::trash::{self, Batch};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tracks/{id}", delete(delete_track))
        .route("/tracks/delete", post(delete_tracks))
        .route("/tracks/{id}/file", get(track_file))
        .route("/hidden/file", delete(delete_hidden))
        .route("/blocked", get(blocked_list))
        .route("/blocked/{id}", delete(unblock))
}

#[derive(Deserialize)]
struct TrackQuery {
    /// Keep the song from coming back.
    #[serde(default)]
    block: bool,
    /// The system has the file in its own bin (Android's).
    #[serde(default)]
    trashed: bool,
}

/// Where a song's file is. Android lets an app delete a file another app put
/// there only by asking the person, and needs its path for that.
async fn track_file(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("song"))?;
    Ok(Json(json!({ "path": row.track.path })))
}

/// Deletes a song's file and takes it out of the library.
async fn delete_track(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<TrackQuery>,
) -> ApiResult<Json<Value>> {
    let _scan = s.inner.scan_lock.lock().await;
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("song"))?;
    delete_file(&s, Some(id), row.track, q.into()).await
}

#[derive(Deserialize)]
struct TracksBody {
    ids: Vec<i64>,
    /// Keep the songs from coming back.
    #[serde(default)]
    block: bool,
    #[serde(default)]
    trashed: bool,
    /// What to call them together in Recently deleted, such as the artist.
    #[serde(default)]
    name: Option<String>,
}

/// `POST /api/tracks/delete`: deletes many songs at once, such as everything
/// by an artist. The app sends the songs it showed, so nothing it didn't show
/// goes with them. A song that can't be deleted doesn't stop the others: it
/// stays in the library, and the answer says why.
async fn delete_tracks(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<TracksBody>,
) -> ApiResult<Json<Value>> {
    // On its own task, so an app that closes halfway doesn't leave deleted
    // files listed in the library.
    tokio::spawn(async move { delete_all(&s, b).await }).await?
}

async fn delete_all(s: &AppState, b: TracksBody) -> ApiResult<Json<Value>> {
    let how = How {
        block: b.block,
        trashed: b.trashed,
        batch: b.name.map(|name| Batch {
            id: crate::sync::random_hex(),
            name,
        }),
    };
    let ids = b.ids;
    let _scan = s.inner.scan_lock.lock().await;
    let rows = s
        .with_library({
            let ids = ids.clone();
            move |l| {
                ids.iter()
                    .map(|id| l.track(*id))
                    .collect::<Result<Vec<_>, _>>()
            }
        })
        .await?;
    let (mut gone, mut deleted, mut failed) = (Vec::new(), Vec::new(), Vec::new());
    for (id, row) in ids.into_iter().zip(rows) {
        // Not in the library any more: there's nothing left to delete.
        let Some(row) = row else {
            deleted.push(id);
            continue;
        };
        match remove_file(s, Some(id), row.track, None, &how).await {
            Ok(g) => {
                gone.push(g);
                deleted.push(id);
            }
            Err(e) => failed.push(json!({
                "id": id,
                "status": e.status.as_u16(),
                "error": e.message,
            })),
        }
    }
    let undo: Vec<String> = gone.iter().filter_map(|g| g.undo.clone()).collect();
    forget(s, gone).await?;
    Ok(Json(
        json!({ "deleted": deleted, "failed": failed, "undo": undo }),
    ))
}

#[derive(Deserialize)]
struct HiddenQuery {
    path: String,
    #[serde(default)]
    block: bool,
    #[serde(default)]
    trashed: bool,
}

/// Deletes a hidden file.
async fn delete_hidden(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<HiddenQuery>,
) -> ApiResult<Json<Value>> {
    let _scan = s.inner.scan_lock.lock().await;
    let path = PathBuf::from(&q.path);
    let hidden = s
        .with_library({
            let path = path.clone();
            move |l| Ok(l.hidden()?.into_iter().find(|h| h.path == path))
        })
        .await?
        .ok_or_else(|| ApiError::not_found("hidden file"))?;
    let read = tokio::task::spawn_blocking({
        let path = path.clone();
        move || fluidmusic_core::tags::read_track(&path).ok()
    })
    .await?;
    let mut track = read.unwrap_or_default();
    track.path = path;
    // As it was called when it was hidden, with any edits kept outside the file.
    track.title = hidden.title.or(track.title);
    track.artist = hidden.artist.or(track.artist);
    let how = How {
        block: q.block,
        trashed: q.trashed,
        batch: None,
    };
    let gone = remove_file(&s, None, track, Some(hidden.hidden_at), &how).await?;
    done(&s, gone).await
}

/// How songs are deleted.
struct How {
    /// Keep them from coming back.
    block: bool,
    /// The system has their files in its own bin.
    trashed: bool,
    batch: Option<Batch>,
}

impl From<TrackQuery> for How {
    fn from(q: TrackQuery) -> Self {
        Self {
            block: q.block,
            trashed: q.trashed,
            batch: None,
        }
    }
}

/// Deletes the file of `track` and lets go of the song. The caller holds the
/// scan lock.
async fn delete_file(
    s: &AppState,
    id: Option<i64>,
    track: Track,
    how: How,
) -> ApiResult<Json<Value>> {
    let gone = remove_file(s, id, track, None, &how).await?;
    done(s, gone).await
}

async fn done(s: &AppState, gone: Gone) -> ApiResult<Json<Value>> {
    let blocked = gone.blocked.is_some();
    // Empty when there was no file left to keep, so nothing to put back.
    let undo: Vec<String> = gone.undo.iter().cloned().collect();
    forget(s, vec![gone]).await?;
    Ok(Json(
        json!({ "deleted": true, "blocked": blocked, "undo": undo }),
    ))
}

/// A song whose file was deleted, but that the library still lists.
struct Gone {
    id: Option<i64>,
    path: PathBuf,
    /// Set to keep it from coming back.
    blocked: Option<BlockedSong>,
    /// What puts it back (see `trash`).
    undo: Option<String>,
}

/// Moves the file of `track` to Recently deleted, and only that. Call
/// [`forget`] next. `hidden_at` is set when the file was hidden.
async fn remove_file(
    s: &AppState,
    id: Option<i64>,
    track: Track,
    hidden_at: Option<i64>,
    how: &How,
) -> ApiResult<Gone> {
    let path = track.path.clone();
    let root = crate::library::roots(s)
        .into_iter()
        .find(|r| path.starts_with(r))
        .ok_or_else(|| {
            conflict("that song isn't in one of your music folders, so it wasn't deleted")
        })?;
    let now = crate::sync::now();
    let read = |p: PathBuf| std::fs::read_to_string(p).ok();
    let info = trash::Info {
        folder: root.clone(),
        path: path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/"),
        title: track.title.clone(),
        artist: track.artist.clone(),
        duration_ms: track.duration_ms,
        deleted_at: now,
        song: crate::libfile::song_at(s, &path, id).await?,
        edits: s
            .with_library({
                let path = path.clone();
                move |l| {
                    let mut all = l.overrides()?;
                    Ok(all.remove(path.to_string_lossy().as_ref()))
                }
            })
            .await?
            .unwrap_or_default(),
        hidden_at,
        system: how.trashed,
        batch: how.batch.clone(),
        lyrics: read(crate::lyrics::kept_path(s, &path)),
        found_lyrics: read(crate::lyrics::found_path(s, &path)),
    };
    let (block, trashed) = (how.block, how.trashed);
    let (blocked, undo) = tokio::task::spawn_blocking({
        let (s, path) = (s.clone(), path.clone());
        move || -> ApiResult<(Option<BlockedSong>, Option<String>)> {
            // An unplugged drive: the file would be back with it.
            if !root.is_dir() {
                return Err(conflict(
                    "that song's music folder can't be found right now, so it wasn't deleted",
                ));
            }
            let blocked = block.then(|| BlockedSong {
                id: 0,
                name: path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                fingerprint: fluidmusic_core::portable::fingerprint(&path).unwrap_or_default(),
                title: track.title,
                artist: track.artist,
                duration_ms: track.duration_ms,
                source: track.source,
                blocked_at: now,
            });
            let kept = match std::fs::metadata(&path) {
                Ok(m) if m.is_file() => trash::keep(
                    &s,
                    &root,
                    &path,
                    trash::Info {
                        system: false,
                        ..info
                    },
                )
                .map(Some),
                Ok(_) => return Err(conflict("the file couldn't be deleted: it's a folder")),
                // Already gone: only the library still lists it.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    if trashed {
                        trash::keep(&s, &root, &path, info).map(Some)
                    } else {
                        Ok(None)
                    }
                }
                Err(e) => Err(e),
            };
            let undo = kept.map_err(|e| {
                tracing::warn!("couldn't delete {}: {e}", path.display());
                match e.kind() {
                    std::io::ErrorKind::PermissionDenied
                    | std::io::ErrorKind::ReadOnlyFilesystem => ApiError::new(
                        StatusCode::FORBIDDEN,
                        "FluidMusic isn't allowed to delete files in that folder",
                    ),
                    _ => conflict(format!("the file couldn't be deleted: {e}")),
                }
            })?;
            remove_empty_folders(&path, &root);
            Ok((blocked, undo))
        }
    })
    .await??;

    Ok(Gone {
        id,
        path,
        blocked,
        undo,
    })
}

/// Takes songs whose files were deleted out of the library, with what was
/// kept about them.
async fn forget(s: &AppState, gone: Vec<Gone>) -> ApiResult<()> {
    if gone.is_empty() {
        return Ok(());
    }
    for g in &gone {
        let _ = std::fs::remove_file(crate::lyrics::kept_path(s, &g.path));
        let _ = std::fs::remove_file(crate::lyrics::found_path(s, &g.path));
        if let Some(id) = g.id {
            s.inner.lyrics_cache.forget(id);
        }
    }
    let songs: Vec<(PathBuf, Option<i64>)> = gone.iter().map(|g| (g.path.clone(), g.id)).collect();
    s.with_library(move |l| {
        for b in gone.iter().filter_map(|g| g.blocked.as_ref()) {
            l.block(b)?;
        }
        let paths: Vec<&FsPath> = gone.iter().map(|g| g.path.as_path()).collect();
        l.forget_files(&paths)
    })
    .await?;
    let now = crate::sync::now();
    let change: crate::libfile::Change = Box::new(move |f| {
        for (path, id) in &songs {
            fluidmusic_core::portable::delete_song(f, path, *id, now);
        }
    });
    if let Err(e) = crate::libfile::sync_with(s, Some(change)).await {
        tracing::warn!(
            "can't record the deleted songs in the library file: {}",
            e.message
        );
    }
    Ok(())
}

pub(crate) fn conflict(msg: impl Into<String>) -> ApiError {
    ApiError::new(StatusCode::CONFLICT, msg)
}

/// Removes the album and artist folders the deleted file leaves empty, never
/// the music folder itself. A folder with anything left in it stays.
fn remove_empty_folders(file: &FsPath, root: &FsPath) {
    for dir in file.ancestors().skip(1) {
        if dir == root || !dir.starts_with(root) || std::fs::remove_dir(dir).is_err() {
            break;
        }
    }
}

/// Deleted songs kept from coming back.
async fn blocked_list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let list = s.with_library(|l| l.blocked()).await?;
    let list: Vec<Value> = list
        .iter()
        .map(|b| {
            json!({
                "id": b.id,
                "name": b.name,
                "title": b.title,
                "artist": b.artist,
                "blocked_at": b.blocked_at,
            })
        })
        .collect();
    Ok(Json(json!({ "blocked": list })))
}

/// Lets a deleted song come back. That doesn't bring its file back.
async fn unblock(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    if !s.with_library(move |l| l.unblock(id)).await? {
        return Err(ApiError::not_found("blocked song"));
    }
    // A copy that came back while it was blocked shows up now. The scan also
    // brings the library file in line.
    tokio::spawn(async move {
        if let Err(e) = crate::api::run_scan(&s).await {
            tracing::warn!("scan after allowing a song again failed: {}", e.message);
        }
    });
    Ok(Json(json!({ "unblocked": true })))
}

/// The message for a song that's kept from coming back.
pub(crate) fn refusal(b: &BlockedSong) -> String {
    format!(
        "you deleted “{}” and chose to keep it from coming back. Allow it again in Your Library › Hidden",
        b.title.as_deref().unwrap_or(&b.name)
    )
}

/// The blocked song that a page or a song's details belong to (see owned.rs).
pub(crate) fn find_blocked<'a>(
    blocked: &'a [BlockedSong],
    source: Option<&str>,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Option<&'a BlockedSong> {
    let rows: Vec<TrackRow> = blocked
        .iter()
        .map(|b| TrackRow {
            id: b.id,
            album_id: None,
            artist_id: None,
            artists: Vec::new(),
            track: Track {
                title: b.title.clone(),
                artist: b.artist.clone(),
                duration_ms: b.duration_ms,
                source: b.source.clone(),
                ..Track::default()
            },
        })
        .collect();
    let id = crate::owned::find(&rows, source, title, artist, duration_ms)?.id;
    blocked.iter().find(|b| b.id == id)
}

/// The blocked song that the file at `path` holds.
pub(crate) fn blocked_file<'a>(
    blocked: &'a [BlockedSong],
    path: &FsPath,
) -> Option<&'a BlockedSong> {
    if blocked.is_empty() {
        return None;
    }
    let t = fluidmusic_core::tags::read_track(path).ok()?;
    blocked.iter().find(|b| b.is(path, &t)).or_else(|| {
        find_blocked(
            blocked,
            t.source.as_deref(),
            t.title.as_deref().unwrap_or_default(),
            t.artist.as_deref().unwrap_or_default(),
            t.duration_ms,
        )
    })
}
