//! Downloads from YouTube and other sites with yt-dlp, when an admin turns
//! it on in Settings › Sources.
//!
//! yt-dlp isn't shipped with FluidMusic. Turning downloads on fetches the
//! standalone yt-dlp for this computer from its GitHub releases, checks it
//! against the release's published SHA-256 sums, and keeps it in the data
//! folder. While it's on, the server looks for a newer release once a day,
//! because sites change and an old yt-dlp stops working. Turning it off
//! deletes it.
//!
//! Songs are saved as M4A (no ffmpeg needed) and filed like any other added
//! song. Videos go to the "Music videos" folder; above 360p they need ffmpeg
//! to join the picture and the sound, which the server uses when it has one.
//!
//! Not on Android or iOS: the Android app runs yt-dlp itself (see the app's
//! Downloader.kt), and iOS can't run it.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::api::Admin;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// yt-dlp's releases. `/latest` redirects to the newest one's tag, which
/// needs no GitHub API (and so no API rate limit).
pub const RELEASES: &str = "https://github.com/yt-dlp/yt-dlp/releases";
const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_TOOL: usize = 200 * 1024 * 1024;
const KEEP_JOBS: usize = 30;
const JOB_TIMEOUT: Duration = Duration::from_secs(45 * 60);

/// The yt-dlp release file for this computer, or None where there's none.
pub fn asset() -> Option<&'static str> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return None;
    }
    let musl = cfg!(target_env = "musl");
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("yt-dlp.exe"),
        ("windows", "aarch64") => Some("yt-dlp_arm64.exe"),
        ("macos", _) => Some("yt-dlp_macos"),
        ("linux", "x86_64") if musl => Some("yt-dlp_musllinux"),
        ("linux", "x86_64") => Some("yt-dlp_linux"),
        ("linux", "aarch64") if musl => Some("yt-dlp_musllinux_aarch64"),
        ("linux", "aarch64") => Some("yt-dlp_linux_aarch64"),
        _ => None,
    }
}

/// The SHA-256 of `name` in a GNU-style sums file.
pub fn sum_for(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|l| {
        let mut parts = l.split_whitespace();
        let hash = parts.next()?;
        let file = parts.next()?.trim_start_matches('*');
        (file == name && hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| hash.to_ascii_lowercase())
    })
}

