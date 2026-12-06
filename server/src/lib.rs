//! The FluidMusic server: a self-hosted library and streaming API on top of
//! `fluidmusic-core`.

pub mod api;
pub mod auth;
pub mod config;
pub mod error;
pub mod state;
pub mod stream;

use std::path::Path;

use axum::Router;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

pub use state::AppState;

/// Builds the HTTP app: `/api/...` plus the web app (if `web_dir` is set).
pub fn app(state: AppState) -> Router {
    let mut router = Router::new().nest("/api", api::router());
    if let Some(dir) = state.inner.config.web_dir.clone() {
        // Single-page app: unknown paths get index.html.
        let index = ServeFile::new(dir.join("index.html"));
        router = router.fallback_service(ServeDir::new(&dir).fallback(index));
    }
    router
        .with_state(state)
        // Tokens travel in headers, never cookies, so any origin may call the
        // API (the desktop app runs on its own origin).
        .layer(CorsLayer::permissive())
        // Log the path only: media URLs carry the token in the query string,
        // and tokens must never reach the logs.
        .layer(TraceLayer::new_for_http().make_span_with(|req: &axum::http::Request<_>| {
            tracing::info_span!("http", method = %req.method(), path = %req.uri().path())
        }))
}

/// Opens the databases in `data_dir` and makes sure an admin token exists.
///
/// On first start an admin token is written to `data_dir/admin-token` with
/// owner-only permissions. Its value is never logged.
pub fn open_state(config: config::Config) -> anyhow_like::Result<AppState> {
    std::fs::create_dir_all(&config.data_dir)?;
    let library = fluidmusic_core::db::Library::open(&config.data_dir.join("library.sqlite"))?;
    let tokens = auth::Tokens::open(&config.data_dir.join("server.sqlite"))?;
    if tokens.count()? == 0 {
        let (_, secret) = tokens.create("admin", auth::Role::Admin)?;
        write_secret_file(&config.data_dir.join("admin-token"), &secret)?;
        tracing::info!(
            "created the first admin token in {}",
            config.data_dir.join("admin-token").display()
        );
    }
    let ffmpeg = stream::find_ffmpeg(config.ffmpeg.as_deref());
    Ok(AppState::new(config, library, tokens, ffmpeg))
}

fn write_secret_file(path: &Path, secret: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    writeln!(f, "{secret}")
}

/// Minimal boxed-error result for setup code.
pub mod anyhow_like {
    pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
}
