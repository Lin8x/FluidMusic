//! Music folders managed from the apps, a folder browser for picking them,
//! watching folders for changes, tag editing, MusicBrainz lookups and covers.
//!
//! Folders in the config file stay as they are; folders added from an app
//! are kept in `data_dir/libraries.json`. Only admins can change them.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::state::AppState;

/// Folders added from the apps.
#[derive(Default)]
pub struct Folders {
    added: Mutex<Vec<PathBuf>>,
    file: Mutex<Option<PathBuf>>,
}

impl Folders {
    pub fn load(data_dir: &Path) -> Folders {
        let file = data_dir.join("libraries.json");
        let added: Vec<PathBuf> = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Folders {
            added: Mutex::new(added),
            file: Mutex::new(Some(file)),
        }
    }

    pub fn added(&self) -> Vec<PathBuf> {
        self.added.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }

    fn save(&self, list: &[PathBuf]) -> std::io::Result<()> {
        if let Some(f) = self.file.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            if let Some(dir) = f.parent().filter(|d| !d.as_os_str().is_empty()) {
                std::fs::create_dir_all(dir)?;
            }
            let tmp = f.with_extension("json.tmp");
            std::fs::write(&tmp, serde_json::to_vec_pretty(list).unwrap_or_default())?;
            std::fs::rename(tmp, f)?;
        }
        Ok(())
    }

    pub fn add(&self, p: PathBuf) -> std::io::Result<bool> {
        let mut a = self.added.lock().unwrap_or_else(|p| p.into_inner());
        if a.contains(&p) {
            return Ok(false);
        }
        // Save first, so a failed write doesn't leave a folder that's
        // scanned now but forgotten at the next start.
        let mut next = a.clone();
        next.push(p);
        self.save(&next)?;
        *a = next;
        Ok(true)
    }

    pub fn remove(&self, p: &Path) -> std::io::Result<bool> {
        let mut a = self.added.lock().unwrap_or_else(|p| p.into_inner());
        if !a.iter().any(|x| x == p) {
            return Ok(false);
        }
        let next: Vec<PathBuf> = a.iter().filter(|x| *x != p).cloned().collect();
        self.save(&next)?;
        *a = next;
        Ok(true)
    }
}

/// Every folder the server scans: the config's, then the apps'.
pub fn roots(s: &AppState) -> Vec<PathBuf> {
    let mut out = s.inner.config.libraries.clone();
    for p in s.inner.folders.added() {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    /// Music files directly inside (a hint while browsing).
    pub songs: usize,
}

/// Lists the folders inside `path` (no files, no hidden folders).
pub fn browse(path: &Path) -> std::io::Result<Vec<DirEntry>> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(path)?.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || !e.file_type().map(|t| t.is_dir()).unwrap_or(false) {
            continue;
        }
        let songs = std::fs::read_dir(e.path())
            .map(|rd| {
                rd.flatten()
                    .filter(|f| fluidmusic_core::scan::is_audio_file(&f.path()))
                    .count()
            })
            .unwrap_or(0);
        out.push(DirEntry {
            path: e.path().to_string_lossy().to_string(),
            name,
            songs,
        });
    }
    out.sort_by_key(|d| d.name.to_lowercase());
    Ok(out)
}

/// Rescans the library a few seconds after files change in any music folder.
/// Restarted whenever folders are added or removed.
#[cfg(target_os = "ios")]
pub fn watch(_s: AppState) {}

#[cfg(not(target_os = "ios"))]
pub fn watch(s: AppState) {
    use notify::{RecursiveMode, Watcher};
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<()>();
    let mut watcher =
        match notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            if let Ok(ev) = res
                && !ev.kind.is_access()
            {
                let _ = tx.send(());
            }
        }) {
            Ok(w) => w,
            Err(e) => {
                tracing::warn!("can't watch music folders for changes: {e}");
                return;
            }
        };
    let mut watched = 0;
    for root in roots(&s) {
        match watcher.watch(&root, RecursiveMode::Recursive) {
            Ok(()) => watched += 1,
            Err(e) => tracing::warn!("can't watch {}: {e}", root.display()),
        }
    }
    let generation = s
        .inner
        .watch_generation
        .load(std::sync::atomic::Ordering::SeqCst);
    tracing::info!("watching {watched} music folder(s) for changes");
    tokio::spawn(async move {
        let _keep = watcher;
        while rx.recv().await.is_some() {
            // Let copying finish: wait until nothing changed for 5 seconds.
            while let Ok(Some(())) = tokio::time::timeout(Duration::from_secs(5), rx.recv()).await {
            }
            if s.inner
                .watch_generation
                .load(std::sync::atomic::Ordering::SeqCst)
                != generation
            {
                return; // replaced by a newer watcher
            }
            match crate::api::run_scan(&s).await {
                Ok(_) => tracing::info!("rescanned after changes in a music folder"),
                Err(e) => tracing::warn!("rescan after changes failed: {}", e.message),
            }
        }
    });
}

