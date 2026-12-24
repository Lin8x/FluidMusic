//! Watching a YouTube video without saving it: yt-dlp finds the video's own
//! stream (picture and sound in one file when YouTube has one), and this
//! server relays it to the app's player. Nothing is written to disk.
//!
//! The apps used to show YouTube's embedded player, which refuses to play in
//! the desktop app (YouTube error 153: the app's page has no web address to
//! send as the referrer). They still fall back to it when this isn't
//! available, for example when downloads (yt-dlp) are off.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};

use crate::api::Auth;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// YouTube's stream addresses last about six hours; ask again well before.
const KEEP: Duration = Duration::from_secs(2 * 3600);
const MAX_ITEMS: usize = 200;
const INFO_TIMEOUT: Duration = Duration::from_secs(90);
/// YouTube's stream addresses only open a few seconds after it hands them out
/// (yt-dlp's `available_at`); before that they answer 403. Wait this long at
/// most for that.
const MAX_WAIT: Duration = Duration::from_secs(10);
/// How long a stream that still answers 403 is tried again before giving up.
const RETRY_FOR: Duration = Duration::from_secs(8);
/// Times yt-dlp is run when YouTube answers with its bot check.
const BOT_TRIES: u32 = 2;

/// Picture and sound in one file (what a `<video>` can play), 720p at most to
/// keep it light; failing that, sound only.
pub const FORMAT: &str = "best[vcodec!=none][acodec!=none][ext=mp4][height<=720]/best[vcodec!=none][acodec!=none][height<=720]/best[vcodec!=none][acodec!=none]/bestaudio[ext=m4a]/bestaudio";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/watch/youtube/{video}", get(resolve))
        .route("/watch/stream/{id}", get(stream))
}

/// What the app needs to play it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Watch {
    /// For `/api/watch/stream/{id}`.
    pub id: String,
    /// False when YouTube only offered sound.
    pub video: bool,
    pub mime: String,
    pub title: Option<String>,
    pub duration_ms: Option<u64>,
}

#[derive(Clone)]
struct Item {
    video_id: String,
    url: String,
    headers: Vec<(String, String)>,
    watch: Watch,
    added: Instant,
    /// When YouTube starts serving the address.
    ready_at: Instant,
}

fn items() -> &'static Mutex<HashMap<String, Item>> {
    static M: OnceLock<Mutex<HashMap<String, Item>>> = OnceLock::new();
    M.get_or_init(Default::default)
}

