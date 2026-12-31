//! Outside links. The app's window can't show other pages, so anything that asks for a new
//! window (`window.open`, `target="_blank"`, a link in a service's player) opens in the browser.

use tauri::webview::{NewWindowResponse, WebviewWindowBuilder};
use tauri::{App, Emitter, Url};

/// Opens the main window.
pub fn main_window(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let config = app.config().app.windows[0].clone();
    let handle = app.handle().clone();
    WebviewWindowBuilder::from_config(app.handle(), &config)?
        .on_new_window(move |url, _| {
            if is_web(&url) {
                let handle = handle.clone();
                // The browser's first start can take a while.
                std::thread::spawn(move || {
                    if !open(&url) {
                        let _ = handle.emit("open-failed", url.as_str());
                    }
                });
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}

/// Only web pages: a player's page can't start other programs.
fn is_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
}

#[cfg(target_os = "macos")]
const OPENERS: &[(&str, &[&str])] = &[("open", &[])];
#[cfg(windows)]
const OPENERS: &[(&str, &[&str])] = &[("rundll32", &["url.dll,FileProtocolHandler"])];
#[cfg(not(any(windows, target_os = "macos")))]
const OPENERS: &[(&str, &[&str])] = &[("xdg-open", &[]), ("gio", &["open"])];

fn open(url: &Url) -> bool {
    OPENERS.iter().any(|(program, args)| {
        let mut cmd = std::process::Command::new(program);
        cmd.args(*args).arg(url.as_str());
        if let Ok(dir) = std::env::var("APPDIR") {
            for (name, value) in without_app(std::env::vars_os(), &dir) {
                match value {
                    Some(v) => cmd.env(name, v),
                    None => cmd.env_remove(name),
                };
            }
        }
        // Windows gives no useful exit code here. Elsewhere, one that ran for a while was the
        // browser itself, and closing it isn't a failure.
        let began = std::time::Instant::now();
        cmd.status()
            .is_ok_and(|s| s.success() || cfg!(windows) || began.elapsed().as_secs() > 10)
    })
}

/// An AppImage points programs at the libraries inside it, which can stop a browser from starting.
/// Gives the settings to change: the ones that name `dir`, without those parts.
fn without_app(
    vars: impl Iterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
    dir: &str,
) -> Vec<(String, Option<String>)> {
    if dir.is_empty() {
        return Vec::new();
    }
    vars.filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)))
        .filter(|(_, value)| value.contains(dir))
        .map(|(name, value)| {
            let rest: Vec<&str> = value
                .split(':')
                .filter(|p| !p.is_empty() && !p.contains(dir))
                .collect();
            (name, (!rest.is_empty()).then(|| rest.join(":")))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_pages() {
        let web = |u: &str| is_web(&u.parse().unwrap());
        assert!(web("https://example.com/a?b=c"));
        assert!(web("http://example.com"));
        assert!(!web("file:///etc/passwd"));
        assert!(!web("javascript:alert(1)"));
        assert!(!web("steam://run/1"));
    }

    #[test]
    fn leaves_the_appimage_out() {
        let vars = [
            ("PATH", "/tmp/.mount_x/usr/bin:/usr/bin:/bin"),
            ("GTK_PATH", "/tmp/.mount_x/usr/lib/gtk-3.0"),
            ("HOME", "/home/mira"),
        ];
        let vars = || vars.iter().map(|(k, v)| (k.into(), v.into()));
        assert_eq!(
            without_app(vars(), "/tmp/.mount_x"),
            [
                ("PATH".into(), Some("/usr/bin:/bin".into())),
                ("GTK_PATH".into(), None)
            ]
        );
        assert!(without_app(vars(), "").is_empty());
    }
}
