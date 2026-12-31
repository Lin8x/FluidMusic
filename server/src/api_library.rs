//! Admin routes for music folders, tag editing, MusicBrainz and covers.

use std::path::PathBuf;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::api::{Admin, Auth};
use crate::error::{ApiError, ApiResult};
use crate::library::{self, TagEdit};
use crate::media::lookup;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/libraries", get(list).post(add).delete(remove))
        .route("/fs", get(browse))
        .route("/tracks/{id}/tags", put(edit_tags))
        .route("/tracks/{id}/musicbrainz", get(musicbrainz))
        .route("/tracks/{id}/lookup", get(crate::metadata::lookup_route))
        .route(
            "/tracks/{id}/refresh",
            axum::routing::post(crate::source::refresh_route),
        )
        .route("/tracks/{id}/picture", put(crate::source::cover_route))
        .route("/hidden", get(hidden_list).post(hide).delete(unhide))
        .route("/tracks/{id}/visual", put(set_visual))
        .route("/visuals", get(visuals))
        .route("/albums/{id}/cover", put(set_cover))
        .route("/library-file", get(library_file).put(set_library_file))
        .route(
            "/songs",
            axum::routing::post(add_song)
                .layer(axum::extract::DefaultBodyLimit::max(MAX_SONG_BYTES)),
        )
        .route(
            "/import",
            axum::routing::post(import)
                .layer(axum::extract::DefaultBodyLimit::max(64 * 1024 * 1024)),
        )
        .route(
            "/import/file",
            axum::routing::post(import_file)
                .layer(axum::extract::DefaultBodyLimit::max(64 * 1024 * 1024)),
        )
}

async fn list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let config = s.inner.config.libraries.clone();
    let roots = library::roots(&s);
    let counts = s
        .with_library({
            let roots = roots.clone();
            move |l| {
                let all = l.track_paths()?;
                Ok(roots
                    .iter()
                    .map(|r| {
                        all.iter()
                            .filter(|p| std::path::Path::new(p).starts_with(r))
                            .count()
                    })
                    .collect::<Vec<_>>())
            }
        })
        .await?;
    let list: Vec<Value> = roots
        .iter()
        .zip(counts)
        .map(|(r, n)| {
            json!({
                "path": r,
                "from_config": config.contains(r),
                "songs": n,
                "exists": r.is_dir(),
                // False when the OS won't let FluidMusic list it (macOS
                // privacy settings, Android media permission, sandboxes).
                "readable": std::fs::read_dir(r).is_ok(),
                "writable": r.is_dir() && !std::fs::metadata(r).map(|m| m.permissions().readonly()).unwrap_or(true),
            })
        })
        .collect();
    // A scan holds the lock; apps use this to say "Scanning…" instead of
    // "no music found" for a folder that hasn't been read yet.
    let scanning = s.inner.scan_lock.try_lock().is_err();
    Ok(Json(json!({
        "libraries": list,
        "watching": s.inner.config.watch,
        "scanning": scanning,
    })))
}

#[derive(Deserialize)]
struct PathBody {
    path: String,
}

fn folder(p: &str) -> ApiResult<PathBuf> {
    let p = PathBuf::from(p.trim());
    if !p.is_absolute() {
        return Err(ApiError::bad_request("use a full path, like /music"));
    }
    let p = std::fs::canonicalize(&p)
        .map_err(|_| ApiError::bad_request("that folder doesn't exist on the server"))?;
    if !p.is_dir() {
        return Err(ApiError::bad_request("that isn't a folder"));
    }
    Ok(p)
}

/// Turns a failure to open a folder into a message people can act on,
/// instead of "internal error". Phones and sandboxed apps can't read many
/// system folders (on Android, not even "/").
fn unreadable(p: &std::path::Path, e: std::io::Error) -> ApiError {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => ApiError::new(
            StatusCode::FORBIDDEN,
            format!(
                "FluidMusic isn't allowed to open {}. Pick a folder it can read, like your Music folder.",
                p.display()
            ),
        ),
        std::io::ErrorKind::NotFound => {
            ApiError::bad_request("that folder doesn't exist on the server")
        }
        _ => ApiError::internal(e),
    }
}

/// Where the folder browser opens when no path is given: a folder that is
/// both likely to hold music and readable (never "/" first, which phones
/// and sandboxes can't list).
fn browse_start(s: &AppState) -> String {
    let mut tries: Vec<PathBuf> = vec![PathBuf::from("/music")];
    for r in library::roots(s) {
        if let Some(parent) = r.parent() {
            tries.push(parent.to_path_buf());
        }
        tries.push(r);
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        tries.push(PathBuf::from(home));
    }
    tries.push(PathBuf::from("/"));
    tries
        .into_iter()
        .find(|p| p.is_absolute() && std::fs::read_dir(p).is_ok())
        .unwrap_or_else(|| PathBuf::from("/"))
        .to_string_lossy()
        .into_owned()
}

