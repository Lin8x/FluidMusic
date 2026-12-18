//! Finding, writing and transcribing lyrics.
//!
//! - `GET /api/tracks/{id}/lyrics/find`: lyrics to choose from, found online
//!   (when the person allows lookups): every match on LRCLIB, the lyrics
//!   plugins, and the song's source page (the lyrics in a YouTube
//!   description, the video's captions, and YouTube's automatic captions).
//! - `PUT /api/tracks/{id}/lyrics`: saves lyrics (plain or LRC-timed) into
//!   the song's file, or with the library when the file can't be written.
//! - `POST /api/tracks/{id}/lyrics/transcribe`: listens to the song with
//!   Whisper (when it's on this computer) and writes timed lyrics from what
//!   it hears. `GET` on the same path says how that's going.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path as FsPath, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use axum::Json;
use axum::Router;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::{Admin, Auth};
use crate::discover::Lookup;
use crate::error::{ApiError, ApiResult};
use crate::media::{Lyrics, lookup};
use crate::source::{SourceInfo, SubFile};
use crate::state::AppState;

const MAX_LYRICS: usize = 256 * 1024;
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(20);
const TRANSCRIBE_TIMEOUT: Duration = Duration::from_secs(45 * 60);
/// whisper.cpp's model when none is there yet: good with singing, 466 MB.
const WHISPER_MODEL_URL: &str =
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tracks/{id}/lyrics/find", get(find))
        .route(
            "/tracks/{id}/lyrics/transcribe",
            get(transcribe_status).post(transcribe_start),
        )
}

// ---------- saved lyrics ----------

/// Where lyrics are kept for the song at `song` when its file can't be written.
pub fn kept_path(s: &AppState, song: &FsPath) -> PathBuf {
    use sha2::{Digest, Sha256};
    let key = hex::encode(Sha256::digest(song.to_string_lossy().as_bytes()));
    s.inner.config.data_dir.join("lyrics").join(key)
}

/// Lyrics kept with the library for the song at `song` (see [`save`]).
pub fn kept(s: &AppState, song: &FsPath) -> Option<String> {
    std::fs::read_to_string(kept_path(s, song))
        .ok()
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
}

#[derive(Deserialize)]
pub struct SaveBody {
    /// Plain or LRC-timed lyrics. Empty removes them.
    #[serde(default)]
    text: String,
}

/// `PUT /api/tracks/{id}/lyrics`: puts lyrics into the song's file.
pub async fn save(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<SaveBody>,
) -> ApiResult<Json<Value>> {
    if b.text.len() > MAX_LYRICS {
        return Err(ApiError::bad_request("those lyrics are too long"));
    }
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let path = row.track.path.clone();
    let text = tidy(&b.text);
    let kept = kept_path(&s, &path);
    let p = path.clone();
    let t = text.clone();
    let in_file = tokio::task::spawn_blocking(move || {
        let t = (!t.is_empty()).then_some(t.as_str());
        match fluidmusic_core::tags::write_lyrics(&p, t) {
            Ok(()) => {
                let _ = std::fs::remove_file(&kept);
                Ok(true)
            }
            // A phone's shared music folders, a read-only mount: keep them
            // with the library instead, like tag edits and covers.
            Err(e) => {
                tracing::info!("keeping lyrics in the library, the file can't be written: {e}");
                match t {
                    Some(t) => {
                        if let Some(dir) = kept.parent() {
                            std::fs::create_dir_all(dir)?;
                        }
                        std::fs::write(&kept, t).map(|()| false)
                    }
                    None => match std::fs::remove_file(&kept) {
                        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                        _ => Ok(false),
                    },
                }
            }
        }
    })
    .await?
    .map_err(|e| {
        tracing::info!("couldn't keep lyrics for a song: {e}");
        ApiError::new(StatusCode::CONFLICT, "the lyrics couldn't be saved")
    })?;
    s.inner.lyrics_cache.forget(id);
    if in_file {
        let p = path.clone();
        s.with_library(move |l| l.refresh_file(&p)).await?;
    }
    let lyrics = (!text.is_empty()).then(|| Lyrics::from_text(&text, "file"));
    Ok(Json(json!({
        "lyrics": lyrics,
        "saved_in": if in_file { "file" } else { "library" },
    })))
}

/// Trims every line and the ends, and turns CRLF into LF.
fn tidy(text: &str) -> String {
    text.replace('\r', "")
        .lines()
        .map(str::trim)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_owned()
}

// ---------- finding lyrics online ----------

/// Lyrics found somewhere, for the person to choose from.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Found {
    /// Where they're from: "LRCLIB", a plugin's name, "YouTube description"…
    pub source: String,
    /// What was found there, like "Artist – Title · Album · 3:45".
    pub detail: String,
    pub synced: Option<String>,
    pub plain: Option<String>,
}

impl Found {
    fn of(source: &str, detail: String, text: &str) -> Option<Found> {
        let l = Lyrics::from_text(text, source);
        (l.synced.is_some() || l.plain.is_some()).then(|| Found {
            source: source.into(),
            detail,
            synced: l.synced,
            plain: l.plain,
        })
    }
}

#[derive(Deserialize)]
struct FindQuery {
    /// Search for these words instead of the song's own title and artist.
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    artist: Option<String>,
}

