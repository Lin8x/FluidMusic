//! Deleting songs for good, and keeping deleted songs from coming back.
//!
//! Hiding (`/api/hidden`) leaves the file where it is; this removes the file
//! itself, and there's no undo, so the apps always ask first. Only files the
//! library lists (its songs and its hidden files) can be deleted, never a
//! path an app makes up. With `block`, the song is also remembered, so a
//! download, an upload or a synced folder doesn't bring it back until it's
//! allowed again.

use std::path::{Path as FsPath, PathBuf};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{delete, get};
use axum::{Json, Router};
use fluidmusic_core::db::{BlockedSong, TrackRow};
use fluidmusic_core::tags::Track;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::api::Admin;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tracks/{id}", delete(delete_track))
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
    delete_file(&s, Some(id), row.track, q.block).await
}

#[derive(Deserialize)]
struct HiddenQuery {
    path: String,
    #[serde(default)]
    block: bool,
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
    delete_file(&s, None, track, q.block).await
}

/// Deletes the file of `track`. The caller holds the scan lock.
async fn delete_file(
    s: &AppState,
    id: Option<i64>,
    track: Track,
    block: bool,
) -> ApiResult<Json<Value>> {
    let path = track.path.clone();
    let root = crate::library::roots(s)
        .into_iter()
        .find(|r| path.starts_with(r))
        .ok_or_else(|| {
            conflict("that song isn't in one of your music folders, so it wasn't deleted")
        })?;
    let now = crate::sync::now();
    let blocked = tokio::task::spawn_blocking({
        let path = path.clone();
        move || -> ApiResult<Option<BlockedSong>> {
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
            match std::fs::remove_file(&path) {
                Ok(()) => {}
                // Already gone: only the library still lists it.
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    tracing::warn!("couldn't delete {}: {e}", path.display());
                    return Err(match e.kind() {
                        std::io::ErrorKind::PermissionDenied
                        | std::io::ErrorKind::ReadOnlyFilesystem => ApiError::new(
                            StatusCode::FORBIDDEN,
                            "FluidMusic isn't allowed to delete files in that folder",
                        ),
                        _ => conflict(format!("the file couldn't be deleted: {e}")),
                    });
                }
            }
            remove_empty_folders(&path, &root);
            Ok(blocked)
        }
    })
    .await??;

    let _ = std::fs::remove_file(crate::lyrics::kept_path(s, &path));
    let _ = std::fs::remove_file(crate::lyrics::found_path(s, &path));
    if let Some(id) = id {
        s.inner.lyrics_cache.forget(id);
    }
    let is_blocked = blocked.is_some();
    s.with_library({
        let path = path.clone();
        move |l| {
            if let Some(b) = &blocked {
                l.block(b)?;
            }
            l.forget_file(&path)
        }
    })
    .await?;
    let change: crate::libfile::Change =
        Box::new(move |f| fluidmusic_core::portable::delete_song(f, &path, id, now));
    if let Err(e) = crate::libfile::sync_with(s, Some(change)).await {
        tracing::warn!(
            "can't record the deleted song in the library file: {}",
            e.message
        );
    }
    Ok(Json(json!({ "deleted": true, "blocked": is_blocked })))
}

fn conflict(msg: impl Into<String>) -> ApiError {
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