/// A YouTube video id: 11 letters, digits, `-` or `_`.
pub fn video_id_ok(id: &str) -> bool {
    id.len() == 11
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The parts of yt-dlp's `--dump-json` answer used here.
#[derive(Debug, Deserialize)]
pub struct Chosen {
    pub url: Option<String>,
    #[serde(default)]
    pub http_headers: HashMap<String, String>,
    #[serde(default)]
    pub vcodec: Option<String>,
    #[serde(default)]
    pub acodec: Option<String>,
    #[serde(default)]
    pub ext: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub duration: Option<f64>,
    /// When the address starts working (Unix seconds); YouTube refuses it
    /// before then.
    #[serde(default)]
    pub available_at: Option<f64>,
    /// Set instead of `url` when the choice needs two files merged.
    #[serde(default)]
    pub requested_formats: Option<Vec<serde_json::Value>>,
}

impl Chosen {
    /// How long from now until the address works, capped at `MAX_WAIT`.
    pub fn wait(&self, now_unix: f64) -> Duration {
        self.available_at
            .map(|t| t - now_unix)
            .filter(|d| d.is_finite() && *d > 0.0)
            .map(|d| Duration::from_secs_f64(d).min(MAX_WAIT))
            .unwrap_or_default()
    }

    fn has(codec: &Option<String>) -> bool {
        codec
            .as_deref()
            .is_some_and(|c| !c.is_empty() && c != "none")
    }

    /// Whether this is a single file the app can play, and with a picture.
    pub fn playable(&self) -> Option<bool> {
        let url = self.url.as_deref()?;
        if self.requested_formats.is_some() || !url.starts_with("https://") {
            return None;
        }
        Self::has(&self.acodec).then(|| Self::has(&self.vcodec))
    }

    pub fn mime(&self) -> String {
        let video = Self::has(&self.vcodec);
        match (self.ext.as_deref(), video) {
            (Some("webm"), true) => "video/webm",
            (Some("webm"), false) => "audio/webm",
            (_, true) => "video/mp4",
            _ => "audio/mp4",
        }
        .into()
    }
}

async fn resolve(
    _: Auth,
    State(s): State<AppState>,
    Path(video): Path<String>,
) -> ApiResult<Json<Watch>> {
    if !s.inner.config.lookups.external {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "Searching YouTube, Spotify and SoundCloud is turned off on this server",
        ));
    }
    if !video_id_ok(&video) {
        return Err(ApiError::bad_request("that isn't a YouTube video"));
    }
    if let Some(w) = cached(&video) {
        return Ok(Json(w));
    }
    let d = &s.inner.downloader;
    if !d.ready() {
        return Err(ApiError::new(
            StatusCode::NOT_IMPLEMENTED,
            "turn on downloads (yt-dlp) in Settings to watch here",
        ));
    }
    let tool = d
        .tool_path()
        .ok_or_else(|| ApiError::new(StatusCode::NOT_IMPLEMENTED, "yt-dlp doesn't run here"))?;
    let page = format!("https://www.youtube.com/watch?v={video}");
    tracing::info!(to = "youtube.com", what = %format!("watch: {video}"), "outside lookup");
    let mut argv: Vec<String> = vec![
        "--ignore-config".into(),
        "--no-playlist".into(),
        "--skip-download".into(),
        "--dump-json".into(),
        "-f".into(),
        FORMAT.into(),
        "--cache-dir".into(),
        d.cache_dir().to_string_lossy().into_owned(),
    ];
    if let Some(p) = s.inner.config.tor.socks_proxy {
        argv.push("--proxy".into());
        argv.push(format!("socks5h://{p}"));
    }
    argv.extend(d.common_args());
    argv.push("--".into());
    argv.push(page);
    // YouTube's bot check comes and goes: a second try a few seconds later
    // often gets through.
    let mut attempt = 0;
    let out = loop {
        attempt += 1;
        let run = crate::host::command(&tool)
            .args(&argv)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output();
        let out = tokio::time::timeout(INFO_TIMEOUT, run)
            .await
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "YouTube took too long to answer"))?
            .map_err(|e| {
                ApiError::new(
                    StatusCode::BAD_GATEWAY,
                    format!("couldn't start yt-dlp: {e}"),
                )
            })?;
        if out.status.success() {
            break out;
        }
        let err = String::from_utf8_lossy(&out.stderr);
        let why = err
            .lines()
            .rev()
            .find(|l| l.starts_with("ERROR:"))
            .map(|l| l.trim_start_matches("ERROR:").trim().to_owned())
            .unwrap_or_else(|| "yt-dlp couldn't read that video".into());
        if attempt < BOT_TRIES && is_bot_check(&why) {
            tokio::time::sleep(Duration::from_secs(3)).await;
            continue;
        }
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, friendly(&why)));
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let chosen: Chosen = text
        .lines()
        .find(|l| l.trim_start().starts_with('{'))
        .and_then(|l| serde_json::from_str(l).ok())
        .ok_or_else(|| {
            ApiError::new(StatusCode::BAD_GATEWAY, "yt-dlp's answer couldn't be read")
        })?;
    let w = remember(&video, chosen).ok_or_else(|| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "YouTube didn't offer a version this app can play",
        )
    })?;
    // Answer once the stream opens, so the player's first request works.
    if let Some(at) = ready_at(&w.id) {
        tokio::time::sleep_until(at.into()).await;
    }
    Ok(Json(w))
}

fn ready_at(id: &str) -> Option<Instant> {
    let m = items().lock().unwrap_or_else(|p| p.into_inner());
    m.get(id).map(|v| v.ready_at)
}

/// YouTube asking to sign in to prove this isn't a bot.
pub fn is_bot_check(why: &str) -> bool {
    let l = why.to_ascii_lowercase();
    l.contains("not a bot") || l.contains("confirm you")
}

/// yt-dlp's error, said plainly.
pub fn friendly(why: &str) -> String {
    if is_bot_check(why) {
        "YouTube wants to check that this server isn't a bot. Try again in a few minutes, or open it on YouTube".into()
    } else {
        crate::downloader::friendly(why)
    }
}

fn cached(video: &str) -> Option<Watch> {
    let m = items().lock().unwrap_or_else(|p| p.into_inner());
    m.values()
        .find(|v| v.video_id == video && v.added.elapsed() < KEEP)
        .map(|v| v.watch.clone())
}

/// Keeps what yt-dlp chose and hands out an id for it.
pub fn remember(video: &str, c: Chosen) -> Option<Watch> {
    let video_ok = c.playable()?;
    let now_unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or_default();
    let ready_at = Instant::now() + c.wait(now_unix);
    let url = c.url.clone()?;
    let watch = Watch {
        id: crate::sync::random_hex(),
        video: video_ok,
        mime: c.mime(),
        title: c.title.clone(),
        duration_ms: c.duration.filter(|d| *d > 0.0).map(|d| (d * 1000.0) as u64),
    };
    let headers = c
        .http_headers
        .into_iter()
        .filter(|(k, _)| {
            // The relay sets its own Range; cookies are never forwarded.
            !matches!(k.to_ascii_lowercase().as_str(), "range" | "cookie" | "host")
        })
        .collect();
    let mut m = items().lock().unwrap_or_else(|p| p.into_inner());
    m.retain(|_, v| v.added.elapsed() < KEEP && v.video_id != video);
    if m.len() >= MAX_ITEMS
        && let Some(oldest) = m
            .iter()
            .min_by_key(|(_, v)| v.added)
            .map(|(k, _)| k.clone())
    {
        m.remove(&oldest);
    }
    m.insert(
        watch.id.clone(),
        Item {
            video_id: video.to_owned(),
            url,
            headers,
            watch: watch.clone(),
            added: Instant::now(),
            ready_at,
        },
    );
    Some(watch)
}

