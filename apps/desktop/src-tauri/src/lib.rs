//! FluidMusic desktop: a Tauri window around the same front end the server
//! serves as the web app. The front end talks to your FluidMusic server
//! directly over HTTP; this shell adds a native window and OS integration.

/// Returns basic facts about the platform, so the front end can adapt (for
/// example, which output-selection features the OS offers).
#[tauri::command]
fn platform_info() -> serde_json::Value {
    serde_json::json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "version": env!("CARGO_PKG_VERSION"),
    })
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![platform_info])
        .run(tauri::generate_context!())
        .expect("error while running FluidMusic");
}

#[cfg(test)]
mod tests {
    #[test]
    fn platform_info_has_os() {
        let v = super::platform_info();
        assert!(v["os"].as_str().is_some_and(|s| !s.is_empty()));
    }
}
