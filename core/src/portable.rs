//! The library file: what FluidMusic knows about each song, kept outside the
//! app so it survives a reinstall, a lost database or a lost music file.
//!
//! It's one JSON file, `fluidmusic-library.json`, by default in a hidden `.fluidmusic`
//! folder inside the music folder (people can choose another place, such as a
//! synced folder). For every song it keeps the song's id (which likes,
//! playlists and play history in the profiles refer to), where the file was,
//! a fingerprint of the file, its tags, the tag edits made in FluidMusic, the
//! cover it uses, and when it was added and last seen.
//!
//! When a song shows up again after the database was rebuilt, or a lost file
//! is put back (even downloaded again), it is recognised by its fingerprint,
//! its place in the music folder or its tags, and gets its old id and edits
//! back. Songs whose file is gone stay in the file, marked missing.
//!
//! The format is documented in `docs/library-file.md`. Profile data (likes,
//! playlists, history) is never written here: it stays encrypted in the
//! profiles, and only finds its songs again through the ids kept here.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::db::{BlockedSong, Library};
use crate::tags::Track;
use crate::{Error, Result};

/// `format` of every library file.
pub const FORMAT: &str = "fluidmusic-library";
/// The newest format version this code writes and reads.
pub const VERSION: u32 = 1;
/// The hidden folder inside a music folder that holds the default library file.
pub const DIR: &str = ".fluidmusic";
/// The library file's name.
pub const FILE: &str = "fluidmusic-library.json";

/// The default place of the library file for a music folder.
pub fn default_path(music_folder: &Path) -> PathBuf {
    music_folder.join(DIR).join(FILE)
}

/// Tag fields that can be edited, as named in [`Song::edits`].
pub const EDIT_FIELDS: &[&str] = &[
    "title",
    "artist",
    "album",
    "album_artist",
    "genre",
    "track_no",
    "disc_no",
    "year",
    "source",
];

/// Background visuals a song can be set to play with (see [`Song::visual`]):
/// `Auto` picks one that fits the song's sound, `Off` shows none.
pub const VISUALS: &[&str] = &["Auto", "Off", "Waves", "Bars", "Pulse", "Orbit"];

/// The whole library file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LibraryFile {
    /// Always [`FORMAT`].
    pub format: String,
    /// [`VERSION`] when written by this code.
    pub version: u32,
    /// The id of the library (server) that wrote it: likes and playlists are
    /// keyed by it, so a reinstalled app takes it back.
    #[serde(default)]
    pub library_id: Option<String>,
    /// Unix time in seconds of the last save.
    #[serde(default)]
    pub saved_at: i64,
    #[serde(default)]
    pub songs: Vec<Song>,
    /// Files kept out of the library, so they stay hidden after a reinstall.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden: Vec<HiddenSong>,
    /// Deleted songs kept from coming back.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blocked: Vec<BlockedSong>,
}

/// A file kept out of the library.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HiddenSong {
    /// The music folder it's in, and its path inside it (with `/`).
    pub folder: String,
    pub path: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    /// Unix seconds.
    #[serde(default)]
    pub hidden_at: i64,
}

impl Default for LibraryFile {
    fn default() -> Self {
        Self {
            format: FORMAT.into(),
            version: VERSION,
            library_id: None,
            saved_at: 0,
            songs: Vec::new(),
            hidden: Vec::new(),
            blocked: Vec::new(),
        }
    }
}