async fn find(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<FindQuery>,
) -> ApiResult<Json<Value>> {
    if !s.inner.config.lookups.lyrics {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "looking up lyrics is turned off on this server",
        ));
    }
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let t = &row.track;
    let pick = |asked: &Option<String>, own: Option<&str>| {
        asked
            .as_deref()
            .map(str::trim)
            .filter(|a| !a.is_empty())
            .or(own)
            .map(|a| a.chars().take(200).collect::<String>())
    };
    let title = pick(&q.title, t.title.as_deref());
    let artist = pick(&q.artist, t.artist.as_deref().or(t.album_artist.as_deref()));
    let duration_s = t.duration_ms / 1000;
    let mut found = Vec::new();
    let mut lookups = Vec::new();

    if let Some(title) = &title {
        let base = search_url(&s.inner.config.lookups.lrclib);
        lookups.push(lookup(
            "lrclib.net",
            format!("lyrics: {} – {title}", artist.as_deref().unwrap_or("")),
        ));
        found.extend(
            lrclib_search(
                &s.inner.open_http,
                &base,
                title,
                artist.as_deref(),
                duration_s,
            )
            .await,
        );
        if let Some(artist) = &artist {
            let (p, l) = crate::plugins::plugin_lyrics(&s, title, artist).await;
            lookups.extend(l);
            if let Some((text, name)) = p
                && let Some(f) = Found::of(&name, format!("{artist} – {title}"), &text)
            {
                found.push(f);
            }
        }
    }
    if let Some(page) = t.source.clone().filter(|p| !p.trim().is_empty()) {
        found.extend(from_page(&s, &page, &mut lookups).await);
    }
    for l in &lookups {
        tracing::info!(to = %l.to, what = %l.what, "outside lookup");
    }
    Ok(Json(json!({
        "found": found,
        "lookups": lookups,
        "transcriber": transcriber(&s).map(|t| t.name()),
    })))
}

/// LRCLIB's search endpoint, next to the `get` one the server is set up with.
fn search_url(get: &str) -> String {
    match get.strip_suffix("/get") {
        Some(b) => format!("{b}/search"),
        None => get.trim_end_matches('/').to_owned() + "/search",
    }
}

#[derive(Deserialize)]
struct LrclibHit {
    #[serde(default, rename = "trackName")]
    track: Option<String>,
    #[serde(default, rename = "artistName")]
    artist: Option<String>,
    #[serde(default, rename = "albumName")]
    album: Option<String>,
    #[serde(default)]
    duration: Option<f64>,
    #[serde(default)]
    instrumental: bool,
    #[serde(default, rename = "syncedLyrics")]
    synced: Option<String>,
    #[serde(default, rename = "plainLyrics")]
    plain: Option<String>,
}

async fn lrclib_search(
    http: &reqwest::Client,
    base: &str,
    title: &str,
    artist: Option<&str>,
    duration_s: u64,
) -> Vec<Found> {
    let mut q = vec![("track_name", title.to_owned())];
    if let Some(a) = artist {
        q.push(("artist_name", a.to_owned()));
    }
    let Ok(url) = reqwest::Url::parse_with_params(base, &q) else {
        return Vec::new();
    };
    let Ok(Ok(r)) = tokio::time::timeout(LOOKUP_TIMEOUT, http.get(url).send()).await else {
        return Vec::new();
    };
    if !r.status().is_success() {
        return Vec::new();
    }
    let hits: Vec<LrclibHit> = r.json().await.unwrap_or_default();
    lrclib_found(hits, duration_s)
}

/// LRCLIB's matches, closest in length to the song first, timed before
/// plain, at most 8.
fn lrclib_found(mut hits: Vec<LrclibHit>, duration_s: u64) -> Vec<Found> {
    let off = |h: &LrclibHit| match h.duration {
        Some(d) if duration_s > 0 => (d - duration_s as f64).abs(),
        _ => 1e6,
    };
    hits.sort_by(|a, b| {
        let timed = |h: &LrclibHit| h.synced.as_deref().is_none_or(|s| s.trim().is_empty());
        // Within 3 s counts as the same length.
        let near = |h: &LrclibHit| off(h) > 3.0;
        (near(a), timed(a))
            .cmp(&(near(b), timed(b)))
            .then(off(a).total_cmp(&off(b)))
    });
    let mut out: Vec<Found> = Vec::new();
    for h in hits {
        let mut detail = format!(
            "{} – {}",
            h.artist.as_deref().unwrap_or("?"),
            h.track.as_deref().unwrap_or("?")
        );
        if let Some(a) = h.album.as_deref().filter(|a| !a.trim().is_empty()) {
            detail.push_str(&format!(" · {a}"));
        }
        if let Some(d) = h.duration {
            let d = d.round() as u64;
            detail.push_str(&format!(" · {}:{:02}", d / 60, d % 60));
        }
        let f = if h.instrumental {
            Found::of("LRCLIB", detail, "(Instrumental)")
        } else if let Some(sy) = h.synced.as_deref().filter(|s| !s.trim().is_empty()) {
            Found::of("LRCLIB", detail, sy).map(|mut f| {
                // LRCLIB keeps both forms: the plain one is the same words.
                if let Some(p) = h.plain.as_deref().filter(|p| !p.trim().is_empty()) {
                    f.plain = Some(p.trim().to_owned());
                }
                f
            })
        } else {
            h.plain
                .as_deref()
                .and_then(|p| Found::of("LRCLIB", detail, p))
        };
        // The same lyrics under another name are left out.
        if let Some(f) = f
            && !out
                .iter()
                .any(|o| o.synced == f.synced && o.plain == f.plain)
        {
            out.push(f);
        }
        if out.len() >= 8 {
            break;
        }
    }
    out
}

