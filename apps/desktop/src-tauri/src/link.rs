//! Linking this computer to a server, and the encrypted connection to it.
//! The work is in `fluidmusic_server::gateway`, shared with the other apps.

use std::path::PathBuf;
use std::sync::Mutex;

use fluidmusic_server::Permission;
use fluidmusic_server::embedded::Embedded;
use fluidmusic_server::gateway::{self, Pending};
use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Default)]
pub struct Links {
    pending: Mutex<Option<Pending>>,
    open: Mutex<Option<Embedded>>,
}

fn dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(d.join("link"))
}

#[derive(serde::Serialize)]
pub struct Asked {
    /// Must be the same on the other screen.
    digits: String,
    id: String,
}

/// Asks a server to link this computer.
#[tauri::command]
pub async fn link_begin(
    links: State<'_, Links>,
    address: String,
    code: String,
    name: String,
) -> Result<Asked, String> {
    let p = gateway::begin(&address, &code, &name, "computer", Permission::Full).await?;
    let asked = Asked {
        digits: p.digits().to_owned(),
        id: p.id().to_owned(),
    };
    *links.pending.lock().unwrap_or_else(|p| p.into_inner()) = Some(p);
    Ok(asked)
}

/// Waits until it's approved, then keeps the link.
#[tauri::command]
pub async fn link_finish<R: Runtime>(
    app: AppHandle<R>,
    links: State<'_, Links>,
) -> Result<String, String> {
    let p = links
        .pending
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
        .ok_or("Start again with a new code.")?;
    let name = gateway::finish(&dir(&app)?, p).await?;
    *links.open.lock().unwrap_or_else(|p| p.into_inner()) = None;
    Ok(name)
}

/// Where the app reaches its linked server (starting it on first use).
#[tauri::command]
pub fn link_open<R: Runtime>(
    app: AppHandle<R>,
    links: State<'_, Links>,
) -> Result<Embedded, String> {
    let mut open = links.open.lock().unwrap_or_else(|p| p.into_inner());
    if let Some(e) = &*open {
        return Ok(e.clone());
    }
    let e = gateway::start(dir(&app)?)?;
    *open = Some(e.clone());
    Ok(e)
}

/// Forgets the link on this computer.
#[tauri::command]
pub fn link_forget<R: Runtime>(app: AppHandle<R>, links: State<'_, Links>) -> Result<(), String> {
    gateway::forget(&dir(&app)?);
    *links.open.lock().unwrap_or_else(|p| p.into_inner()) = None;
    Ok(())
}