/// True when release tag `a` (like 2026.10.21 or 2026.10.21.1) is newer than `b`.
pub fn newer(a: &str, b: &str) -> bool {
    let nums = |s: &str| -> Vec<u64> { s.split('.').map(|p| p.parse().unwrap_or(0)).collect() };
    nums(a) > nums(b)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Saved {
    #[serde(default)]
    on: bool,
    #[serde(default)]
    version: Option<String>,
    /// When a newer release was last looked for (Unix seconds).
    #[serde(default)]
    checked: u64,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Job {
    pub id: String,
    pub url: String,
    pub video: bool,
    /// queued, running, done or failed.
    pub state: &'static str,
    /// 0 to 100 while running.
    pub progress: f32,
    pub title: Option<String>,
    pub error: Option<String>,
    /// Where it was saved, from the music folder.
    pub path: Option<String>,
    pub duplicate: bool,
}

/// yt-dlp on this server, and the downloads it's running.
pub struct Downloader {
    dir: PathBuf,
    saved: Mutex<Saved>,
    jobs: Mutex<Vec<Job>>,
    /// Held while yt-dlp is being fetched or updated.
    installing: tokio::sync::Mutex<()>,
    /// One download at a time.
    running: tokio::sync::Semaphore,
    http: reqwest::Client,
    /// The same, but not following redirects (to read the newest tag).
    no_redirect: reqwest::Client,
}

impl Downloader {
    pub fn load(data_dir: &Path, socks: Option<std::net::SocketAddr>) -> Self {
        let dir = data_dir.join("tools");
        let saved = std::fs::read(dir.join("yt-dlp.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self {
            dir,
            saved: Mutex::new(saved),
            jobs: Mutex::new(Vec::new()),
            installing: tokio::sync::Mutex::new(()),
            running: tokio::sync::Semaphore::new(1),
            http: client(socks, true),
            no_redirect: client(socks, false),
        }
    }

    fn saved(&self) -> Saved {
        self.saved.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    fn save(&self, f: impl FnOnce(&mut Saved)) {
        let mut s = self.saved.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut s);
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(b) = serde_json::to_vec_pretty(&*s) {
            let tmp = self.dir.join("yt-dlp.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.dir.join("yt-dlp.json"));
            }
        }
    }

    pub fn tool_path(&self) -> Option<PathBuf> {
        let name = asset()?;
        let ext = if name.ends_with(".exe") { ".exe" } else { "" };
        Some(self.dir.join(format!("yt-dlp{ext}")))
    }

    /// On, and yt-dlp is there to run.
    pub fn ready(&self) -> bool {
        self.saved().on && self.tool_path().is_some_and(|p| p.exists())
    }

    pub fn status(&self, ffmpeg: bool) -> Value {
        let s = self.saved();
        json!({
            "supported": asset().is_some(),
            "on": s.on,
            "ready": self.ready(),
            "installing": self.installing.try_lock().is_err(),
            "version": s.version,
            "checked": s.checked,
            "error": s.error,
            "ffmpeg": ffmpeg,
        })
    }

    pub fn jobs(&self) -> Vec<Job> {
        self.jobs.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    fn job(&self, id: &str, f: impl FnOnce(&mut Job)) {
        let mut jobs = self.jobs.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(j) = jobs.iter_mut().find(|j| j.id == id) {
            f(j);
        }
    }

    /// Fetches the newest yt-dlp if it's missing or older, checking its sum.
    /// Returns the version now installed.
    pub async fn install(&self, releases: &str) -> Result<String, String> {
        let _held = self.installing.lock().await;
        let name = asset().ok_or("yt-dlp doesn't run on this computer")?;
        let dest = self
            .tool_path()
            .ok_or("yt-dlp doesn't run on this computer")?;
        let tag = self.latest_tag(releases).await?;
        let have = self.saved().version;
        self.save(|s| s.checked = now());
        if dest.exists() && have.as_deref().is_some_and(|h| !newer(&tag, h)) {
            return Ok(tag);
        }
        let sums = self
            .fetch(
                &format!("{releases}/download/{tag}/SHA2-256SUMS"),
                1024 * 1024,
            )
            .await?;
        let want = sum_for(&String::from_utf8_lossy(&sums), name)
            .ok_or("the yt-dlp release has no checksum for this computer")?;
        let bytes = self
            .fetch(&format!("{releases}/download/{tag}/{name}"), MAX_TOOL)
            .await?;
        let got = hex::encode(Sha256::digest(&bytes));
        if got != want {
            return Err(
                "the yt-dlp download didn't match its published checksum, so it wasn't used".into(),
            );
        }
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!("{name}.download"));
        std::fs::write(&tmp, &bytes).map_err(|e| format!("couldn't save yt-dlp: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
        }
        std::fs::rename(&tmp, &dest).map_err(|e| format!("couldn't save yt-dlp: {e}"))?;
        self.save(|s| {
            s.version = Some(tag.clone());
            s.error = None;
        });
        tracing::info!("yt-dlp {tag} installed");
        Ok(tag)
    }

    /// The newest release's tag, from where `/latest` redirects to.
    async fn latest_tag(&self, releases: &str) -> Result<String, String> {
        let r = self
            .no_redirect
            .get(format!("{releases}/latest"))
            .send()
            .await
            .map_err(|e| format!("couldn't reach GitHub: {e}"))?;
        let to = r
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .filter(|_| r.status().is_redirection())
            .ok_or_else(|| format!("GitHub didn't say which yt-dlp is newest ({})", r.status()))?;
        tag_of(to).ok_or_else(|| "GitHub didn't say which yt-dlp is newest".into())
    }

    async fn fetch(&self, url: &str, max: usize) -> Result<Vec<u8>, String> {
        let r = self
            .http
            .get(url)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("couldn't download yt-dlp: {e}"))?;
        if r.content_length().is_some_and(|n| n > max as u64) {
            return Err("the yt-dlp download is too big".into());
        }
        let b = r
            .bytes()
            .await
            .map_err(|e| format!("the yt-dlp download was cut off: {e}"))?;
        if b.len() > max {
            return Err("the yt-dlp download is too big".into());
        }
        Ok(b.to_vec())
    }

    /// Turns downloads on (fetching yt-dlp) or off (deleting it).
    pub async fn set_on(&self, on: bool) -> Result<(), String> {
        if !on {
            self.save(|s| {
                s.on = false;
                s.version = None;
                s.error = None;
            });
            if let Some(p) = self.tool_path() {
                let _ = std::fs::remove_file(p);
            }
            let _ = std::fs::remove_dir_all(self.dir.join("yt-dlp-cache"));
            return Ok(());
        }
        if asset().is_none() {
            return Err("yt-dlp doesn't run on this computer".into());
        }
        self.save(|s| s.on = true);
        match self.install(RELEASES).await {
            Ok(_) => Ok(()),
            Err(e) => {
                self.save(|s| s.error = Some(e.clone()));
                Err(e)
            }
        }
    }

    /// Looks for a newer yt-dlp when it's on and a day has passed.
    pub async fn check_daily(&self) {
        let s = self.saved();
        if !s.on || now().saturating_sub(s.checked) < CHECK_EVERY.as_secs() {
            return;
        }
        if let Err(e) = self.install(RELEASES).await {
            tracing::warn!("couldn't update yt-dlp: {e}");
            self.save(|s| s.error = Some(e));
        }
    }
}

/// The tag in a release page address, like `.../releases/tag/2026.10.21`.
pub fn tag_of(url: &str) -> Option<String> {
    let (_, tag) = url.trim_end_matches('/').rsplit_once("/tag/")?;
    (!tag.is_empty()
        && tag.len() < 40
        && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '.'))
    .then(|| tag.to_owned())
}

/// For GitHub only: release files redirect to GitHub's download hosts.
fn client(socks: Option<std::net::SocketAddr>, follow: bool) -> reqwest::Client {
    crate::tls::build(|| {
        let mut b = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(10 * 60))
            .user_agent("FluidMusic (self-hosted music server)")
            .redirect(reqwest::redirect::Policy::custom(move |a| {
                if !follow {
                    return a.stop();
                }
                let ok = a.previous().len() < 5
                    && a.url().scheme() == "https"
                    && a.url().host_str().is_some_and(|h| {
                        h == "github.com"
                            || h == "api.github.com"
                            || h.ends_with(".githubusercontent.com")
                    });
                if ok { a.follow() } else { a.stop() }
            }));
        if let Some(p) = socks
            && let Ok(proxy) = reqwest::Proxy::all(format!("socks5h://{p}"))
        {
            b = b.proxy(proxy);
        }
        b
    })
    .expect("valid client")
}

/// Checks for a newer yt-dlp every hour, updating once a day while it's on.
pub async fn keep_updated(state: AppState) {
    loop {
        state.inner.downloader.check_daily().await;
        tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    }
}

/// A web address yt-dlp may be given: http or https, with a host.
pub fn link_ok(url: &str) -> bool {
    let Ok(u) = reqwest::Url::parse(url.trim()) else {
        return false;
    };
    matches!(u.scheme(), "http" | "https") && u.host_str().is_some_and(|h| !h.is_empty())
}

/// yt-dlp's arguments for one download into `out_dir`.
pub fn args(
    url: &str,
    video: bool,
    out_dir: &Path,
    id: &str,
    cache: &Path,
    ffmpeg: Option<&Path>,
    socks: Option<std::net::SocketAddr>,
) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "--ignore-config".into(),
        "--no-playlist".into(),
        "--no-mtime".into(),
        "--newline".into(),
        "--progress".into(),
        "--progress-template".into(),
        "download:FMPROG %(progress._percent_str)s".into(),
        "--print".into(),
        "after_move:FMDONE %(.{filepath,title,track,artist,creator,uploader,album,genre,webpage_url,extractor_key})j".into(),
        "--max-filesize".into(),
        "4G".into(),
        "--cache-dir".into(),
        cache.to_string_lossy().into_owned(),
        "-o".into(),
        out_dir.join(format!("{id}.%(ext)s")).to_string_lossy().into_owned(),
    ];
    match (video, ffmpeg) {
        (false, _) => {
            // M4A plays everywhere and needs no converting.
            a.push("-f".into());
            a.push(
                "bestaudio[ext=m4a]/bestaudio[acodec^=mp4a]/bestaudio[ext=mp3]/best[ext=mp4]"
                    .into(),
            );
        }
        (true, Some(_)) => {
            a.push("-f".into());
            a.push("bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b".into());
            a.push("--merge-output-format".into());
            a.push("mp4".into());
        }
        (true, None) => {
            // Without ffmpeg only files that already have both picture and sound.
            a.push("-f".into());
            a.push("b[ext=mp4]/b".into());
        }
    }
    if let Some(f) = ffmpeg {
        a.push("--ffmpeg-location".into());
        a.push(f.to_string_lossy().into_owned());
    }
    if let Some(p) = socks {
        a.push("--proxy".into());
        a.push(format!("socks5h://{p}"));
    }
    a.push("--".into());
    a.push(url.trim().to_owned());
    a
}

