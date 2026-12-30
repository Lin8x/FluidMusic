//! Runs cloudflared, Cloudflare's own connector, so the person doesn't have
//! to. It only makes outgoing connections: no port is opened anywhere.
//!
//! It's the one on this computer if there is one, or else the official
//! release from GitHub, used only when it matches the checksum GitHub
//! publishes for it. The tunnel's key goes in its environment, never on its
//! command line, where other programs could read it.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use fluidmusic_vault::lock::Secret;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio_util::sync::CancellationToken;

const LATEST: &str = "https://api.github.com/repos/cloudflare/cloudflared/releases/latest";
const MAX: usize = 200 * 1024 * 1024;
/// How often a running one is replaced by a newer release.
const CHECK_EVERY: Duration = Duration::from_secs(24 * 60 * 60);

/// The release file for this computer, or None where there's none.
pub fn asset() -> Option<&'static str> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return None;
    }
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => Some("cloudflared-linux-amd64"),
        ("linux", "aarch64") => Some("cloudflared-linux-arm64"),
        ("linux", "arm") => Some("cloudflared-linux-armhf"),
        ("macos", "x86_64") => Some("cloudflared-darwin-amd64.tgz"),
        ("macos", "aarch64") => Some("cloudflared-darwin-arm64.tgz"),
        // Windows on ARM runs it too.
        ("windows", _) => Some("cloudflared-windows-amd64.exe"),
        _ => None,
    }
}

fn exe() -> String {
    format!("cloudflared{}", std::env::consts::EXE_SUFFIX)
}

/// One that's already on this computer.
fn installed() -> Option<PathBuf> {
    asset()?;
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|d| d.join(exe()))
        .find(|p| p.is_file())
}

/// Whether this computer can run it at all.
pub fn possible(own: Option<&Path>) -> bool {
    own.is_some() || asset().is_some()
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    #[serde(default)]
    digest: Option<String>,
    browser_download_url: String,
}

/// The SHA-256 GitHub publishes for a file, as plain hex.
fn sum(a: &Asset) -> Option<String> {
    let h = a.digest.as_deref()?.strip_prefix("sha256:")?;
    (h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())).then(|| h.to_ascii_lowercase())
}

async fn fetch(c: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let r = c
        .get(url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "Can’t download Cloudflare’s connector from GitHub.")?;
    if r.content_length().is_some_and(|n| n > MAX as u64) {
        return Err("Cloudflare’s connector is too big.".into());
    }
    let b = r
        .bytes()
        .await
        .map_err(|_| "The download of Cloudflare’s connector was cut off.")?;
    Ok(b.to_vec())
}

/// Gets the newest release into `dir` if it isn't there yet.
async fn install(c: &reqwest::Client, latest: &str, dir: &Path) -> Result<PathBuf, String> {
    let name = asset().ok_or("Cloudflare’s connector doesn’t run on this computer.")?;
    let (dest, version) = (dir.join(exe()), dir.join("version"));
    let have = std::fs::read_to_string(&version).ok();
    let release = match fetch(c, latest).await {
        Ok(b) => serde_json::from_slice::<Release>(&b)
            .map_err(|_| "GitHub’s answer makes no sense.".to_owned()),
        Err(e) => Err(e),
    };
    let release = match release {
        Ok(r) => r,
        // No internet right now: the one from before still works.
        Err(_) if dest.is_file() && have.is_some() => return Ok(dest),
        Err(e) => return Err(e),
    };
    if dest.is_file() && have.as_deref() == Some(&*release.tag_name) {
        return Ok(dest);
    }
    let a = release
        .assets
        .iter()
        .find(|a| a.name == name)
        .ok_or("Cloudflare has no connector for this computer.")?;
    let want = sum(a).ok_or("GitHub has no checksum for Cloudflare’s connector.")?;
    let bytes = fetch(c, &a.browser_download_url).await?;
    if hex::encode(Sha256::digest(&bytes)) != want {
        return Err("The download didn’t match its checksum, so it wasn’t used.".into());
    }
    let save = |e: std::io::Error| format!("Couldn’t save Cloudflare’s connector: {e}");
    std::fs::create_dir_all(dir).map_err(save)?;
    let tmp = tempfile::tempdir_in(dir).map_err(save)?;
    let new = tmp.path().join(exe());
    if name.ends_with(".tgz") {
        let tgz = tmp.path().join("c.tgz");
        std::fs::write(&tgz, &bytes).map_err(save)?;
        // Every Mac has tar.
        let ok = crate::host::command("/usr/bin/tar")
            .arg("-xzf")
            .arg(&tgz)
            .arg("-C")
            .arg(tmp.path())
            .arg("cloudflared")
            .status()
            .await
            .is_ok_and(|s| s.success());
        if !ok {
            return Err("Couldn’t unpack Cloudflare’s connector.".into());
        }
    } else {
        std::fs::write(&new, &bytes).map_err(save)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&new, std::fs::Permissions::from_mode(0o755)).map_err(save)?;
    }
    std::fs::rename(&new, &dest).map_err(save)?;
    std::fs::write(&version, &release.tag_name).map_err(save)?;
    tracing::info!("cloudflared {} installed", release.tag_name);
    Ok(dest)
}

