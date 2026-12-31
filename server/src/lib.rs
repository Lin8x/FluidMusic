//! The FluidMusic server: a self-hosted library and streaming API on top of
//! `fluidmusic-core`.

pub mod api;
pub mod api_artists;
pub mod api_library;
pub mod api_m8;
pub mod api_media;
pub mod api_sync;
pub mod api_targets;
pub mod auth;
pub mod away;
pub mod away_cli;
pub mod cloudflare;
pub mod cloudflared;
pub mod config;
pub mod delete;
pub mod discover;
pub mod downloader;
pub mod embedded;
pub mod error;
pub mod external;
pub mod gateway;
pub mod host;
pub mod libfile;
pub mod library;
pub mod link_api;
pub mod link_cli;
pub mod links;
pub mod listen;
pub mod lyrics;
pub mod lyrics_align;
pub mod media;
pub mod metadata;
pub mod mirror;
pub mod nearby;
pub mod ops;
pub mod owned;
pub mod players;
pub mod playlist_albums;
pub mod plugins;
pub mod ratelimit;
pub mod signin;
pub mod source;
pub mod state;
pub mod stream;
pub mod sync;
pub mod targets;
pub mod tls;
pub mod trash;
pub mod trust;
pub mod update;
pub mod watch;

use std::path::Path;

use axum::Router;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

pub use fluidmusic_link::approve::Permission;
pub use state::AppState;

/// Builds the HTTP app: `/api/...` plus the web app (if `web_dir` is set).
pub fn app(state: AppState) -> Router {
    build(state, true)
}

fn build(state: AppState, web: bool) -> Router {
    let mut router = Router::new()
        .nest(
            "/api",
            api::router()
                .merge(api_sync::router())
                .merge(api_m8::router())
                .merge(api_media::router())
                .merge(lyrics::router())
                .merge(api_library::router())
                .merge(delete::router())
                .merge(trash::router())
                .merge(api_artists::router())
                .merge(api_targets::router())
                .merge(plugins::router())
                .merge(downloader::router())
                .merge(playlist_albums::router())
                .merge(watch::router())
                .merge(link_api::router())
                .merge(away::router())
                .merge(signin::router())
                .merge(nearby::router())
                .merge(ops::api_router())
                // API answers are never cached by a proxy or the browser.
                .layer(axum::middleware::map_response(no_store)),
        )
        .merge(ops::root_router(&state));
    if let Some(dir) = state.inner.config.web_dir.clone().filter(|_| web) {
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

async fn no_store(mut res: axum::response::Response) -> axum::response::Response {
    res.headers_mut()
        .entry(axum::http::header::CACHE_CONTROL)
        .or_insert(axum::http::HeaderValue::from_static("no-store"));
    res
}

/// The app for one listener. On the remote listener every request is marked
/// remote, whatever its headers say, and `/metrics` isn't served.
pub fn app_for(state: AppState, listener: trust::Listener) -> Router {
    let web = !listener.is_remote() || state.inner.config.remote_web;
    let notes = state.clone();
    let mut r = build(state, web);
    if listener.is_remote() {
        r = r
            .layer(axum::middleware::from_fn_with_state(notes, signin::note))
            .layer(axum::middleware::from_fn(remote_only_public));
    }
    r.layer(axum::Extension(listener))
}

async fn remote_only_public(
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    if req.uri().path() == "/metrics" {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    }
    next.run(req).await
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
    let sync = sync::SyncStore::open(
        &config.data_dir.join("sync.sqlite"),
        &config.data_dir.join("backups"),
    )?;
    let ffmpeg = stream::find_ffmpeg(config.ffmpeg.as_deref());
    let id_file = config.data_dir.join("server-id");
    let mut fresh = false;
    let server_id = match std::fs::read_to_string(&id_file) {
        Ok(s) if sync::valid_id(s.trim()) => s.trim().to_owned(),
        _ => {
            let id = sync::random_hex();
            std::fs::write(&id_file, &id)?;
            fresh = true;
            id
        }
    };
    let state = AppState::with_id(config, library, tokens, sync, ffmpeg, server_id);
    state
        .inner
        .id_fresh
        .store(fresh, std::sync::atomic::Ordering::SeqCst);
    Ok(state)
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

/// Copies the server's SQLite databases from `data_dir` into `to` with
/// `VACUUM INTO`, which is consistent even while the server is running.
/// Returns the files written.
pub fn backup_databases(
    data_dir: &Path,
    to: &Path,
) -> anyhow_like::Result<Vec<std::path::PathBuf>> {
    std::fs::create_dir_all(to)?;
    let stamp = sync::now();
    let mut out = Vec::new();
    for name in [
        "library.sqlite",
        "server.sqlite",
        "sync.sqlite",
        "links.sqlite",
    ] {
        let src = data_dir.join(name);
        if !src.exists() {
            continue;
        }
        let dest = to.join(format!(
            "{}-{stamp}.sqlite",
            name.trim_end_matches(".sqlite")
        ));
        if dest.exists() {
            return Err(format!("{} already exists", dest.display()).into());
        }
        let conn = rusqlite::Connection::open(&src)?;
        conn.execute("VACUUM INTO ?1", [dest.to_string_lossy()])?;
        out.push(dest);
    }
    Ok(out)
}

/// Restores a server backup made by a backup destination into `data_dir`.
pub fn restore(data_dir: &Path, file: &Path, dry_run: bool) -> anyhow_like::Result<()> {
    use base64::Engine as _;
    let bytes = std::fs::read(file)?;
    let header = fluidmusic_vault::backup::inspect(&bytes).map_err(|e| e.to_string())?;
    let password = if header.encrypted() {
        eprint!("Backup password: ");
        let mut line = String::new();
        // Read without echo where possible.
        let _ = std::process::Command::new("stty").arg("-echo").status();
        std::io::stdin().read_line(&mut line)?;
        let _ = std::process::Command::new("stty").arg("echo").status();
        eprintln!();
        Some(fluidmusic_vault::lock::Secret::from(
            line.trim_end_matches(['\r', '\n']),
        ))
    } else {
        None
    };
    let payload =
        fluidmusic_vault::backup::open(&bytes, password.as_ref()).map_err(|e| e.to_string())?;
    let v: serde_json::Value = serde_json::from_str(&payload)?;
    let files = v["files"].as_object().ok_or("this isn't a server backup")?;
    let b64 = base64::engine::general_purpose::STANDARD;
    let stamp = sync::now();
    for (name, data) in files {
        let rel = name.strip_prefix("db/").unwrap_or(name);
        if rel.split('/').any(|p| p == ".." || p.is_empty()) {
            return Err(format!("unsafe path in backup: {name}").into());
        }
        let target = data_dir.join(rel);
        println!(
            "{}{}",
            if dry_run {
                "would restore "
            } else {
                "restoring "
            },
            target.display()
        );
        if dry_run {
            continue;
        }
        let bytes = b64.decode(data.as_str().unwrap_or_default())?;
        if target.exists() {
            std::fs::rename(
                &target,
                target.with_extension(format!("before-restore-{stamp}")),
            )?;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if rel == links::KEYS {
            // Secret keys: readable by their owner only.
            write_secret_file(&target, &String::from_utf8(bytes)?)?;
        } else {
            std::fs::write(&target, bytes)?;
        }
    }
    println!(
        "{}",
        if dry_run {
            "Dry run: nothing changed."
        } else {
            "Restored. Start the server again."
        }
    );
    Ok(())
}
