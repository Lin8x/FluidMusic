//! FluidMusic desktop: a Tauri window around the same front end the server
//! serves as the web app. The front end talks to your FluidMusic server
//! directly over HTTP; this shell adds a native window and OS integration.

mod app_icon;
mod lan;
mod link;
mod local;
mod outside;
mod update;

/// Returns basic facts about the platform, so the front end can adapt (for
/// example, which output-selection features the OS offers).
#[tauri::command]
fn platform_info() -> serde_json::Value {
    serde_json::json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "version": env!("CARGO_PKG_VERSION"),
        "name": computer_name(),
    })
}

/// What the person or their system calls this computer.
fn computer_name() -> Option<String> {
    let name = if cfg!(target_os = "macos") {
        let out = std::process::Command::new("scutil")
            .args(["--get", "ComputerName"])
            .output();
        String::from_utf8(out.ok()?.stdout).ok()?
    } else if cfg!(windows) {
        std::env::var("COMPUTERNAME").ok()?
    } else {
        std::fs::read_to_string("/proc/sys/kernel/hostname").ok()?
    };
    Some(name.trim().to_owned()).filter(|n| !n.is_empty() && n != "localhost")
}

const KEYCHAIN_SERVICE: &str = "io.github.lin8x.fluidmusic";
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

/// Whether `name` is a safe backup file name (no folders, no hidden files).
fn valid_backup_name(name: &str) -> bool {
    (1..=100).contains(&name.len())
        && !name.starts_with('.')
        && name.ends_with(".fmbackup")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

/// Saves a backup into Documents/FluidMusic Backups and returns its path.
#[tauri::command]
fn save_backup(name: String, data: Vec<u8>) -> Result<String, String> {
    if !valid_backup_name(&name) {
        return Err("invalid backup name".into());
    }
    let dir = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or("no Documents folder")?
        .join("FluidMusic Backups");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&name);
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

pub fn run() {
    update::cleanup();
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(outside::main_window)
        .manage(update::Staged::default())
        .manage(link::Links::default())
        .invoke_handler(tauri::generate_handler![
            platform_info,
            device_secret,
            save_backup,
            app_icon::set_app_icon,
            lan::find_servers,
            link::link_begin,
            link::link_finish,
            link::link_open,
            link::link_forget,
            local::local_library,
            local::pick_folder,
            update::update_install_info,
            update::update_check,
            update::update_download,
            update::update_install,
            update::update_run_command,
            update::update_restart,
            update::update_open_terminal,
            update::update_verify_self,
            update::update_snapshot_save,
            update::update_snapshot_load,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FluidMusic");
}

#[cfg(test)]
mod tests {
    #[test]
    fn backup_names() {
        assert!(super::valid_backup_name("2026-12-06T10-00-00Z.fmbackup"));
        assert!(!super::valid_backup_name("../x.fmbackup"));
        assert!(!super::valid_backup_name(".fmbackup"));
        assert!(!super::valid_backup_name("notes.txt"));
    }

    #[test]
    fn platform_info_has_os() {
        let v = super::platform_info();
        assert!(v["os"].as_str().is_some_and(|s| !s.is_empty()));
    }
}