/// What yt-dlp printed when it finished: the file and its details.
#[derive(Debug, Default, Deserialize, PartialEq)]
pub struct Done {
    pub filepath: Option<String>,
    pub title: Option<String>,
    pub track: Option<String>,
    pub artist: Option<String>,
    pub creator: Option<String>,
    pub uploader: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub webpage_url: Option<String>,
    pub extractor_key: Option<String>,
}

impl Done {
    /// Song title and artist, preferring the site's music details.
    pub fn title_artist(&self) -> (String, String) {
        let title = self
            .track
            .clone()
            .or_else(|| self.title.clone())
            .unwrap_or_default();
        let artist = self
            .artist
            .clone()
            .or_else(|| self.creator.clone())
            .or_else(|| {
                self.uploader
                    .as_ref()
                    .map(|u| u.trim_end_matches(" - Topic").to_owned())
            })
            .unwrap_or_default();
        // "Artist - Title" uploads with no music details.
        if self.track.is_none()
            && self.artist.is_none()
            && let Some((a, t)) = title.split_once(" - ")
        {
            return (t.trim().to_owned(), a.trim().to_owned());
        }
        (title, artist)
    }
}

/// One line of yt-dlp's output: progress, or the finished file.
pub enum Line {
    Progress(f32),
    Done(Box<Done>),
    Other,
}