/// One song in the library file.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Song {
    /// The song's id in the library. Likes, playlists and history refer to it.
    pub id: i64,
    /// `sha256:` of the file's size, first 64 KiB and last 64 KiB.
    #[serde(default)]
    pub fingerprint: String,
    /// The music folder the file was in (full path).
    #[serde(default)]
    pub folder: String,
    /// The file's path inside that folder, with `/` between folders.
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub size: u64,
    /// The file's modification time (ns) when the fingerprint was taken.
    #[serde(default)]
    pub mtime_ns: i64,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub album: Option<String>,
    #[serde(default)]
    pub album_artist: Option<String>,
    #[serde(default)]
    pub track_no: Option<u32>,
    #[serde(default)]
    pub disc_no: Option<u32>,
    #[serde(default)]
    pub year: Option<u16>,
    #[serde(default)]
    pub genre: Option<String>,
    #[serde(default)]
    pub duration_ms: u64,
    #[serde(default)]
    pub codec: String,
    /// Where the cover comes from: `embedded`, or a picture's path inside the
    /// music folder (such as `Artist/Album/cover.jpg`).
    #[serde(default)]
    pub artwork: Option<String>,
    /// The MusicBrainz release a cover was saved from, if one was.
    #[serde(default)]
    pub cover_release: Option<String>,
    /// Tag edits made in FluidMusic, by field ([`EDIT_FIELDS`]); `null`
    /// removes the field. They're written to the file again when it comes
    /// back without them (for example downloaded again).
    #[serde(default)]
    pub edits: BTreeMap<String, Value>,
    /// Unix time in seconds the song was first seen.
    #[serde(default)]
    pub added_at: i64,
    /// Unix time in seconds the file was last seen.
    #[serde(default)]
    pub seen_at: i64,
    /// Set while the file can't be found.
    #[serde(default)]
    pub missing_since: Option<i64>,
    /// The background visual chosen for this song ([`VISUALS`]); unset, the
    /// app's own setting is used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<String>,
    /// Unix time in seconds the song was deleted. Only its id is
    /// kept here then, so a new song never takes over its likes and playlists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
}

impl Song {
    /// Forgets everything about a deleted song but its id.
    fn delete(&mut self, now: i64) {
        *self = Self {
            id: self.id,
            // Newer than any other copy of the library file says.
            seen_at: now.max(self.seen_at + 1),
            missing_since: Some(now),
            deleted_at: Some(now),
            ..Self::default()
        };
    }

    fn set_tags(&mut self, t: &Track) {
        self.title.clone_from(&t.title);
        self.artist.clone_from(&t.artist);
        self.album.clone_from(&t.album);
        self.album_artist.clone_from(&t.album_artist);
        self.track_no = t.track_no;
        self.disc_no = t.disc_no;
        self.year = t.year;
        self.genre.clone_from(&t.genre);
        self.duration_ms = t.duration_ms;
        self.codec.clone_from(&t.codec);
    }

    /// Records a tag edit (a JSON object of [`EDIT_FIELDS`]).
    pub fn record_edits(&mut self, edit: &Value) {
        self.edits.extend(edit_map(edit));
    }
}

/// The fields of a tag edit (a JSON object of [`EDIT_FIELDS`]), trimmed,
/// with empty text as `null` (remove).
pub fn edit_map(edit: &Value) -> BTreeMap<String, Value> {
    let mut out = BTreeMap::new();
    if let Some(obj) = edit.as_object() {
        for f in EDIT_FIELDS {
            if let Some(v) = obj.get(*f) {
                let v = match v {
                    Value::String(s) if s.trim().is_empty() => Value::Null,
                    Value::String(s) => Value::String(s.trim().to_owned()),
                    other => other.clone(),
                };
                out.insert((*f).to_owned(), v);
            }
        }
    }
    out
}

/// The visual name in [`VISUALS`] that `name` stands for (any letter case).
pub fn visual_name(name: &str) -> Option<&'static str> {
    VISUALS
        .iter()
        .copied()
        .find(|v| v.eq_ignore_ascii_case(name.trim()))
}

/// Reads a library file; `Ok(None)` when there is none.
pub fn load(path: &Path) -> Result<Option<LibraryFile>> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    let file: LibraryFile = serde_json::from_slice(&bytes).map_err(|e| Error::Unsupported {
        path: path.to_path_buf(),
        reason: format!("not a FluidMusic library file: {e}"),
    })?;
    if file.format != FORMAT {
        return Err(Error::Unsupported {
            path: path.to_path_buf(),
            reason: "not a FluidMusic library file".into(),
        });
    }
    if file.version > VERSION {
        return Err(Error::Unsupported {
            path: path.to_path_buf(),
            reason: format!(
                "this library file was written by a newer FluidMusic (format {}); update FluidMusic to use it",
                file.version
            ),
        });
    }
    Ok(Some(file))
}

/// Writes a library file safely: to a temporary file next to it, then renamed
/// over the old one, so a crash never leaves half a file.
pub fn save(path: &Path, file: &LibraryFile) -> Result<()> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    let mut out = file.clone();
    out.format = FORMAT.into();
    out.version = VERSION;
    out.songs.sort_by_key(|s| s.id);
    let json = serde_json::to_vec_pretty(&out).map_err(|e| Error::Unsupported {
        path: path.to_path_buf(),
        reason: e.to_string(),
    })?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// Combines two library files: for a song in both, the one seen last wins.
