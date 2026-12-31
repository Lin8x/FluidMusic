//! Finds FluidMusic servers and apps on the local network, so people can pick
//! one instead of typing an address. Shared with the other apps: see
//! `fluidmusic_server::nearby`.

use fluidmusic_server::nearby::{Found, find};

#[tauri::command]
pub async fn find_servers() -> Vec<Found> {
    find(vec![], "").await
}