pub fn parse_line(l: &str) -> Line {
    if let Some(p) = l.strip_prefix("FMPROG ") {
        return p
            .trim()
            .trim_end_matches('%')
            .trim()
            .parse()
            .map(Line::Progress)
            .unwrap_or(Line::Other);
    }
    if let Some(j) = l.strip_prefix("FMDONE ")
        && let Ok(d) = serde_json::from_str::<Done>(j)
    {
        return Line::Done(Box::new(d));
    }
    Line::Other
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/downloads", get(list).post(start))
        .route("/downloads/tool", post(set_tool))
}

async fn list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let d = &s.inner.downloader;
    Ok(Json(json!({
        "tool": d.status(s.inner.ffmpeg.is_some()),
        "jobs": d.jobs(),
    })))
}

#[derive(Deserialize)]
struct SetTool {
    on: Option<bool>,
    /// Look for a newer yt-dlp now.
    #[serde(default)]
    update: bool,
}

async fn set_tool(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<SetTool>,
) -> ApiResult<Json<Value>> {
    let d = &s.inner.downloader;
    if let Some(on) = req.on {
        d.set_on(on).await.map_err(ApiError::bad_request)?;
    } else if req.update {
        if !d.saved().on {
            return Err(ApiError::bad_request("turn downloads on first"));
        }
        if let Err(e) = d.install(RELEASES).await {
            d.save(|s| s.error = Some(e.clone()));
            return Err(ApiError::bad_request(e));
        }
    }
    Ok(Json(d.status(s.inner.ffmpeg.is_some())))
}

#[derive(Deserialize)]
struct Start {
    url: String,
    #[serde(default)]
    video: bool,
}