pub fn merge(mut a: LibraryFile, b: LibraryFile) -> LibraryFile {
    let mut by_id: HashMap<i64, usize> =
        a.songs.iter().enumerate().map(|(i, s)| (s.id, i)).collect();
    for s in b.songs {
        match by_id.get(&s.id) {
            Some(&i) => {
                if s.seen_at > a.songs[i].seen_at {
                    a.songs[i] = s;
                }
            }
            None => {
                by_id.insert(s.id, a.songs.len());
                a.songs.push(s);
            }
        }
    }
    if a.library_id.is_none() || (b.saved_at > a.saved_at && b.library_id.is_some()) {
        a.library_id = b.library_id.or(a.library_id);
    }
    // The hidden and blocked lists are kept whole: the ones saved last win.
    if b.saved_at > a.saved_at || a.hidden.is_empty() && a.saved_at == 0 {
        a.hidden = b.hidden;
        a.blocked = b.blocked;
    }
    a.saved_at = a.saved_at.max(b.saved_at);
    a.songs.sort_by_key(|s| s.id);
    a
}

/// `sha256:` of the file's size, first 64 KiB and last 64 KiB: quick, and
/// the same for the same file wherever it is.
pub fn fingerprint(path: &Path) -> Result<String> {
    use std::io::{Seek, SeekFrom};
    const CHUNK: u64 = 64 * 1024;
    let mut f = std::fs::File::open(path)?;
    let size = f.metadata()?.len();
    let mut h = Sha256::new();
    h.update(size.to_le_bytes());
    let mut buf = Vec::with_capacity(usize::try_from(CHUNK).unwrap_or(65536));
    (&mut f).take(CHUNK).read_to_end(&mut buf)?;
    h.update(&buf);
    if size > CHUNK {
        f.seek(SeekFrom::Start(size.saturating_sub(CHUNK).max(CHUNK)))?;
        buf.clear();
        f.take(CHUNK).read_to_end(&mut buf)?;
        h.update(&buf);
    }
    let digest = h.finalize();
    let mut out = String::with_capacity(7 + 64);
    out.push_str("sha256:");
    for b in digest.iter() {
        out.push_str(&format!("{b:02x}"));
    }
    Ok(out)
}

/// Where a song's cover comes from (see [`Song::artwork`]).
fn artwork(path: &Path, rel_dir: &str) -> Option<String> {
    use lofty::file::TaggedFileExt as _;
    if lofty::read_from_path(path).is_ok_and(|t| t.tags().iter().any(|t| !t.pictures().is_empty()))
    {
        return Some("embedded".into());
    }
    let dir = path.parent()?;
    for name in crate::tags::FOLDER_COVERS {
        if dir.join(name).is_file() {
            return Some(if rel_dir.is_empty() {
                (*name).to_owned()
            } else {
                format!("{rel_dir}/{name}")
            });
        }
    }
    None
}

/// A path inside `folder`, with `/` between folders.
/// Keeps the hidden list in the library and in the library file the same.
/// The library's list wins, except the first time a library meets a library
/// file (a reinstall): then the file's hidden songs are hidden again.
pub fn sync_hidden(lib: &mut Library, file: &mut LibraryFile, folders: &[PathBuf]) -> Result<()> {
    const KEY: &str = "hidden-restored";
    if lib.meta(KEY)?.is_none() {
        let have: HashSet<PathBuf> = lib.hidden()?.into_iter().map(|h| h.path).collect();
        for h in &file.hidden {
            let path = if h.folder.is_empty() {
                PathBuf::from(&h.path)
            } else {
                Path::new(&h.folder).join(&h.path)
            };
            if !have.contains(&path) {
                lib.hide(&crate::db::HiddenFile {
                    path,
                    title: h.title.clone(),
                    artist: h.artist.clone(),
                    hidden_at: h.hidden_at,
                })?;
            }
        }
        lib.set_meta(KEY, "1")?;
    }
    file.hidden = lib
        .hidden()?
        .into_iter()
        .map(|h| {
            let (folder, path) = folders
                .iter()
                .find(|f| h.path.starts_with(f))
                .and_then(|f| Some((f.to_string_lossy().into_owned(), relative(f, &h.path)?)))
                .unwrap_or_else(|| (String::new(), h.path.to_string_lossy().into_owned()));
            HiddenSong {
                folder,
                path,
                title: h.title,
                artist: h.artist,
                hidden_at: h.hidden_at,
            }
        })
        .collect();
    Ok(())
}