/// Lyrics from the song's source page: the description, and the captions.
async fn from_page(s: &AppState, page: &str, lookups: &mut Vec<Lookup>) -> Vec<Found> {
    let yt = crate::source::youtube_id_of(page);
    let info = if s.inner.downloader.ready() {
        lookups.push(lookup(
            &host_of(page),
            "lyrics from this song's page (description and captions)",
        ));
        crate::source::ytdlp_info(s, page)
            .await
            .map_err(|e| tracing::info!("yt-dlp couldn't read a song's page for lyrics: {e}"))
            .ok()
    } else {
        None
    };
    let info = match (info, &yt) {
        (Some(i), _) => Some(i),
        (None, Some(id)) => {
            lookups.push(lookup(
                "www.youtube.com",
                "lyrics from this song's video (description and captions)",
            ));
            youtube_page(&s.inner.open_http, id).await
        }
        (None, None) => None,
    };
    let Some(info) = info else {
        return Vec::new();
    };
    let site = if yt.is_some() {
        "YouTube".to_owned()
    } else {
        info.extractor_key.clone().unwrap_or_else(|| host_of(page))
    };
    let name = info.title.clone().unwrap_or_default();
    let mut out = Vec::new();
    if let Some(text) = info.description.as_deref().and_then(lyrics_in_description)
        && let Some(f) = Found::of(&format!("{site} description"), name.clone(), &text)
    {
        out.push(f);
    }
    let lang = info.language.as_deref();
    if let Some(sub) = info
        .subtitles
        .as_ref()
        .and_then(|m| pick_subs(m, lang, false))
        && let Some(text) = fetch_captions(&s.inner.open_http, sub).await
        && let Some(f) = Found::of(&format!("{site} captions"), name.clone(), &text)
    {
        out.push(f);
    }
    if let Some(sub) = info
        .automatic_captions
        .as_ref()
        .and_then(|m| pick_subs(m, lang, true))
        && let Some(text) = fetch_captions(&s.inner.open_http, sub).await
        && let Some(f) = Found::of(&format!("{site} automatic captions"), name, &text)
    {
        out.push(f);
    }
    out
}

fn host_of(page: &str) -> String {
    reqwest::Url::parse(page)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| "the song's page".into())
}

/// The captions to use: the video's own language, else English, else the
/// first. For automatic captions, the original track (not a translation).
fn pick_subs<'a>(
    m: &'a BTreeMap<String, Vec<SubFile>>,
    lang: Option<&str>,
    auto: bool,
) -> Option<&'a SubFile> {
    let usable = |k: &str| {
        m.get(k).and_then(|v| {
            ["json3", "vtt"].iter().find_map(|e| {
                v.iter()
                    .find(|f| f.ext.as_deref() == Some(*e) && f.url.is_some())
            })
        })
    };
    let mut keys: Vec<String> = Vec::new();
    if let Some(l) = lang {
        keys.push(format!("{l}-orig"));
        keys.push(l.to_owned());
    }
    if auto {
        // Translations of the automatic captions are listed for every
        // language; only the "-orig" one is what was actually heard.
        keys.extend(m.keys().filter(|k| k.ends_with("-orig")).cloned());
        if lang.is_none() && m.keys().all(|k| !k.ends_with("-orig")) {
            keys.push("en".into());
        }
    } else {
        keys.extend(m.keys().filter(|k| k.starts_with("en")).cloned());
        keys.extend(m.keys().filter(|k| *k != "live_chat").cloned());
    }
    keys.iter().find_map(|k| usable(k))
}

async fn fetch_captions(http: &reqwest::Client, f: &SubFile) -> Option<String> {
    let url = f.url.as_deref()?;
    let r = tokio::time::timeout(LOOKUP_TIMEOUT, http.get(url).send())
        .await
        .ok()?
        .ok()?;
    if !r.status().is_success() {
        return None;
    }
    let body = tokio::time::timeout(LOOKUP_TIMEOUT, r.text())
        .await
        .ok()?
        .ok()?;
    let lines = if f.ext.as_deref() == Some("json3") {
        json3_lines(&body)
    } else {
        vtt_lines(&body)
    };
    let lrc = to_lrc(&lines);
    (!lrc.is_empty()).then_some(lrc)
}

/// The description and captions of a YouTube video from its page, for
/// when yt-dlp isn't there (phones).
async fn youtube_page(http: &reqwest::Client, id: &str) -> Option<SourceInfo> {
    let url = format!("https://www.youtube.com/watch?v={id}&hl=en");
    let r = tokio::time::timeout(
        LOOKUP_TIMEOUT,
        http.get(url)
            .header("Accept-Language", "en-US,en;q=0.8")
            .send(),
    )
    .await
    .ok()?
    .ok()?;
    if !r.status().is_success() {
        return None;
    }
    let html = tokio::time::timeout(LOOKUP_TIMEOUT, r.text())
        .await
        .ok()?
        .ok()?;
    Some(parse_youtube_page(&html))
}