async fn add(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<PathBody>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let p = folder(&b.path)?;
    if let Err(e) = std::fs::read_dir(&p) {
        return Err(unreadable(&p, e));
    }
    if library::roots(&s)
        .iter()
        .any(|r| p.starts_with(r) || r.starts_with(&p))
    {
        return Err(ApiError::bad_request(
            "that folder is already in the library, or inside one that is",
        ));
    }
    s.inner
        .folders
        .add(p.clone())
        .map_err(|e| ApiError::internal(format!("saving the folder list: {e}")))?;
    library::rewatch(&s);
    let st = s.clone();
    tokio::spawn(async move {
        let _ = crate::api::run_scan(&st).await;
    });
    Ok((
        StatusCode::CREATED,
        Json(json!({ "path": p, "scanning": true })),
    ))
}

async fn remove(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<PathBody>,
) -> ApiResult<Json<Value>> {
    let p = PathBuf::from(q.path.trim());
    if s.inner.config.libraries.contains(&p) {
        return Err(ApiError::bad_request(
            "this folder is set in the server's config file; remove it there",
        ));
    }
    if !s.inner.folders.remove(&p)? {
        return Err(ApiError::not_found("folder"));
    }
    let root = p.clone();
    let removed = s.with_library(move |l| l.forget_root(&root)).await?;
    library::rewatch(&s);
    Ok(Json(
        json!({ "removed_songs": removed, "files_touched": false }),
    ))
}

#[derive(Deserialize)]
struct BrowseQuery {
    path: Option<String>,
}

async fn browse(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<BrowseQuery>,
) -> ApiResult<Json<Value>> {
    let start = q
        .path
        .filter(|p| !p.trim().is_empty())
        .unwrap_or_else(|| browse_start(&s));
    let p = folder(&start)?;
    let dirs = tokio::task::spawn_blocking({
        let p = p.clone();
        move || library::browse(&p)
    })
    .await?
    .map_err(|e| unreadable(&p, e))?;
    Ok(Json(
        json!({ "path": p, "parent": p.parent(), "folders": dirs }),
    ))
}

async fn edit_tags(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(raw): Json<Value>,
) -> ApiResult<Json<Value>> {
    let (updated, saved_in) = save_edit(&s, id, raw).await?;
    Ok(Json(json!({ "track": updated, "saved_in": saved_in })))
}

/// Saves a tag edit (fields as in [`TagEdit`]) to song `id`. Returns the
/// song as it is now, and where the edit went: "file", or "library" when the
/// file can't be written.
pub(crate) async fn save_edit(
    s: &AppState,
    id: i64,
    raw: Value,
) -> ApiResult<(Option<fluidmusic_core::db::TrackRow>, &'static str)> {
    let edit: TagEdit = serde_json::from_value(raw.clone())
        .map_err(|e| ApiError::bad_request(format!("bad tag edit: {e}")))?;
    if !edit.valid() {
        return Err(ApiError::bad_request(
            "a field is too long, or the source isn't a web address",
        ));
    }
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let mut track = row.track.clone();
    edit.apply(&mut track);
    let path = track.path.clone();
    // Write the tags into the file when it can be written. When it can't (a
    // phone's shared music folders, a read-only mount), FluidMusic keeps the
    // edit itself and shows the song with it, so editing always works.
    let wrote =
        tokio::task::spawn_blocking(move || fluidmusic_core::tags::write_track(&track)).await?;
    let saved_in = match wrote {
        Ok(()) => {
            let p = path.clone();
            s.with_library(move |l| l.clear_override(&p)).await?;
            "file"
        }
        Err(e) => {
            tracing::info!("keeping the tag edit in the library, the file can't be written: {e}");
            let p = path.clone();
            let edits = fluidmusic_core::portable::edit_map(&raw);
            s.with_library(move |l| l.set_override(&p, &edits)).await?;
            "library"
        }
    };
    s.with_library(move |l| l.refresh_file(&path)).await?;
    // Kept in the library file, so the edit comes back with the song.
    if let Err(e) = crate::libfile::record_edit(s, id, raw).await {
        tracing::warn!("can't record the edit in the library file: {}", e.message);
    }
    let updated = s.with_library(move |l| l.track(id)).await?;
    Ok((updated, saved_in))
}

