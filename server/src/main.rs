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
    /// Data folder (overrides the config).
    #[arg(long, env = "FLUIDMUSIC_DATA_DIR")]
    data_dir: Option<PathBuf>,
    /// Music folder to scan; repeat for several (adds to the config).
    #[arg(long = "library")]
    libraries: Vec<PathBuf>,
    /// Folder with the built web app (overrides the config).
    #[arg(long, env = "FLUIDMUSIC_WEB_DIR")]
    web_dir: Option<PathBuf>,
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
    if let Some(d) = args.data_dir {
        config.data_dir = d;
    }
    if let Some(w) = args.web_dir {
        config.web_dir = Some(w);
    }
    config.libraries.extend(args.libraries);
    config.validate()?;

    if let Some(Command::Backup { to }) = args.command {
        let written = fluidmusic_server::backup_databases(&config.data_dir, &to)?;
        for f in written {
            println!("{}", f.display());
        }
        return Ok(());
    }

    let bind = config.bind;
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

    if !state.inner.config.mirrors.is_empty() {
        let interval =
            std::time::Duration::from_secs(state.inner.config.mirror_interval_secs.max(30));
        tokio::spawn(fluidmusic_server::mirror::run(state.clone(), interval));
    }

    let listener = tokio::net::TcpListener::bind(bind).await?;
    tracing::info!("listening on http://{bind}");
    axum::serve(listener, fluidmusic_server::app(state))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