/// Keeps the list of blocked songs in the library and in the library file the
/// same, like [`sync_hidden`].
pub fn sync_blocked(lib: &mut Library, file: &mut LibraryFile) -> Result<()> {
    const KEY: &str = "blocked-restored";
    if lib.meta(KEY)?.is_none() {
        let have = lib.blocked()?;
        for b in &file.blocked {
            if !have.iter().any(|h| {
                BlockedSong {
                    id: b.id,
                    ..h.clone()
                } == *b
            }) {
                lib.block(b)?;
            }
        }
        lib.set_meta(KEY, "1")?;
    }
    file.blocked = lib.blocked()?;
    for b in &mut file.blocked {
        b.id = 0;
    }
    Ok(())
}

/// Forgets the song whose file was at `path`, after it was deleted for good.
pub fn delete_song(file: &mut LibraryFile, path: &Path, id: Option<i64>, now: i64) {
    for s in &mut file.songs {
        let here = !s.folder.is_empty() && Path::new(&s.folder).join(&s.path) == path;
        if here || id == Some(s.id) {
            s.delete(now);
        }
    }
}

/// Takes a deleted song back in, with its old id and edits, now that its file
/// is at `path` again (inside `folder`). [`reconcile`] then gives the library's
/// song that id. Does nothing when the id has gone to another song.
pub fn restore_song(file: &mut LibraryFile, song: Song, folder: &Path, path: &Path, now: i64) {
    let Some(rel) = relative(folder, path) else {
        return;
    };
    let same_id = |s: &Song| s.id == song.id;
    if file
        .songs
        .iter()
        .any(|s| same_id(s) && s.deleted_at.is_none())
    {
        return;
    }
    // Newer than the note that it was deleted, in any copy of the library file.
    let deleted = file
        .songs
        .iter()
        .find(|s| same_id(s))
        .map_or(0, |s| s.seen_at);
    let folder = folder.to_string_lossy().into_owned();
    // Its file may have been found again as a new song meanwhile.
    file.songs
        .retain(|s| !same_id(s) && !(s.folder == folder && s.path == rel));
    file.songs.push(Song {
        folder,
        path: rel,
        seen_at: now.max(deleted + 1),
        missing_since: None,
        deleted_at: None,
        ..song
    });
}

fn relative(folder: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(folder).ok()?;
    let parts: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    Some(parts.join("/"))
}