async fn stream(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let item = {
        let m = items().lock().unwrap_or_else(|p| p.into_inner());
        m.get(&id).filter(|v| v.added.elapsed() < KEEP).cloned()
    }
    .ok_or_else(|| ApiError::not_found("video"))?;
    let parsed = reqwest::Url::parse(&item.url).map_err(|_| ApiError::not_found("video"))?;
    crate::media::check_public(&parsed)
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    tokio::time::sleep_until(item.ready_at.into()).await;
    let started = Instant::now();
    let up = loop {
        let mut req = s.inner.open_http.get(parsed.clone());
        for (k, v) in &item.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(r) = headers.get(header::RANGE) {
            req = req.header(reqwest::header::RANGE, r.as_bytes());
        }
        let up = req
            .send()
            .await
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "YouTube didn't answer"))?;
        // A fresh address can still be refused for a moment: try again.
        if up.status() == reqwest::StatusCode::FORBIDDEN && started.elapsed() < RETRY_FOR {
            tokio::time::sleep(Duration::from_millis(500)).await;
            continue;
        }
        break up;
    };
    let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    if !status.is_success() {
        // The address may have run out: ask yt-dlp again next time.
        items()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id);
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "YouTube refused the stream",
        ));
    }
    let mut out = Response::builder().status(status);
    for h in [
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
    ] {
        if let Some(v) = up
            .headers()
            .get(h.as_str())
            .and_then(|v| HeaderValue::from_bytes(v.as_bytes()).ok())
        {
            out = out.header(h, v);
        }
    }
    // YouTube labels some streams oddly; say what yt-dlp said it is.
    if let Ok(v) = HeaderValue::from_str(&item.watch.mime) {
        out = out.header(header::CONTENT_TYPE, v);
    }
    out = out.header(header::CACHE_CONTROL, "no-store");
    out.body(Body::from_stream(up.bytes_stream()))
        .map_err(ApiError::internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chosen(json: &str) -> Chosen {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn checks_video_ids() {
        assert!(video_id_ok("abc_DEF-123"));
        assert!(!video_id_ok("abc"));
        assert!(!video_id_ok("abc_DEF-12/"));
        assert!(!video_id_ok("../../etc/pa"));
    }

    #[test]
    fn keeps_a_single_file_with_picture_and_sound() {
        let c = chosen(
            r#"{"url":"https://rr1.googlevideo.com/videoplayback?x=1","vcodec":"avc1.42001E","acodec":"mp4a.40.2","ext":"mp4","title":"Song","duration":61.5,"http_headers":{"User-Agent":"UA","Cookie":"x"}}"#,
        );
        assert_eq!(c.playable(), Some(true));
        let w = remember("abc_DEF-123", c).unwrap();
        assert!(w.video);
        assert_eq!(w.mime, "video/mp4");
        assert_eq!(w.duration_ms, Some(61_500));
        let m = items().lock().unwrap();
        let it = m.get(&w.id).unwrap();
        assert_eq!(it.headers, vec![("User-Agent".to_owned(), "UA".to_owned())]);
    }

    #[test]
    fn waits_for_the_address_to_open() {
        let c = chosen(
            r#"{"url":"https://x.googlevideo.com/a","vcodec":"avc1","acodec":"mp4a","available_at":1004}"#,
        );
        assert_eq!(c.wait(1000.0), Duration::from_secs(4));
        assert_eq!(c.wait(1010.0), Duration::ZERO);
        assert_eq!(c.wait(900.0), MAX_WAIT);
        let none =
            chosen(r#"{"url":"https://x.googlevideo.com/a","vcodec":"avc1","acodec":"mp4a"}"#);
        assert_eq!(none.wait(1000.0), Duration::ZERO);
    }

    #[test]
    fn explains_the_bot_check() {
        assert!(
            friendly("[youtube] x: Sign in to confirm you’re not a bot. Use --cookies")
                .contains("isn't a bot")
        );
    }

    #[test]
    fn sound_only_is_still_playable() {
        let c = chosen(
            r#"{"url":"https://x.googlevideo.com/a","vcodec":"none","acodec":"opus","ext":"webm"}"#,
        );
        assert_eq!(c.playable(), Some(false));
        assert_eq!(c.mime(), "audio/webm");
    }

    #[test]
    fn refuses_merged_or_odd_answers() {
        assert_eq!(
            chosen(r#"{"url":null,"requested_formats":[{},{}],"vcodec":"vp9","acodec":"opus"}"#)
                .playable(),
            None
        );
        assert_eq!(
            chosen(r#"{"url":"http://x/a","vcodec":"avc1","acodec":"mp4a"}"#).playable(),
            None
        );
        assert_eq!(
            chosen(r#"{"url":"https://x/a","vcodec":"avc1","acodec":"none"}"#).playable(),
            None
        );
    }
}