/// The JSON value that starts right after `key` in `html`.
fn json_after<T: serde::de::DeserializeOwned>(html: &str, key: &str) -> Option<T> {
    let at = html.find(key)? + key.len();
    serde_json::Deserializer::from_str(&html[at..])
        .into_iter::<T>()
        .next()?
        .ok()
}

fn parse_youtube_page(html: &str) -> SourceInfo {
    #[derive(Deserialize)]
    struct Track {
        #[serde(rename = "baseUrl")]
        base_url: String,
        #[serde(rename = "languageCode")]
        lang: String,
        #[serde(default)]
        kind: Option<String>,
    }
    let mut info = SourceInfo {
        description: json_after::<String>(html, "\"shortDescription\":"),
        title: html
            .split_once("<title>")
            .and_then(|(_, r)| r.split_once("</title>"))
            .map(|(t, _)| t.trim_end_matches(" - YouTube").trim().to_owned())
            .filter(|t| !t.is_empty()),
        ..SourceInfo::default()
    };
    let tracks: Vec<Track> = json_after(html, "\"captionTracks\":").unwrap_or_default();
    let mut subs = BTreeMap::new();
    let mut auto = BTreeMap::new();
    for t in tracks {
        let f = vec![SubFile {
            ext: Some("json3".into()),
            url: Some(format!("{}&fmt=json3", t.base_url)),
        }];
        if t.kind.as_deref() == Some("asr") {
            info.language.get_or_insert(t.lang.clone());
            auto.insert(format!("{}-orig", t.lang), f);
        } else {
            subs.insert(t.lang, f);
        }
    }
    info.subtitles = Some(subs).filter(|m| !m.is_empty());
    info.automatic_captions = Some(auto).filter(|m| !m.is_empty());
    info
}

/// Words that mark a description line as being about the video, not the song.
const NOT_LYRICS: &[&str] = &[
    "http",
    "www.",
    ".com",
    "subscribe",
    "follow ",
    "instagram",
    "twitter",
    "tiktok",
    "facebook",
    "spotify",
    "apple music",
    "soundcloud",
    "stream ",
    "listen ",
    "download",
    "merch",
    "©",
    "℗",
    "(c)",
    "all rights",
    "produced by",
    "prod. by",
    "mixed by",
    "mastered by",
    "directed by",
    "video by",
    "written by",
    "director",
    "copyright",
    "#",
    "@",
    "provided to youtube",
    "auto-generated",
    "official video",
    "official music video",
    "out now",
    "tour",
    "tickets",
    "booking",
    "management",
];

fn is_header(line: &str) -> bool {
    let l = line
        .trim()
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase();
    let words = [
        "lyrics",
        "lyric",
        "letra",
        "letras",
        "paroles",
        "songtext",
        "testo",
        "liedtext",
        "歌詞",
        "歌词",
        "가사",
        "текст",
        "letra da música",
    ];
    words
        .iter()
        .any(|w| l == *w || l.ends_with(&format!(" {w}")) || l.starts_with(&format!("{w} ")))
        && l.split_whitespace().count() <= 5
}

fn is_noise(line: &str) -> bool {
    let l = line.to_lowercase();
    NOT_LYRICS.iter().any(|w| l.contains(w))
}

/// The lyrics in a video's description, if it has them: the lines after a
/// "Lyrics:" heading, or else the stanzas that read like a song.
pub fn lyrics_in_description(desc: &str) -> Option<String> {
    let desc = desc.replace('\r', "");
    if desc
        .trim_start()
        .to_lowercase()
        .starts_with("provided to youtube by")
    {
        return None;
    }
    let lines: Vec<&str> = desc.lines().map(str::trim).collect();
    let picked: Vec<&str> = if let Some(h) = lines.iter().position(|l| is_header(l)) {
        // After the heading, until the description moves on to links.
        let mut out = Vec::new();
        for l in &lines[h + 1..] {
            if is_noise(l) {
                if out.iter().filter(|x: &&&str| !x.is_empty()).count() >= 4 {
                    break;
                }
                continue;
            }
            out.push(*l);
        }
        out
    } else {
        // No heading: keep the stanzas with no links or credits in them,
        // when there are enough short lines to be a song.
        let mut out = Vec::new();
        for block in desc.split("\n\n") {
            let b: Vec<&str> = block
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect();
            if b.is_empty() || b.iter().any(|l| is_noise(l) || l.chars().count() > 90) {
                continue;
            }
            if !out.is_empty() {
                out.push("");
            }
            out.extend(b);
        }
        let n = out.iter().filter(|l| !l.is_empty()).count();
        if n < 8 {
            return None;
        }
        out
    };
    let text = picked.join("\n");
    let text = text.trim();
    let n = text.lines().filter(|l| !l.trim().is_empty()).count();
    (n >= 4).then(|| text.to_owned())
}

/// A timed line of captions.
#[derive(Debug, Clone, PartialEq)]
pub struct Cue {
    pub ms: u64,
    pub text: String,
}