/// Starts a fresh watcher (after folders changed).
pub fn rewatch(s: &AppState) {
    if !s.inner.config.watch {
        return;
    }
    s.inner
        .watch_generation
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    watch(s.clone());
}

// ---------- tags ----------

/// Tag changes from an app. Missing fields stay as they are; empty strings
/// remove the field.
#[derive(Debug, Default, Deserialize)]
pub struct TagEdit {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    #[serde(default, deserialize_with = "some")]
    pub track_no: Option<Option<u32>>,
    #[serde(default, deserialize_with = "some")]
    pub disc_no: Option<Option<u32>>,
    #[serde(default, deserialize_with = "some")]
    pub year: Option<Option<u16>>,
    /// The page the song came from; empty removes it.
    pub source: Option<String>,
}

/// Tells "missing" (leave as is) from `null` (remove).
fn some<'de, T, D>(d: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: serde::Deserializer<'de>,
{
    Option::<T>::deserialize(d).map(Some)
}

impl TagEdit {
    pub fn apply(self, t: &mut fluidmusic_core::tags::Track) {
        let set = |v: Option<String>, f: &mut Option<String>| {
            if let Some(v) = v {
                let v = v.trim().to_owned();
                *f = (!v.is_empty()).then_some(v);
            }
        };
        set(self.title, &mut t.title);
        set(self.artist, &mut t.artist);
        set(self.album, &mut t.album);
        set(self.album_artist, &mut t.album_artist);
        set(self.genre, &mut t.genre);
        set(self.source, &mut t.source);
        if let Some(v) = self.track_no {
            t.track_no = v;
        }
        if let Some(v) = self.disc_no {
            t.disc_no = v;
        }
        if let Some(v) = self.year {
            t.year = v;
        }
    }

    pub fn valid(&self) -> bool {
        let short = |v: &Option<String>| v.as_ref().is_none_or(|s| s.chars().count() <= 300);
        short(&self.title)
            && short(&self.artist)
            && short(&self.album)
            && short(&self.album_artist)
            && short(&self.genre)
            && self
                .source
                .as_deref()
                .is_none_or(|u| u.trim().is_empty() || fluidmusic_core::tags::source_ok(u))
    }
}

// ---------- MusicBrainz ----------

pub const MUSICBRAINZ: &str = "https://musicbrainz.org/ws/2/recording";
pub const COVER_ART: &str = "https://coverartarchive.org/release";
pub const UA: &str = concat!(
    "FluidMusic/",
    env!("CARGO_PKG_VERSION"),
    " ( https://github.com/Lin8x/FluidMusic )"
);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Candidate {
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<u16>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub release: Option<String>,
    pub score: u32,
}

#[derive(Deserialize)]
struct MbPage {
    #[serde(default)]
    recordings: Vec<MbRecording>,
}

#[derive(Deserialize)]
struct MbRecording {
    title: String,
    #[serde(default)]
    score: u32,
    #[serde(rename = "artist-credit", default)]
    credit: Vec<MbCredit>,
    #[serde(default)]
    releases: Vec<MbRelease>,
}

#[derive(Deserialize)]
struct MbCredit {
    name: String,
    #[serde(default)]
    joinphrase: String,
}

#[derive(Deserialize)]
struct MbRelease {
    id: String,
    title: String,
    #[serde(default)]
    date: Option<String>,
    #[serde(rename = "artist-credit", default)]
    credit: Vec<MbCredit>,
    #[serde(default)]
    media: Vec<MbMedium>,
}

#[derive(Deserialize)]
struct MbMedium {
    #[serde(default)]
    position: Option<u32>,
    #[serde(default)]
    track: Vec<MbTrack>,
}

#[derive(Deserialize)]
struct MbTrack {
    #[serde(default)]
    number: Option<String>,
}

fn credit_name(c: &[MbCredit]) -> Option<String> {
    let s: String = c
        .iter()
        .map(|c| format!("{}{}", c.name, c.joinphrase))
        .collect();
    let s = s.trim().to_owned();
    (!s.is_empty()).then_some(s)
}

