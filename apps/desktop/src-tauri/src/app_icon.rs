//! Settings > Appearance > App icon: shows another icon while the app runs.
//!
//! macOS changes the Dock icon and Windows the window and taskbar icon, both
//! until the app closes (the front end sets it again at the next start). Linux
//! changes the window icon and, where the app has an app menu entry, that too.

/// The picture for one of the choices in scripts/icons.py, or `None` for an unknown name.
fn picture(name: &str) -> Option<&'static [u8]> {
    // macOS icons sit on Apple's grid with a margin; the others fill their square.
    macro_rules! icon {
        ($name:literal) => {{
            #[cfg(target_os = "macos")]
            let bytes: &[u8] = include_bytes!(concat!("../icons/alt/", $name, "-mac.png"));
            #[cfg(not(target_os = "macos"))]
            let bytes: &[u8] = include_bytes!(concat!("../icons/alt/", $name, ".png"));
            Some(bytes)
        }};
    }
    match name {
        "default" => icon!("default"),
        "dark" => icon!("dark"),
        "light" => icon!("light"),
        "minimal" => icon!("minimal"),
        "ocean" => icon!("ocean"),
        "sunset" => icon!("sunset"),
        _ => None,
    }
}

/// Switches the icon. Runs on the main thread, as macOS needs.
#[tauri::command]
pub fn set_app_icon(window: tauri::WebviewWindow, name: String) -> Result<(), String> {
    let bytes = picture(&name).ok_or("unknown icon")?;
    show(&window, bytes)?;
    #[cfg(target_os = "linux")]
    linux::app_menu(&name, bytes).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn show(_window: &tauri::WebviewWindow, bytes: &[u8]) -> Result<(), String> {
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;
    let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    let image = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(bytes))
        .ok_or("couldn't read the icon")?;
    // SAFETY: called on the main thread with a valid image.
    unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image)) };
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn show(window: &tauri::WebviewWindow, bytes: &[u8]) -> Result<(), String> {
    let image = tauri::image::Image::from_bytes(bytes).map_err(|e| e.to_string())?;
    window.set_icon(image).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    taskbar(window)?;
    Ok(())
}

/// Tauri sets only the small (title bar) icon; the taskbar and Alt+Tab use the big one.
#[cfg(windows)]
fn taskbar(window: &tauri::WebviewWindow) -> Result<(), String> {
    const WM_GETICON: u32 = 0x007F;
    const WM_SETICON: u32 = 0x0080;
    const ICON_SMALL: usize = 0;
    const ICON_BIG: usize = 1;
    #[link(name = "user32")]
    unsafe extern "system" {
        fn SendMessageW(hwnd: *mut std::ffi::c_void, msg: u32, w: usize, l: isize) -> isize;
    }
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    // SAFETY: our own window's handle, on its thread. The window keeps the icon it was just given.
    unsafe {
        let icon = SendMessageW(hwnd, WM_GETICON, ICON_SMALL, 0);
        if icon != 0 {
            SendMessageW(hwnd, WM_SETICON, ICON_BIG, icon);
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
mod linux {
    use std::path::Path;
    use std::{fs, io};

    /// The installers' names for the app menu entry.
    const ENTRIES: [&str; 2] = ["FluidMusic.desktop", "fluidmusic.desktop"];
    /// Marks an entry this app copied into the home folder, so it can take it away again.
    const MARK: &str = "X-FluidMusic-Icon=true";

    /// Points the app menu entry at the chosen icon. Wayland also takes the window's icon from it.
    pub fn app_menu(name: &str, bytes: &[u8]) -> io::Result<()> {
        // Flatpak and Snap keep their own entry, which an app can't change from inside.
        if std::env::var_os("FLATPAK_ID").is_some() || std::env::var_os("SNAP").is_some() {
            return Ok(());
        }
        let Some(data) = dirs::data_dir() else {
            return Ok(());
        };
        apply(&data, Path::new("/usr/share/applications"), name, bytes)
    }

    pub fn apply(data: &Path, system: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
        let picture = data.join("icons/fluidmusic-app-icon.png");
        let chosen = name != "default";
        for entry in ENTRIES {
            let own = data.join("applications").join(entry);
            let text = fs::read_to_string(&own).ok();
            let copied = text
                .as_deref()
                .is_some_and(|t| t.lines().any(|l| l == MARK));
            if !chosen {
                match text {
                    Some(_) if copied => fs::remove_file(&own)?,
                    Some(t) if t.contains("fluidmusic-app-icon.png") => {
                        fs::write(&own, with_icon(&t, "fluidmusic", false))?;
                    }
                    _ => {}
                }
                continue;
            }
            // A copy is made again from the installed entry, so it follows updates.
            let installed = fs::read_to_string(system.join(entry)).ok();
            let (base, mark) = match (text, installed) {
                (Some(t), _) if !copied => (t, false),
                (_, Some(t)) => (t, true),
                _ => continue,
            };
            fs::create_dir_all(data.join("applications"))?;
            fs::create_dir_all(data.join("icons"))?;
            fs::write(&picture, bytes)?;
            fs::write(&own, with_icon(&base, &picture.to_string_lossy(), mark))?;
        }
        if !chosen && picture.exists() {
            fs::remove_file(&picture)?;
        }
        Ok(())
    }

    /// A desktop entry with its `Icon=` line replaced.
    fn with_icon(entry: &str, icon: &str, mark: bool) -> String {
        let mut out = String::new();
        for line in entry.lines() {
            if line.starts_with("Icon=") {
                out += &format!("Icon={icon}\n");
                if mark {
                    out += &format!("{MARK}\n");
                }
            } else {
                out += &format!("{line}\n");
            }
        }
        out
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const ENTRY: &str = "[Desktop Entry]\nName=FluidMusic\nIcon=fluidmusic\nExec=fluidmusic\n";

        #[test]
        fn installed_for_everyone() {
            let (home, sys) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            fs::write(sys.path().join("FluidMusic.desktop"), ENTRY).unwrap();
            let own = home.path().join("applications/FluidMusic.desktop");
            apply(home.path(), sys.path(), "dark", b"png").unwrap();
            apply(home.path(), sys.path(), "ocean", b"png2").unwrap();
            let t = fs::read_to_string(&own).unwrap();
            assert!(t.contains("fluidmusic-app-icon.png") && t.contains("Exec=fluidmusic"));
            assert_eq!(t.matches(MARK).count(), 1);
            apply(home.path(), sys.path(), "default", b"png").unwrap();
            assert!(!own.exists());
            assert!(!home.path().join("icons/fluidmusic-app-icon.png").exists());
        }

        #[test]
        fn installed_in_the_home_folder() {
            let (home, sys) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            let own = home.path().join("applications/fluidmusic.desktop");
            fs::create_dir_all(own.parent().unwrap()).unwrap();
            fs::write(&own, ENTRY).unwrap();
            apply(home.path(), sys.path(), "light", b"png").unwrap();
            assert!(!fs::read_to_string(&own).unwrap().contains(MARK));
            apply(home.path(), sys.path(), "default", b"png").unwrap();
            assert_eq!(fs::read_to_string(&own).unwrap(), ENTRY);
        }

        #[test]
        fn not_installed() {
            let (home, sys) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
            apply(home.path(), sys.path(), "dark", b"png").unwrap();
            assert_eq!(fs::read_dir(home.path()).unwrap().count(), 0);
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn known_icons_only() {
        for n in ["default", "dark", "light", "minimal", "ocean", "sunset"] {
            assert!(super::picture(n).unwrap().starts_with(b"\x89PNG"), "{n}");
        }
        assert!(super::picture("../x").is_none());
    }
}