/// Lines of YouTube's json3 captions.
pub fn json3_lines(body: &str) -> Vec<Cue> {
    #[derive(Deserialize)]
    struct Seg {
        #[serde(default)]
        utf8: String,
    }
    #[derive(Deserialize)]
    struct Event {
        #[serde(default, rename = "tStartMs")]
        start: u64,
        #[serde(default)]
        segs: Vec<Seg>,
        #[serde(default, rename = "aAppend")]
        append: u8,
    }
    #[derive(Deserialize)]
    struct Doc {
        #[serde(default)]
        events: Vec<Event>,
    }
    let Ok(d) = serde_json::from_str::<Doc>(body) else {
        return Vec::new();
    };
    d.events
        .into_iter()
        .filter(|e| e.append == 0)
        .map(|e| Cue {
            ms: e.start,
            text: e.segs.into_iter().map(|s| s.utf8).collect::<String>(),
        })
        .collect()
}

/// Lines of WebVTT captions.
pub fn vtt_lines(body: &str) -> Vec<Cue> {
    let mut out = Vec::new();
    let mut lines = body.lines();
    while let Some(l) = lines.next() {
        let Some((start, _)) = l.split_once("-->") else {
            continue;
        };
        let Some(ms) = vtt_time(start.trim()) else {
            continue;
        };
        let mut text = Vec::new();
        for t in lines.by_ref() {
            if t.trim().is_empty() {
                break;
            }
            text.push(t.trim().to_owned());
        }
        out.push(Cue {
            ms,
            text: text.join(" "),
        });
    }
    out
}

fn vtt_time(t: &str) -> Option<u64> {
    let parts: Vec<&str> = t.split(':').collect();
    let (h, m, s) = match parts.as_slice() {
        [h, m, s] => (h.parse::<u64>().ok()?, m.parse::<u64>().ok()?, *s),
        [m, s] => (0, m.parse::<u64>().ok()?, *s),
        _ => return None,
    };
    let s: f64 = s.replace(',', ".").parse().ok()?;
    Some((h * 3600 + m * 60) * 1000 + (s * 1000.0).round() as u64)
}

/// Caption text as a lyric line: tags, music notes and sound labels like
/// "[Music]" taken out, spaces tidied.
fn clean_cue(text: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in text.chars() {
        match c {
            '<' | '[' => depth += 1,
            '>' | ']' if depth > 0 => depth -= 1,
            '♪' | '♫' | '♬' => {}
            c if depth == 0 => out.push(if c == '\n' { ' ' } else { c }),
            _ => {}
        }
    }
    let out = out.replace("&gt;&gt;", "").replace("&amp;", "&");
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Formats milliseconds as an LRC time, `[mm:ss.xx]`.
pub fn lrc_time(ms: u64) -> String {
    let cs = ms / 10;
    format!("[{:02}:{:02}.{:02}]", cs / 6000, (cs / 100) % 60, cs % 100)
}

/// Timed lines as LRC text, empty lines and repeats of the line before left out.
pub fn to_lrc(cues: &[Cue]) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut last = String::new();
    for c in cues {
        let t = clean_cue(&c.text);
        if t.is_empty() || t.eq_ignore_ascii_case(&last) {
            continue;
        }
        out.push(format!("{}{t}", lrc_time(c.ms)));
        last = t;
    }
    out.join("\n")
}

// ---------- transcribing with Whisper ----------

/// A speech-to-text program on this computer.
#[derive(Debug, Clone, PartialEq)]
pub enum Transcriber {
    /// whisper.cpp's `whisper-cli`, with a ggml model file.
    Cpp(PathBuf),
    /// OpenAI's `whisper` command, or `whisper-ctranslate2` (faster-whisper),
    /// which takes the same arguments.
    Py(PathBuf),
}

impl Transcriber {
    pub fn name(&self) -> &'static str {
        match self {
            Transcriber::Cpp(_) => "whisper.cpp",
            Transcriber::Py(p) if p.to_string_lossy().contains("ctranslate2") => "faster-whisper",
            Transcriber::Py(_) => "Whisper",
        }
    }
}

/// `name` on the PATH, or in the folders pip and pipx put programs in
/// (which a desktop session's PATH often leaves out).
fn find_program(name: &str) -> Option<PathBuf> {
    crate::host::find(name).or_else(|| {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
        let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
        [".local/bin", ".cargo/bin", "bin"]
            .iter()
            .map(|d| PathBuf::from(&home).join(d).join(&file))
            .find(|p| p.is_file())
    })
}

/// The speech-to-text program to use, if there is one.
pub fn transcriber(_: &AppState) -> Option<Transcriber> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return None;
    }
    if let Some(p) = std::env::var_os("FLUIDMUSIC_WHISPER").map(PathBuf::from)
        && p.is_file()
    {
        let n = p
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        return Some(
            if n.contains("cli") || n == "main" || n.starts_with("main.") {
                Transcriber::Cpp(p)
            } else {
                Transcriber::Py(p)
            },
        );
    }
    find_program("whisper-ctranslate2")
        .map(Transcriber::Py)
        .or_else(|| find_program("whisper").map(Transcriber::Py))
        .or_else(|| find_program("whisper-cli").map(Transcriber::Cpp))
        .or_else(|| find_program("whisper-cpp").map(Transcriber::Cpp))
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "lowercase", tag = "state")]
pub enum Job {
    #[default]
    Idle,
    Running {
        /// What it's doing now, for the app to show.
        step: String,
        started: i64,
    },
    Done {
        lyrics: Lyrics,
    },
    Failed {
        error: String,
    },
}

