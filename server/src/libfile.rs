//! Keeps the library file (see [`fluidmusic_core::portable`]) in step with
//! the library, and adds songs to a music folder, filed by artist and album.
//!
//! The library file lives in the first music folder's `.fluidmusic` folder
//! unless people choose another folder (a synced folder, say). Then a small
//! `library-location.json` is left in each music folder's `.fluidmusic`
//! folder, so a reinstalled app finds it again. Settings are kept in
//! `data_dir/library-file.json`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::Ordering;

use fluidmusic_core::portable::{self, LibraryFile, Song};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// Name of the pointer file left in a music folder's `.fluidmusic` folder.
pub const POINTER: &str = "library-location.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Settings {
    /// The folder chosen for the library file (the default when unset).
    #[serde(default)]
    pub location: Option<PathBuf>,
    /// The music folder new songs are added to (the first one when unset).
    #[serde(default)]
    pub add_to: Option<PathBuf>,
}

#[derive(Debug, Default)]
struct Status {
    saved_to: Option<PathBuf>,
    saved_at: i64,
    songs: usize,
    missing: usize,
    error: Option<String>,
}

pub struct LibraryFileState {
    settings: Mutex<Settings>,
    settings_file: PathBuf,
    data_dir: PathBuf,
    /// The library file as last read or written.
    current: Mutex<Option<LibraryFile>>,
    status: Mutex<Status>,
    /// Serialises updates of the library file.
    pub lock: tokio::sync::Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl LibraryFileState {
    pub fn load(data_dir: &Path) -> Self {
        let settings_file = data_dir.join("library-file.json");
        let settings = std::fs::read(&settings_file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            settings: Mutex::new(settings),
            settings_file,
            data_dir: data_dir.to_path_buf(),
            current: Mutex::new(None),
            status: Mutex::new(Status::default()),
            lock: tokio::sync::Mutex::new(()),
        }
    }

    pub fn settings(&self) -> Settings {
        lock(&self.settings).clone()
    }

    fn save_settings(&self, next: Settings) -> std::io::Result<()> {
        if let Some(dir) = self.settings_file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = self.settings_file.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(&next).unwrap_or_default())?;
        std::fs::rename(tmp, &self.settings_file)?;
        *lock(&self.settings) = next;
        Ok(())
    }
}

fn writable(dir: &Path) -> bool {
    dir.is_dir()
        && !std::fs::metadata(dir)
            .map(|m| m.permissions().readonly())
            .unwrap_or(true)
}

/// Where the library file is written, and whether that's inside the app's
/// own data (only when no music folder can be written to).
pub fn target(s: &AppState) -> (PathBuf, bool) {
    let st = &s.inner.library_file;
    if let Some(dir) = st.settings().location {
        return (dir.join(portable::FILE), false);
    }
    match crate::library::roots(s).into_iter().find(|r| writable(r)) {
        Some(r) => (portable::default_path(&r), false),
        None => (st.data_dir.join(portable::FILE), true),
    }
}

/// Every place a library file may be: where it's written, each music
/// folder's default place and the place its pointer names, and the app's
/// data folder.
fn candidates(s: &AppState) -> Vec<PathBuf> {
    let mut out = vec![target(s).0];
    for r in crate::library::roots(s) {
        out.push(portable::default_path(&r));
        let pointer = r.join(portable::DIR).join(POINTER);
        if let Some(p) = std::fs::read(&pointer)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .and_then(|v| v["path"].as_str().map(PathBuf::from))
        {
            out.push(p);
        }
    }
    out.push(s.inner.library_file.data_dir.join(portable::FILE));
    let mut seen = std::collections::HashSet::new();
    out.retain(|p| seen.insert(p.clone()));
    out
}

/// Reads and combines every library file found.
fn load_all(s: &AppState) -> (LibraryFile, Option<String>) {
    let mut file = LibraryFile::default();
    let mut error = None;
    for p in candidates(s) {
        match portable::load(&p) {
            Ok(Some(f)) => file = portable::merge(file, f),
            Ok(None) => {}
            Err(e) => {
                tracing::warn!("can't read the library file {}: {e}", p.display());
                error = Some(format!("{}: {e}", p.display()));
            }
        }
    }
    (file, error)
}