fn norm(s: Option<&str>) -> String {
    s.unwrap_or("")
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// The value of an edited field as it is in `t`.
fn track_value(t: &Track, field: &str) -> Value {
    let s = |v: &Option<String>| v.clone().map_or(Value::Null, Value::String);
    match field {
        "title" => s(&t.title),
        "artist" => s(&t.artist),
        "album" => s(&t.album),
        "album_artist" => s(&t.album_artist),
        "genre" => s(&t.genre),
        "track_no" => t.track_no.map_or(Value::Null, Value::from),
        "disc_no" => t.disc_no.map_or(Value::Null, Value::from),
        "year" => t.year.map_or(Value::Null, Value::from),
        _ => Value::Null,
    }
}

/// Puts `edits` into `t`. Returns true when that changed anything.
pub fn apply_edits(edits: &BTreeMap<String, Value>, t: &mut Track) -> bool {
    let before = t.clone();
    for (k, v) in edits {
        let s = v
            .as_str()
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let n = v.as_u64();
        match k.as_str() {
            "title" => t.title = s,
            "artist" => {
                if t.artist != s {
                    t.artists.clear();
                }
                t.artist = s;
            }
            "album" => t.album = s,
            "album_artist" => t.album_artist = s,
            "genre" => t.genre = s,
            "track_no" => t.track_no = n.and_then(|n| u32::try_from(n).ok()),
            "disc_no" => t.disc_no = n.and_then(|n| u32::try_from(n).ok()),
            "year" => t.year = n.and_then(|n| u16::try_from(n).ok()),
            "source" => t.source = s.filter(|u| crate::tags::source_ok(u)),
            _ => {}
        }
    }
    *t != before
}

/// True when a file's tags say it's this song: every tag that wasn't edited
/// in FluidMusic agrees (at least title or artist and album), and the length
/// is within two seconds.
fn same_song(song: &Song, t: &Track) -> bool {
    if song.duration_ms.abs_diff(t.duration_ms) > 2000 {
        return false;
    }
    let mut compared = 0;
    let mut check = |field: &str, a: Option<&str>, b: Option<&str>| -> bool {
        if song.edits.contains_key(field) {
            return true;
        }
        if a.is_some() || b.is_some() {
            compared += 1;
        }
        norm(a) == norm(b)
    };
    let ok = check("title", song.title.as_deref(), t.title.as_deref())
        && check("artist", song.artist.as_deref(), t.artist.as_deref())
        && check("album", song.album.as_deref(), t.album.as_deref());
    let numbers = (song.edits.contains_key("track_no") || song.track_no == t.track_no)
        && (song.edits.contains_key("disc_no") || song.disc_no == t.disc_no);
    ok && numbers && compared >= 2
}

/// What [`reconcile`] did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Reconciled {
    /// Songs that got their old id back.
    pub restored: usize,
    /// New songs added to the library file.
    pub added: usize,
    /// Songs whose file is missing.
    pub missing: usize,
    /// Files that came back without the edits made in FluidMusic: write
    /// these tracks (already edited) to their files.
    pub reapply: Vec<Track>,
}

