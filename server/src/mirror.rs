//! Mirroring to your other FluidMusic servers.
//!
//! Every few minutes the server pushes sync data that changed and backups it
//! hasn't sent yet to each configured mirror, using an admin token for that
//! server. Mirrors keep the newest version of each sync space, so a phone can
//! keep syncing with a backup server while the main one is off. The data is
//! end-to-end encrypted: mirrors can't read it either.
//!
//! Linked servers ([`run_linked`]) work the other way round: the backup server
//! connects to the main one over the encrypted channel and fetches, with a
//! permission that allows nothing else.
//!
//! `.onion` mirrors go through the configured Tor SOCKS proxy.

use std::time::Duration;

use fluidmusic_link::channel::Expect;
use fluidmusic_link::client::Client;
use serde::Deserialize;

use crate::api_sync::{Changes, MAX_BACKUP, with_sync, write_stream};
use crate::links::{Links, Peer, Visit};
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

/// Copies everything new from a linked server to this one, over the encrypted
/// channel. This server connects out, so it can stay hidden, and it only has
/// the "store backups" permission there.
pub async fn pull(state: &AppState, p: &Peer) -> Result<Round, String> {
    let links = state.links().map_err(|e| e.to_string())?;
    let r = visit(state, &links, p).await;
    let (outcome, out) = match r {
        Ok((v, round)) if round.errors.is_empty() => (Ok(v), Ok(round)),
        Ok((_, round)) => (Err(round.errors.join("; ")), Ok(round)),
        Err(e) => (Err(e.clone()), Err(e)),
    };
    links
        .peer_seen(&p.server, outcome)
        .map_err(|e| e.to_string())?;
    out
}

/// Connects to a linked server, over whichever route proves it's the one.
pub async fn reach(links: &Links, p: &Peer) -> Result<Client, String> {
    use fluidmusic_link::Error;
    let keys = links.peer_keys(&p.server).map_err(|e| e.to_string())?;
    let c = Client::open(
        &p.routes,
        false,
        Expect::Pinned(p.server.clone()),
        Some(keys.clone()),
    )
    .await
    .map_err(|e| match e {
        Error::Refused => format!("{} has removed this server; link them again", p.name),
        Error::WrongServer => format!(
            "the address answers, but it isn't {}; check the address",
            p.name
        ),
        Error::Gate => format!(
            "the gate in front of {} doesn't know this server yet; connect them once at home or over a VPN",
            p.name
        ),
        _ => format!(
            "{} doesn't answer at any of its addresses; check that it's on",
            p.name
        ),
    })?;
    // For when only its public address is left. Older servers have no gate.
    if matches!(c.renew_pass().await, Ok(true))
        && let Err(e) = links.save_peer_pass(&p.server, keys.pass.get())
    {
        tracing::warn!("saving a pass: {e}");
    }
    Ok(c)
}

async fn visit(state: &AppState, links: &Links, p: &Peer) -> Result<(Visit, Round), String> {
    let c = reach(links, p).await?;
    let text = |e: fluidmusic_link::Error| e.to_string();
    let mut round = Round::default();
    let routes = c.get("/api/link/routes").await.map_err(text)?;
    let new: Changes = c
        .get(&format!("/api/mirror/changes?since={}", p.since))
        .await
        .map_err(text)?;
    for id in new.spaces.iter().filter(|i| crate::sync::valid_id(i)) {
        let r = async {
            let ex: crate::sync::SpaceExport = c
                .get(&format!("/api/mirror/sync/{id}"))
                .await
                .map_err(text)?;
            let id = id.clone();
            with_sync(state, move |st| st.import_space(&id, &ex))
                .await
                .map_err(|e| e.message)
        };
        match r.await {
            Ok(true) => round.spaces += 1,
            Ok(false) => {}
            Err(e) => round.errors.push(format!("sync {id}: {e}")),
        }
    }
    for (ns, name) in &new.backups {
        match fetch_backup(state, &c, ns, name).await {
            Ok(true) => round.backups += 1,
            Ok(false) => {}
            Err(e) => round.errors.push(format!("backup {name}: {e}")),
        }
    }
    let route = serde_json::to_value(c.route.kind).unwrap_or_default();
    let v = Visit {
        since: new.until,
        route: route.as_str().unwrap_or_default().to_owned(),
        routes,
    };
    Ok((v, round))
}

/// Copies one backup unless it's here already.
async fn fetch_backup(state: &AppState, c: &Client, ns: &str, name: &str) -> Result<bool, String> {
    let (n, m) = (ns.to_owned(), name.to_owned());
    // Also refuses names that would leave the backups folder.
    let path = with_sync(state, move |st| st.backup_path(&n, &m))
        .await
        .map_err(|e| e.message)?;
    if tokio::fs::try_exists(&path).await.unwrap_or(false) {
        return Ok(false);
    }
    let res = c
        .send(
            axum::http::Method::GET,
            &format!("/api/mirror/backups/{ns}/{name}"),
            Default::default(),
            &fluidmusic_link::request::digest(b""),
            fluidmusic_link::client::body(""),
            false,
        )
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(res.status().to_string());
    }
    let from = axum::body::Body::new(res.into_body()).into_data_stream();
    let size = write_stream(&path, from, MAX_BACKUP)
        .await
        .map_err(|e| e.message)?;
    let (n, m) = (ns.to_owned(), name.to_owned());
    with_sync(state, move |st| st.record_backup(&n, &m, size as i64))
        .await
        .map_err(|e| e.message)?;
    Ok(true)
}

/// Runs forever, copying from every linked server each `interval`.
pub async fn run_linked(state: AppState, interval: Duration) {
    loop {
        // Read again each time: the command line adds and removes links.
        let peers = state.links().and_then(|l| l.peers()).unwrap_or_else(|e| {
            tracing::warn!("linked servers: {e}");
            vec![]
        });
        for p in &peers {
            match pull(&state, p).await {
                Ok(r) if r.errors.is_empty() => {
                    if r.spaces + r.backups > 0 {
                        tracing::info!(server = %p.name, spaces = r.spaces, backups = r.backups, "copied from a linked server");
                    }
                }
                Ok(r) => {
                    tracing::warn!(server = %p.name, errors = ?r.errors, "copying had errors; will retry");
                }
                Err(e) => tracing::warn!("copying from a linked server: {e}"),
            }
        }
        tokio::time::sleep(interval).await;
    }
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
