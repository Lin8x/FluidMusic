use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use fluidmusic_core::db::Library;

use crate::auth::Tokens;
use crate::config::Config;
use crate::sync::SyncStore;

/// Shared server state.
#[derive(Clone)]
pub struct AppState {
    pub inner: Arc<Inner>,
}

pub struct Inner {
    pub config: Config,
    /// Random, stable id of this server (apps key likes and playlists by it).
    /// Read it with [`Inner::server_id`]: a reinstalled app takes its old id
    /// back from the library file.
    pub server_id_lock: std::sync::RwLock<String>,
    /// True while the id was made at this start and no song has been seen
    /// yet, so it may still be replaced by the one in a library file.
    pub id_fresh: std::sync::atomic::AtomicBool,
    /// The library file kept with the music.
    pub library_file: crate::libfile::LibraryFileState,
    pub library: Mutex<Library>,
    pub tokens: Mutex<Tokens>,
    pub sync: Mutex<SyncStore>,
    /// Suggested songs handed out by discovery (for the stream proxy).
    pub catalog: crate::discover::Catalog,
    /// Open apps that can play music ("Play on").
    pub players: crate::players::Registry,
    /// Client for outgoing lookups (through Tor when configured).
    pub http: reqwest::Client,
    pub ffmpeg: Option<PathBuf>,
    /// Held while a scan runs, so only one runs at a time.
    pub scan_lock: tokio::sync::Mutex<()>,
    /// Failed sign-ins per address.
    pub auth_limiter: crate::ratelimit::Limiter,
    /// Signing in from a browser (see `signin.rs`).
    pub signin: crate::signin::Door,
    /// `trusted_proxies`, parsed (see `trust.rs`).
    pub proxies: crate::trust::ProxyList,
    /// The server's own updates.
    pub updates: crate::update::Checker,
    pub started: std::time::Instant,
    /// Client for feeds, radio streams and other hosts anywhere (private
    /// addresses refused; through Tor when configured).
    pub open_http: reqwest::Client,
    /// Stations, episodes and images handed out to the apps.
    pub media_catalog: crate::media::Catalog,
    pub lyrics_cache: crate::media::LyricsCache,
    /// Songs being transcribed (see `lyrics.rs`).
    pub lyric_jobs: crate::lyrics::Jobs,
    /// Music folders added from the apps.
    pub folders: crate::library::Folders,
    /// Bumped to retire the folder watcher when folders change.
    pub watch_generation: std::sync::atomic::AtomicU64,
    /// Backup destinations.
    pub targets: crate::targets::Targets,
    /// Installed plugins (see `plugins/mod.rs`).
    pub plugins: crate::plugins::Plugins,
    /// yt-dlp downloads (see `downloader.rs`).
    pub downloader: crate::downloader::Downloader,
    /// Linked devices and servers, opened when first needed.
    pub links: Mutex<Option<Arc<crate::links::Links>>>,
    /// The ways in from outside (see `away.rs`).
    pub away: crate::away::Away,
    /// Finding and being found by other devices (see `nearby.rs`).
    pub nearby: crate::nearby::Nearby,
}

impl Inner {
    /// This server's id.
    pub fn server_id(&self) -> String {
        self.server_id_lock
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
    }
}

impl AppState {
    pub fn new(
        config: Config,
        library: Library,
        tokens: Tokens,
        sync: SyncStore,
        ffmpeg: Option<PathBuf>,
    ) -> Self {
        Self::with_id(
            config,
            library,
            tokens,
            sync,
            ffmpeg,
            crate::sync::random_hex(),
        )
    }

    pub fn with_id(
        config: Config,
        library: Library,
        tokens: Tokens,
        sync: SyncStore,
        ffmpeg: Option<PathBuf>,
        server_id: String,
    ) -> Self {
        let http = crate::discover::client(config.tor.socks_proxy);
        let auth_limiter = crate::ratelimit::Limiter::new(config.auth_failures_per_minute);
        // Validated with the config; an invalid list here means no proxy is trusted.
        let proxies = config.proxies().unwrap_or_default();
        let open_http = crate::media::open_client(config.tor.socks_proxy);
        let folders = crate::library::Folders::load(&config.data_dir);
        let targets = crate::targets::Targets::load(&config.data_dir);
        let plugins = crate::plugins::Plugins::load(&config.data_dir);
        let downloader =
            crate::downloader::Downloader::load(&config.data_dir, config.tor.socks_proxy);
        Self {
            inner: Arc::new(Inner {
                library_file: crate::libfile::LibraryFileState::load(&config.data_dir),
                config,
                server_id_lock: std::sync::RwLock::new(server_id),
                id_fresh: Default::default(),
                library: Mutex::new(library),
                tokens: Mutex::new(tokens),
                sync: Mutex::new(sync),
                catalog: Default::default(),
                players: Default::default(),
                http,
                ffmpeg,
                scan_lock: tokio::sync::Mutex::new(()),
                auth_limiter,
                signin: Default::default(),
                proxies,
                updates: Default::default(),
                started: std::time::Instant::now(),
                open_http,
                media_catalog: Default::default(),
                lyrics_cache: Default::default(),
                lyric_jobs: Default::default(),
                folders,
                watch_generation: Default::default(),
                targets,
                plugins,
                downloader,
                links: Default::default(),
                away: Default::default(),
                nearby: Default::default(),
            }),
        }
    }

    /// What linked devices call this one.
    pub fn name(&self) -> String {
        let c = &self.inner.config;
        let app = c.in_app.then(|| self.inner.nearby.name()).flatten();
        app.unwrap_or_else(|| c.name.clone())
    }

    /// Every address this server can be reached at, best first. An app has
    /// them only while it listens on the home network.
    pub fn routes(&self) -> Vec<fluidmusic_link::routes::Route> {
        let c = &self.inner.config;
        if !c.in_app {
            return crate::links::routes(c);
        }
        let Some(port) = self.inner.nearby.port() else {
            return vec![];
        };
        crate::links::routes(&Config {
            bind: ([0, 0, 0, 0], port).into(),
            data_dir: c.data_dir.clone(),
            ..Default::default()
        })
    }

    /// Linked devices and servers.
    pub fn links(&self) -> crate::links::Result<Arc<crate::links::Links>> {
        let mut l = self.inner.links.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(l) = &*l {
            return Ok(l.clone());
        }
        let opened = Arc::new(crate::links::Links::open(&self.inner.config.data_dir)?);
        *l = Some(opened.clone());
        Ok(opened)
    }

    /// Runs `f` with the library on a blocking thread.
    pub async fn with_library<T, F>(&self, f: F) -> crate::error::ApiResult<T>
    where
        F: FnOnce(&mut Library) -> fluidmusic_core::Result<T> + Send + 'static,
        T: Send + 'static,
    {
        let inner = self.inner.clone();
        let out = tokio::task::spawn_blocking(move || {
            let mut lib = inner.library.lock().unwrap_or_else(|p| p.into_inner());
            f(&mut lib)
        })
        .await??;
        Ok(out)
    }

    /// Runs `f` with the token store on a blocking thread.
    pub async fn with_tokens<T, F>(&self, f: F) -> crate::error::ApiResult<T>
    where
        F: FnOnce(&Tokens) -> rusqlite::Result<T> + Send + 'static,
        T: Send + 'static,
    {
        let inner = self.inner.clone();
        let out = tokio::task::spawn_blocking(move || {
            let tokens = inner.tokens.lock().unwrap_or_else(|p| p.into_inner());
            f(&tokens)
        })
        .await??;
        Ok(out)
    }
}
