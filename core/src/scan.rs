//! Walk a folder and pick up supported audio files.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use walkdir::{DirEntry, WalkDir};

use crate::Result;

/// File extensions picked up by a scan (compared case-insensitively).
pub const AUDIO_EXTENSIONS: &[&str] = &["flac", "m4a", "mp3", "ogg", "opus", "wav"];

/// Music video file extensions.
pub const VIDEO_EXTENSIONS: &[&str] = &["mp4", "m4v", "mkv", "webm", "mov"];

pub fn is_video_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| VIDEO_EXTENSIONS.iter().any(|a| a.eq_ignore_ascii_case(e)))
}

/// An audio file found by [`scan_dir`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScannedFile {
    pub path: PathBuf,
    /// Modification time in nanoseconds since the Unix epoch (0 if unknown).
    pub mtime_ns: i64,
    pub size: u64,
}

/// Returns true if `path` has one of the [`AUDIO_EXTENSIONS`].
pub fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| AUDIO_EXTENSIONS.iter().any(|a| a.eq_ignore_ascii_case(e)))
}

fn is_hidden(entry: &DirEntry) -> bool {
    // The root itself is never skipped, even if its name starts with a dot.
    entry.depth() > 0
        && entry
            .file_name()
            .to_str()
            .is_some_and(|n| n.starts_with('.'))
}

/// Walks `root` recursively and returns supported audio files, sorted by path.
///
/// Hidden files and folders (names starting with `.`) are skipped. Symlinks are
/// not followed.
pub fn scan_dir(root: &Path) -> Result<Vec<ScannedFile>> {
    scan_matching(root, is_audio_file)
}

/// Walks `root` for music videos, like [`scan_dir`].
pub fn scan_videos(root: &Path) -> Result<Vec<ScannedFile>> {
    scan_matching(root, is_video_file)
}

fn scan_matching(root: &Path, keep: fn(&Path) -> bool) -> Result<Vec<ScannedFile>> {
    let mut out = Vec::new();
    for entry in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| !is_hidden(e))
    {
        let entry = entry?;
        if !entry.file_type().is_file() || !keep(entry.path()) {
            continue;
        }
        let meta = entry.metadata()?;
        let mtime_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |d| i64::try_from(d.as_nanos()).unwrap_or(i64::MAX));
        out.push(ScannedFile {
            path: entry.into_path(),
            mtime_ns,
            size: meta.len(),
        });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn picks_audio_and_skips_hidden() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        for f in [
            "one.flac",
            "a/two.MP3",
            "a/b/three.m4a",
            "a/b/four.ogg",
            "five.opus",
            "six.wav",
            "notes.txt",
            "cover.jpg",
            ".secret.flac",
            ".hidden/seven.flac",
        ] {
            fs::write(root.join(f), b"x").unwrap();
        }
        let found: Vec<_> = scan_dir(root)
            .unwrap()
            .into_iter()
            .map(|f| f.path.strip_prefix(root).unwrap().to_path_buf())
            .collect();
        let expected: Vec<PathBuf> = [
            "a/b/four.ogg",
            "a/b/three.m4a",
            "a/two.MP3",
            "five.opus",
            "one.flac",
            "six.wav",
        ]
        .iter()
        .map(PathBuf::from)
        .collect();
        assert_eq!(found, expected);
    }
}