/// Saves tag edits to many songs, as [`save_edit`] does for one, reading the
/// library again only once.
pub(crate) async fn save_edits(s: &AppState, edits: Vec<(i64, Value)>) -> ApiResult<()> {
    if edits.is_empty() {
        return Ok(());
    }
    let mut songs = Vec::with_capacity(edits.len());
    for (_, raw) in &edits {
        let edit: TagEdit = serde_json::from_value(raw.clone())
            .map_err(|e| ApiError::bad_request(format!("bad tag edit: {e}")))?;
        if !edit.valid() {
            return Err(ApiError::bad_request("a field is too long"));
        }
        songs.push(edit);
    }
    let ids: Vec<i64> = edits.iter().map(|(id, _)| *id).collect();
    let rows = s
        .with_library(move |l| {
            ids.into_iter()
                .map(|id| l.track(id))
                .collect::<fluidmusic_core::Result<Vec<_>>>()
        })
        .await?;
    let work: Vec<_> = rows
        .into_iter()
        .zip(songs)
        .zip(&edits)
        .filter_map(|((row, edit), (_, raw))| {
            let mut track = row?.track;
            edit.apply(&mut track);
            Some((track, fluidmusic_core::portable::edit_map(raw)))
        })
        .collect();
    let written = tokio::task::spawn_blocking(move || {
        work.into_iter()
            .map(|(track, kept)| {
                let wrote = fluidmusic_core::tags::write_track(&track);
                if let Err(e) = &wrote {
                    tracing::info!(
                        "keeping the tag edit in the library, the file can't be written: {e}"
                    );
                }
                (track.path, wrote.is_err().then_some(kept))
            })
            .collect::<Vec<_>>()
    })
    .await?;
    let failed = s
        .with_library(move |l| {
            for (path, kept) in &written {
                match kept {
                    Some(edits) => l.set_override(path, edits)?,
                    None => l.clear_override(path)?,
                }
            }
            let paths: Vec<PathBuf> = written.into_iter().map(|(p, _)| p).collect();
            l.refresh_files(&paths)
        })
        .await?;
    if !failed.is_empty() {
        tracing::warn!("{} edited songs couldn't be read again", failed.len());
    }
    if let Err(e) = crate::libfile::record_edits(s, edits).await {
        tracing::warn!("can't record the edits in the library file: {}", e.message);
    }
    Ok(())
}

fn hidden_json(h: &fluidmusic_core::db::HiddenFile, roots: &[PathBuf]) -> Value {
    let name = h
        .path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let folder = roots.iter().find(|r| h.path.starts_with(r));
    json!({
        "path": h.path,
        "name": name,
        "folder": folder,
        "title": h.title,
        "artist": h.artist,
        "hidden_at": h.hidden_at,
        "exists": h.path.is_file(),
    })
}

/// Files kept out of the library.
async fn hidden_list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let roots = library::roots(&s);
    let list = s.with_library(|l| l.hidden()).await?;
    Ok(Json(json!({
        "hidden": list.iter().map(|h| hidden_json(h, &roots)).collect::<Vec<_>>(),
    })))
}

#[derive(Deserialize)]
struct HideBody {
    track_id: i64,
}

/// Keeps a song's file out of the library (it isn't deleted).
async fn hide(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<HideBody>,
) -> ApiResult<Json<Value>> {
    let id = b.track_id;
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let h = fluidmusic_core::db::HiddenFile {
        path: row.track.path.clone(),
        title: row.track.title.clone(),
        artist: row.track.artist.clone(),
        hidden_at: crate::sync::now(),
    };
    let roots = library::roots(&s);
    let out = hidden_json(&h, &roots);
    s.with_library(move |l| l.hide(&h)).await?;
    if let Err(e) = crate::libfile::sync(&s).await {
        tracing::warn!(
            "can't record the hidden file in the library file: {}",
            e.message
        );
    }
    Ok(Json(json!({ "hidden": out })))
}

/// Lets a hidden file back into the library.
async fn unhide(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<PathBody>,
) -> ApiResult<Json<Value>> {
    let p = PathBuf::from(q.path.trim());
    let found = s.with_library(move |l| l.unhide(&p)).await?;
    if !found {
        return Err(ApiError::not_found("hidden file"));
    }
    if let Err(e) = crate::libfile::sync(&s).await {
        tracing::warn!("can't update the library file: {}", e.message);
    }
    Ok(Json(json!({ "unhidden": true })))
}

/// The background visual chosen for each song, by id (from the library file).
async fn visuals(_: Auth, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(
        json!({ "visuals": crate::libfile::visuals(&s).await? }),
    ))
}

#[derive(Deserialize)]
struct VisualBody {
    /// One of `fluidmusic_core::portable::VISUALS`, or null for the app's setting.
    visual: Option<String>,
}

/// Chooses a song's background visual; kept in the library file with the song.
async fn set_visual(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<VisualBody>,
) -> ApiResult<Json<Value>> {
    let visual = match b.visual.as_deref() {
        None => None,
        Some(v) => Some(
            fluidmusic_core::portable::visual_name(v)
                .ok_or_else(|| ApiError::bad_request("unknown visual"))?
                .to_owned(),
        ),
    };
    s.with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    if !crate::libfile::record_visual(&s, id, visual.clone()).await? {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "the library file doesn't know this song yet; try again after the scan",
        ));
    }
    Ok(Json(json!({ "id": id, "visual": visual })))
}