/// How the connector is doing, for the app.
#[derive(Debug, Clone, Default)]
pub struct Health {
    pub up: bool,
    pub problem: Option<String>,
}

pub struct Runner {
    pub http: reqwest::Client,
    pub dir: PathBuf,
    pub own: Option<PathBuf>,
    pub token: Secret,
    pub health: std::sync::Arc<std::sync::Mutex<Health>>,
}

fn free_port() -> std::io::Result<u16> {
    Ok(std::net::TcpListener::bind("127.0.0.1:0")?
        .local_addr()?
        .port())
}

impl Runner {
    fn say(&self, up: bool, problem: Option<String>) {
        *self.health.lock().unwrap_or_else(|p| p.into_inner()) = Health { up, problem };
    }

    async fn program(&self) -> Result<PathBuf, String> {
        if let Some(p) = &self.own {
            return Ok(p.clone());
        }
        match installed() {
            Some(p) => Ok(p),
            None => install(&self.http, LATEST, &self.dir).await,
        }
    }

    /// Keeps it running until `stop`. It starts again when it ends, waiting
    /// longer each time it ends soon.
    pub async fn run(self, stop: CancellationToken) {
        let mut wait = Duration::from_secs(2);
        while !stop.is_cancelled() {
            let started = Instant::now();
            let end = tokio::select! {
                () = stop.cancelled() => break,
                r = self.once() => r,
            };
            if let Err(e) = end {
                tracing::warn!("away from home: {e}");
                self.say(false, Some(e));
            }
            if started.elapsed() > Duration::from_secs(60) {
                wait = Duration::from_secs(2);
            }
            tokio::select! {
                () = stop.cancelled() => break,
                () = tokio::time::sleep(wait) => {}
            }
            wait = (wait * 2).min(Duration::from_secs(120));
        }
        self.say(false, None);
    }

    /// One run. Dropping it ends the program.
    async fn once(&self) -> Result<(), String> {
        let program = self.program().await?;
        let port = free_port().map_err(|e| e.to_string())?;
        let mut child = crate::host::command(&program)
            .args(["tunnel", "--no-autoupdate", "--loglevel", "warn"])
            .args(["--metrics", &format!("127.0.0.1:{port}"), "run"])
            .env("TUNNEL_TOKEN", self.token.expose())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("Cloudflare’s connector doesn’t start: {e}"))?;
        let ready = format!("http://127.0.0.1:{port}/ready");
        let local = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| e.to_string())?;
        let until = Instant::now() + CHECK_EVERY;
        let started = Instant::now();
        loop {
            tokio::select! {
                s = child.wait() => {
                    let s = s.map_err(|e| e.to_string())?;
                    return Err(format!("Cloudflare’s connector stopped ({s})."));
                }
                () = tokio::time::sleep(Duration::from_secs(2)) => {}
            }
            let up = local
                .get(&ready)
                .send()
                .await
                .is_ok_and(|r| r.status().is_success());
            let problem = (!up && started.elapsed() > Duration::from_secs(30)).then(|| {
                "The tunnel can’t reach Cloudflare. Check this server’s internet connection."
                    .to_owned()
            });
            self.say(up, problem);
            if Instant::now() > until {
                // Ends this one and starts the newest.
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::routing::get;

    #[test]
    fn this_computer_has_a_connector() {
        assert!(possible(None));
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn uses_only_a_download_that_matches() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let file = b"#!/bin/sh\n".to_vec();
        let release = |sum: String| {
            serde_json::json!({ "tag_name": "2026.10.4", "assets": [{
                "name": asset().unwrap(), "digest": format!("sha256:{sum}"),
                "browser_download_url": format!("{base}/file"),
            }]})
            .to_string()
        };
        let (good, bad) = (
            release(hex::encode(Sha256::digest(&file))),
            release("0".repeat(64)),
        );
        let app = Router::new()
            .route("/good", get(move || async move { good }))
            .route("/bad", get(move || async move { bad }))
            .route("/file", get(move || async move { file }));
        tokio::spawn(async move { axum::serve(l, app).await });
        let c = reqwest::Client::builder().no_proxy().build().unwrap();
        let d = tempfile::tempdir().unwrap();
        let e = install(&c, &format!("{base}/bad"), d.path()).await;
        assert!(e.unwrap_err().contains("checksum"));
        assert!(!d.path().join("cloudflared").exists());
        let p = install(&c, &format!("{base}/good"), d.path())
            .await
            .unwrap();
        assert!(p.is_file());
        // Without internet, the one from before is used.
        assert!(install(&c, "http://127.0.0.1:1/", d.path()).await.is_ok());
    }
}
