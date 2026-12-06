use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use fluidmusic_core::db::Library;

use crate::auth::Tokens;
use crate::config::Config;

/// Shared server state.
#[derive(Clone)]
pub struct AppState {
    pub inner: Arc<Inner>,
}

pub struct Inner {
    pub config: Config,
    pub library: Mutex<Library>,
    pub tokens: Mutex<Tokens>,
    pub ffmpeg: Option<PathBuf>,
    /// Held while a scan runs, so only one runs at a time.
    pub scan_lock: tokio::sync::Mutex<()>,
}

impl AppState {
    pub fn new(config: Config, library: Library, tokens: Tokens, ffmpeg: Option<PathBuf>) -> Self {
        Self {
            inner: Arc::new(Inner {
                config,
                library: Mutex::new(library),
                tokens: Mutex::new(tokens),
                ffmpeg,
                scan_lock: tokio::sync::Mutex::new(()),
            }),
        }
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