async fn musicbrainz(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let t = &row.track;
    let title = t
        .title
        .clone()
        .or_else(|| t.path.file_stem().map(|f| f.to_string_lossy().to_string()))
        .unwrap_or_default();
    let artist = t.artist.as_deref().or(t.album_artist.as_deref());
    let query = library::mb_query(&title, artist, t.album.as_deref());
    let lookups = vec![lookup(
        "musicbrainz.org",
        format!(
            "tags: {}{}",
            artist.map(|a| format!("{a} – ")).unwrap_or_default(),
            title
        ),
    )];
    let url = reqwest::Url::parse_with_params(
        library::MUSICBRAINZ,
        &[("query", query.as_str()), ("fmt", "json"), ("limit", "8")],
    )
    .map_err(ApiError::internal)?;
    let body = s
        .inner
        .open_http
        .get(url)
        .header(reqwest::header::USER_AGENT, library::UA)
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "MusicBrainz didn't answer"))?
        .bytes()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "MusicBrainz didn't answer"))?;
    Ok(Json(
        json!({ "candidates": library::candidates(&body), "lookups": lookups }),
    ))
}

#[derive(Deserialize)]
struct CoverBody {
    /// A MusicBrainz release id: the front cover comes from the Cover Art Archive.
    release: String,
}

/// Saves a cover from the Cover Art Archive as cover.jpg next to the album's songs.
async fn set_cover(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<CoverBody>,
) -> ApiResult<Json<Value>> {
    if !library::valid_mbid(&b.release) {
        return Err(ApiError::bad_request("bad release id"));
    }
    let detail = s
        .with_library(move |l| l.album(id))
        .await?
        .ok_or_else(|| ApiError::not_found("album"))?;
    let ids: Vec<i64> = detail.tracks.iter().map(|t| t.id).collect();
    let first = detail
        .tracks
        .first()
        .ok_or_else(|| ApiError::not_found("album"))?;
    let dir = first
        .track
        .path
        .parent()
        .ok_or_else(|| ApiError::not_found("album folder"))?
        .to_path_buf();
    let lookups = vec![lookup("coverartarchive.org", "an album cover")];
    let r = s
        .inner
        .open_http
        .get(format!("{}/{}/front-500", library::COVER_ART, b.release))
        .header(reqwest::header::USER_AGENT, library::UA)
        .send()
        .await
        .map_err(|_| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "the Cover Art Archive didn't answer",
            )
        })?;
    if !r.status().is_success() {
        return Err(ApiError::not_found("cover for that release"));
    }
    let bytes = r
        .bytes()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "download failed"))?;
    if bytes.len() > 10 * 1024 * 1024
        || !(bytes.starts_with(&[0xFF, 0xD8]) || bytes.starts_with(b"\x89PNG"))
    {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "that isn't an image",
        ));
    }
    let name = if bytes.starts_with(&[0xFF, 0xD8]) {
        "cover.jpg"
    } else {
        "cover.png"
    };
    tokio::fs::write(dir.join(name), &bytes)
        .await
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(30) {
                ApiError::new(
                    StatusCode::CONFLICT,
                    "the music folder is read only on the server",
                )
            } else {
                ApiError::from(e)
            }
        })?;
    if let Err(e) = crate::libfile::record_cover(&s, ids, b.release.clone()).await {
        tracing::warn!("can't record the cover in the library file: {}", e.message);
    }
    Ok(Json(json!({ "saved": name, "lookups": lookups })))
}

#[derive(Deserialize)]
struct ImportBody {
    /// The file's name (for a playlist name when the file has none).
    name: String,
    /// The file's text.
    text: String,
}

/// The songs of an import, each with the library's copy when there is one.
pub(crate) fn matched_rows(
    items: &[fluidmusic_core::import::Item],
    lib: &[fluidmusic_core::db::TrackRow],
) -> Vec<Value> {
    let matches = fluidmusic_core::import::match_items(items, lib);
    items
        .iter()
        .zip(matches)
        .map(|(i, m)| {
            json!({
                "title": i.title,
                "artist": i.artist,
                "album": i.album,
                "url": i.url,
                "ms": i.ms,
                "added": i.added,
                "track_id": m.track_id,
                "how": m.how,
            })
        })
        .collect()
}

/// Reads an export from another service and matches it to this library.
/// Anyone signed in can use it; nothing is stored here: the app saves the
/// playlists and likes in the profile.
async fn import(
    _: crate::api::Auth,
    State(s): State<AppState>,
    Json(b): Json<ImportBody>,
) -> ApiResult<Json<Value>> {
    let imported =
        fluidmusic_core::import::parse(&b.name, &b.text).map_err(ApiError::bad_request)?;
    answer_import(&s, imported).await
}

#[derive(Deserialize)]
struct ImportFile {
    name: String,
}

/// The same for the file itself, which may be a zip with many playlists.
async fn import_file(
    _: crate::api::Auth,
    State(s): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<ImportFile>,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let imported = tokio::task::spawn_blocking(move || {
        if body.starts_with(b"PK") {
            fluidmusic_core::import::parse_all(&zip_texts(&body)?)
        } else {
            fluidmusic_core::import::parse(&q.name, &String::from_utf8_lossy(&body))
        }
    })
    .await
    .map_err(|_| ApiError::bad_request("that file can't be read"))?
    .map_err(ApiError::bad_request)?;
    answer_import(&s, imported).await
}

