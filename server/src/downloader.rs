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
//! YouTube only hands out most videos to a yt-dlp that can solve its
//! JavaScript checks, which needs a JavaScript runtime. yt-dlp is told about
//! Deno, Node.js or QuickJS when the computer has one. When it has none,
//! turning downloads on also fetches Deno from its GitHub releases, checked
//! against its published SHA-256 sum, and keeps it next to yt-dlp.
//!
//! Songs are saved as M4A (no ffmpeg needed) and filed like any other added
//! song. Videos go to the "Music videos" folder; above 360p they need ffmpeg
//! to join the picture and the sound, which the server uses when it has one.
//!
//! Not on Android or iOS: the Android app runs yt-dlp itself (see the app's
//! Downloader.kt), and iOS can't run it.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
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
/// Deno's releases, for a computer with no JavaScript runtime.
pub const DENO_RELEASES: &str = "https://github.com/denoland/deno/releases";
const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_TOOL: usize = 200 * 1024 * 1024;
const KEEP_JOBS: usize = 30;
/// Failed downloads kept, so a long list can be tried again.
const KEEP_FAILED: usize = 1000;
/// What a download that was stopped says.
const STOPPED: &str = "stopped";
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

/// Deno's release file for this computer, or None where there's none
/// (Deno is only built for glibc on Linux).
pub fn deno_asset() -> Option<&'static str> {
    if cfg!(any(
        target_os = "android",
        target_os = "ios",
        target_env = "musl"
    )) {
        return None;
    }
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("deno-x86_64-pc-windows-msvc.zip"),
        ("windows", "aarch64") => Some("deno-aarch64-pc-windows-msvc.zip"),
        ("macos", "x86_64") => Some("deno-x86_64-apple-darwin.zip"),
        ("macos", "aarch64") => Some("deno-aarch64-apple-darwin.zip"),
        ("linux", "x86_64") => Some("deno-x86_64-unknown-linux-gnu.zip"),
        ("linux", "aarch64") => Some("deno-aarch64-unknown-linux-gnu.zip"),
        _ => None,
    }
}

/// The SHA-256 in a single-file sums file: `shasum` output, or PowerShell's
/// `Get-FileHash | Format-List` (which Deno's Windows builds publish).
pub fn only_sum(text: &str) -> Option<String> {
    text.split(|c: char| c.is_whitespace() || c == ':')
        .find(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_ascii_lowercase)
}

/// The program `name` from a zip file, at most `max` bytes.
pub fn unzip_one(zip: &[u8], name: &str, max: u64) -> Result<Vec<u8>, String> {
    use std::io::Read as _;
    let mut a = zip::ZipArchive::new(std::io::Cursor::new(zip))
        .map_err(|e| format!("the Deno download isn't a zip file: {e}"))?;
    let f = a
        .by_name(name)
        .map_err(|_| format!("the Deno download has no {name}"))?;
    if f.size() > max {
        return Err("the Deno download is too big".into());
    }
    let mut out = Vec::with_capacity(f.size() as usize);
    f.take(max + 1)
        .read_to_end(&mut out)
        .map_err(|e| format!("couldn't unpack Deno: {e}"))?;
    if out.len() as u64 > max {
        return Err("the Deno download is too big".into());
    }
    Ok(out)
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

/// True when release tag `a` (like 2026.10.21, 2026.10.21.1 or v2.6.5) is
/// newer than `b`.
pub fn newer(a: &str, b: &str) -> bool {
    let nums = |s: &str| -> Vec<u64> {
        s.trim_start_matches('v')
            .split('.')
            .map(|p| p.parse().unwrap_or(0))
            .collect()
    };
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
    /// The Deno fetched for a computer with no JavaScript runtime.
    #[serde(default)]
    deno: Option<String>,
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
    /// The song asked for by name. `url` is empty until it's found.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wanted: Option<Named>,
}

/// A song asked for by its name, not by a page yt-dlp can read.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Named {
    pub title: String,
    pub artist: Option<String>,
    pub ms: Option<u64>,
    /// Its page where the app found it (Deezer), so the app knows it again.
    pub page: Option<String>,
}

/// A download as it's kept on disk, so a restart picks up where it was.
#[derive(Debug, Serialize, Deserialize)]
struct KeptJob {
    id: String,
    url: String,
    #[serde(default)]
    video: bool,
    #[serde(default)]
    title: Option<String>,
    /// Why it failed. One without it is still to come.
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    wanted: Option<Named>,
}

/// The downloads that haven't worked yet, newest first.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Kept {
    #[serde(default)]
    paused: bool,
    #[serde(default)]
    jobs: Vec<KeptJob>,
}

/// yt-dlp on this server, and the downloads it's running.
pub struct Downloader {
    dir: PathBuf,
    saved: Mutex<Saved>,
    jobs: Mutex<Vec<Job>>,
    /// Downloads someone stopped that haven't noticed yet.
    stopping: Mutex<HashSet<String>>,
    /// Told whenever `stopping` grows or `paused` changes.
    stopped: tokio::sync::Notify,
    /// Someone stopped the downloads for now: they wait until they're
    /// continued, also over a restart.
    paused: AtomicBool,
    /// The list changed since it was last written.
    changed: tokio::sync::Notify,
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
            stopping: Mutex::new(HashSet::new()),
            stopped: tokio::sync::Notify::new(),
            paused: AtomicBool::new(false),
            changed: tokio::sync::Notify::new(),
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

    /// yt-dlp's cache (it keeps what it learned about sites there).
    pub fn cache_dir(&self) -> PathBuf {
        self.dir.join("yt-dlp-cache")
    }

    pub fn tool_path(&self) -> Option<PathBuf> {
        let name = asset()?;
        let ext = if name.ends_with(".exe") { ".exe" } else { "" };
        Some(self.dir.join(format!("yt-dlp{ext}")))
    }

