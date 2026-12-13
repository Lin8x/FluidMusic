//! Mirroring to your other FluidMusic servers.
//!
//! Every few minutes the server pushes sync data that changed and backups it
//! hasn't sent yet to each configured mirror, using an admin token for that
//! server. Mirrors keep the newest version of each sync space, so a phone can
//! keep syncing with a backup server while the main one is off. The data is
//! end-to-end encrypted: mirrors can't read it either.
//!
//! `.onion` mirrors go through the configured Tor SOCKS proxy.

use std::time::Duration;

use serde::Deserialize;

use crate::state::AppState;
use crate::sync::now;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct MirrorConfig {
    /// Base URL of the other server, e.g. `https://nas.home.lan:8920`.
    pub url: String,
    /// An admin token created on that server.
    pub token: String,
}

fn client_for(url: &str, socks: Option<std::net::SocketAddr>) -> Result<reqwest::Client, String> {
    let host = reqwest::Url::parse(url)
        .map_err(|e| e.to_string())?
        .host_str()
        .unwrap_or_default()
        .to_owned();
    let proxy = if host.ends_with(".onion") {
        let p = socks.ok_or("an .onion mirror needs tor.socks_proxy in the config")?;
        // socks5h: let Tor resolve the onion name.
        Some(reqwest::Proxy::all(format!("socks5h://{p}")).map_err(|e| e.to_string())?)
    } else {
        None
    };
    crate::tls::build(|| {
        let b = reqwest::Client::builder()
            .timeout(Duration::from_secs(120))
            .user_agent(concat!("fluidmusic-server/", env!("CARGO_PKG_VERSION")));
        match &proxy {
            Some(p) => b.proxy(p.clone()),
            None => b,
        }
    })
    .map_err(|e| e.to_string())
}

/// What one round sent.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Round {
    pub spaces: usize,
    pub backups: usize,
    pub errors: Vec<String>,
}

/// Pushes everything changed since `since` to `m`.
pub async fn push(state: &AppState, m: &MirrorConfig, since: i64) -> Round {
    let mut round = Round::default();
    let client = match client_for(&m.url, state.inner.config.tor.socks_proxy) {
        Ok(c) => c,
        Err(e) => {
            round.errors.push(e);
            return round;
        }
    };
    let base = m.url.trim_end_matches('/');
    let inner = state.inner.clone();
    let (exports, backups) = match tokio::task::spawn_blocking(move || {
        let st = inner.sync.lock().unwrap_or_else(|p| p.into_inner());
        let ids = st.changed_spaces(since)?;
        let ex: Vec<_> = ids
            .into_iter()
            .filter_map(|id| st.export_space(&id).ok().map(|e| (id, e)))
            .collect();
        let bk = st.backups_since(since)?;
        Ok::<_, crate::sync::SyncError>((ex, bk))
    })
    .await
    {
        Ok(Ok(v)) => v,
        Ok(Err(e)) => {
            round.errors.push(e.to_string());
            return round;
        }
        Err(e) => {
            round.errors.push(e.to_string());
            return round;
        }
    };

    for (id, ex) in exports {
        let r = client
            .put(format!("{base}/api/mirror/sync/{id}"))
            .bearer_auth(&m.token)
            .json(&ex)
            .send()
            .await;
        match r {
            Ok(resp) if resp.status().is_success() => round.spaces += 1,
            Ok(resp) => round.errors.push(format!("sync {id}: {}", resp.status())),
            Err(e) => round.errors.push(format!("sync {id}: {e}")),
        }
    }
    for (ns, name, path) in backups {
        let file = match tokio::fs::File::open(&path).await {
            Ok(f) => f,
            Err(e) => {
                round.errors.push(format!("backup {name}: {e}"));
                continue;
            }
        };
        let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(file));
        let r = client
            .put(format!("{base}/api/mirror/backups/{ns}/{name}"))
            .bearer_auth(&m.token)
            .body(body)
            .send()
            .await;
        match r {
            Ok(resp) if resp.status().is_success() => round.backups += 1,
            Ok(resp) => round
                .errors
                .push(format!("backup {name}: {}", resp.status())),
            Err(e) => round.errors.push(format!("backup {name}: {e}")),
        }
    }
    round
}

/// Runs forever, pushing to every mirror each `interval`.
pub async fn run(state: AppState, interval: Duration) {
    let mirrors = state.inner.config.mirrors.clone();
    if mirrors.is_empty() {
        return;
    }
    // Start from the beginning so a new mirror gets everything once.
    let mut since = vec![0i64; mirrors.len()];
    loop {
        for (i, m) in mirrors.iter().enumerate() {
            let started = now();
            let r = push(&state, m, since[i]).await;
            if r.errors.is_empty() {
                // Overlap a little so nothing written during the round is missed.
                since[i] = started - 60;
                if r.spaces + r.backups > 0 {
                    tracing::info!(mirror = %m.url, spaces = r.spaces, backups = r.backups, "mirrored");
                }
            } else {
                tracing::warn!(mirror = %m.url, errors = ?r.errors, "mirroring had errors; will retry");
            }
        }
        tokio::time::sleep(interval).await;
    }
}
