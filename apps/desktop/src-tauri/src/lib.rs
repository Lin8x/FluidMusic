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

const KEYCHAIN_SERVICE: &str = "org.fluidmusic.desktop";
const KEYCHAIN_USER: &str = "device-secret";

/// Returns this device's secret from the OS keychain, creating it the first
/// time. Profile keys mix it in (see the vault crate), so copied profile data
/// can't be unlocked on another computer. Returns `None` when the OS has no
/// usable keychain (for example no Secret Service on a Linux desktop); profiles
/// then rely on their PIN or password alone.
#[tauri::command]
fn device_secret() -> Option<String> {
    use base64::Engine as _;
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER).ok()?;
    if let Ok(existing) = entry.get_password() {
        return Some(existing);
    }
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).ok()?;
    let secret = base64::engine::general_purpose::STANDARD.encode(bytes);
    entry.set_password(&secret).ok()?;
    // Read back to be sure the keychain really stored it.
    entry.get_password().ok().filter(|s| *s == secret)
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![platform_info, device_secret])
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
