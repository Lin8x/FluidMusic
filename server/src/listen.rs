//! Listening to a YouTube result without keeping it: yt-dlp downloads just
//! the sound into a temporary folder, and the apps play that file like any
//! song (it is never added to the library). Files are removed after a few
//! hours. The apps reach it as a suggested song with the id `yt-<video id>`
//! (`/api/discover/stream/yt-…`), so it plays in the normal player.
//!
//! This replaced streaming YouTube's own video address (watch.rs), which
//! YouTube often refused, so the preview never played.

use std::collections::HashMap;
use std::path::{Path as FsPath, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, Request, StatusCode, header};
use axum::response::{IntoResponse, Response};

use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// The id prefix the apps use for these songs.
pub const PREFIX: &str = "yt-";
/// Temporary files older than this are removed.
const KEEP: Duration = Duration::from_secs(6 * 3600);
/// The most temporary files kept at once.
const MAX_FILES: usize = 40;
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Sound only, in a format every app plays (AAC in .m4a) when YouTube has it.
pub const FORMAT: &str = "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio";

/// A download in progress: its result, once there is one.
type Slot = tokio::sync::watch::Receiver<Option<Result<PathBuf, String>>>;

fn jobs() -> &'static Mutex<HashMap<String, Slot>> {
    static M: OnceLock<Mutex<HashMap<String, Slot>>> = OnceLock::new();
    M.get_or_init(Default::default)
}

/// The YouTube video id in a `yt-…` song id.
pub fn video_of(id: &str) -> Option<&str> {
    id.strip_prefix(PREFIX)
        .filter(|v| crate::watch::video_id_ok(v))
}

/// The sound type for a downloaded file.
pub fn content_type(path: &FsPath) -> &'static str {
    match path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .as_deref()
    {
        Some("m4a" | "mp4" | "aac") => "audio/mp4",
        Some("webm") => "audio/webm",
        Some("opus" | "ogg") => "audio/ogg",
        Some("mp3") => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

fn folder(s: &AppState) -> PathBuf {
    s.inner.downloader.cache_dir().with_file_name("listen")
}

/// Removes old temporary files, and the oldest when there are too many.
pub fn tidy(dir: &FsPath, keep: Duration, max: usize) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, std::time::SystemTime)> = rd
        .flatten()
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            m.is_file()
                .then(|| (e.path(), m.modified().unwrap_or(std::time::UNIX_EPOCH)))
        })
        .collect();
    files.sort_by_key(|(_, t)| std::cmp::Reverse(*t));
    for (i, (p, t)) in files.iter().enumerate() {
        let old = t.elapsed().map(|e| e > keep).unwrap_or(true);
        if old || i >= max {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// A finished temporary file for this video, if there is one.
fn existing(dir: &FsPath, video: &str) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| {
            p.is_file()
                && p.file_stem().is_some_and(|s| s == video)
                && p.extension().is_some_and(|e| e != "part" && e != "ytdl")
        })
}

/// Downloads the sound of `video` (once, however many ask at the same time).
async fn fetch(s: &AppState, video: &str) -> Result<PathBuf, String> {
    let dir = folder(s);
    if let Some(p) = existing(&dir, video) {
        return Ok(p);
    }
    let mut rx = {
        let mut m = jobs().lock().unwrap_or_else(|p| p.into_inner());
        match m.get(video) {
            Some(rx) => rx.clone(),
            None => {
                let (tx, rx) = tokio::sync::watch::channel(None);
                m.insert(video.to_owned(), rx.clone());
                // Its own task, so it finishes even if the player gives up
                // waiting: asking again then waits for the same download.
                let (s, video) = (s.clone(), video.to_owned());
                tokio::spawn(async move {
                    let r = download(&s, &dir, &video).await;
                    jobs()
                        .lock()
                        .unwrap_or_else(|p| p.into_inner())
                        .remove(&video);
                    let _ = tx.send(Some(r));
                });
                rx
            }
        }
    };
    let r = rx
        .wait_for(|v| v.is_some())
        .await
        .map_err(|_| "the download stopped".to_owned())?
        .clone();
    r.unwrap_or_else(|| Err("the download stopped".into()))
}

