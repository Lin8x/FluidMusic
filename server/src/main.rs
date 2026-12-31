use std::path::PathBuf;

use clap::Parser;
use fluidmusic_server::config::Config;
use tracing_subscriber::EnvFilter;

/// FluidMusic server: your music library over HTTP.
#[derive(Parser)]
#[command(version)]
struct Args {
    #[command(subcommand)]
    command: Option<Command>,
    /// Path to a TOML config file.
    #[arg(short, long, env = "FLUIDMUSIC_CONFIG")]
    config: Option<PathBuf>,
    /// Address to listen on (overrides the config), for example 0.0.0.0:8920.
    #[arg(long, env = "FLUIDMUSIC_BIND")]
    bind: Option<std::net::SocketAddr>,
    /// Second listener for a tunnel or reverse proxy, for example 0.0.0.0:8921.
    /// Everything on it is treated as remote.
    #[arg(long, env = "FLUIDMUSIC_REMOTE_BIND")]
    remote_bind: Option<std::net::SocketAddr>,
    /// Proxies whose forwarding headers are read (only for rate limiting),
    /// comma separated: addresses or networks like 172.20.0.0/16.
    #[arg(long, env = "FLUIDMUSIC_TRUSTED_PROXIES")]
    trusted_proxies: Option<String>,
    /// Addresses devices reach this server at, for linking, comma separated,
    /// for example http://192.168.1.20:8920,https://music-api.example.com.
    #[arg(long, env = "FLUIDMUSIC_ADDRESSES")]
    addresses: Option<String>,
    /// Also serve the web app on the remote listener.
    #[arg(long, env = "FLUIDMUSIC_REMOTE_WEB")]
    remote_web: bool,
    /// Data folder (overrides the config).
    #[arg(long, env = "FLUIDMUSIC_DATA_DIR")]
    data_dir: Option<PathBuf>,
    /// Music folder to scan; repeat for several (adds to the config).
    #[arg(long = "library")]
    libraries: Vec<PathBuf>,
    /// Folder with the built web app (overrides the config).
    #[arg(long, env = "FLUIDMUSIC_WEB_DIR")]
    web_dir: Option<PathBuf>,
    /// Server updates: off, notify (default) or auto (update from the app in Docker).
    #[arg(long, env = "FLUIDMUSIC_UPDATE")]
    update: Option<String>,
    /// Serve Prometheus metrics at /metrics.
    #[arg(long, env = "FLUIDMUSIC_METRICS")]
    metrics: bool,
}

#[derive(clap::Subcommand)]
enum Command {
    /// Copy the server's databases (library, tokens, sync) into a folder,
    /// safely while the server runs. Stored backups and music files aren't
    /// copied; back those folders up as files.
    Backup {
        /// Folder to write into (created if missing).
        to: PathBuf,
    },
    /// Exit 0 if a server answers on the bind address (for Docker's HEALTHCHECK).
    Healthcheck,
    /// Puts back a server backup (.fmbackup) into the data folder. Stop the
    /// server first. Asks for the backup password; --dry-run only lists what's
    /// inside. Existing files are moved aside, never deleted.
    Restore {
        /// The backup file.
        file: PathBuf,
        #[arg(long)]
        dry_run: bool,
    },
    #[command(flatten)]
    Link(fluidmusic_server::link_cli::Command),
}