/// The most text read from one zip, unpacked.
const MAX_UNZIPPED: u64 = 128 * 1024 * 1024;
/// The most files looked at in one zip.
const MAX_ZIP_FILES: usize = 5_000;

/// The playlist files in a zip: name and text. Nothing is written to disk.
fn zip_texts(zip: &[u8]) -> Result<Vec<(String, String)>, String> {
    use std::io::Read as _;
    let mut a = zip::ZipArchive::new(std::io::Cursor::new(zip))
        .map_err(|_| "that zip file can't be opened".to_owned())?;
    let mut left = MAX_UNZIPPED;
    let mut out = Vec::new();
    for i in 0..a.len().min(MAX_ZIP_FILES) {
        // One that's locked or damaged is skipped.
        let Ok(f) = a.by_index(i) else { continue };
        let Ok(name) = f.name().map(|n| n.into_owned()) else {
            continue;
        };
        let low = name.to_lowercase();
        if f.is_dir()
            || low.starts_with("__macosx/")
            || ![".csv", ".json", ".xml", ".m3u", ".m3u8", ".xspf"]
                .iter()
                .any(|e| low.ends_with(e))
        {
            continue;
        }
        let mut bytes = Vec::new();
        if f.take(left + 1).read_to_end(&mut bytes).is_err() {
            continue;
        }
        left = left
            .checked_sub(bytes.len() as u64)
            .ok_or("that zip file is too big")?;
        out.push((name, String::from_utf8_lossy(&bytes).into_owned()));
    }
    Ok(out)
}

async fn answer_import(
    s: &AppState,
    imported: fluidmusic_core::import::Imported,
) -> ApiResult<Json<Value>> {
    let out = s
        .with_library(move |l| {
            let lib = l.tracks(u32::MAX, 0)?;
            let playlists: Vec<Value> = imported
                .playlists
                .iter()
                .map(|p| json!({ "name": p.name, "items": matched_rows(&p.items, &lib) }))
                .collect();
            Ok(json!({ "format": imported.format, "playlists": playlists, "likes": matched_rows(&imported.likes, &lib) }))
        })
        .await?;
    Ok(Json(out))
}

// ---------- the library file and adding songs ----------

/// The largest song that can be added (a long hi-res FLAC fits).
const MAX_SONG_BYTES: usize = 2 * 1024 * 1024 * 1024;

/// Where the library file is kept, how many songs it remembers, and where
/// added songs go.
async fn library_file(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    Ok(Json(crate::libfile::status(&s)))
}

/// Tells a field that is left out (keep) from `null` (back to the default).
fn some_value<'de, D>(d: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<String>::deserialize(d).map(Some)
}

#[derive(Deserialize)]
struct LibraryFileBody {
    /// A folder for the library file; `null` for the default place.
    #[serde(default, deserialize_with = "some_value")]
    location: Option<Option<String>>,
    /// The music folder songs are added to; `null` for the first one.
    #[serde(default, deserialize_with = "some_value")]
    add_to: Option<Option<String>>,
}

async fn set_library_file(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<LibraryFileBody>,
) -> ApiResult<Json<Value>> {
    crate::libfile::configure(&s, b.location, b.add_to).await?;
    Ok(Json(crate::libfile::status(&s)))
}

#[derive(Deserialize)]
struct SongQuery {
    /// The file's name, for its type and a title when it has none.
    name: String,
    /// For a song downloaded by the app itself (Android runs yt-dlp on the
    /// phone): the page it came from…
    #[serde(default)]
    from: Option<String>,
    /// …and what the site said about it, as JSON (see
    /// [`crate::source::SourceInfo`]), to tag it and keep its source.
    #[serde(default)]
    info: Option<String>,
}