async fn start(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<Start>,
) -> ApiResult<Json<Job>> {
    let d = &s.inner.downloader;
    if !d.ready() {
        return Err(ApiError::bad_request(
            "turn on downloads in Settings › Sources first",
        ));
    }
    if !link_ok(&req.url) || req.url.len() > 2000 {
        return Err(ApiError::bad_request("that isn't a web link"));
    }
    crate::libfile::add_folder(&s).ok_or_else(|| {
        ApiError::new(
            axum::http::StatusCode::CONFLICT,
            "add a music folder FluidMusic can save to first",
        )
    })?;
    let job = Job {
        id: crate::sync::random_hex()[..12].to_owned(),
        url: req.url.trim().to_owned(),
        video: req.video,
        state: "queued",
        progress: 0.0,
        title: None,
        error: None,
        path: None,
        duplicate: false,
    };
    {
        let mut jobs = d.jobs.lock().unwrap_or_else(|p| p.into_inner());
        jobs.insert(0, job.clone());
        jobs.truncate(KEEP_JOBS);
    }
    let st = s.clone();
    let id = job.id.clone();
    tokio::spawn(async move {
        let d = &st.inner.downloader;
        let _turn = d.running.acquire().await;
        d.job(&id, |j| j.state = "running");
        let r = tokio::time::timeout(JOB_TIMEOUT, run(&st, &id)).await;
        let r = r.unwrap_or_else(|_| Err("it took too long, so it was stopped".into()));
        d.job(&id, |j| match r {
            Ok((path, duplicate)) => {
                j.state = "done";
                j.progress = 100.0;
                j.path = Some(path);
                j.duplicate = duplicate;
            }
            Err(e) => {
                j.state = "failed";
                j.error = Some(e);
            }
        });
    });
    Ok(Json(job))
}

/// Runs one download and files the result. Returns where it went, and
/// whether it was already there.
async fn run(s: &AppState, id: &str) -> Result<(String, bool), String> {
    use tokio::io::AsyncBufReadExt as _;

    let d = &s.inner.downloader;
    let job = d
        .jobs()
        .into_iter()
        .find(|j| j.id == id)
        .ok_or("the download was forgotten")?;
    let tool = d.tool_path().ok_or("yt-dlp doesn't run on this computer")?;
    let folder =
        crate::libfile::add_folder(s).ok_or("add a music folder FluidMusic can save to first")?;
    let incoming = folder.join(fluidmusic_core::portable::DIR).join("incoming");
    tokio::fs::create_dir_all(&incoming)
        .await
        .map_err(|e| e.to_string())?;
    let cache = d.dir.join("yt-dlp-cache");
    let argv = args(
        &job.url,
        job.video,
        &incoming,
        id,
        &cache,
        s.inner.ffmpeg.as_deref(),
        s.inner.config.tor.socks_proxy,
    );
    let mut child = tokio::process::Command::new(&tool)
        .args(&argv)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("couldn't start yt-dlp: {e}"))?;
    let stderr = child.stderr.take();
    let err_task = tokio::spawn(async move {
        let mut last = String::new();
        if let Some(e) = stderr {
            let mut lines = tokio::io::BufReader::new(e).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                if l.starts_with("ERROR:") {
                    last = l;
                }
            }
        }
        last
    });
    let mut done = None;
    if let Some(out) = child.stdout.take() {
        let mut lines = tokio::io::BufReader::new(out).lines();
        while let Ok(Some(l)) = lines.next_line().await {
            match parse_line(&l) {
                Line::Progress(p) => d.job(id, |j| j.progress = p.clamp(0.0, 99.0)),
                Line::Done(x) => {
                    let (t, _) = x.title_artist();
                    d.job(id, |j| j.title = Some(t));
                    done = Some(x);
                }
                Line::Other => {}
            }
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let err = err_task.await.unwrap_or_default();
    let cleanup = || async {
        if let Ok(mut rd) = tokio::fs::read_dir(&incoming).await {
            while let Ok(Some(e)) = rd.next_entry().await {
                if e.file_name().to_string_lossy().starts_with(id) {
                    let _ = tokio::fs::remove_file(e.path()).await;
                }
            }
        }
    };
    let Some(done) = done.filter(|_| status.success()) else {
        cleanup().await;
        let why = err.trim_start_matches("ERROR:").trim();
        return Err(if why.is_empty() {
            "yt-dlp couldn't download that".into()
        } else {
            friendly(why)
        });
    };
    let file = done
        .filepath
        .as_deref()
        .map(PathBuf::from)
        .filter(|p| p.starts_with(&incoming) && p.exists())
        .ok_or("yt-dlp didn't say where it saved the file")?;
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let (title, artist) = done.title_artist();
    if job.video {
        if !fluidmusic_core::scan::is_video_file(&file) {
            cleanup().await;
            return Err("that site only offered a video format FluidMusic can't play".into());
        }
        let name = if artist.is_empty() {
            title.clone()
        } else {
            format!("{artist} - {title}")
        };
        let r = file_video(s, &folder, &file, &name).await;
        cleanup().await;
        return r.map(|p| (p, false));
    }
    if !fluidmusic_core::scan::is_audio_file(&file) {
        cleanup().await;
        return Err(
            "that site only offered a sound format FluidMusic can't keep without ffmpeg".into(),
        );
    }
    let meta = crate::discover::SongMeta {
        title: title.clone(),
        artist,
        genre: done.genre.clone(),
        source: done.extractor_key.clone().unwrap_or_else(|| "Web".into()),
        license: String::new(),
        page: done.webpage_url.clone(),
    };
    // Named by its title: a file with no title tag is read by its name.
    let name = format!("{}.{ext}", crate::libfile::safe_name(&title, "Song"));
    let named_dir = incoming.join(id);
    tokio::fs::create_dir_all(&named_dir)
        .await
        .map_err(|e| e.to_string())?;
    let named = named_dir.join(&name);
    tokio::fs::rename(&file, &named)
        .await
        .map_err(|e| format!("couldn't save the song: {e}"))?;
    let r = crate::api_library::file_added(s, &folder, &named, &name, Some(meta)).await;
    let _ = tokio::fs::remove_dir_all(&named_dir).await;
    cleanup().await;
    let (_, Json(v)) = r.map_err(|e| e.message)?;
    Ok((
        v.get("path")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        v.get("duplicate").and_then(Value::as_bool).unwrap_or(false),
    ))
}

/// Moves a video into the music folder's "Music videos" folder as `name`,
/// and scans so it shows up. Returns where it went, from the music folder.
pub(crate) async fn file_video(
    s: &AppState,
    folder: &Path,
    file: &Path,
    name: &str,
) -> Result<String, String> {
    let ext = file
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_else(|| "mp4".into());
    let name = crate::libfile::safe_name(name, "Video");
    let dir = folder.join("Music videos");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| e.to_string())?;
    let dest = crate::libfile::free_path(&dir.join(format!("{name}.{ext}")));
    tokio::fs::rename(file, &dest)
        .await
        .map_err(|e| format!("couldn't save the video: {e}"))?;
    if let Err(e) = crate::api::run_scan(s).await {
        tracing::warn!("scan after adding a video failed: {}", e.message);
    }
    let shown = dest.strip_prefix(folder).unwrap_or(&dest);
    Ok(shown.to_string_lossy().into_owned())
}