#[tokio::main]
async fn main() -> fluidmusic_server::anyhow_like::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let args = Args::parse();
    let mut config = match &args.config {
        Some(p) => Config::load(p)?,
        None => Config::default(),
    };
    if let Some(b) = args.bind {
        config.bind = b;
    }
    if let Some(r) = args.remote_bind {
        config.remote_bind = Some(r);
    }
    if let Some(t) = args.trusted_proxies {
        config.trusted_proxies = t
            .split([',', ' '])
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect();
    }
    if let Some(a) = args.addresses.filter(|a| !a.trim().is_empty()) {
        config.addresses = a
            .split([',', ' '])
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect();
    }
    if let Some(d) = args.data_dir {
        config.data_dir = d;
    }
    if let Some(w) = args.web_dir {
        config.web_dir = Some(w);
    }
    config.libraries.extend(args.libraries);
    if let Some(m) = args.update {
        config.updates.mode = match m.as_str() {
            "off" => fluidmusic_server::config::UpdateMode::Off,
            "notify" => fluidmusic_server::config::UpdateMode::Notify,
            "auto" => fluidmusic_server::config::UpdateMode::Auto,
            other => {
                return Err(format!(
                    "FLUIDMUSIC_UPDATE must be off, notify or auto, not {other:?}"
                )
                .into());
            }
        };
    }
    config.metrics |= args.metrics;
    config.remote_web |= args.remote_web;
    config.validate()?;

    if let Some(Command::Healthcheck) = args.command {
        return healthcheck(config.bind).await;
    }
    if let Some(Command::Restore { file, dry_run }) = args.command {
        return fluidmusic_server::restore(&config.data_dir, &file, dry_run);
    }

    if let Some(Command::Link(c)) = args.command {
        return fluidmusic_server::link_cli::run(config, c).await;
    }

    if let Some(Command::Backup { to }) = args.command {
        let written = fluidmusic_server::backup_databases(&config.data_dir, &to)?;
        for f in written {
            println!("{}", f.display());
        }
        return Ok(());
    }

    let bind = config.bind;
    let remote_bind = config.remote_bind;
    let scan_on_start = config.scan_on_start;
    let state = fluidmusic_server::open_state(config)?;
    match &state.inner.ffmpeg {
        Some(p) => tracing::info!("transcoding with {}", p.display()),
        None => tracing::info!("ffmpeg not found; transcoding is off"),
    }
    if let Some(onion) = &state.inner.config.tor.onion_address {
        tracing::info!("advertising onion address {onion}");
    }

    if scan_on_start {
        let s = state.clone();
        tokio::spawn(async move {
            match fluidmusic_server::api::run_scan(&s).await {
                Ok(r) => tracing::info!("startup scan finished: {r}"),
                Err(e) => tracing::warn!("startup scan failed: {}", e.message),
            }
        });
    }

    let interval = std::time::Duration::from_secs(state.inner.config.mirror_interval_secs.max(30));
    tokio::spawn(fluidmusic_server::mirror::run_linked(
        state.clone(),
        interval,
    ));
    if !state.inner.config.mirrors.is_empty() {
        tokio::spawn(fluidmusic_server::mirror::run(state.clone(), interval));
    }

    if state.inner.config.watch {
        fluidmusic_server::library::watch(state.clone());
    }
    let _announce = fluidmusic_server::library::announce(&state);
    tokio::spawn(fluidmusic_server::targets::scheduler(state.clone()));
    tokio::spawn(fluidmusic_server::downloader::keep_updated(state.clone()));
    tokio::spawn(fluidmusic_server::downloader::keep_going(state.clone()));
    tokio::spawn(fluidmusic_server::away::run(state.clone()));

    use fluidmusic_server::trust::Listener;
    let shutdown = tokio_util::sync::CancellationToken::new();
    let mut servers = tokio::task::JoinSet::new();
    let mut listeners = vec![(bind, Listener::Lan)];
    if let Some(r) = remote_bind {
        listeners.push((r, Listener::Remote));
        if state.inner.proxies.is_empty() {
            tracing::info!(
                "no trusted_proxies: forwarding headers are ignored, so rate limits count the proxy's address"
            );
        }
    }
    for (addr, kind) in listeners {
        let listener = tokio::net::TcpListener::bind(addr).await?;
        tracing::info!("listening on http://{addr} ({kind:?})");
        let app = fluidmusic_server::app_for(state.clone(), kind)
            .into_make_service_with_connect_info::<std::net::SocketAddr>();
        let stop = shutdown.clone();
        servers.spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(async move { stop.cancelled().await })
                .await
        });
    }
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        Some(res) = servers.join_next() => { res??; }
    }
    shutdown.cancel();
    while let Some(res) = servers.join_next().await {
        res??;
    }
    Ok(())
}

/// Asks the local server for /healthz.
async fn healthcheck(bind: std::net::SocketAddr) -> fluidmusic_server::anyhow_like::Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let addr = if bind.ip().is_unspecified() {
        std::net::SocketAddr::from(([127, 0, 0, 1], bind.port()))
    } else {
        bind
    };
    let mut s = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        tokio::net::TcpStream::connect(addr),
    )
    .await??;
    s.write_all(b"GET /healthz HTTP/1.0\r\nHost: localhost\r\n\r\n")
        .await?;
    let mut buf = Vec::new();
    tokio::time::timeout(std::time::Duration::from_secs(5), s.read_to_end(&mut buf)).await??;
    if buf.starts_with(b"HTTP/1.1 200") || buf.starts_with(b"HTTP/1.0 200") {
        Ok(())
    } else {
        Err("the server didn't answer /healthz".into())
    }
}