/// Adds a song: the request body is the audio file. It's filed in a music
/// folder as `Artist/Album/01 Title.ext` and remembered in the library file.
async fn add_song(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<SongQuery>,
    body: axum::body::Body,
) -> ApiResult<(StatusCode, Json<Value>)> {
    use futures_core::Stream as _;
    use tokio::io::AsyncWriteExt as _;

    let name = q.name.trim().to_owned();
    let video = fluidmusic_core::scan::is_video_file(std::path::Path::new(&name));
    if !video && !fluidmusic_core::scan::is_audio_file(std::path::Path::new(&name)) {
        return Err(ApiError::bad_request(
            "add FLAC, ALAC or AAC (.m4a), MP3, Ogg, Opus or WAV files, or MP4 videos",
        ));
    }
    let folder = crate::libfile::add_folder(&s).ok_or_else(|| {
        ApiError::new(
            StatusCode::CONFLICT,
            "add a music folder FluidMusic can save to first",
        )
    })?;
    let ext = std::path::Path::new(&name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let incoming_dir = folder.join(fluidmusic_core::portable::DIR).join("incoming");
    tokio::fs::create_dir_all(&incoming_dir).await?;
    // Its own folder, under the name it was sent with: a file with no tags
    // is read by its name ("Artist - Title.m4a").
    let stem = std::path::Path::new(&name)
        .file_stem()
        .map(|x| x.to_string_lossy().into_owned())
        .unwrap_or_default();
    let own_dir = incoming_dir.join(crate::sync::random_hex());
    tokio::fs::create_dir_all(&own_dir).await?;
    let incoming = own_dir.join(format!(
        "{}.{ext}",
        crate::libfile::safe_name(&stem, "Song")
    ));

    // Stream the upload to disk.
    let written: ApiResult<()> = async {
        let mut f = tokio::fs::File::create(&incoming).await?;
        let mut stream = body.into_data_stream();
        let mut total = 0usize;
        while let Some(chunk) =
            std::future::poll_fn(|cx| std::pin::Pin::new(&mut stream).poll_next(cx)).await
        {
            let chunk = chunk.map_err(|_| ApiError::bad_request("the upload was cut off"))?;
            total += chunk.len();
            if total > MAX_SONG_BYTES {
                return Err(ApiError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "that file is too big",
                ));
            }
            f.write_all(&chunk).await?;
        }
        f.flush().await?;
        if total == 0 {
            return Err(ApiError::bad_request("the file is empty"));
        }
        Ok(())
    }
    .await;
    if let Err(e) = written {
        let _ = tokio::fs::remove_dir_all(&own_dir).await;
        return Err(e);
    }
    let meta = q
        .from
        .as_deref()
        .filter(|f| fluidmusic_core::tags::source_ok(f))
        .map(|from| {
            let info: crate::source::SourceInfo = q
                .info
                .as_deref()
                .and_then(|i| serde_json::from_str(i).ok())
                .unwrap_or_default();
            info.meta(from)
        });
    let r = file_upload(&s, &folder, &incoming, &name, video, meta).await;
    let _ = tokio::fs::remove_dir_all(&own_dir).await;
    r
}

/// Files an uploaded song or music video saved at `incoming`.
async fn file_upload(
    s: &AppState,
    folder: &std::path::Path,
    incoming: &std::path::Path,
    name: &str,
    video: bool,
    meta: Option<crate::discover::SongMeta>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    if video {
        // Music videos go in their own folder, named as they were sent.
        let stem = std::path::Path::new(name)
            .file_stem()
            .map(|x| x.to_string_lossy().into_owned())
            .unwrap_or_default();
        let path = crate::downloader::file_video(s, folder, incoming, &stem)
            .await
            .map_err(ApiError::bad_request)?;
        return Ok((
            StatusCode::CREATED,
            Json(
                json!({ "track": null, "folder": folder, "path": path, "duplicate": false, "video": true }),
            ),
        ));
    }
    file_added(s, folder, incoming, name, meta).await
}

/// Files a song saved at `incoming` into `folder`, filling in tags it lacks
/// from `meta`, and adds it to the library.
pub(crate) async fn file_added(
    s: &AppState,
    folder: &std::path::Path,
    incoming: &std::path::Path,
    name: &str,
    meta: Option<crate::discover::SongMeta>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let (folder, incoming, name) = (
        folder.to_path_buf(),
        incoming.to_path_buf(),
        name.to_owned(),
    );
    // The cover, fetched before the song is filed.
    let cover = match &meta {
        Some(m) if !m.covers.is_empty() => {
            let mut lookups = Vec::new();
            let c = crate::source::fetch_cover(s, &m.covers, &mut lookups).await;
            for l in &lookups {
                tracing::info!(to = %l.to, what = %l.what, "outside lookup");
            }
            c.map(|(_, data)| data)
        }
        _ => None,
    };
    let _scan = s.inner.scan_lock.lock().await;
    // A song from the internet that the library already has isn't filed
    // twice, even when the file itself differs (another upload of it).
    let library = if meta.is_some() {
        s.with_library(|l| l.tracks(u32::MAX, 0)).await?
    } else {
        Vec::new()
    };
    let blocked = s.with_library(|l| l.blocked()).await?;
    // A song from a playlist that was made an album goes on that album.
    let page = meta.as_ref().and_then(|m| m.page.clone());
    let place = match &page {
        Some(p) => {
            let links = crate::playlist_albums::Links::read(s).await?;
            crate::playlist_albums::place(&links, &library, p)
        }
        None => None,
    };
    let on_list = place.is_some();
    let added = tokio::task::spawn_blocking({
        let (folder, incoming, name) = (folder.clone(), incoming.clone(), name.clone());
        move || {
            if let Some(m) = &meta {
                fill_tags(&incoming, m);
                if let Some(have) = already_have(&library, &incoming, m) {
                    let _ = std::fs::remove_file(&incoming);
                    return Ok(crate::libfile::Added {
                        path: have,
                        duplicate: true,
                    });
                }
            }
            if let Some(p) = &place {
                put_on_album(&incoming, p);
            }
            if let Some(b) = crate::delete::blocked_file(&blocked, &incoming) {
                return Err(crate::delete::refusal(b));
            }
            if let Some(data) = cover {
                let has = fluidmusic_core::tags::read_cover(&incoming)
                    .ok()
                    .flatten()
                    .is_some();
                if !has && let Err(e) = fluidmusic_core::tags::write_cover(&incoming, &data) {
                    tracing::warn!(error = %e, "couldn't put the cover in a downloaded song");
                }
            }
            crate::libfile::file_song(&folder, &incoming, &name)
        }
    })
    .await?;
    let added = match added {
        Ok(a) => a,
        Err(msg) => {
            let _ = tokio::fs::remove_file(&incoming).await;
            return Err(ApiError::bad_request(msg));
        }
    };
    let path = added.path.clone();
    s.with_library(move |l| l.refresh_file(&path)).await?;
    crate::libfile::sync(s).await?;
    let path = added.path.clone();
    let mut track = s.with_library(move |l| l.track_by_path(&path)).await?;
    if added.duplicate
        && on_list
        && let (Some(p), Some(t)) = (&page, &track)
    {
        crate::playlist_albums::stand_in(s, p, t).await?;
        let id = t.id;
        track = s.with_library(move |l| l.track(id)).await?;
    }
    let shown = added
        .path
        .strip_prefix(&folder)
        .unwrap_or(&added.path)
        .to_path_buf();
    Ok((
        if added.duplicate {
            StatusCode::OK
        } else {
            StatusCode::CREATED
        },
        Json(json!({
            "track": track,
            "folder": folder,
            "path": shown,
            "duplicate": added.duplicate,
        })),
    ))
}

