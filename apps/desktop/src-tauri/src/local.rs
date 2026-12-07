//! The desktop app's own music library, with no separate server: FluidMusic's
//! server code runs inside the app (see `fluidmusic_server::embedded`),
//! starting with the computer's Music folder. It stops with the window.

use std::sync::OnceLock;

use fluidmusic_server::embedded::Embedded;
use tauri::{AppHandle, Manager, Runtime};

static LOCAL: OnceLock<Result<Embedded, String>> = OnceLock::new();

/// Where this computer's own library is (starting it on first use).
#[tauri::command]
pub fn local_library<R: Runtime>(app: AppHandle<R>) -> Result<Embedded, String> {
    LOCAL
        .get_or_init(|| {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| e.to_string())?
                .join("library");
            fluidmusic_server::embedded::start(dir, dirs::audio_dir(), "This computer")
        })
        .clone()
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