async fn download(s: &AppState, dir: &FsPath, video: &str) -> Result<PathBuf, String> {
    let d = &s.inner.downloader;
    if !d.ready() {
        return Err("turn on downloads (yt-dlp) in Settings to listen to YouTube here".into());
    }
    let tool = d.tool_path().ok_or("yt-dlp doesn't run on this computer")?;
    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|e| format!("couldn't make a temporary folder: {e}"))?;
    let d2 = dir.to_owned();
    let _ = tokio::task::spawn_blocking(move || tidy(&d2, KEEP, MAX_FILES)).await;
    tracing::info!(to = "youtube.com", what = %format!("listen: {video}"), "outside lookup");
    let mut argv: Vec<String> = vec![
        "--ignore-config".into(),
        "--no-playlist".into(),
        "--no-mtime".into(),
        "--no-simulate".into(),
        "--max-filesize".into(),
        "300M".into(),
        "-f".into(),
        FORMAT.into(),
        "-o".into(),
        dir.join(format!("{video}.%(ext)s"))
            .to_string_lossy()
            .into_owned(),
        "--print".into(),
        "after_move:filepath".into(),
        "--cache-dir".into(),
        d.cache_dir().to_string_lossy().into_owned(),
    ];
    if let Some(p) = s.inner.config.tor.socks_proxy {
        argv.push("--proxy".into());
        argv.push(format!("socks5h://{p}"));
    }
    argv.extend(d.common_args());
    argv.push("--".into());
    argv.push(format!("https://www.youtube.com/watch?v={video}"));
    let mut attempt = 0;
    loop {
        attempt += 1;
        let run = crate::host::command(&tool)
            .args(&argv)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output();
        let out = tokio::time::timeout(DOWNLOAD_TIMEOUT, run)
            .await
            .map_err(|_| "YouTube took too long".to_owned())?
            .map_err(|e| format!("couldn't start yt-dlp: {e}"))?;
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            let printed = text
                .lines()
                .rev()
                .map(str::trim)
                .find(|l| !l.is_empty())
                .map(PathBuf::from)
                .filter(|p| p.starts_with(dir) && p.is_file());
            return printed
                .or_else(|| existing(dir, video))
                .ok_or_else(|| "yt-dlp didn't say where it saved the sound".into());
        }
        let err = String::from_utf8_lossy(&out.stderr);
        let why = err
            .lines()
            .rev()
            .find(|l| l.starts_with("ERROR:"))
            .map(|l| l.trim_start_matches("ERROR:").trim().to_owned())
            .unwrap_or_else(|| "yt-dlp couldn't get that video".into());
        if attempt < 2 && crate::watch::is_bot_check(&why) {
            tokio::time::sleep(Duration::from_secs(3)).await;
            continue;
        }
        return Err(crate::watch::friendly(&why));
    }
}

/// Serves the sound of `video`, downloading it first. Ranges work, so the
/// player can seek.
pub async fn serve(s: &AppState, video: &str, headers: &HeaderMap) -> ApiResult<Response> {
    if !s.inner.config.lookups.external {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "Searching YouTube, Spotify and SoundCloud is turned off on this server",
        ));
    }
    let path = fetch(s, video)
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    let mut req = Request::builder().uri("/");
    if let Some(r) = headers.get(header::RANGE) {
        req = req.header(header::RANGE, r);
    }
    let req = req.body(Body::empty()).map_err(ApiError::internal)?;
    let res = tower_http::services::ServeFile::new(&path)
        .try_call(req)
        .await
        .map_err(ApiError::internal)?;
    let mut res = res.map(Body::new).into_response();
    res.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(content_type(&path)),
    );
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

/// The video's picture, as its cover.
pub async fn cover(s: &AppState, video: &str) -> ApiResult<Response> {
    let url = format!("https://i.ytimg.com/vi/{video}/hqdefault.jpg");
    let up = s
        .inner
        .open_http
        .get(&url)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| ApiError::not_found("cover"))?;
    if !up.status().is_success() {
        return Err(ApiError::not_found("cover"));
    }
    let bytes = up.bytes().await.map_err(|_| ApiError::not_found("cover"))?;
    Response::builder()
        .header(header::CONTENT_TYPE, "image/jpeg")
        .header(header::CACHE_CONTROL, "private, max-age=86400")
        .body(Body::from(bytes))
        .map_err(ApiError::internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_song_ids() {
        assert_eq!(video_of("yt-abc_DEF-123"), Some("abc_DEF-123"));
        assert_eq!(video_of("yt-../../etc/pw"), None);
        assert_eq!(video_of("abc_DEF-123"), None);
    }

    #[test]
    fn names_sound_types() {
        assert_eq!(content_type(FsPath::new("/t/x.m4a")), "audio/mp4");
        assert_eq!(content_type(FsPath::new("/t/x.webm")), "audio/webm");
    }

    #[test]
    fn tidies_old_and_extra_files() {
        let dir = std::env::temp_dir().join(format!("fm-listen-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for i in 0..4 {
            std::fs::write(dir.join(format!("v{i}.m4a")), b"x").unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        tidy(&dir, KEEP, 2);
        let left = std::fs::read_dir(&dir).unwrap().count();
        assert_eq!(left, 2);
        assert!(existing(&dir, "v3").is_some());
        assert!(existing(&dir, "v0").is_none());
        tidy(&dir, Duration::ZERO, 10);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