/// Tags the song at `path` as part of an album made from a playlist.
fn put_on_album(path: &std::path::Path, p: &crate::playlist_albums::Place) {
    let Ok(mut t) = fluidmusic_core::tags::read_track(path) else {
        return;
    };
    t.album = Some(p.title.clone());
    t.album_artist = Some(p.artist.clone());
    t.track_no = Some(p.no);
    t.disc_no = None;
    t.path = path.to_path_buf();
    if let Err(e) = fluidmusic_core::tags::write_track(&t) {
        tracing::warn!(error = %e, "couldn't put a downloaded song on its album");
    }
}

/// Where the library keeps its copy of the downloaded song at `incoming`, if
/// it has one (see owned.rs).
fn already_have(
    library: &[fluidmusic_core::db::TrackRow],
    incoming: &std::path::Path,
    m: &crate::discover::SongMeta,
) -> Option<std::path::PathBuf> {
    let t = fluidmusic_core::tags::read_track(incoming).ok()?;
    let title = t.title.clone().unwrap_or_else(|| m.title.clone());
    let artist = t.artist.clone().unwrap_or_else(|| m.artist.clone());
    crate::owned::find(library, m.page.as_deref(), &title, &artist, t.duration_ms)
        .map(|r| r.track.path.clone())
}

/// Writes the details a downloaded song is missing (title, artist, album,
/// year, track number, genre) and where it came from. A title or artist read
/// only from the file's name counts as missing.
fn fill_tags(path: &std::path::Path, m: &crate::discover::SongMeta) {
    let Ok(mut t) = fluidmusic_core::tags::read_track(path) else {
        return;
    };
    let before = t.clone();
    let (name_title, name_artist) = fluidmusic_core::tags::name_parts(path);
    let blank = |v: &Option<String>| v.as_deref().is_none_or(|x| x.trim().is_empty());
    let from_name_title = t.title.is_some() && t.title == name_title;
    let from_name_artist = t.artist.is_some() && t.artist == name_artist;
    if (blank(&t.title) || from_name_title) && !m.title.trim().is_empty() {
        t.title = Some(m.title.clone());
    }
    if (blank(&t.artist) || from_name_artist) && !m.artist.trim().is_empty() {
        t.artist = Some(m.artist.clone());
    }
    if blank(&t.album) {
        // A single: its own title as the album, like the stores do.
        t.album = m
            .album
            .clone()
            .or_else(|| Some(t.title.clone().unwrap_or_else(|| m.title.clone())));
    }
    if blank(&t.genre) {
        t.genre = m.genre.clone();
    }
    if t.year.is_none() {
        t.year = m.year;
    }
    if t.track_no.is_none() {
        t.track_no = m.track_no;
    }
    if t.source.is_none() {
        t.source = m
            .page
            .clone()
            .filter(|p| fluidmusic_core::tags::source_ok(p));
    }
    if t != before {
        t.path = path.to_path_buf();
        if let Err(e) = fluidmusic_core::tags::write_track(&t) {
            tracing::warn!(error = %e, "couldn't tag a downloaded song");
        }
    }
}

/// The file type of a downloaded song, from its content type or its URL.
fn song_ext(content_type: Option<&str>, url: &str) -> &'static str {
    let ct = content_type.unwrap_or("").to_ascii_lowercase();
    let by_type = [
        ("audio/mpeg", "mp3"),
        ("audio/mp3", "mp3"),
        ("audio/ogg", "ogg"),
        ("application/ogg", "ogg"),
        ("audio/opus", "opus"),
        ("audio/flac", "flac"),
        ("audio/x-flac", "flac"),
        ("audio/wav", "wav"),
        ("audio/x-wav", "wav"),
        ("audio/wave", "wav"),
        ("audio/mp4", "m4a"),
        ("audio/aac", "m4a"),
    ];
    if let Some((_, e)) = by_type.iter().find(|(t, _)| ct.starts_with(t)) {
        return e;
    }
    let path = reqwest::Url::parse(url)
        .map(|u| u.path().to_ascii_lowercase())
        .unwrap_or_default();
    for e in ["mp3", "ogg", "oga", "opus", "flac", "wav", "m4a"] {
        if path.ends_with(&format!(".{e}")) {
            return if e == "oga" { "ogg" } else { e };
        }
    }
    "mp3"
}