/// yt-dlp's error, said plainly where it's a common one.
fn friendly(e: &str) -> String {
    let l = e.to_ascii_lowercase();
    if l.contains("unsupported url") {
        "yt-dlp doesn't know that site".into()
    } else if l.contains("sign in") || l.contains("login") || l.contains("private") {
        "that needs an account, so it can't be downloaded".into()
    } else if l.contains("drm") {
        "that's protected (DRM), so it can't be downloaded".into()
    } else if l.contains("geo") || l.contains("not available in your country") {
        "that isn't available where this server is".into()
    } else if l.contains("requested format is not available") {
        "that site didn't offer a format FluidMusic can save".into()
    } else {
        e.chars().take(300).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_sum() {
        let sums = "aaaa  yt-dlp\n\
            0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef  yt-dlp_linux\n\
            fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210 *yt-dlp.exe\n";
        assert_eq!(
            sum_for(sums, "yt-dlp_linux").as_deref(),
            Some("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
        );
        assert!(sum_for(sums, "yt-dlp.exe").is_some());
        assert_eq!(sum_for(sums, "yt-dlp"), None, "too short to be a sum");
        assert_eq!(sum_for(sums, "yt-dlp_macos"), None);
    }

    #[test]
    fn reads_the_tag() {
        assert_eq!(
            tag_of("https://github.com/yt-dlp/yt-dlp/releases/tag/2026.10.21").as_deref(),
            Some("2026.10.21")
        );
        assert_eq!(tag_of("https://github.com/yt-dlp/yt-dlp/releases"), None);
        assert_eq!(tag_of("https://x/tag/../../evil"), None);
    }

    /// The whole fetch against a stand-in for GitHub: a good file is kept,
    /// a file that doesn't match its sum isn't.
    #[tokio::test]
    async fn installs_only_a_matching_file() {
        use axum::http::{HeaderMap, StatusCode, header};
        let Some(name) = asset() else { return };
        let good = b"#!/bin/sh\necho yt-dlp\n".to_vec();
        let sum = hex::encode(Sha256::digest(&good));
        let bad = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let app = {
            let (good, bad) = (good.clone(), bad.clone());
            let name = name.to_owned();
            Router::new()
                .route(
                    "/r/latest",
                    get(|| async {
                        let mut h = HeaderMap::new();
                        h.insert(header::LOCATION, "/r/tag/2026.10.21".parse().unwrap());
                        (StatusCode::FOUND, h)
                    }),
                )
                .route(
                    "/r/download/2026.10.21/SHA2-256SUMS",
                    get(move || async move { format!("{sum}  {name}\n") }),
                )
                .route(
                    "/r/download/2026.10.21/{file}",
                    get(move || async move {
                        if bad.load(std::sync::atomic::Ordering::SeqCst) {
                            b"tampered".to_vec()
                        } else {
                            good
                        }
                    }),
                )
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/r", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });

        let dir = std::env::temp_dir().join(format!("fm-ytdlp-{}", crate::sync::random_hex()));
        bad.store(true, std::sync::atomic::Ordering::SeqCst);
        let d = Downloader::load(&dir, None);
        let e = d.install(&base).await.unwrap_err();
        assert!(e.contains("checksum"), "{e}");
        assert!(!d.tool_path().unwrap().exists());

        bad.store(false, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(d.install(&base).await.unwrap(), "2026.10.21");
        assert_eq!(std::fs::read(d.tool_path().unwrap()).unwrap(), good);
        assert_eq!(d.saved().version.as_deref(), Some("2026.10.21"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn release_order() {
        assert!(newer("2026.10.21", "2026.9.30"));
        assert!(newer("2026.10.21.1", "2026.10.21"));
        assert!(!newer("2026.10.21", "2026.10.21"));
        assert!(!newer("2025.12.01", "2026.01.01"));
    }

    #[test]
    fn this_computer_has_a_yt_dlp() {
        if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
            assert!(asset().unwrap().starts_with("yt-dlp_"));
        }
    }

    #[test]
    fn only_web_links() {
        assert!(link_ok("https://www.youtube.com/watch?v=abc"));
        assert!(link_ok(" http://bandcamp.com/x "));
        assert!(!link_ok("file:///etc/passwd"));
        assert!(!link_ok("--exec=rm"));
        assert!(!link_ok("not a link"));
    }

    #[test]
    fn the_link_comes_after_the_options() {
        let a = args(
            "https://x.example/v",
            false,
            Path::new("/m/in"),
            "abc",
            Path::new("/c"),
            None,
            None,
        );
        let n = a.len();
        assert_eq!(a[n - 2], "--");
        assert_eq!(a[n - 1], "https://x.example/v");
        assert!(a.iter().any(|x| x.starts_with("bestaudio[ext=m4a]")));
        let v = args(
            "https://x.example/v",
            true,
            Path::new("/m/in"),
            "abc",
            Path::new("/c"),
            Some(Path::new("/usr/bin/ffmpeg")),
            None,
        );
        assert!(v.iter().any(|x| x == "--merge-output-format"));
    }

    #[test]
    fn reads_its_output() {
        assert!(
            matches!(parse_line("FMPROG  42.5%"), Line::Progress(p) if (p - 42.5).abs() < 0.01)
        );
        let Line::Done(d) = parse_line(
            r#"FMDONE {"filepath": "/m/in/abc.m4a", "title": "Daft Punk - One More Time", "uploader": "Daft Punk - Topic"}"#,
        ) else {
            panic!("not read");
        };
        assert_eq!(d.filepath.as_deref(), Some("/m/in/abc.m4a"));
        assert_eq!(
            d.title_artist(),
            ("One More Time".to_owned(), "Daft Punk".to_owned())
        );
        let d = Done {
            title: Some("Song".into()),
            track: Some("Song".into()),
            artist: Some("Band".into()),
            ..Default::default()
        };
        assert_eq!(d.title_artist(), ("Song".to_owned(), "Band".to_owned()));
        assert!(matches!(parse_line("[youtube] abc"), Line::Other));
    }
}
