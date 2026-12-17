//! Running this computer's own programs (yt-dlp, ffmpeg, a JavaScript
//! runtime) from inside the app.
//!
//! An AppImage starts the app with its own libraries first on
//! LD_LIBRARY_PATH, its own Python in PYTHONHOME and so on. A program from
//! the computer that inherits those breaks: the system ffmpeg fails to load
//! ("undefined symbol"), and so does /usr/bin/env. So programs are started
//! with everything the AppImage added taken out again. On Windows they're
//! started without a console window popping up.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// Variables that only make sense for the AppImage's own programs.
const APP_ONLY: &[&str] = &[
    "PYTHONHOME",
    "PYTHONPATH",
    "PERLLIB",
    "APPDIR",
    "APPIMAGE",
    "ARGV0",
    "OWD",
];

/// The folder an AppImage runs from, while running as one.
fn appdir() -> Option<OsString> {
    std::env::var_os("APPIMAGE")?;
    std::env::var_os("APPDIR").filter(|d| !d.is_empty())
}

/// What to change in `vars` so a program from the computer runs as if
/// started outside the AppImage at `appdir`: `Some(value)` to set a
/// variable, `None` to remove it. Path lists lose the AppImage's entries.
pub fn cleaned_env(
    vars: impl IntoIterator<Item = (OsString, OsString)>,
    appdir: &OsStr,
) -> Vec<(OsString, Option<OsString>)> {
    let dir = Path::new(appdir);
    let mut out = Vec::new();
    for (k, v) in vars {
        if APP_ONLY.iter().any(|a| OsStr::new(a) == k) {
            out.push((k, None));
            continue;
        }
        let parts: Vec<PathBuf> = std::env::split_paths(&v).collect();
        if !parts.iter().any(|p| p.starts_with(dir)) {
            continue;
        }
        let kept: Vec<PathBuf> = parts.into_iter().filter(|p| !p.starts_with(dir)).collect();
        let joined = std::env::join_paths(&kept).ok().filter(|j| !j.is_empty());
        out.push((k, joined));
    }
    out
}

/// A command for a program on this computer, started with the computer's
/// own environment and no console window.
pub fn command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    let mut c = tokio::process::Command::new(program);
    if let Some(dir) = appdir() {
        for (k, v) in cleaned_env(std::env::vars_os(), &dir) {
            match v {
                Some(v) => c.env(k, v),
                None => c.env_remove(k),
            };
        }
    }
    #[cfg(windows)]
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    c
}

/// The computer's PATH, without the AppImage's folders.
fn path() -> Option<OsString> {
    let p = std::env::var_os("PATH")?;
    match appdir() {
        Some(dir) => {
            let dir = PathBuf::from(dir);
            std::env::join_paths(std::env::split_paths(&p).filter(|d| !d.starts_with(&dir))).ok()
        }
        None => Some(p),
    }
}

/// `name` (with .exe on Windows) on the computer's PATH.
pub fn find(name: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(&path()?)
        .filter(|d| d.is_absolute())
        .map(|d| d.join(&file))
        .find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn os(s: &str) -> OsString {
        s.into()
    }

    #[cfg(unix)]
    #[test]
    fn takes_out_what_the_appimage_added() {
        let vars = vec![
            (
                os("LD_LIBRARY_PATH"),
                os("/tmp/.mount_x/usr/lib:/tmp/.mount_x/usr/lib64"),
            ),
            (
                os("PATH"),
                os("/tmp/.mount_x/usr/bin:/usr/local/bin:/usr/bin"),
            ),
            (os("PYTHONHOME"), os("/tmp/.mount_x/usr/")),
            (
                os("XDG_DATA_DIRS"),
                os("/tmp/.mount_x/usr/share:/usr/share"),
            ),
            (os("HOME"), os("/home/me")),
            (
                os("GST_PLUGIN_SYSTEM_PATH"),
                os("/tmp/.mount_x/usr/lib/gstreamer"),
            ),
        ];
        let mut got = cleaned_env(vars, OsStr::new("/tmp/.mount_x"));
        got.sort();
        assert_eq!(
            got,
            vec![
                (os("GST_PLUGIN_SYSTEM_PATH"), None),
                (os("LD_LIBRARY_PATH"), None),
                (os("PATH"), Some(os("/usr/local/bin:/usr/bin"))),
                (os("PYTHONHOME"), None),
                (os("XDG_DATA_DIRS"), Some(os("/usr/share"))),
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_similar_folder_name_is_kept() {
        let vars = vec![(os("PATH"), os("/tmp/.mount_xy/bin:/usr/bin"))];
        assert!(cleaned_env(vars, OsStr::new("/tmp/.mount_x")).is_empty());
    }
}