/// Downloads a song found by search or suggested by discovery into your
/// music folder, tagged with what the catalogue knows about it. Only URLs
/// this server handed out, from allowlisted hosts, can be saved.
pub(crate) async fn save_found(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    use tokio::io::AsyncWriteExt as _;

    let (url, meta) = s
        .inner
        .catalog
        .song(&id)
        .ok_or_else(|| ApiError::not_found("song (search again)"))?;
    let parsed = reqwest::Url::parse(&url).map_err(|_| ApiError::not_found("song"))?;
    if !s.inner.catalog.may_fetch(&id, &parsed) {
        return Err(ApiError::not_found("song"));
    }
    let (via, auth) = s.inner.catalog.via(&id, &parsed);
    let client = match via {
        crate::discover::Via::Own => crate::plugins::own_client().clone(),
        crate::discover::Via::Open => s.inner.open_http.clone(),
        crate::discover::Via::Allowlist => s.inner.http.clone(),
    };
    let folder = crate::libfile::add_folder(&s).ok_or_else(|| {
        ApiError::new(
            StatusCode::CONFLICT,
            "add a music folder FluidMusic can save to first",
        )
    })?;
    let mut req = client.get(parsed);
    if let Some(a) = auth {
        req = req.header(reqwest::header::AUTHORIZATION, a);
    }
    let mut up = req
        .timeout(std::time::Duration::from_secs(600))
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the music site didn't answer"))?;
    if !up.status().is_success() {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "the music site wouldn't hand over the song",
        ));
    }
    let ct = up
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    if ct.as_deref().is_some_and(|c| c.starts_with("text/")) {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "the music site sent a page, not a song",
        ));
    }
    let ext = song_ext(ct.as_deref(), &url);
    let title = meta.as_ref().map(|m| m.title.as_str()).unwrap_or("Song");
    let name = format!("{}.{ext}", crate::libfile::safe_name(title, "Song"));

    let incoming_dir = folder.join(fluidmusic_core::portable::DIR).join("incoming");
    tokio::fs::create_dir_all(&incoming_dir).await?;
    // Its own folder, under the name it was sent with: a file with no tags
    // is read by its name ("Artist - Title.m4a").
    let stem = std::path::Path::new(&name)
        .file_stem()
        .map(|x| x.to_string_lossy().into_owned())
        .unwrap_or_default();
    let own_dir = incoming_dir.join(crate::sync::random_hex());
    tokio::fs::create_dir_all(&own_dir).await?;
    let incoming = own_dir.join(format!(
        "{}.{ext}",
        crate::libfile::safe_name(&stem, "Song")
    ));
    let written: ApiResult<()> = async {
        let mut f = tokio::fs::File::create(&incoming).await?;
        let mut total = 0usize;
        while let Some(chunk) = up
            .chunk()
            .await
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the download was cut off"))?
        {
            total += chunk.len();
            if total > MAX_SONG_BYTES {
                return Err(ApiError::new(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    "that song is too big",
                ));
            }
            f.write_all(&chunk).await?;
        }
        f.flush().await?;
        if total == 0 {
            return Err(ApiError::new(StatusCode::BAD_GATEWAY, "the song was empty"));
        }
        Ok(())
    }
    .await;
    if let Err(e) = written {
        let _ = tokio::fs::remove_dir_all(&own_dir).await;
        return Err(e);
    }
    if let Some(m) = &meta {
        tracing::info!(source = %m.source, license = %m.license, "saved a free song");
    }
    let r = file_added(&s, &folder, &incoming, &name, meta).await;
    let _ = tokio::fs::remove_dir_all(&own_dir).await;
    r
}

#[cfg(test)]
mod found_tests {
    use super::song_ext;

    #[test]
    fn downloaded_songs_get_the_right_type() {
        assert_eq!(song_ext(Some("audio/mpeg"), "https://x.org/a"), "mp3");
        assert_eq!(
            song_ext(Some("audio/ogg; codecs=vorbis"), "https://x.org/a"),
            "ogg"
        );
        assert_eq!(
            song_ext(Some("application/octet-stream"), "https://x.org/a/b.FLAC"),
            "flac"
        );
        assert_eq!(
            song_ext(None, "https://upload.wikimedia.org/a/b.oga"),
            "ogg"
        );
        assert_eq!(
            song_ext(
                None,
                "https://prod-1.storage.jamendo.com/?trackid=1&format=mp32"
            ),
            "mp3"
        );
    }
}