/// Transcriptions, by song.
#[derive(Default)]
pub struct Jobs {
    m: Mutex<HashMap<i64, Job>>,
}

impl Jobs {
    fn get(&self, id: i64) -> Job {
        let m = self.m.lock().unwrap_or_else(|p| p.into_inner());
        m.get(&id).cloned().unwrap_or_default()
    }
    fn set(&self, id: i64, j: Job) {
        let mut m = self.m.lock().unwrap_or_else(|p| p.into_inner());
        if m.len() > 200 {
            m.retain(|_, j| matches!(j, Job::Running { .. }));
        }
        m.insert(id, j);
    }
}

async fn transcribe_status(_: Auth, State(s): State<AppState>, Path(id): Path<i64>) -> Json<Value> {
    status_of(&s, id)
}

fn status_of(s: &AppState, id: i64) -> Json<Value> {
    let mut v = serde_json::to_value(s.inner.lyric_jobs.get(id)).unwrap_or_else(|_| json!({}));
    v["transcriber"] = json!(transcriber(s).map(|t| t.name()));
    Json(v)
}

async fn transcribe_start(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    let tool = transcriber(&s).ok_or_else(|| {
        ApiError::new(
            StatusCode::CONFLICT,
            "Whisper isn't installed on the computer your library runs on",
        )
    })?;
    if let Job::Running { .. } = s.inner.lyric_jobs.get(id) {
        return Ok(status_of(&s, id));
    }
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let path = row.track.path.clone();
    let st = s.clone();
    st.inner.lyric_jobs.set(
        id,
        Job::Running {
            step: "Starting".into(),
            started: crate::sync::now(),
        },
    );
    tokio::spawn(async move {
        let r = tokio::time::timeout(TRANSCRIBE_TIMEOUT, run_transcriber(&st, id, &tool, &path))
            .await
            .unwrap_or_else(|_| Err("it took too long, so it was stopped".into()));
        st.inner.lyric_jobs.set(
            id,
            match r {
                Ok(lrc) => Job::Done {
                    lyrics: Lyrics::from_text(&lrc, "Speech recognition"),
                },
                Err(error) => {
                    tracing::info!("transcribing a song failed: {error}");
                    Job::Failed { error }
                }
            },
        );
    });
    Ok(status_of(&s, id))
}

fn step(s: &AppState, id: i64, what: &str) {
    s.inner.lyric_jobs.set(
        id,
        Job::Running {
            step: what.into(),
            started: crate::sync::now(),
        },
    );
}

async fn run_transcriber(
    s: &AppState,
    id: i64,
    tool: &Transcriber,
    song: &FsPath,
) -> Result<String, String> {
    let dir = tempfile::tempdir().map_err(|e| format!("couldn't make a work folder: {e}"))?;
    let out = match tool {
        Transcriber::Py(prog) => {
            step(s, id, "Listening to the song");
            let model =
                std::env::var("FLUIDMUSIC_WHISPER_MODEL").unwrap_or_else(|_| "small".into());
            let o = crate::host::command(prog)
                .arg(song)
                .args(["--model", &model, "--task", "transcribe"])
                .args(["--output_format", "json", "--verbose", "False"])
                .arg("--output_dir")
                .arg(dir.path())
                .stdin(std::process::Stdio::null())
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|e| format!("couldn't start {}: {e}", tool.name()))?;
            if !o.status.success() {
                return Err(last_error(&o.stderr, tool.name()));
            }
            let json = first_with_ext(dir.path(), "json").ok_or("Whisper wrote nothing")?;
            let body = std::fs::read_to_string(json).map_err(|e| e.to_string())?;
            whisper_py_lines(&body)
        }
        Transcriber::Cpp(prog) => {
            let model = cpp_model(s, id).await?;
            let ffmpeg = s
                .inner
                .ffmpeg
                .clone()
                .ok_or("ffmpeg is needed to read the song for whisper.cpp")?;
            step(s, id, "Getting the song ready");
            let wav = dir.path().join("song.wav");
            let o = crate::host::command(&ffmpeg)
                .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i"])
                .arg(song)
                .args(["-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le"])
                .arg(&wav)
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|e| format!("couldn't start ffmpeg: {e}"))?;
            if !o.status.success() {
                return Err(last_error(&o.stderr, "ffmpeg"));
            }
            step(s, id, "Listening to the song");
            let base = dir.path().join("out");
            let o = crate::host::command(prog)
                .arg("-m")
                .arg(&model)
                .arg("-f")
                .arg(&wav)
                .args(["-l", "auto", "-oj", "-of"])
                .arg(&base)
                .stdin(std::process::Stdio::null())
                .kill_on_drop(true)
                .output()
                .await
                .map_err(|e| format!("couldn't start whisper.cpp: {e}"))?;
            if !o.status.success() {
                return Err(last_error(&o.stderr, "whisper.cpp"));
            }
            let body = std::fs::read_to_string(base.with_extension("json"))
                .map_err(|_| "whisper.cpp wrote nothing")?;
            whisper_cpp_lines(&body)
        }
    };
    let lrc = to_lrc(&drop_hallucinations(out));
    if lrc.is_empty() {
        return Err("no singing was heard in this song".into());
    }
    Ok(lrc)
}

