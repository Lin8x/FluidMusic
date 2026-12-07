//! The desktop app's own music library, with no separate server.
//!
//! The app runs FluidMusic's server code inside itself, listening only on
//! 127.0.0.1 at a random port, with a random admin token kept in memory, so
//! the same front end works on this computer's music exactly as it does with
//! a server. It stops when the window closes: no background service. A
//! remote server is then only needed for sync between devices.

use std::path::PathBuf;
use std::sync::OnceLock;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Clone, Serialize)]
pub struct LocalServer {
    pub url: String,
    pub token: String,
}

static LOCAL: OnceLock<Result<LocalServer, String>> = OnceLock::new();

fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("library"))
}

/// Starts the local library once (on first use) and returns where it is.
pub fn start<R: Runtime>(app: &AppHandle<R>) -> Result<LocalServer, String> {
    LOCAL
        .get_or_init(|| start_in(data_dir(app)?, dirs::audio_dir()))
        .clone()
}

/// Runs the library from `dir`; a new library starts with `first_folder`.
pub fn start_in(dir: PathBuf, first_folder: Option<PathBuf>) -> Result<LocalServer, String> {
    {
        {
            let mut config = fluidmusic_server::config::Config {
                name: "This computer".into(),
                bind: "127.0.0.1:0".parse().expect("address"),
                data_dir: dir.clone(),
                web_dir: None,
                announce: false,
                ..Default::default()
            };
            config.updates.mode = fluidmusic_server::config::UpdateMode::Off;
            // New installs start with the computer's Music folder.
            let first = !dir.exists();
            let state = fluidmusic_server::open_state(config).map_err(|e| e.to_string())?;
            if first && let Some(music) = first_folder.filter(|m| m.is_dir()) {
                let _ = state.inner.folders.add(music);
            }
            let token = std::fs::read_to_string(dir.join("admin-token"))
                .map_err(|e| format!("Reading the local token: {e}"))?
                .trim()
                .to_owned();
            let (tx, rx) = std::sync::mpsc::channel();
            std::thread::Builder::new()
                .name("fluidmusic-local".into())
                .spawn(move || {
                    let rt = match tokio::runtime::Builder::new_multi_thread()
                        .worker_threads(2)
                        .enable_all()
                        .build()
                    {
                        Ok(rt) => rt,
                        Err(e) => {
                            let _ = tx.send(Err(e.to_string()));
                            return;
                        }
                    };
                    rt.block_on(async move {
                        let listener = match tokio::net::TcpListener::bind("127.0.0.1:0").await {
                            Ok(l) => l,
                            Err(e) => {
                                let _ = tx.send(Err(e.to_string()));
                                return;
                            }
                        };
                        let addr = listener.local_addr().map_err(|e| e.to_string());
                        let _ = tx.send(addr);
                        if state.inner.config.watch {
                            fluidmusic_server::library::watch(state.clone());
                        }
                        tokio::spawn(fluidmusic_server::targets::scheduler(state.clone()));
                        let s = state.clone();
                        tokio::spawn(async move {
                            let _ = fluidmusic_server::api::run_scan(&s).await;
                        });
                        let _ = axum::serve(
                            listener,
                            fluidmusic_server::app(state)
                                .into_make_service_with_connect_info::<std::net::SocketAddr>(),
                        )
                        .await;
                    });
                })
                .map_err(|e| e.to_string())?;
            let addr = rx.recv().map_err(|e| e.to_string())??;
            Ok(LocalServer {
                url: format!("http://{addr}"),
                token,
            })
        }
    }
}

/// Where this computer's own library is (starting it if needed).
#[tauri::command]
pub fn local_library<R: Runtime>(app: AppHandle<R>) -> Result<LocalServer, String> {
    start(&app)
}

/// Opens the system's folder picker and returns the chosen folder.
#[tauri::command]
pub async fn pick_folder() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new()
            .set_title("Choose a music folder")
            .pick_folder()
            .map(|p| p.to_string_lossy().to_string())
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    #[test]
    fn runs_a_library_on_this_computer() {
        let data = tempfile::tempdir().unwrap();
        let music = tempfile::tempdir().unwrap();
        let lib = super::start_in(
            data.path().join("library"),
            Some(music.path().to_path_buf()),
        )
        .unwrap();
        assert!(lib.url.starts_with("http://127.0.0.1:"));
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let c = reqwest::Client::new();
            let health = c
                .get(format!("{}/api/health", lib.url))
                .send()
                .await
                .unwrap();
            assert!(health.status().is_success());
            let no_token = c
                .get(format!("{}/api/stats", lib.url))
                .send()
                .await
                .unwrap();
            assert_eq!(no_token.status().as_u16(), 401);
            let folders: serde_json::Value = c
                .get(format!("{}/api/libraries", lib.url))
                .bearer_auth(&lib.token)
                .send()
                .await
                .unwrap()
                .json()
                .await
                .unwrap();
            assert_eq!(
                folders["libraries"].as_array().unwrap().len(),
                1,
                "{folders}"
            );
        });
    }
}