/// Brings `file` in line with the library, and the library with `file`:
/// songs the library file already knows get their old ids back, new songs
/// are added, and songs whose file is gone are marked missing. `folders` are
/// the music folders; `now` is Unix time in seconds.
pub fn reconcile(
    lib: &mut Library,
    file: &mut LibraryFile,
    folders: &[PathBuf],
    now: i64,
) -> Result<Reconciled> {
    let mut out = Reconciled::default();
    let rows = lib.track_files()?;
    let mut db_ids: HashSet<i64> = rows.iter().map(|r| r.0).collect();
    let tracks: HashMap<i64, Track> = lib
        .tracks(u32::MAX, 0)?
        .into_iter()
        .map(|r| (r.id, r.track))
        .collect();
    let by_id: HashMap<i64, usize> = file
        .songs
        .iter()
        .enumerate()
        .map(|(i, s)| (s.id, i))
        .collect();
    let full = |s: &Song| Path::new(&s.folder).join(&s.path);

    // Songs whose file is in the library at the place recorded.
    let mut live: HashSet<usize> = HashSet::new();
    let mut new_rows = Vec::new();
    for (id, path, mtime, size) in &rows {
        match by_id.get(id) {
            Some(&i) if !file.songs[i].folder.is_empty() && full(&file.songs[i]) == *path => {
                live.insert(i);
                let Some(t) = tracks.get(id) else { continue };
                let s = &mut file.songs[i];
                // The same file, untouched, read without the edits: they
                // never made it into the file (it can't be written, on a
                // phone) and the library lost them (a new database). Put
                // them back instead of taking the file's tags as newer.
                let untouched = s.size == *size && s.mtime_ns == *mtime;
                if untouched && !s.edits.is_empty() {
                    let mut edited = t.clone();
                    if apply_edits(&s.edits, &mut edited) {
                        edited.path.clone_from(path);
                        out.reapply.push(edited);
                        s.seen_at = now;
                        s.missing_since = None;
                        continue;
                    }
                }
                if s.size != *size || s.mtime_ns != *mtime || s.fingerprint.is_empty() {
                    s.fingerprint = fingerprint(path).unwrap_or_default();
                    s.size = *size;
                    s.mtime_ns = *mtime;
                    let rel_dir = s.path.rsplit_once('/').map_or("", |(d, _)| d).to_owned();
                    s.artwork = artwork(path, &rel_dir);
                }
                // A tag changed outside FluidMusic wins over an old edit.
                s.edits.retain(|k, v| track_value(t, k) == *v);
                s.set_tags(t);
                s.seen_at = now;
                s.missing_since = None;
            }
            _ => new_rows.push((*id, path.clone(), *mtime, *size)),
        }
    }

    let mut next_free = rows
        .iter()
        .map(|r| r.0)
        .chain(file.songs.iter().map(|s| s.id))
        .max()
        .unwrap_or(0)
        .max(lib.max_track_id()?)
        + 1;

    // 1. Find each new file's song in the library file, if it has one.
    struct Plan {
        id: i64,
        path: PathBuf,
        mtime: i64,
        size: u64,
        folder: String,
        rel: String,
        print: String,
        track: Track,
        found: Option<usize>,
    }
    let mut claimed: HashSet<usize> = live.clone();
    let mut plans = Vec::new();
    for (id, path, mtime, size) in new_rows {
        let Some(t) = tracks.get(&id) else { continue };
        let Some(folder) = folders.iter().find(|f| path.starts_with(f)) else {
            continue;
        };
        let Some(rel) = relative(folder, &path) else {
            continue;
        };
        let print = fingerprint(&path).unwrap_or_default();
        let candidates = || {
            file.songs
                .iter()
                .enumerate()
                .filter(|(i, s)| s.deleted_at.is_none() && !claimed.contains(i))
        };
        let found = candidates()
            .find(|(_, s)| !print.is_empty() && s.fingerprint == print)
            .or_else(|| candidates().find(|(_, s)| s.path == rel && s.size == size))
            .or_else(|| candidates().find(|(_, s)| same_song(s, t)))
            .map(|(i, _)| i);
        if let Some(i) = found {
            claimed.insert(i);
        }
        plans.push(Plan {
            id,
            path,
            mtime,
            size,
            folder: folder.to_string_lossy().into_owned(),
            rel,
            print,
            track: t.clone(),
            found,
        });
    }

    // 2. Move files out of the way whose id belongs to another song, so ids
    // can be handed back whatever order the files were scanned in. A new
    // song must not take the id of a song that's only missing either.
    for p in &mut plans {
        let wants = p.found.map(|i| file.songs[i].id);
        let in_the_way = match wants {
            Some(old) => old != p.id,
            None => by_id.contains_key(&p.id),
        };
        if in_the_way && lib.reassign_id(p.id, next_free)? {
            db_ids.remove(&p.id);
            db_ids.insert(next_free);
            p.id = next_free;
            next_free += 1;
        }
    }

    // 3. Hand back old ids, and record the files.
    for p in plans {
        let mut id = p.id;
        let mut track = p.track;
        let i = match p.found {
            Some(i) => {
                let old = file.songs[i].id;
                if old != id && !db_ids.contains(&old) && lib.reassign_id(id, old)? {
                    db_ids.remove(&id);
                    db_ids.insert(old);
                    id = old;
                    out.restored += 1;
                }
                let s = &file.songs[i];
                if !s.edits.is_empty() && apply_edits(&s.edits, &mut track) {
                    track.path.clone_from(&p.path);
                    out.reapply.push(track.clone());
                }
                i
            }
            None => {
                file.songs.push(Song {
                    id,
                    added_at: now,
                    ..Song::default()
                });
                out.added += 1;
                claimed.insert(file.songs.len() - 1);
                file.songs.len() - 1
            }
        };
        let s = &mut file.songs[i];
        s.id = id;
        s.folder = p.folder;
        s.path = p.rel;
        s.size = p.size;
        s.mtime_ns = p.mtime;
        s.fingerprint = p.print;
        let rel_dir = s.path.rsplit_once('/').map_or("", |(d, _)| d).to_owned();
        s.artwork = artwork(&p.path, &rel_dir);
        s.set_tags(&track);
        if s.added_at == 0 {
            s.added_at = now;
        }
        s.seen_at = now;
        s.missing_since = None;
    }
    for (i, s) in file.songs.iter_mut().enumerate() {
        if !claimed.contains(&i) {
            s.missing_since.get_or_insert(now);
            out.missing += usize::from(s.deleted_at.is_none());
        }
    }
    // One song per id: an id given back can't also stay on a missing song.
    let mut seen = HashSet::new();
    let mut keep: Vec<Song> = Vec::with_capacity(file.songs.len());
    let mut songs = std::mem::take(&mut file.songs);
    songs.sort_by_key(|s| (s.id, s.missing_since.is_some()));
    for s in songs {
        if seen.insert(s.id) {
            keep.push(s);
        }
    }
    file.songs = keep;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_depends_on_content_not_place() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.flac");
        let b = dir.path().join("sub/b.flac");
        std::fs::create_dir_all(b.parent().unwrap()).unwrap();
        let data: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(&a, &data).unwrap();
        std::fs::write(&b, &data).unwrap();
        assert_eq!(fingerprint(&a).unwrap(), fingerprint(&b).unwrap());
        assert!(fingerprint(&a).unwrap().starts_with("sha256:"));
        let mut other = data.clone();
        other[299_999] ^= 1;
        std::fs::write(&b, &other).unwrap();
        assert_ne!(fingerprint(&a).unwrap(), fingerprint(&b).unwrap());
    }

    #[test]
    fn save_and_load_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join(".fluidmusic/library.json");
        assert_eq!(load(&p).unwrap(), None);
        let mut f = LibraryFile {
            library_id: Some("abc".into()),
            ..Default::default()
        };
        let mut s = Song {
            id: 7,
            title: Some("Harbor Lights".into()),
            ..Default::default()
        };
        s.record_edits(&serde_json::json!({"title": " Harbor Lights ", "genre": "", "nope": 1}));
        f.songs.push(s);
        save(&p, &f).unwrap();
        let back = load(&p).unwrap().unwrap();
        assert_eq!(back.songs[0].edits["title"], "Harbor Lights");
        assert_eq!(back.songs[0].edits["genre"], Value::Null);
        assert!(!back.songs[0].edits.contains_key("nope"));
        assert_eq!(back.library_id.as_deref(), Some("abc"));
    }

    #[test]
    fn refuses_other_files_and_newer_versions() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("library.json");
        std::fs::write(&p, r#"{"format":"something","version":1}"#).unwrap();
        assert!(load(&p).is_err());
        std::fs::write(&p, r#"{"format":"fluidmusic-library","version":99}"#).unwrap();
        assert!(load(&p).unwrap_err().to_string().contains("newer"));
    }

    #[test]
    fn merge_keeps_the_latest_of_each_song() {
        let a = LibraryFile {
            songs: vec![
                Song {
                    id: 1,
                    seen_at: 10,
                    title: Some("old".into()),
                    ..Default::default()
                },
                Song {
                    id: 2,
                    seen_at: 10,
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let b = LibraryFile {
            library_id: Some("x".into()),
            songs: vec![
                Song {
                    id: 1,
                    seen_at: 20,
                    title: Some("new".into()),
                    ..Default::default()
                },
                Song {
                    id: 3,
                    seen_at: 5,
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let m = merge(a, b);
        assert_eq!(
            m.songs.iter().map(|s| s.id).collect::<Vec<_>>(),
            vec![1, 2, 3]
        );
        assert_eq!(m.songs[0].title.as_deref(), Some("new"));
        assert_eq!(m.library_id.as_deref(), Some("x"));
    }

    #[test]
    fn recognises_a_song_by_its_tags() {
        let song = Song {
            title: Some("Old Edit".into()),
            artist: Some("Mira Vale".into()),
            album: Some("Salt".into()),
            track_no: Some(2),
            duration_ms: 181_000,
            edits: [("title".to_owned(), Value::from("Old Edit"))].into(),
            ..Default::default()
        };
        let t = Track {
            title: Some("Original Title".into()),
            artist: Some("mira  vale".into()),
            album: Some("Salt".into()),
            track_no: Some(2),
            duration_ms: 180_200,
            ..Default::default()
        };
        assert!(same_song(&song, &t));
        let mut longer = t.clone();
        longer.duration_ms = 200_000;
        assert!(!same_song(&song, &longer));
        let mut other = t.clone();
        other.album = Some("Paper".into());
        assert!(!same_song(&song, &other));
    }

    #[test]
    fn edits_apply_to_a_track() {
        let mut t = Track {
            title: Some("a".into()),
            year: Some(2001),
            ..Default::default()
        };
        let edits: BTreeMap<String, Value> = [
            ("title".to_owned(), Value::from("b")),
            ("year".to_owned(), Value::Null),
            ("track_no".to_owned(), Value::from(4)),
        ]
        .into();
        assert!(apply_edits(&edits, &mut t));
        assert_eq!(
            (t.title.as_deref(), t.year, t.track_no),
            (Some("b"), None, Some(4))
        );
        assert!(!apply_edits(&edits, &mut t));
    }
}