    /// Where a fetched Deno is kept.
    fn deno_path(&self) -> PathBuf {
        self.dir
            .join(format!("deno{}", std::env::consts::EXE_SUFFIX))
    }

    /// The JavaScript runtime yt-dlp should use for YouTube's checks: the
    /// computer's own Deno, Node.js or QuickJS, else the fetched Deno.
    pub fn js_runtime(&self) -> Option<(&'static str, PathBuf)> {
        host_js_runtime().or_else(|| {
            let p = self.deno_path();
            p.is_file().then_some(("deno", p))
        })
    }

    /// Arguments every yt-dlp run gets: the JavaScript runtime to use.
    pub fn common_args(&self) -> Vec<String> {
        match self.js_runtime() {
            Some((name, path)) => vec![
                "--js-runtimes".into(),
                format!("{name}:{}", path.to_string_lossy()),
            ],
            None => Vec::new(),
        }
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
            "js_runtime": self.js_runtime().map(|(n, _)| n),
        })
    }

    pub fn jobs(&self) -> Vec<Job> {
        self.jobs.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// Puts a download at the top of the list. Finished ones are forgotten
    /// after a while; ones still to come never are, however long a playlist is.
    fn remember(&self, job: Job) {
        let mut jobs = self.jobs.lock().unwrap_or_else(|p| p.into_inner());
        jobs.insert(0, job);
        let (mut done, mut failed) = (0, 0);
        jobs.retain(|j| match j.state {
            "queued" | "running" => true,
            "failed" => {
                failed += 1;
                failed <= KEEP_FAILED
            }
            _ => {
                done += 1;
                done <= KEEP_JOBS
            }
        });
        drop(jobs);
        self.changed.notify_one();
    }

    fn kept_path(&self) -> PathBuf {
        self.dir.join("downloads.json")
    }

    /// Writes down what hasn't worked yet.
    fn write_kept(&self) {
        let jobs = self.jobs();
        let kept = Kept {
            paused: self.is_paused(),
            jobs: jobs
                .into_iter()
                .filter(|j| j.state != "done")
                .map(|j| KeptJob {
                    error: (j.state == "failed").then(|| j.error.unwrap_or_default()),
                    id: j.id,
                    url: j.url,
                    video: j.video,
                    title: j.title,
                    wanted: j.wanted,
                })
                .collect(),
        };
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(b) = serde_json::to_vec(&kept) {
            let tmp = self.dir.join("downloads.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.kept_path());
            }
        }
    }

    /// Puts back what a restart interrupted. Returns how many there are to run.
    fn read_kept(&self) -> usize {
        let Some(kept) = std::fs::read(self.kept_path())
            .ok()
            .and_then(|b| serde_json::from_slice::<Kept>(&b).ok())
        else {
            return 0;
        };
        self.paused.store(kept.paused, Ordering::SeqCst);
        let mut todo = 0;
        for k in kept.jobs.into_iter().rev() {
            let mut job = new_job(&k.url, k.video, k.title, k.wanted);
            job.id = k.id;
            if k.error.is_some() {
                job.state = "failed";
                job.error = k.error;
            } else {
                todo += 1;
            }
            self.remember(job);
        }
        todo
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    /// Stops every download for now, or lets them go on. The one that was
    /// running starts over.
    fn pause(&self, on: bool) {
        self.paused.store(on, Ordering::SeqCst);
        self.stopped.notify_waiters();
        self.changed.notify_one();
    }

    /// Marks the one waiting longest as running, once downloads may run.
    /// None when nothing is waiting.
    async fn next_in_line(&self) -> Option<String> {
        loop {
            let told = self.stopped.notified();
            {
                let mut jobs = self.jobs.lock().unwrap_or_else(|p| p.into_inner());
                // The newest is first.
                let next = jobs.iter_mut().rfind(|j| j.state == "queued")?;
                if !self.is_paused() {
                    next.state = "running";
                    return Some(next.id.clone());
                }
            }
            told.await;
        }
    }

    /// Takes the failed ones off the list, to be started again. The first
    /// that was asked for comes first.
    fn take_failed(&self) -> Vec<Job> {
        let mut jobs = self.jobs.lock().unwrap_or_else(|p| p.into_inner());
        let (failed, rest) = jobs.drain(..).partition(|j| j.state == "failed");
        *jobs = rest;
        let mut failed: Vec<Job> = failed;
        failed.reverse();
        failed
    }

    /// Takes a download off the list, stopping it if it hasn't finished.
    /// False when there's no such download.
    fn remove(&self, id: &str) -> bool {
        let mut jobs = self.jobs.lock().unwrap_or_else(|p| p.into_inner());
        let Some(i) = jobs.iter().position(|j| j.id == id) else {
            return false;
        };
        let job = jobs.remove(i);
        drop(jobs);
        self.changed.notify_one();
        if job.state == "running" {
            self.stopping
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .insert(job.id);
            self.stopped.notify_waiters();
        }
        true
    }

    /// Takes every download that hasn't finished off the list and stops it, or
    /// takes the failed ones off. Returns how many there were.
    fn remove_all(&self, failed: bool) -> usize {
        // The newest first, so the next in line doesn't start meanwhile.
        let ids: Vec<String> = self
            .jobs()
            .into_iter()
            .filter(|j| match j.state {
                "failed" => failed,
                "queued" | "running" => !failed,
                _ => false,
            })
            .map(|j| j.id)
            .collect();
        ids.iter().filter(|id| self.remove(id)).count()
    }

    fn is_stopping(&self, id: &str) -> bool {
        self.stopping
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .contains(id)
    }

    /// Waits until someone stops this download, or all of them for now.
    async fn until_stopped(&self, id: &str) {
        loop {
            // Made before looking, so a stop in between isn't missed.
            let told = self.stopped.notified();
            if self.is_stopping(id) || self.is_paused() {
                return;
            }
            told.await;
        }
    }

    fn job(&self, id: &str, f: impl FnOnce(&mut Job)) {
        let mut jobs = self.jobs.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(j) = jobs.iter_mut().find(|j| j.id == id) {
            let was = j.state;
            f(j);
            if j.state != was {
                self.changed.notify_one();
            }
        }
    }

    /// Fetches the newest yt-dlp if it's missing or older, checking its sum.
    /// Returns the version now installed.
    pub async fn install(&self, releases: &str) -> Result<String, String> {
        let _held = self.installing.lock().await;
        let tag = self.install_ytdlp(releases).await?;
        if host_js_runtime().is_none() {
            // Downloads still work for some videos without it, so a failure
            // here is noted but doesn't turn them off.
            if let Err(e) = self.install_deno(DENO_RELEASES).await {
                tracing::warn!("couldn't get Deno: {e}");
                self.save(|s| {
                    s.error = Some(format!(
                        "couldn't get Deno, so some YouTube videos may fail: {e}"
                    ))
                });
            }
        }
        Ok(tag)
    }

    async fn install_ytdlp(&self, releases: &str) -> Result<String, String> {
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

    /// Fetches the newest Deno if it's missing or older, checking its sum.
    async fn install_deno(&self, releases: &str) -> Result<(), String> {
        let Some(name) = deno_asset() else {
            return Ok(());
        };
        let dest = self.deno_path();
        let tag = self.latest_tag(releases).await?;
        let have = self.saved().deno;
        if dest.exists() && have.as_deref().is_some_and(|h| !newer(&tag, h)) {
            return Ok(());
        }
        let sums = self
            .fetch(
                &format!("{releases}/download/{tag}/{name}.sha256sum"),
                64 * 1024,
            )
            .await?;
        let want = only_sum(&String::from_utf8_lossy(&sums))
            .ok_or("the Deno release has no checksum for this computer")?;
        let zip = self
            .fetch(&format!("{releases}/download/{tag}/{name}"), MAX_TOOL)
            .await?;
        if hex::encode(Sha256::digest(&zip)) != want {
            return Err(
                "the Deno download didn't match its published checksum, so it wasn't used".into(),
            );
        }
        let exe = format!("deno{}", std::env::consts::EXE_SUFFIX);
        let bytes = unzip_one(&zip, &exe, MAX_TOOL as u64)?;
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let tmp = self.dir.join(format!("{exe}.download"));
        std::fs::write(&tmp, &bytes).map_err(|e| format!("couldn't save Deno: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755));
        }
        std::fs::rename(&tmp, &dest).map_err(|e| format!("couldn't save Deno: {e}"))?;
        self.save(|s| s.deno = Some(tag.clone()));
        tracing::info!("Deno {tag} installed for yt-dlp");
        Ok(())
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
                s.deno = None;
            });
            if let Some(p) = self.tool_path() {
                let _ = std::fs::remove_file(p);
            }
            let _ = std::fs::remove_file(self.deno_path());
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

/// A JavaScript runtime on this computer that yt-dlp can use, in yt-dlp's
/// order of preference. (Bun is left out: yt-dlp only supports a few of
/// its versions.)
fn host_js_runtime() -> Option<(&'static str, PathBuf)> {
    [("deno", "deno"), ("node", "node"), ("quickjs", "qjs")]
        .into_iter()
        .find_map(|(name, exe)| crate::host::find(exe).map(|p| (name, p)))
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
pub(crate) fn client(socks: Option<std::net::SocketAddr>, follow: bool) -> reqwest::Client {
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

/// Goes on with the downloads a restart interrupted, then keeps the list on
/// disk as it changes.
pub async fn keep_going(state: AppState) {
    for _ in 0..state.inner.downloader.read_kept() {
        spawn(&state);
    }
    loop {
        state.inner.downloader.changed.notified().await;
        // A long playlist changes it a lot at once.
        tokio::time::sleep(Duration::from_millis(500)).await;
        state.inner.downloader.write_kept();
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
#[allow(clippy::too_many_arguments)]
pub fn args(
    url: &str,
    video: bool,
    out_dir: &Path,
    id: &str,
    cache: &Path,
    ffmpeg: Option<&Path>,
    socks: Option<std::net::SocketAddr>,
    common: &[String],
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
        "after_move:FMDONE %(.{filepath,id,title,track,artist,artists,creator,creators,album,album_artist,genre,genres,track_number,disc_number,channel,uploader,release_year,release_date,upload_date,thumbnail,thumbnails,webpage_url,extractor_key})j".into(),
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
    a.extend(common.iter().cloned());
    a.push("--".into());
    a.push(url.trim().to_owned());
    a
}

/// What yt-dlp printed when it finished: the file and its details.
#[derive(Debug, Default, Deserialize, PartialEq)]
pub struct Done {
    pub filepath: Option<String>,
    #[serde(flatten)]
    pub info: crate::source::SourceInfo,
}

impl Done {
    /// Song title and artist (see [`crate::source::SourceInfo::title_artist`]).
    pub fn title_artist(&self) -> (String, String) {
        self.info.title_artist()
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
        .route("/downloads", get(list).post(start).delete(remove_all))
        .route("/downloads/{id}", axum::routing::delete(remove))
        .route("/downloads/playlist", post(start_playlist))
        .route("/downloads/songs", post(start_songs))
        .route("/downloads/tool", post(set_tool))
        .route("/downloads/pause", post(set_paused))
        .route("/downloads/retry", post(retry_failed))
}

async fn list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let d = &s.inner.downloader;
    Ok(Json(json!({
        "tool": d.status(s.inner.ffmpeg.is_some()),
        "jobs": d.jobs(),
        "paused": d.is_paused(),
    })))
}

#[derive(Deserialize)]
struct SetPaused {
    paused: bool,
}

/// Stops the downloads for now, or goes on with them.
async fn set_paused(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<SetPaused>,
) -> Json<Value> {
    s.inner.downloader.pause(req.paused);
    Json(json!({ "paused": req.paused }))
}

/// Starts every failed download again.
async fn retry_failed(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    can_start(&s, None)?;
    let have = Have::read(&s, false).await?;
    let failed = s.inner.downloader.take_failed();
    let count = failed.len();
    for j in failed {
        // One that wasn't found, or was found by name, is looked for again.
        let url = if j.wanted.is_some() { "" } else { &j.url };
        let job = new_job(url, j.video, j.title, j.wanted);
        check_and_begin(&s, &have, job);
    }
    Ok(Json(json!({ "count": count })))
}

/// Stops a download, or takes a finished one off the list. Songs already
/// saved stay in the library.
async fn remove(
    _: Admin,
    State(s): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> ApiResult<Json<Value>> {
    if !s.inner.downloader.remove(&id) {
        return Err(ApiError::not_found("download"));
    }
    Ok(Json(json!({ "removed": true })))
}

#[derive(Deserialize)]
struct Which {
    /// Clear the failed ones, instead of stopping the ones still to come.
    #[serde(default)]
    failed: bool,
}

/// Stops every download that hasn't finished, or clears the failed ones.
async fn remove_all(
    _: Admin,
    State(s): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<Which>,
) -> Json<Value> {
    Json(json!({ "removed": s.inner.downloader.remove_all(q.failed) }))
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
    can_start(&s, Some(&req.url))?;
    // Opened from a playlist that's an album here: the song goes on it.
    if !req.video
        && let Some(key) = crate::playlist_albums::list_key(&req.url)
    {
        crate::playlist_albums::learn(&s, key, &[req.url.as_str()]).await?;
    }
    let have = Have::read(&s, req.video).await?;
    Ok(Json(queue(&s, &have, req.url.trim(), req.video, None)))
}

/// What's in the library and what was deleted from it, read once however many
/// songs are about to download.
#[derive(Default)]
struct Have {
    /// Title and path of each song, by the page it came from.
    songs: HashMap<String, (Option<String>, String)>,
    blocked: Vec<fluidmusic_core::db::BlockedSong>,
}

impl Have {
    /// Nothing for a video: a saved song doesn't stand in for it.
    async fn read(s: &AppState, video: bool) -> ApiResult<Self> {
        if video {
            return Ok(Self::default());
        }
        let library = s.with_library(|l| l.tracks(u32::MAX, 0)).await?;
        let mut songs = HashMap::new();
        // Songs that stand for another page's, on an album made from a playlist.
        let links = crate::playlist_albums::Links::read(s).await?;
        let by_id: HashMap<i64, _> = library.iter().map(|t| (t.id, &t.track)).collect();
        for (page, id) in links.stand_ins() {
            if let Some(t) = by_id.get(&id) {
                let path = t.path.to_string_lossy().into_owned();
                songs.insert(page.to_owned(), (t.title.clone(), path));
            }
        }
        for t in library {
            if let Some(k) = t.track.source.as_deref().and_then(crate::owned::source_key) {
                songs.entry(k).or_insert_with(|| {
                    let path = t.track.path.to_string_lossy().into_owned();
                    (t.track.title, path)
                });
            }
        }
        let blocked = s.with_library(|l| l.blocked()).await?;
        Ok(Self { songs, blocked })
    }
}

/// Downloads can start: yt-dlp is on, the link (if there is one) is a web
/// link, and there's a music folder to save to.
fn can_start(s: &AppState, url: Option<&str>) -> ApiResult<()> {
    if !s.inner.downloader.ready() {
        return Err(ApiError::bad_request(
            "turn on downloads in Settings › Sources first",
        ));
    }
    if url.is_some_and(|u| !link_ok(u) || u.len() > 2000) {
        return Err(ApiError::bad_request("that isn't a web link"));
    }
    crate::libfile::add_folder(s).ok_or_else(|| {
        ApiError::new(
            axum::http::StatusCode::CONFLICT,
            "add a music folder FluidMusic can save to first",
        )
    })?;
    Ok(())
}

fn new_job(url: &str, video: bool, title: Option<String>, wanted: Option<Named>) -> Job {
    Job {
        id: crate::sync::random_hex()[..12].to_owned(),
        url: url.trim().to_owned(),
        video,
        state: "queued",
        progress: 0.0,
        title,
        error: None,
        path: None,
        duplicate: false,
        wanted,
    }
}

/// Adds one download to the list and starts it when its turn comes. A song
/// already downloaded from the same page is marked done straight away.
fn queue(s: &AppState, have: &Have, url: &str, video: bool, title: Option<String>) -> Job {
    check_and_begin(s, have, new_job(url, video, title, None))
}

fn check_and_begin(s: &AppState, have: &Have, mut job: Job) -> Job {
    let d = &s.inner.downloader;
    if !job.video {
        let key = crate::owned::source_key(&job.url);
        if let Some((title, path)) = key.and_then(|k| have.songs.get(&k)) {
            job.state = "done";
            job.progress = 100.0;
            job.duplicate = true;
            job.title = title.clone();
            job.path = Some(path.clone());
            d.remember(job.clone());
            return job;
        }
        if let Some(b) = crate::delete::find_blocked(&have.blocked, Some(&job.url), "", "", 0) {
            job.state = "failed";
            job.error = Some(crate::delete::refusal(b));
            job.title = b.title.clone().or(job.title);
            d.remember(job.clone());
            return job;
        }
    }
    begin(s, job)
}

/// Puts a download on the list, to run when its turn comes.
fn begin(s: &AppState, job: Job) -> Job {
    s.inner.downloader.remember(job.clone());
    spawn(s);
    job
}

/// Runs one download from the list when its turn comes: whichever has waited
/// longest by then.
fn spawn(s: &AppState) {
    let st = s.clone();
    tokio::spawn(async move {
        let d = &st.inner.downloader;
        let _turn = d.running.acquire().await;
        let (id, r) = loop {
            let Some(id) = d.next_in_line().await else {
                return;
            };
            let r = tokio::time::timeout(JOB_TIMEOUT, run(&st, &id))
                .await
                .unwrap_or_else(|_| Err("it took too long, so it was stopped".into()));
            if !r.as_ref().is_err_and(|e| e == STOPPED) || d.is_stopping(&id) {
                break (id, r);
            }
            // Stopped for now, not taken off the list: it's still the next.
            d.job(&id, |j| {
                j.state = "queued";
                j.progress = 0.0;
            });
        };
        d.stopping
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id);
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
}

/// The most songs one playlist download adds: as many as a playlist's page
/// lists (see `external::PLAYLIST_SONGS`).
const PLAYLIST_MAX: usize = crate::external::PLAYLIST_SONGS;

/// Every song of a playlist (a YouTube playlist, a SoundCloud set, a
/// Bandcamp album…): each becomes its own download, and songs you already
/// have are skipped.
async fn start_playlist(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<Start>,
) -> ApiResult<Json<Value>> {
    can_start(&s, Some(&req.url))?;
    let d = &s.inner.downloader;
    let tool = d
        .tool_path()
        .ok_or_else(|| ApiError::bad_request("yt-dlp doesn't run on this computer"))?;
    let mut argv = vec![
        "--ignore-config".to_owned(),
        "--flat-playlist".into(),
        "--yes-playlist".into(),
        "-J".into(),
        "--playlist-end".into(),
        PLAYLIST_MAX.to_string(),
    ];
    if let Some(p) = s.inner.config.tor.socks_proxy {
        argv.push("--proxy".into());
        argv.push(format!("socks5h://{p}"));
    }
    argv.extend(d.common_args());
    argv.push("--".into());
    argv.push(req.url.trim().to_owned());
    let out = tokio::time::timeout(
        Duration::from_secs(120),
        crate::host::command(&tool)
            .args(&argv)
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| ApiError::bad_request("reading the playlist took too long"))?
    .map_err(|e| ApiError::bad_request(format!("couldn't start yt-dlp: {e}")))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let why = err
            .lines()
            .rfind(|l| l.starts_with("ERROR:"))
            .map(|l| friendly(l.trim_start_matches("ERROR:").trim()))
            .unwrap_or_else(|| "yt-dlp couldn't read that playlist".into());
        return Err(ApiError::bad_request(why));
    }
    let info: Value = serde_json::from_slice(&out.stdout)
        .map_err(|_| ApiError::bad_request("yt-dlp sent something unexpected"))?;
    let list = playlist_entries(&info);
    if list.is_empty() {
        return Err(ApiError::bad_request(
            "that playlist has no songs FluidMusic can download",
        ));
    }
    // A playlist that was made an album here: its new songs go on that album.
    let album = if req.video {
        None
    } else {
        let pages: Vec<&str> = list.iter().map(|(u, _)| u.as_str()).collect();
        crate::playlist_albums::add_songs(&s, &req.url, &pages).await?
    };
    let library = Have::read(&s, req.video).await?;
    let jobs: Vec<Job> = list
        .into_iter()
        .map(|(url, title)| queue(&s, &library, &url, req.video, title))
        .collect();
    let have = jobs.iter().filter(|j| j.duplicate).count();
    Ok(Json(serde_json::json!({
        "title": info.get("title").and_then(Value::as_str),
        "count": jobs.len(),
        "already": have,
        // How long the playlist is, which can be more than was added.
        "total": info.get("playlist_count").and_then(Value::as_u64),
        "jobs": jobs,
        "album": album,
    })))
}

/// The most songs one request adds: everything by nearly any artist.
pub const SONGS_MAX: usize = 1000;

#[derive(Deserialize)]
struct SongToGet {
    #[serde(flatten)]
    song: crate::external::Wanted,
    /// Its page where the app found it, given back with the download.
    #[serde(default)]
    page: Option<String>,
}

#[derive(Deserialize)]
struct StartSongs {
    songs: Vec<SongToGet>,
}

/// Several songs at once: the ones picked in a search, or everything by an
/// artist. A song with no page to download from is found by its name when its
/// turn comes. Songs you have, or that are on their way, are skipped.
async fn start_songs(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<StartSongs>,
) -> ApiResult<Json<Value>> {
    can_start(&s, None)?;
    if req.songs.len() > SONGS_MAX {
        return Err(ApiError::bad_request(format!(
            "that's more than {SONGS_MAX} songs at once"
        )));
    }
    let too_long = |x: &Option<String>| x.as_ref().is_some_and(|x| x.len() > 2000);
    let bad = req.songs.iter().any(|x| {
        let w = &x.song;
        w.title.len() > 1000 || too_long(&w.artist) || too_long(&w.url) || too_long(&x.page)
    });
    if bad {
        return Err(ApiError::bad_request("one of those songs isn't right"));
    }
    let by_name = |w: &crate::external::Wanted| page_of(w).is_none() && !w.title.trim().is_empty();
    if req.songs.iter().any(|x| by_name(&x.song)) && !s.inner.config.lookups.external {
        return Err(ApiError::bad_request(
            "searching YouTube is turned off on this server, so songs can't be found by name",
        ));
    }
    let have = Have::read(&s, false).await?;
    let library = s.with_library(|l| l.tracks(u32::MAX, 0)).await?;
    let mut named: HashMap<String, Vec<fluidmusic_core::db::TrackRow>> = HashMap::new();
    for t in library {
        let k = crate::owned::song_key(t.track.title.as_deref().unwrap_or_default());
        named.entry(k).or_default().push(t);
    }
    let mut coming: HashSet<String> = s
        .inner
        .downloader
        .jobs()
        .iter()
        .filter(|j| !j.video && matches!(j.state, "queued" | "running"))
        .flat_map(|j| {
            let by_page = crate::owned::source_key(&j.url);
            by_page.into_iter().chain(j.wanted.as_ref().map(name_key))
        })
        .collect();
    let (mut jobs, mut already) = (Vec::new(), 0);
    for x in req.songs {
        let w = x.song;
        let url = page_of(&w).map(str::to_owned);
        let title = w.title.trim().to_owned();
        if url.is_none() && title.is_empty() {
            continue;
        }
        let artist = w.artist.as_deref().unwrap_or_default();
        let mine = named.get(&crate::owned::song_key(&title)).is_some_and(|l| {
            crate::owned::find(l, None, &title, artist, w.ms.unwrap_or(0)).is_some()
        });
        let mine = mine
            || url
                .as_deref()
                .and_then(crate::owned::source_key)
                .is_some_and(|k| have.songs.contains_key(&k));
        if mine {
            already += 1;
            continue;
        }
        let wanted = Named {
            title: title.clone(),
            artist: w.artist.clone(),
            ms: w.ms,
            page: x.page,
        };
        let key = match &url {
            Some(u) => crate::owned::source_key(u).unwrap_or_default(),
            None => name_key(&wanted),
        };
        if !coming.insert(key) {
            continue;
        }
        jobs.push(match url {
            Some(u) => queue(&s, &have, &u, false, (!title.is_empty()).then_some(title)),
            None => begin(&s, new_job("", false, Some(title), Some(wanted))),
        });
    }
    let mut lookups = Vec::new();
    let by_name = jobs.iter().filter(|j: &&Job| j.wanted.is_some()).count();
    if by_name > 0 {
        let l = crate::media::lookup("music.youtube.com", format!("{by_name} songs to download"));
        tracing::info!(
            host = "music.youtube.com",
            songs = by_name,
            "finding songs to download"
        );
        lookups.push(l);
    }
    Ok(Json(json!({
        "count": jobs.len(),
        "already": already,
        "jobs": jobs,
        "lookups": lookups,
    })))
}

/// The page yt-dlp can save a song from, when the app knows it.
fn page_of(w: &crate::external::Wanted) -> Option<&str> {
    w.url.as_deref().map(str::trim).filter(|u| link_ok(u))
}

fn name_key(w: &Named) -> String {
    format!(
        "name:{}:{}:{}",
        crate::owned::artist_key(w.artist.as_deref().unwrap_or_default()),
        crate::owned::song_key(&w.title),
        // An artist can have several called "Intro".
        w.ms.unwrap_or(0) / 5000,
    )
}

/// Finds the page of a song asked for by name, and refuses one that was
/// deleted from this library. YouTube being busy is waited out for a bit, so
/// a long list doesn't fail in one go.
async fn locate(s: &AppState, w: &Named) -> Result<String, String> {
    let song = [crate::external::Wanted {
        title: w.title.clone(),
        artist: w.artist.clone(),
        ms: w.ms,
        url: None,
    }];
    let mut waits = [5, 30].into_iter();
    let hit = loop {
        let r = crate::external::find_songs(
            &s.inner.open_http,
            &crate::external::Endpoints::default(),
            &s.inner.media_catalog,
            &song,
        )
        .await;
        match (r, waits.next()) {
            (Ok(mut l), _) => break l.pop().flatten(),
            (Err(_), Some(secs)) => tokio::time::sleep(Duration::from_secs(secs)).await,
            (Err(e), None) => return Err(format!("YouTube {e}; try again in a while")),
        }
    };
    let url = hit.map(|h| h.url).ok_or("couldn't find it on YouTube")?;
    let blocked = s
        .with_library(|l| l.blocked())
        .await
        .map_err(|e| e.message)?;
    match crate::delete::find_blocked(&blocked, Some(&url), "", "", 0) {
        Some(b) => Err(crate::delete::refusal(b)),
        None => Ok(url),
    }
}

/// The songs in yt-dlp's answer for a playlist: their pages and titles. A
/// single video's answer is a playlist of one.
pub fn playlist_entries(info: &Value) -> Vec<(String, Option<String>)> {
    let page = |e: &Value| {
        ["webpage_url", "url", "original_url"]
            .iter()
            .filter_map(|k| e.get(*k).and_then(Value::as_str))
            .find(|u| link_ok(u))
            .map(str::to_owned)
            .or_else(|| {
                // YouTube's flat entries can carry only the video id.
                let id = e.get("id").and_then(Value::as_str)?;
                let yt = e
                    .get("ie_key")
                    .and_then(Value::as_str)
                    .is_some_and(|k| k.eq_ignore_ascii_case("youtube"));
                (yt && id.len() == 11).then(|| format!("https://www.youtube.com/watch?v={id}"))
            })
    };
    let title = |e: &Value| e.get("title").and_then(Value::as_str).map(str::to_owned);
    let mut seen = std::collections::HashSet::new();
    match info.get("entries").and_then(Value::as_array) {
        Some(list) => list
            .iter()
            .filter(|e| !e.is_null())
            .filter_map(|e| page(e).map(|u| (u, title(e))))
            .filter(|(u, _)| seen.insert(u.clone()))
            .take(PLAYLIST_MAX)
            .collect(),
        None => page(info)
            .map(|u| vec![(u, title(info))])
            .unwrap_or_default(),
    }
}

/// Runs one download and files the result. Returns where it went, and
/// whether it was already there.
async fn run(s: &AppState, id: &str) -> Result<(String, bool), String> {
    let d = &s.inner.downloader;
    let mut job = d
        .jobs()
        .into_iter()
        .find(|j| j.id == id)
        .ok_or("the download was forgotten")?;
    if let Some(w) = job.wanted.as_ref().filter(|_| job.url.is_empty()) {
        let url = tokio::select! {
            r = locate(s, w) => r?,
            () = d.until_stopped(id) => return Err(STOPPED.into()),
        };
        d.job(id, |j| j.url.clone_from(&url));
        job.url = url;
    }
    let tool = d.tool_path().ok_or("yt-dlp doesn't run on this computer")?;
    let folder =
        crate::libfile::add_folder(s).ok_or("add a music folder FluidMusic can save to first")?;
    let incoming = folder.join(fluidmusic_core::portable::DIR).join("incoming");
    tokio::fs::create_dir_all(&incoming)
        .await
        .map_err(|e| e.to_string())?;
    let cache = d.cache_dir();
    let argv = args(
        &job.url,
        job.video,
        &incoming,
        id,
        &cache,
        s.inner.ffmpeg.as_deref(),
        s.inner.config.tor.socks_proxy,
        &d.common_args(),
    );
    let mut child = crate::host::command(&tool)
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
            let mut r = tokio::io::BufReader::new(e);
            while let Some(l) = next_line(&mut r).await {
                if l.starts_with("ERROR:") {
                    last = l;
                }
            }
        }
        last
    });
    let mut done = None;
    let mut stopped = false;
    if let Some(out) = child.stdout.take() {
        let mut r = tokio::io::BufReader::new(out);
        loop {
            let l = tokio::select! {
                l = next_line(&mut r) => l,
                () = d.until_stopped(id) => {
                    stopped = true;
                    let _ = child.start_kill();
                    None
                }
            };
            let Some(l) = l else { break };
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
    let err = if stopped {
        String::new()
    } else {
        err_task.await.unwrap_or_default()
    };
    let cleanup = || async {
        if let Ok(mut rd) = tokio::fs::read_dir(&incoming).await {
            while let Ok(Some(e)) = rd.next_entry().await {
                if e.file_name().to_string_lossy().starts_with(id) {
                    let _ = tokio::fs::remove_file(e.path()).await;
                }
            }
        }
    };
    if stopped {
        // yt-dlp's program unpacks itself and runs as a second process, which
        // ends when it next reports to nobody: give it a moment before tidying.
        tokio::time::sleep(Duration::from_secs(2)).await;
        cleanup().await;
        return Err(STOPPED.into());
    }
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
    let meta = done.info.meta(&job.url);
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

/// The next line of a program's output. Bytes that aren't UTF-8 (yt-dlp on
/// Windows writes titles in the system's code page) are replaced rather than
/// ending the reading, which would leave yt-dlp stuck on a full pipe.
async fn next_line<R: tokio::io::AsyncBufRead + Unpin>(r: &mut R) -> Option<String> {
    use tokio::io::AsyncBufReadExt as _;
    let mut buf = Vec::new();
    match r.read_until(b'\n', &mut buf).await {
        Ok(0) | Err(_) => None,
        Ok(_) => Some(
            String::from_utf8_lossy(&buf)
                .trim_end_matches(['\r', '\n'])
                .to_owned(),
        ),
    }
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
pub(crate) fn friendly(e: &str) -> String {
    let l = e.to_ascii_lowercase();
    if l.contains("unsupported url") {
        "yt-dlp doesn't know that site".into()
    } else if l.contains("sign in") || l.contains("login") || l.contains("private") {
        "that needs an account, so it can't be downloaded".into()
    } else if l.contains("drm") {
        "that's protected (DRM), so it can't be downloaded".into()
    } else if l.contains("geo") || l.contains("not available in your country") {
        "that isn't available where this server is".into()
    } else if l.contains("http error 403") {
        "the site refused the download (HTTP 403); try again in a while".into()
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
        assert!(newer("v2.6.10", "v2.6.9"));
        assert!(!newer("v2.6.5", "v2.6.5"));
    }

    #[test]
    fn this_computer_has_a_yt_dlp() {
        if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
            assert!(asset().unwrap().starts_with("yt-dlp_"));
        }
    }

    #[test]
    fn reads_a_playlist() {
        let info = json!({
            "title": "Road trip",
            "entries": [
                {"ie_key": "Youtube", "id": "abcdefghijk", "url": "https://www.youtube.com/watch?v=abcdefghijk", "title": "One"},
                {"ie_key": "Youtube", "id": "bcdefghijkl", "title": "Two"},
                null,
                {"ie_key": "Youtube", "id": "abcdefghijk", "url": "https://www.youtube.com/watch?v=abcdefghijk", "title": "One again"}
            ]
        });
        let list = playlist_entries(&info);
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].0, "https://www.youtube.com/watch?v=bcdefghijkl");
        assert_eq!(list[1].1.as_deref(), Some("Two"));
        let one = json!({"webpage_url": "https://soundcloud.com/a/b", "title": "Solo"});
        assert_eq!(playlist_entries(&one).len(), 1);
    }

    fn a_job(id: &str, state: &'static str) -> Job {
        Job {
            id: id.into(),
            url: "https://x.example/v".into(),
            video: false,
            state,
            progress: 0.0,
            title: None,
            error: None,
            path: None,
            duplicate: false,
            wanted: None,
        }
    }

    #[test]
    fn stops_every_download_or_clears_the_failed() {
        let d = Downloader::load(Path::new("/nowhere"), None);
        for (id, state) in [
            ("a", "running"),
            ("b", "queued"),
            ("c", "done"),
            ("d", "failed"),
        ] {
            d.remember(a_job(id, state));
        }
        let left = |d: &Downloader| d.jobs().into_iter().map(|j| j.id).collect::<Vec<_>>();
        assert_eq!(d.remove_all(false), 2);
        assert_eq!(left(&d), ["d", "c"]);
        assert!(d.is_stopping("a") && !d.is_stopping("b"), "only one runs");
        assert_eq!(d.remove_all(true), 1);
        assert_eq!(left(&d), ["c"]);
    }

    #[test]
    fn a_long_playlist_keeps_every_song_still_to_come() {
        let d = Downloader::load(Path::new("/nowhere"), None);
        for i in 0..KEEP_JOBS * 3 {
            d.remember(a_job(&format!("q{i}"), "queued"));
        }
        for i in 0..KEEP_JOBS * 2 {
            d.remember(a_job(&format!("d{i}"), "done"));
        }
        let jobs = d.jobs();
        let n = |state| jobs.iter().filter(|j| j.state == state).count();
        assert_eq!((n("queued"), n("done")), (KEEP_JOBS * 3, KEEP_JOBS));
        assert_eq!(jobs[0].id, format!("d{}", KEEP_JOBS * 2 - 1));
    }

    #[test]
    fn a_restart_keeps_the_list() {
        let dir = std::env::temp_dir().join(format!("fm-kept-{}", crate::sync::random_hex()));
        let d = Downloader::load(&dir, None);
        for (id, state) in [
            ("a", "failed"),
            ("b", "done"),
            ("c", "running"),
            ("d", "queued"),
        ] {
            d.remember(a_job(id, state));
        }
        d.job("a", |j| j.error = Some("no answer".into()));
        d.pause(true);
        d.write_kept();
        let d = Downloader::load(&dir, None);
        let ids = |l: &[Job]| l.iter().map(|j| j.id.clone()).collect::<Vec<_>>();
        assert_eq!(d.read_kept(), 2);
        assert!(d.is_paused());
        let jobs = d.jobs();
        assert_eq!(ids(&jobs), ["d", "c", "a"]);
        assert_eq!(jobs[1].state, "queued");
        assert_eq!(jobs[2].error.as_deref(), Some("no answer"));
        assert_eq!(ids(&d.take_failed()), ["a"]);
        assert_eq!(ids(&d.jobs()), ["d", "c"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn waits_while_stopped_for_now() {
        let d = std::sync::Arc::new(Downloader::load(Path::new("/nowhere"), None));
        assert_eq!(d.next_in_line().await, None);
        for id in ["first", "second", "third"] {
            d.remember(a_job(id, "queued"));
        }
        d.pause(true);
        let waiting = tokio::spawn({
            let d = d.clone();
            async move { d.next_in_line().await }
        });
        tokio::task::yield_now().await;
        assert!(!waiting.is_finished());
        d.remove("first");
        d.pause(false);
        let next = tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .expect("told to go on")
            .unwrap();
        assert_eq!(next.as_deref(), Some("second"));
        d.pause(true);
        d.until_stopped("second").await;
    }

    #[tokio::test]
    async fn stops_a_download() {
        let d = std::sync::Arc::new(Downloader::load(Path::new("/nowhere"), None));
        d.remember(a_job("done", "done"));
        d.remember(a_job("live", "running"));
        let waiting = tokio::spawn({
            let d = d.clone();
            async move { d.until_stopped("live").await }
        });
        tokio::task::yield_now().await;
        assert!(d.remove("live"));
        tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .expect("told to stop")
            .unwrap();
        assert!(d.remove("done"));
        assert!(!d.is_stopping("done"), "a finished one has nothing to stop");
        assert!(!d.remove("done"));
        assert!(d.jobs().is_empty());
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
            &["--js-runtimes".into(), "node:/usr/bin/node".into()],
        );
        let n = a.len();
        assert_eq!(a[n - 2], "--");
        assert_eq!(a[n - 1], "https://x.example/v");
        assert!(a.iter().any(|x| x.starts_with("bestaudio[ext=m4a]")));
        assert!(
            a.windows(2)
                .any(|w| w[0] == "--js-runtimes" && w[1] == "node:/usr/bin/node")
        );
        let v = args(
            "https://x.example/v",
            true,
            Path::new("/m/in"),
            "abc",
            Path::new("/c"),
            Some(Path::new("/usr/bin/ffmpeg")),
            None,
            &[],
        );
        assert!(v.iter().any(|x| x == "--merge-output-format"));
    }

    #[test]
    fn reads_denos_sums() {
        let h = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        assert_eq!(
            only_sum(&format!("{h}  deno-x86_64-unknown-linux-gnu.zip\n")).as_deref(),
            Some(h)
        );
        // PowerShell's Get-FileHash | Format-List, on Windows builds.
        let ps = format!(
            "\r\n\r\nAlgorithm : SHA256\r\nHash      : {}\r\nPath      : D:\\a\\deno\\deno.zip\r\n",
            h.to_ascii_uppercase()
        );
        assert_eq!(only_sum(&ps).as_deref(), Some(h));
        assert_eq!(only_sum("no sum here"), None);
    }

    #[test]
    fn unpacks_deno() {
        use std::io::Write as _;
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut w = zip::ZipWriter::new(&mut buf);
            let o = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            w.start_file("deno", o).unwrap();
            w.write_all(&[7u8; 5000]).unwrap();
            w.finish().unwrap();
        }
        let z = buf.into_inner();
        assert_eq!(unzip_one(&z, "deno", 10_000).unwrap(), vec![7u8; 5000]);
        assert!(unzip_one(&z, "deno", 100).is_err());
        assert!(unzip_one(&z, "deno.exe", 10_000).is_err());
        assert!(unzip_one(b"not a zip", "deno", 10).is_err());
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
            info: crate::source::SourceInfo {
                title: Some("Song".into()),
                track: Some("Song".into()),
                artist: Some("Band".into()),
                ..Default::default()
            },
            ..Default::default()
        };
        assert_eq!(d.title_artist(), ("Song".to_owned(), "Band".to_owned()));
        assert!(matches!(parse_line("[youtube] abc"), Line::Other));
    }
}