fn first_with_ext(dir: &FsPath, ext: &str) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .find(|p| p.extension().is_some_and(|e| e == ext))
}

fn last_error(stderr: &[u8], who: &str) -> String {
    let e = String::from_utf8_lossy(stderr);
    let line = e
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("")
        .trim();
    if line.is_empty() {
        format!("{who} stopped with an error")
    } else {
        format!("{who}: {}", line.chars().take(300).collect::<String>())
    }
}

/// whisper.cpp's model: one already in the library's `whisper` folder, or
/// the small multilingual one, fetched once.
async fn cpp_model(s: &AppState, id: i64) -> Result<PathBuf, String> {
    let dir = s.inner.config.data_dir.join("whisper");
    if let Some(p) = std::env::var_os("FLUIDMUSIC_WHISPER_MODEL").map(PathBuf::from)
        && p.is_file()
    {
        return Ok(p);
    }
    if let Some(p) = first_with_ext(&dir, "bin") {
        return Ok(p);
    }
    step(s, id, "Getting the speech model (once, about 470 MB)");
    tracing::info!(
        to = "huggingface.co",
        what = "whisper.cpp speech model",
        "outside lookup"
    );
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut r = s
        .inner
        .open_http
        .get(WHISPER_MODEL_URL)
        .send()
        .await
        .map_err(|_| "the speech model couldn't be downloaded")?;
    if !r.status().is_success() {
        return Err(format!(
            "the speech model couldn't be downloaded ({})",
            r.status().as_u16()
        ));
    }
    let tmp = dir.join("ggml-small.bin.part");
    let mut f = tokio::fs::File::create(&tmp)
        .await
        .map_err(|e| e.to_string())?;
    let mut n: u64 = 0;
    use tokio::io::AsyncWriteExt;
    while let Some(chunk) = r
        .chunk()
        .await
        .map_err(|_| "the speech model download was cut off")?
    {
        n += chunk.len() as u64;
        f.write_all(&chunk).await.map_err(|e| e.to_string())?;
    }
    f.flush().await.map_err(|e| e.to_string())?;
    drop(f);
    if n < 10_000_000 {
        let _ = std::fs::remove_file(&tmp);
        return Err("the speech model download was cut off".into());
    }
    let done = dir.join("ggml-small.bin");
    std::fs::rename(&tmp, &done).map_err(|e| e.to_string())?;
    Ok(done)
}