/// Escapes a value for MusicBrainz's Lucene query syntax.
fn lucene(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .map(|c| {
            if "+-&|!(){}[]^\"~*?:\\/".contains(c) {
                ' '
            } else {
                c
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn mb_query(title: &str, artist: Option<&str>, album: Option<&str>) -> String {
    let mut q = format!("recording:\"{}\"", lucene(title));
    if let Some(a) = artist.filter(|a| !a.is_empty()) {
        q.push_str(&format!(" AND artist:\"{}\"", lucene(a)));
    }
    if let Some(r) = album.filter(|a| !a.is_empty()) {
        q.push_str(&format!(" AND release:\"{}\"", lucene(r)));
    }
    q
}

pub fn candidates(json: &[u8]) -> Vec<Candidate> {
    let page: MbPage = serde_json::from_slice(json).unwrap_or(MbPage { recordings: vec![] });
    let mut out = Vec::new();
    for r in page.recordings {
        let artist = credit_name(&r.credit);
        if r.releases.is_empty() {
            out.push(Candidate {
                title: r.title.clone(),
                artist: artist.clone(),
                album: None,
                album_artist: None,
                year: None,
                track_no: None,
                disc_no: None,
                release: None,
                score: r.score,
            });
        }
        for rel in r.releases.iter().take(3) {
            let medium = rel.media.first();
            out.push(Candidate {
                title: r.title.clone(),
                artist: artist.clone(),
                album: Some(rel.title.clone()),
                album_artist: credit_name(&rel.credit).or(artist.clone()),
                year: rel
                    .date
                    .as_deref()
                    .and_then(|d| d.get(..4))
                    .and_then(|y| y.parse().ok()),
                track_no: medium
                    .and_then(|m| m.track.first())
                    .and_then(|t| t.number.as_deref())
                    .and_then(|n| n.parse().ok()),
                disc_no: medium.and_then(|m| m.position),
                release: Some(rel.id.clone()),
                score: r.score,
            });
        }
    }
    out.truncate(12);
    out
}

/// A MusicBrainz release id (a UUID).
pub fn valid_mbid(s: &str) -> bool {
    s.len() == 36
        && s.chars().enumerate().all(|(i, c)| {
            if [8, 13, 18, 23].contains(&i) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

// ---------- LAN discovery ----------

/// Announces the server on the local network (mDNS, `_fluidmusic._tcp`) so
/// apps can find it without typing an address. Only when it listens beyond
/// this computer. Returns the daemon, which must be kept alive.
pub fn announce(s: &AppState) -> Option<mdns_sd::ServiceDaemon> {
    let bind = s.inner.config.bind;
    if bind.ip().is_loopback() || !s.inner.config.announce {
        return None;
    }
    let daemon = mdns_sd::ServiceDaemon::new()
        .map_err(|e| tracing::warn!("can't announce on the network: {e}"))
        .ok()?;
    let server_id = s.inner.server_id();
    let host = format!("fluidmusic-{}.local.", &server_id[..8]);
    let name = s
        .inner
        .config
        .name
        .chars()
        .filter(|c| c.is_alphanumeric() || " -".contains(*c))
        .collect::<String>();
    let props = [
        ("id", server_id.as_str()),
        ("name", name.as_str()),
        ("version", env!("CARGO_PKG_VERSION")),
    ];
    let info = mdns_sd::ServiceInfo::new(
        "_fluidmusic._tcp.local.",
        &format!("{} {}", name.trim(), &server_id[..4]),
        &host,
        "",
        bind.port(),
        &props[..],
    )
    .ok()?
    .enable_addr_auto();
    match daemon.register(info) {
        Ok(()) => {
            tracing::info!("announcing on the local network as _fluidmusic._tcp");
            Some(daemon)
        }
        Err(e) => {
            tracing::warn!("can't announce on the network: {e}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn musicbrainz_queries_and_answers() {
        assert_eq!(
            mb_query("Low Tide: Letters", Some("Harbor \"Lights\""), None),
            "recording:\"Low Tide Letters\" AND artist:\"Harbor Lights\""
        );
        let json = br#"{"recordings":[{"title":"Low Tide Letters","score":100,
          "artist-credit":[{"name":"Harbor Lights","joinphrase":" & "},{"name":"Mira"}],
          "releases":[{"id":"0b3c0e2a-1111-2222-3333-444455556666","title":"Salt & Static","date":"2026-03-01",
            "media":[{"position":1,"track":[{"number":"4"}]}]}]}]}"#;
        let c = candidates(json);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].artist.as_deref(), Some("Harbor Lights & Mira"));
        assert_eq!(c[0].album.as_deref(), Some("Salt & Static"));
        assert_eq!(
            (c[0].year, c[0].track_no, c[0].disc_no),
            (Some(2026), Some(4), Some(1))
        );
        assert!(valid_mbid("0b3c0e2a-1111-2222-3333-444455556666"));
        assert!(!valid_mbid("../../etc"));
    }

    #[test]
    fn tag_edits() {
        let mut t = fluidmusic_core::tags::Track {
            title: Some("Old".into()),
            genre: Some("Folk".into()),
            track_no: Some(3),
            ..Default::default()
        };
        let e: TagEdit =
            serde_json::from_str(r#"{"title":" New ","genre":"","track_no":null}"#).unwrap();
        assert!(e.valid());
        e.apply(&mut t);
        assert_eq!(t.title.as_deref(), Some("New"));
        assert_eq!(t.genre, None);
        assert_eq!(t.track_no, None);
    }

    #[test]
    fn folders_persist() {
        let d = tempfile::tempdir().unwrap();
        let f = Folders::load(d.path());
        assert!(f.add("/music/a".into()).unwrap());
        assert!(!f.add("/music/a".into()).unwrap());
        assert_eq!(
            Folders::load(d.path()).added(),
            vec![PathBuf::from("/music/a")]
        );
        assert!(f.remove(Path::new("/music/a")).unwrap());
        assert!(Folders::load(d.path()).added().is_empty());
    }
}