/// Leaves (or, with `None`, removes) a note in each music folder saying
/// where the library file is.
fn write_pointers(s: &AppState, to: Option<&Path>) {
    for r in crate::library::roots(s).into_iter().filter(|r| writable(r)) {
        let p = r.join(portable::DIR).join(POINTER);
        match to {
            Some(to) => {
                let _ = std::fs::create_dir_all(r.join(portable::DIR));
                let _ = std::fs::write(
                    &p,
                    serde_json::to_vec_pretty(&json!({ "path": to })).unwrap_or_default(),
                );
            }
            None => {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
}

/// A change made to the library file before it's brought in line.
pub type Change = Box<dyn FnOnce(&mut LibraryFile) + Send>;

/// Brings the library file and the library in line (after a scan, an added
/// song or an edit). `change` runs on the library file first, for edits.
pub async fn sync_with(s: &AppState, change: Option<Change>) -> ApiResult<()> {
    let _guard = s.inner.library_file.lock.lock().await;
    let st = s.clone();
    let reapply =
        tokio::task::spawn_blocking(move || -> ApiResult<Vec<fluidmusic_core::tags::Track>> {
            let lf = &st.inner.library_file;
            let roots = crate::library::roots(&st);
            let (mut file, mut error) = match lock(&lf.current).clone() {
                Some(f) => (f, None),
                None => load_all(&st),
            };
            // Another device may have saved it since (in a synced folder).
            if let Ok(Some(there)) = portable::load(&target(&st).0)
                && there.saved_at > file.saved_at
            {
                file = portable::merge(file, there);
            }
            // Compared with the file as it was before the change, so a change
            // on its own (such as a song's visual) is saved too.
            let before = file.clone();
            if let Some(change) = change {
                change(&mut file);
            }
            let now = crate::sync::now();
            let r = {
                let mut lib = st.inner.library.lock().unwrap_or_else(|p| p.into_inner());
                let has_songs = lib.max_track_id()? > 0;
                portable::sync_hidden(&mut lib, &mut file, &roots)?;
                portable::sync_blocked(&mut lib, &mut file)?;
                let r = portable::reconcile(&mut lib, &mut file, &roots, now)?;
                // A reinstalled app takes back the id its likes and playlists use.
                if has_songs
                    && st.inner.id_fresh.swap(false, Ordering::SeqCst)
                    && let Some(old) = file
                        .library_id
                        .clone()
                        .filter(|id| crate::sync::valid_id(id) && *id != st.inner.server_id())
                {
                    match std::fs::write(lf.data_dir.join("server-id"), &old) {
                        Ok(()) => {
                            tracing::info!("took back this library's id from the library file");
                            *st.inner
                                .server_id_lock
                                .write()
                                .unwrap_or_else(|p| p.into_inner()) = old;
                        }
                        Err(e) => tracing::warn!("can't save the library id: {e}"),
                    }
                }
                r
            };
            file.library_id = Some(st.inner.server_id());
            let (path, _) = target(&st);
            let changed = file != before || portable::load(&path).ok().flatten().is_none();
            if changed {
                file.saved_at = now;
                match portable::save(&path, &file) {
                    Ok(()) => {
                        lock(&lf.status).saved_to = Some(path.clone());
                        lock(&lf.status).saved_at = now;
                    }
                    Err(e) => {
                        tracing::warn!("can't write the library file {}: {e}", path.display());
                        error = Some(format!("can't write {}: {e}", path.display()));
                    }
                }
            } else {
                let mut status = lock(&lf.status);
                if status.saved_to.is_none() {
                    status.saved_to = Some(path.clone());
                    status.saved_at = file.saved_at;
                }
            }
            {
                let mut status = lock(&lf.status);
                status.songs = file.songs.iter().filter(|s| s.deleted_at.is_none()).count();
                status.missing = file
                    .songs
                    .iter()
                    .filter(|s| s.missing_since.is_some() && s.deleted_at.is_none())
                    .count();
                status.error = error;
            }
            *lock(&lf.current) = Some(file);
            Ok(r.reapply)
        })
        .await??;

    // Files that came back without the edits made in FluidMusic.
    for track in reapply {
        let s2 = s.clone();
        let path = track.path.clone();
        let wrote =
            tokio::task::spawn_blocking(move || fluidmusic_core::tags::write_track(&track)).await?;
        match wrote {
            Ok(()) => {
                let _ = s.with_library(move |l| l.refresh_file(&path)).await;
            }
            Err(e) => {
                // The file can't be written (a phone's shared folders):
                // keep the edits in the library instead.
                tracing::info!(
                    "keeping tag edits for {} in the library: {e}",
                    path.display()
                );
                let _ = s
                    .with_library(move |l| {
                        let edits = l
                            .track_by_path(&path)?
                            .and_then(|row| {
                                lock(&s2.inner.library_file.current).as_ref().and_then(|f| {
                                    f.songs
                                        .iter()
                                        .find(|x| x.id == row.id)
                                        .map(|x| x.edits.clone())
                                })
                            })
                            .unwrap_or_default();
                        if !edits.is_empty() {
                            l.set_override(&path, &edits)?;
                            l.refresh_file(&path)?;
                        }
                        Ok(())
                    })
                    .await;
            }
        }
    }
    Ok(())
}

pub async fn sync(s: &AppState) -> ApiResult<()> {
    sync_with(s, None).await
}

/// What the library file has about the song whose file is at `path`, or
/// that has this id.
pub async fn song_at(s: &AppState, path: &Path, id: Option<i64>) -> ApiResult<Option<Song>> {
    if lock(&s.inner.library_file.current).is_none() {
        sync(s).await?;
    }
    Ok(lock(&s.inner.library_file.current).as_ref().and_then(|f| {
        f.songs
            .iter()
            .filter(|x| x.deleted_at.is_none())
            .find(|x| {
                id == Some(x.id)
                    || (!x.folder.is_empty() && Path::new(&x.folder).join(&x.path) == path)
            })
            .cloned()
    }))
}

/// Records a tag edit made in FluidMusic.
pub async fn record_edit(s: &AppState, id: i64, edit: Value) -> ApiResult<()> {
    sync_with(
        s,
        Some(Box::new(move |f: &mut LibraryFile| {
            if let Some(song) = f.songs.iter_mut().find(|x| x.id == id) {
                song.record_edits(&edit);
            }
        })),
    )
    .await
}

/// Records tag edits of many songs at once.
pub async fn record_edits(s: &AppState, edits: Vec<(i64, Value)>) -> ApiResult<()> {
    let edits: std::collections::HashMap<i64, Value> = edits.into_iter().collect();
    sync_with(
        s,
        Some(Box::new(move |f: &mut LibraryFile| {
            for song in &mut f.songs {
                if let Some(edit) = edits.get(&song.id) {
                    song.record_edits(edit);
                }
            }
        })),
    )
    .await
}

/// Records the MusicBrainz release a cover was saved from.
pub async fn record_cover(s: &AppState, ids: Vec<i64>, release: String) -> ApiResult<()> {
    sync_with(
        s,
        Some(Box::new(move |f: &mut LibraryFile| {
            for song in f.songs.iter_mut().filter(|x| ids.contains(&x.id)) {
                song.cover_release = Some(release.clone());
            }
        })),
    )
    .await
}

/// The background visual chosen for each song that has one, by song id.
pub async fn visuals(s: &AppState) -> ApiResult<std::collections::BTreeMap<i64, String>> {
    if lock(&s.inner.library_file.current).is_none() {
        sync(s).await?;
    }
    Ok(lock(&s.inner.library_file.current)
        .as_ref()
        .map(|f| {
            f.songs
                .iter()
                .filter_map(|x| x.visual.clone().map(|v| (x.id, v)))
                .collect()
        })
        .unwrap_or_default())
}

/// Keeps the background visual chosen for a song (`None`: the app's own
/// setting) in the library file. False when the library file doesn't know
/// the song.
pub async fn record_visual(s: &AppState, id: i64, visual: Option<String>) -> ApiResult<bool> {
    let set = |visual: Option<String>| -> Change {
        Box::new(move |f: &mut LibraryFile| {
            if let Some(song) = f.songs.iter_mut().find(|x| x.id == id) {
                song.visual = visual;
            }
        })
    };
    let known = |s: &AppState| {
        lock(&s.inner.library_file.current).as_ref().and_then(|f| {
            f.songs
                .iter()
                .find(|x| x.id == id)
                .map(|x| x.visual.clone())
        })
    };
    sync_with(s, Some(set(visual.clone()))).await?;
    match known(s) {
        Some(v) if v == visual => Ok(true),
        // A song the library file only learnt about in that sync.
        Some(_) => {
            sync_with(s, Some(set(visual.clone()))).await?;
            Ok(known(s).is_some_and(|v| v == visual))
        }
        None => Ok(false),
    }
}

/// The music folder new songs go to.
pub fn add_folder(s: &AppState) -> Option<PathBuf> {
    let roots = crate::library::roots(s);
    s.inner
        .library_file
        .settings()
        .add_to
        .filter(|p| roots.contains(p) && writable(p))
        .or_else(|| roots.into_iter().find(|r| writable(r)))
}

pub fn status(s: &AppState) -> Value {
    let st = &s.inner.library_file;
    let settings = st.settings();
    let (path, in_app) = target(s);
    let roots = crate::library::roots(s);
    let default = roots
        .iter()
        .find(|r| writable(r))
        .map(|r| portable::default_path(r));
    let status = lock(&st.status);
    json!({
        "path": path,
        "custom": settings.location.is_some(),
        "location": settings.location,
        "default_path": default,
        "inside_app": in_app,
        "saved_at": (status.saved_at > 0).then_some(status.saved_at),
        "songs": status.songs,
        "missing": status.missing,
        "error": status.error,
        "add_to": add_folder(s),
        "add_to_choice": settings.add_to,
        "folders": roots,
    })
}

/// Changes where the library file is kept (`None`: the default place) and
/// the folder songs are added to. The library file is written at its new
/// place at once, combined with any library file already there.
pub async fn configure(
    s: &AppState,
    location: Option<Option<String>>,
    add_to: Option<Option<String>>,
) -> ApiResult<()> {
    let st = &s.inner.library_file;
    let mut next = st.settings();
    if let Some(add_to) = add_to {
        next.add_to = match add_to.filter(|p| !p.trim().is_empty()) {
            None => None,
            Some(p) => {
                let p = PathBuf::from(p.trim());
                if !crate::library::roots(s).contains(&p) {
                    return Err(ApiError::bad_request("choose one of your music folders"));
                }
                if !writable(&p) {
                    return Err(ApiError::bad_request(
                        "FluidMusic can't save songs in that folder",
                    ));
                }
                Some(p)
            }
        };
    }
    let moving = location.is_some();
    if let Some(location) = location {
        next.location = match location.filter(|p| !p.trim().is_empty()) {
            None => None,
            Some(p) => {
                let p = PathBuf::from(p.trim());
                if !p.is_absolute() {
                    return Err(ApiError::bad_request("use a full path"));
                }
                let p = std::fs::canonicalize(&p)
                    .map_err(|_| ApiError::bad_request("that folder doesn't exist"))?;
                if !p.is_dir() {
                    return Err(ApiError::bad_request("that isn't a folder"));
                }
                Some(p)
            }
        };
    }
    if moving {
        // Take in whatever is at the new place (another device's file in a
        // synced folder, say), and check that it can be written there.
        let _guard = st.lock.lock().await;
        let new_path = match &next.location {
            Some(dir) => dir.join(portable::FILE),
            None => crate::library::roots(s)
                .into_iter()
                .find(|r| writable(r))
                .map_or_else(
                    || st.data_dir.join(portable::FILE),
                    |r| portable::default_path(&r),
                ),
        };
        let mut file = match lock(&st.current).clone() {
            Some(f) => f,
            None => load_all(s).0,
        };
        match portable::load(&new_path) {
            Ok(Some(there)) => file = portable::merge(file, there),
            Ok(None) => {}
            Err(e) => return Err(ApiError::bad_request(e.to_string())),
        }
        file.library_id = Some(s.inner.server_id());
        file.saved_at = crate::sync::now();
        let np = new_path.clone();
        let f2 = file.clone();
        tokio::task::spawn_blocking(move || portable::save(&np, &f2))
            .await?
            .map_err(|e| ApiError::bad_request(format!("FluidMusic can't save there: {e}")))?;
        *lock(&st.current) = Some(file);
        let mut status = lock(&st.status);
        status.saved_to = Some(new_path);
        status.saved_at = crate::sync::now();
        status.error = None;
    }
    st.save_settings(next.clone())
        .map_err(|e| ApiError::internal(format!("saving library file settings: {e}")))?;
    if moving {
        let to = next.location.as_ref().map(|d| d.join(portable::FILE));
        write_pointers(s, to.as_deref());
    }
    sync(s).await
}

// ---------- adding songs ----------

/// A file or folder name that's safe everywhere (Windows included).
pub fn safe_name(s: &str, fallback: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    out = out.trim_matches(|c: char| c == '.' || c == ' ').to_owned();
    if out.chars().count() > 120 {
        out = out
            .chars()
            .take(120)
            .collect::<String>()
            .trim_end()
            .to_owned();
    }
    if out.is_empty() {
        out = fallback.to_owned();
    }
    let upper = out.to_uppercase();
    let stem = upper.split('.').next().unwrap_or("");
    let reserved = matches!(stem, "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    if reserved {
        out.insert(0, '_');
    }
    out
}

/// Where a song is filed inside a music folder:
/// `Album artist/Album/01 Title.ext` (`1-01` on multi-disc albums).
pub fn filed_path(t: &fluidmusic_core::tags::Track, original_stem: &str, ext: &str) -> PathBuf {
    let artist = safe_name(
        t.album_artist
            .as_deref()
            .or(t.artist.as_deref())
            .unwrap_or(""),
        "Unknown artist",
    );
    let album = safe_name(t.album.as_deref().unwrap_or(""), "Unknown album");
    let title = safe_name(t.title.as_deref().unwrap_or(original_stem), "Untitled");
    let number = match (t.disc_no.filter(|d| *d > 1), t.track_no) {
        (Some(d), Some(n)) => format!("{d}-{n:02} "),
        (None, Some(n)) => format!("{n:02} "),
        _ => String::new(),
    };
    PathBuf::from(artist)
        .join(album)
        .join(format!("{number}{title}.{}", ext.to_lowercase()))
}

/// Picks `path`, or `path (2)`, `path (3)`, … when that's taken.
pub fn free_path(path: &Path) -> PathBuf {
    if !path.exists() {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().into_owned())
        .unwrap_or_default();
    (2..)
        .map(|n| path.with_file_name(format!("{stem} ({n}).{ext}")))
        .find(|p| !p.exists())
        .unwrap_or_else(|| path.to_path_buf())
}

/// What happened to an added song.
pub struct Added {
    pub path: PathBuf,
    /// The same file was already in the music folder.
    pub duplicate: bool,
}

/// Files the song saved at `incoming` (inside `folder`) by its tags, moving
/// it into place. `name` is the name it was uploaded with.
pub fn file_song(folder: &Path, incoming: &Path, name: &str) -> Result<Added, String> {
    let ext = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_owned();
    let stem = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let track = fluidmusic_core::tags::read_track(incoming)
        .map_err(|_| "FluidMusic can't read that file as a song".to_owned())?;
    let dest = folder.join(filed_path(&track, &stem, &ext));
    if dest.exists() {
        let same = portable::fingerprint(&dest).ok() == portable::fingerprint(incoming).ok();
        if same {
            let _ = std::fs::remove_file(incoming);
            return Ok(Added {
                path: dest,
                duplicate: true,
            });
        }
    }
    let dest = free_path(&dest);
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("can't make the folder: {e}"))?;
    }
    std::fs::rename(incoming, &dest).map_err(|e| format!("can't save the song: {e}"))?;
    Ok(Added {
        path: dest,
        duplicate: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use fluidmusic_core::tags::Track;

    #[test]
    fn names_are_safe() {
        assert_eq!(safe_name("AC/DC: Live?", "x"), "AC_DC_ Live_");
        assert_eq!(safe_name("  ..  ", "Unknown"), "Unknown");
        assert_eq!(safe_name("con", "x"), "_con");
        assert_eq!(safe_name("COM1.txt", "x"), "_COM1.txt");
        assert_eq!(safe_name("Compact", "x"), "Compact");
        assert_eq!(safe_name(".hidden", "x"), "hidden");
        assert_eq!(safe_name(&"a".repeat(300), "x").len(), 120);
    }

    #[test]
    fn songs_are_filed_by_artist_and_album() {
        let t = Track {
            title: Some("Low Tide".into()),
            artist: Some("Harbor Lights feat. Mira".into()),
            album_artist: Some("Harbor Lights".into()),
            album: Some("Salt".into()),
            track_no: Some(3),
            ..Default::default()
        };
        assert_eq!(
            filed_path(&t, "x", "FLAC"),
            PathBuf::from("Harbor Lights/Salt/03 Low Tide.flac")
        );
        let multi = Track {
            disc_no: Some(2),
            ..t.clone()
        };
        assert_eq!(
            filed_path(&multi, "x", "flac"),
            PathBuf::from("Harbor Lights/Salt/2-03 Low Tide.flac")
        );
        assert_eq!(
            filed_path(&Track::default(), "voice memo", "mp3"),
            PathBuf::from("Unknown artist/Unknown album/voice memo.mp3")
        );
    }

    #[test]
    fn taken_names_get_a_number() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.flac");
        assert_eq!(free_path(&p), p);
        std::fs::write(&p, b"x").unwrap();
        assert_eq!(free_path(&p), dir.path().join("a (2).flac"));
    }
}