/// Lines from OpenAI Whisper's (or faster-whisper's) JSON output.
pub fn whisper_py_lines(body: &str) -> Vec<Cue> {
    #[derive(Deserialize)]
    struct Seg {
        start: f64,
        #[serde(default)]
        text: String,
    }
    #[derive(Deserialize)]
    struct Doc {
        #[serde(default)]
        segments: Vec<Seg>,
    }
    serde_json::from_str::<Doc>(body)
        .map(|d| {
            d.segments
                .into_iter()
                .map(|s| Cue {
                    ms: (s.start.max(0.0) * 1000.0).round() as u64,
                    text: s.text,
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Lines from whisper.cpp's JSON output (`-oj`).
pub fn whisper_cpp_lines(body: &str) -> Vec<Cue> {
    #[derive(Deserialize)]
    struct Offsets {
        from: u64,
    }
    #[derive(Deserialize)]
    struct Seg {
        offsets: Offsets,
        #[serde(default)]
        text: String,
    }
    #[derive(Deserialize)]
    struct Doc {
        #[serde(default)]
        transcription: Vec<Seg>,
    }
    serde_json::from_str::<Doc>(body)
        .map(|d| {
            d.transcription
                .into_iter()
                .map(|s| Cue {
                    ms: s.offsets.from,
                    text: s.text,
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Whisper sometimes "hears" these over music with no words.
fn drop_hallucinations(cues: Vec<Cue>) -> Vec<Cue> {
    const MADE_UP: &[&str] = &[
        "thank you for watching",
        "thanks for watching",
        "please subscribe",
        "subtitles by",
        "subtitled by",
        "transcribed by",
        "amara.org",
        "(music)",
        "(upbeat music)",
        "(soft music)",
    ];
    cues.into_iter()
        .filter(|c| {
            let t = c.text.trim().to_lowercase();
            !MADE_UP.iter().any(|m| t.contains(m))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_lyrics_under_a_heading() {
        let d = "Official video for Made Up Song\nStream it: https://example.com/x\n\nLyrics:\nFirst made-up line\nSecond made-up line\n\nThird made-up line\nFourth made-up line\n\nFollow us on instagram\nhttps://instagram.com/x";
        assert_eq!(
            lyrics_in_description(d).as_deref(),
            Some(
                "First made-up line\nSecond made-up line\n\nThird made-up line\nFourth made-up line"
            )
        );
    }

    #[test]
    fn finds_lyrics_without_a_heading() {
        let d = "Out now everywhere: https://example.com\n\nWe walk the made-up road\nUnder a made-up sky\nSinging a made-up song\nAnd we don't know why\n\nOh the made-up road\nOh the made-up sky\nOh the made-up song\nAnd the reason why\n\n© 2026 Nobody Records";
        let l = lyrics_in_description(d).unwrap();
        assert!(l.starts_with("We walk the made-up road"), "{l}");
        assert!(l.ends_with("And the reason why"), "{l}");
        assert!(!l.contains('©'));
    }

    #[test]
    fn no_lyrics_in_an_ordinary_description() {
        assert_eq!(
            lyrics_in_description(
                "Provided to YouTube by Someone\n\nSong · Artist\n\nAlbum\n\n℗ 2026"
            ),
            None
        );
        assert_eq!(
            lyrics_in_description("New video every week!\nSubscribe: https://example.com"),
            None
        );
    }

    #[test]
    fn reads_json3_captions() {
        let body = r#"{"events":[
            {"tStartMs":0,"dDurationMs":1000,"segs":[{"utf8":"[Music]"}]},
            {"tStartMs":1500,"segs":[{"utf8":"first "},{"utf8":"line"}]},
            {"tStartMs":2000,"aAppend":1,"segs":[{"utf8":"\n"}]},
            {"tStartMs":4250,"segs":[{"utf8":"♪ second line ♪"}]},
            {"tStartMs":5000,"segs":[{"utf8":"second line"}]}
        ]}"#;
        assert_eq!(
            to_lrc(&json3_lines(body)),
            "[00:01.50]first line\n[00:04.25]second line"
        );
    }

    #[test]
    fn reads_vtt_captions() {
        let body = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<c>Hello</c> there\n\n01:02.500 --> 01:04.000\nSecond\nline\n";
        assert_eq!(
            to_lrc(&vtt_lines(body)),
            "[00:01.00]Hello there\n[01:02.50]Second line"
        );
    }

    #[test]
    fn reads_whisper_output() {
        let py = r#"{"text":"x","segments":[{"start":0.0,"end":2,"text":" Thank you for watching."},{"start":12.34,"end":14,"text":" A made-up line"}],"language":"en"}"#;
        assert_eq!(
            to_lrc(&drop_hallucinations(whisper_py_lines(py))),
            "[00:12.34]A made-up line"
        );
        let cpp =
            r#"{"transcription":[{"offsets":{"from":61000,"to":63000},"text":" Another line"}]}"#;
        assert_eq!(to_lrc(&whisper_cpp_lines(cpp)), "[01:01.00]Another line");
    }

    #[test]
    fn picks_the_right_captions() {
        let f = |u: &str| {
            vec![SubFile {
                ext: Some("json3".into()),
                url: Some(u.into()),
            }]
        };
        let mut auto = BTreeMap::new();
        auto.insert("de".to_owned(), f("de"));
        auto.insert("fr-orig".to_owned(), f("fr-orig"));
        auto.insert("fr".to_owned(), f("fr"));
        let got = pick_subs(&auto, None, true).unwrap();
        assert_eq!(got.url.as_deref(), Some("fr-orig"));
        let mut subs = BTreeMap::new();
        subs.insert("live_chat".to_owned(), f("chat"));
        subs.insert("es".to_owned(), f("es"));
        subs.insert("en-US".to_owned(), f("en"));
        assert_eq!(
            pick_subs(&subs, None, false).unwrap().url.as_deref(),
            Some("en")
        );
        assert_eq!(
            pick_subs(&subs, Some("es"), false).unwrap().url.as_deref(),
            Some("es")
        );
    }

    #[test]
    fn reads_a_youtube_page() {
        let html = r#"<html><title>Made Up - YouTube</title><script>var x = {"videoDetails":{"videoId":"abc","shortDescription":"Lyrics:\nOne\nTwo\nThree\nFour \"quoted\"","x":1},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc&lang=en","languageCode":"en","kind":"asr"},{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc&lang=es","languageCode":"es"}]}}};</script>"#;
        let i = parse_youtube_page(html);
        assert_eq!(i.title.as_deref(), Some("Made Up"));
        assert_eq!(
            lyrics_in_description(i.description.as_deref().unwrap()).as_deref(),
            Some("One\nTwo\nThree\nFour \"quoted\"")
        );
        assert!(i.automatic_captions.unwrap().contains_key("en-orig"));
        assert_eq!(
            i.subtitles.unwrap()["es"][0].url.as_deref(),
            Some("https://www.youtube.com/api/timedtext?v=abc&lang=es&fmt=json3")
        );
        assert_eq!(i.language.as_deref(), Some("en"));
    }

    #[test]
    fn sorts_lrclib_matches() {
        let hit = |d: f64, synced: bool| LrclibHit {
            track: Some(format!("T{d}")),
            artist: Some("A".into()),
            album: None,
            duration: Some(d),
            instrumental: false,
            synced: synced.then(|| format!("[00:01.00]line {d}")),
            plain: Some(format!("line {d}")),
        };
        let got = lrclib_found(
            vec![hit(300.0, true), hit(201.0, false), hit(199.0, true)],
            200,
        );
        let order: Vec<&str> = got.iter().map(|f| f.detail.as_str()).collect();
        assert_eq!(
            order,
            vec!["A – T199 · 3:19", "A – T201 · 3:21", "A – T300 · 5:00"]
        );
        assert_eq!(
            search_url("https://lrclib.net/api/get"),
            "https://lrclib.net/api/search"
        );
    }

    #[test]
    fn lrc_times() {
        assert_eq!(lrc_time(0), "[00:00.00]");
        assert_eq!(lrc_time(61_239), "[01:01.23]");
        assert_eq!(tidy(" a \r\n b \n\n"), "a\nb");
    }
}
