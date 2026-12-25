//! Where a song came from, and its details from there.
//!
//! A song downloaded from a site (YouTube, SoundCloud…) keeps that page's
//! address as its source (in the file and the library), so its details can
//! be fetched from there again later: title, artist (the channel, unless the
//! site knows the song's real artist), album, year, genre and cover.
//!
//! The details come from yt-dlp when downloads are on (everything the site
//! has), and otherwise from the site's oEmbed page (YouTube and SoundCloud:
//! title, channel and picture), which needs nothing installed, so it works in
//! every app.

use std::collections::BTreeMap;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::api::Admin;
use crate::discover::{Lookup, SongMeta};
use crate::error::{ApiError, ApiResult};
use crate::media::lookup;
use crate::state::AppState;

const MAX_COVER: usize = 10 * 1024 * 1024;
const INFO_TIMEOUT: Duration = Duration::from_secs(90);

/// A picture yt-dlp found for a video or track.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Thumb {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub preference: Option<i64>,
}

/// What a site says about a video or track: the fields of yt-dlp's info
/// that FluidMusic uses (the apps that run yt-dlp themselves send the same).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct SourceInfo {
    pub webpage_url: Option<String>,
    pub extractor_key: Option<String>,
    pub id: Option<String>,
    pub title: Option<String>,
    /// The song's own details, when the site has them (YouTube Music does).
    pub track: Option<String>,
    pub artist: Option<String>,
    pub artists: Option<Vec<String>>,
    pub creator: Option<String>,
    pub creators: Option<Vec<String>>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub genres: Option<Vec<String>>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    /// Who put it up: the YouTube channel, the SoundCloud account.
    pub channel: Option<String>,
    pub uploader: Option<String>,
    pub release_year: Option<u16>,
    /// YYYYMMDD.
    pub release_date: Option<String>,
    /// YYYYMMDD.
    pub upload_date: Option<String>,
    /// How often it was played.
    pub view_count: Option<u64>,
    /// In seconds.
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
    pub thumbnails: Option<Vec<Thumb>>,
    /// The page's description (where uploaders often put the lyrics).
    pub description: Option<String>,
    /// The language the video is in, when the site says.
    pub language: Option<String>,
    /// Captions people wrote, by language.
    pub subtitles: Option<BTreeMap<String, Vec<SubFile>>>,
    /// Captions the site made with speech recognition, by language.
    pub automatic_captions: Option<BTreeMap<String, Vec<SubFile>>>,
}

/// One format of a page's captions.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct SubFile {
    pub ext: Option<String>,
    pub url: Option<String>,
}

fn some(s: &Option<String>) -> Option<String> {
    s.as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn joined(v: &Option<Vec<String>>) -> Option<String> {
    let v: Vec<&str> = v
        .iter()
        .flatten()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    (!v.is_empty()).then(|| v.join(", "))
}

fn year_of(date: &Option<String>) -> Option<u16> {
    let d = date.as_deref()?.trim();
    d.get(..4)?
        .parse()
        .ok()
        .filter(|y| (1000..=9999).contains(y))
}

/// A channel name as an artist: "Name - Topic" (YouTube's automatic music
/// channels) is just "Name".
pub fn channel_artist(c: &str) -> String {
    c.trim().trim_end_matches(" - Topic").trim().to_owned()
}

/// Takes "(Official Video)", "[Lyrics]", "(HD)" and the like off the end of
/// a video title. "(feat. …)", "(Remix)" and other parts of a song's name stay.
pub fn clean_title(title: &str) -> String {
    const NOISE: &[&str] = &[
        "official",
        "lyric",
        "lyrics",
        "audio",
        "video",
        "visualizer",
        "visualiser",
        "hd",
        "hq",
        "4k",
        "mv",
        "m/v",
    ];
    let mut t = title.trim().to_owned();
    while let Some(last) = t.chars().last() {
        let open = match last {
            ')' => '(',
            ']' => '[',
            _ => break,
        };
        let Some(start) = t.rfind(open) else { break };
        let inner = t[start + 1..t.len() - 1].to_lowercase();
        let noisy = inner
            .split(|c: char| !c.is_alphanumeric() && c != '/')
            .any(|w| NOISE.contains(&w));
        let rest = t[..start].trim_end().to_owned();
        if !noisy || rest.is_empty() {
            break;
        }
        t = rest;
    }
    t
}

fn path_ext(url: &str) -> String {
    let path = url.split(['?', '#']).next().unwrap_or("");
    path.rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default()
}

impl SourceInfo {
    /// The page's address: the one the site gave, or else `fallback`.
    pub fn page(&self, fallback: &str) -> Option<String> {
        some(&self.webpage_url)
            .filter(|u| fluidmusic_core::tags::source_ok(u))
            .or_else(|| {
                let f = fallback.trim();
                fluidmusic_core::tags::source_ok(f).then(|| f.to_owned())
            })
    }

    /// The site's name, as shown to people.
    pub fn site(&self, page: Option<&str>) -> String {
        match page {
            Some(p) => fluidmusic_core::tags::source_name(p),
            None => some(&self.extractor_key).unwrap_or_else(|| "Web".into()),
        }
    }

    fn music_artist(&self) -> Option<String> {
        some(&self.artist)
            .or_else(|| joined(&self.artists))
            .or_else(|| some(&self.creator))
            .or_else(|| joined(&self.creators))
    }

    /// Song title and artist. The artist is the song's own when the site
    /// knows it, otherwise whoever put it up (the YouTube channel, the
    /// SoundCloud account). A title that starts with that name ("Name -
    /// Song") loses it, and video words like "(Official Video)" go.
    pub fn title_artist(&self) -> (String, String) {
        if let Some(track) = some(&self.track) {
            let artist = self
                .music_artist()
                .or_else(|| self.uploader_name())
                .unwrap_or_default();
            return (track, artist);
        }
        let title = clean_title(&some(&self.title).unwrap_or_default());
        let artist = self
            .music_artist()
            .or_else(|| self.uploader_name())
            .unwrap_or_default();
        if !artist.is_empty() {
            for sep in [" - ", " – ", " — ", " | "] {
                let prefix = format!("{artist}{sep}");
                if title.len() > prefix.len()
                    && title
                        .get(..prefix.len())
                        .is_some_and(|p| p.eq_ignore_ascii_case(&prefix))
                {
                    return (title[prefix.len()..].trim().to_owned(), artist);
                }
            }
        }
        (title, artist)
    }

    fn uploader_name(&self) -> Option<String> {
        some(&self.channel)
            .or_else(|| some(&self.uploader))
            .map(|c| channel_artist(&c))
            .filter(|c| !c.is_empty())
    }

    pub fn year(&self) -> Option<u16> {
        self.release_year
            .filter(|y| (1000..=9999).contains(y))
            .or_else(|| year_of(&self.release_date))
            .or_else(|| year_of(&self.upload_date))
    }

    pub fn genre(&self) -> Option<String> {
        some(&self.genre).or_else(|| {
            self.genres
                .iter()
                .flatten()
                .map(|g| g.trim())
                .find(|g| !g.is_empty())
                .map(str::to_owned)
        })
    }

    fn youtube_id(&self, page: Option<&str>) -> Option<String> {
        let yt = self
            .extractor_key
            .as_deref()
            .is_some_and(|k| k.starts_with("Youtube"))
            || page.is_some_and(|p| fluidmusic_core::tags::source_name(p).starts_with("YouTube"));
        if !yt {
            return None;
        }
        some(&self.id)
            .or_else(|| page.and_then(youtube_id_of))
            .filter(|id| {
                id.len() == 11
                    && id
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            })
    }

    /// Pictures that could be the cover, best first. Only JPEG and PNG can
    /// go in every kind of song file, so WebP pictures are left out. For
    /// YouTube, the full-size picture first, then the one every video has.
    pub fn covers(&self, page: Option<&str>) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        if let Some(id) = self.youtube_id(page) {
            out.push(format!("https://i.ytimg.com/vi/{id}/maxresdefault.jpg"));
            out.push(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
        }
        let mut thumbs: Vec<&Thumb> = self
            .thumbnails
            .iter()
            .flatten()
            .filter(|t| {
                t.url.as_deref().is_some_and(|u| {
                    u.starts_with("https://")
                        && matches!(path_ext(u).as_str(), "jpg" | "jpeg" | "png")
                })
            })
            .collect();
        thumbs.sort_by_key(|t| {
            std::cmp::Reverse((
                t.preference.unwrap_or(0),
                u64::from(t.width.unwrap_or(0)) * u64::from(t.height.unwrap_or(0)),
            ))
        });
        out.extend(thumbs.iter().filter_map(|t| t.url.clone()));
        if let Some(t) =
            some(&self.thumbnail).filter(|u| u.starts_with("https://") && path_ext(u) != "webp")
        {
            out.push(t);
        }
        let mut seen = std::collections::HashSet::new();
        out.retain(|u| seen.insert(u.clone()));
        out.truncate(6);
        out
    }

    /// Everything FluidMusic keeps about the song, from `fallback_page` when
    /// the site didn't give its address.
    pub fn meta(&self, fallback_page: &str) -> SongMeta {
        let page = self.page(fallback_page);
        let (title, artist) = self.title_artist();
        SongMeta {
            title,
            artist,
            genre: self.genre(),
            source: self.site(page.as_deref()),
            license: String::new(),
            album: some(&self.album),
            year: self.year(),
            track_no: self.track_number.filter(|n| *n > 0),
            covers: self.covers(page.as_deref()),
            page,
        }
    }
}

/// The video id in a YouTube address (watch?v=, youtu.be/, shorts/, embed/).
pub fn youtube_id_of(url: &str) -> Option<String> {
    let u = reqwest::Url::parse(url.trim()).ok()?;
    let host = u.host_str()?.to_ascii_lowercase();
    let id = if host.ends_with("youtu.be") {
        u.path_segments()?.next().map(str::to_owned)
    } else if host.ends_with("youtube.com") || host.ends_with("youtube-nocookie.com") {
        u.query_pairs()
            .find(|(k, _)| k == "v")
            .map(|(_, v)| v.into_owned())
            .or_else(|| {
                let mut seg = u.path_segments()?;
                match seg.next()? {
                    "shorts" | "embed" | "live" | "v" => seg.next().map(str::to_owned),
                    _ => None,
                }
            })
    } else {
        None
    }?;
    (id.len() == 11
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
    .then_some(id)
}

fn host_of(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_default()
}

/// Downloads the first of `urls` that is a JPEG or PNG picture.
pub async fn fetch_cover(
    s: &AppState,
    urls: &[String],
    lookups: &mut Vec<Lookup>,
) -> Option<(String, Vec<u8>)> {
    for url in urls.iter().take(6) {
        let Ok(parsed) = reqwest::Url::parse(url) else {
            continue;
        };
        if crate::media::check_public(&parsed).await.is_err() {
            continue;
        }
        lookups.push(lookup(&host_of(url), "a cover"));
        let Ok(r) = s
            .inner
            .open_http
            .get(parsed)
            .timeout(Duration::from_secs(20))
            .send()
            .await
        else {
            continue;
        };
        if !r.status().is_success() || r.content_length().is_some_and(|n| n > MAX_COVER as u64) {
            continue;
        }
        let Ok(b) = r.bytes().await else { continue };
        if b.len() <= MAX_COVER && (b.starts_with(&[0xFF, 0xD8]) || b.starts_with(b"\x89PNG")) {
            return Some((url.clone(), b.to_vec()));
        }
    }
    None
}

/// The site's details for `url` from yt-dlp, without downloading anything.
pub async fn ytdlp_info(s: &AppState, url: &str) -> Result<SourceInfo, String> {
    ytdlp_json(s, url, &[]).await
}

/// yt-dlp's information about `url` (with `extra` arguments, like
/// `--get-comments`), read as `T`, without downloading anything.
pub async fn ytdlp_json<T: serde::de::DeserializeOwned>(
    s: &AppState,
    url: &str,
    extra: &[&str],
) -> Result<T, String> {
    let d = &s.inner.downloader;
    if !d.ready() {
        return Err("downloads are off".into());
    }
    let tool = d.tool_path().ok_or("yt-dlp doesn't run on this computer")?;
    let mut argv: Vec<String> = vec![
        "--ignore-config".into(),
        "--no-playlist".into(),
        "--skip-download".into(),
        "--dump-json".into(),
        "--cache-dir".into(),
        d.cache_dir().to_string_lossy().into_owned(),
    ];
    if let Some(p) = s.inner.config.tor.socks_proxy {
        argv.push("--proxy".into());
        argv.push(format!("socks5h://{p}"));
    }
    argv.extend(d.common_args());
    argv.extend(extra.iter().map(|a| (*a).to_owned()));
    argv.push("--".into());
    argv.push(url.trim().to_owned());
    let run = crate::host::command(&tool)
        .args(&argv)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(INFO_TIMEOUT, run)
        .await
        .map_err(|_| "the site took too long to answer".to_owned())?
        .map_err(|e| format!("couldn't start yt-dlp: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let why = err
            .lines()
            .rev()
            .find(|l| l.starts_with("ERROR:"))
            .map(|l| l.trim_start_matches("ERROR:").trim().to_owned())
            .unwrap_or_else(|| "yt-dlp couldn't read that page".into());
        return Err(crate::downloader::friendly(&why));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text
        .lines()
        .find(|l| l.trim_start().starts_with('{'))
        .ok_or("yt-dlp didn't say anything about that page")?;
    serde_json::from_str(line).map_err(|_| "yt-dlp's answer couldn't be read".into())
}

#[derive(Deserialize)]
struct OEmbed {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    author_name: Option<String>,
    #[serde(default)]
    thumbnail_url: Option<String>,
}

/// Where to ask a site about one of its pages without yt-dlp, for the
/// sites that answer (YouTube and SoundCloud).
pub fn oembed_endpoint(page: &str) -> Option<&'static str> {
    match fluidmusic_core::tags::source_name(page).as_str() {
        "YouTube" | "YouTube Music" => Some("https://www.youtube.com/oembed"),
        "SoundCloud" => Some("https://soundcloud.com/oembed"),
        _ => None,
    }
}

/// Reads a site's oEmbed answer as a [`SourceInfo`].
pub fn parse_oembed(page: &str, body: &[u8]) -> Option<SourceInfo> {
    let o: OEmbed = serde_json::from_slice(body).ok()?;
    let site = fluidmusic_core::tags::source_name(page);
    let author = o.author_name.as_deref().map(channel_artist);
    let mut title = o.title.clone()?;
    // SoundCloud says "Song by Artist".
    if site == "SoundCloud"
        && let Some(a) = &author
        && let Some(t) = title.strip_suffix(&format!(" by {a}"))
    {
        title = t.to_owned();
    }
    let id = youtube_id_of(page);
    Some(SourceInfo {
        webpage_url: Some(page.to_owned()),
        extractor_key: Some(if site.starts_with("YouTube") {
            "Youtube".into()
        } else {
            site.clone()
        }),
        id,
        title: Some(title),
        uploader: author,
        thumbnail: o.thumbnail_url,
        ..SourceInfo::default()
    })
}

/// Title, channel and picture for a YouTube or SoundCloud page, with no
/// yt-dlp needed.
pub async fn oembed(s: &AppState, page: &str) -> Result<SourceInfo, String> {
    let endpoint = oembed_endpoint(page).ok_or_else(|| {
        "turn on downloads in Settings › Sources to get details from that site".to_owned()
    })?;
    let url = reqwest::Url::parse_with_params(endpoint, &[("format", "json"), ("url", page)])
        .map_err(|e| e.to_string())?;
    let r = s
        .inner
        .open_http
        .get(url)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "the site didn't answer".to_owned())?;
    if r.status() == StatusCode::NOT_FOUND || r.status() == StatusCode::UNAUTHORIZED {
        return Err("that page is gone or private now".into());
    }
    if !r.status().is_success() {
        return Err(format!("the site said no ({})", r.status()));
    }
    let b = r
        .bytes()
        .await
        .map_err(|_| "the site's answer was cut off".to_owned())?;
    parse_oembed(page, &b).ok_or_else(|| "the site's answer couldn't be read".into())
}

/// The site's details for a song's source: from yt-dlp when downloads are
/// on, otherwise from the site's oEmbed page.
pub async fn info_for(
    s: &AppState,
    page: &str,
    lookups: &mut Vec<Lookup>,
) -> Result<SourceInfo, String> {
    lookups.push(lookup(
        &host_of(page),
        "this song's details from its source",
    ));
    if s.inner.downloader.ready() {
        match ytdlp_info(s, page).await {
            Ok(i) => return Ok(i),
            Err(e) if oembed_endpoint(page).is_none() => return Err(e),
            Err(e) => tracing::info!("yt-dlp couldn't read a song's source, trying oEmbed: {e}"),
        }
    }
    oembed(s, page).await
}

/// The most of a page's description Song info shows.
const MAX_ABOUT: usize = 5000;

/// What Song info shows about a song online, before it's played or saved.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct About {
    /// The page's whole title, nothing taken off.
    pub title: Option<String>,
    /// The song's own name, when the site has it apart from the title.
    pub track: Option<String>,
    pub artist: Option<String>,
    /// Who put it up.
    pub channel: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    /// YYYY-MM-DD.
    pub released: Option<String>,
    /// YYYY-MM-DD.
    pub uploaded: Option<String>,
    pub plays: Option<u64>,
    pub duration_ms: Option<u64>,
    pub description: Option<String>,
}

/// "20091025" as "2009-10-25".
fn day(date: &Option<String>) -> Option<String> {
    let d = some(date)?;
    (d.len() == 8 && d.bytes().all(|b| b.is_ascii_digit()))
        .then(|| format!("{}-{}-{}", &d[..4], &d[4..6], &d[6..]))
}

impl SourceInfo {
    /// Everything Song info shows about the page.
    pub fn about(&self) -> About {
        About {
            title: some(&self.title),
            track: some(&self.track),
            artist: self.music_artist(),
            channel: some(&self.channel).or_else(|| some(&self.uploader)),
            album: some(&self.album),
            genre: self.genre(),
            released: day(&self.release_date).or_else(|| self.release_year.map(|y| y.to_string())),
            uploaded: day(&self.upload_date),
            plays: self.view_count,
            duration_ms: self
                .duration
                .filter(|d| *d > 0.0)
                .map(|d| (d * 1000.0).round() as u64),
            description: some(&self.description).map(|d| d.chars().take(MAX_ABOUT).collect()),
        }
    }
}

/// The page to ask about, for the sites Song info reads (YouTube and
/// SoundCloud): their own address, whatever else was in the one sent.
pub fn about_page(url: &str) -> Option<String> {
    if let Some(id) = youtube_id_of(url) {
        return Some(format!("https://www.youtube.com/watch?v={id}"));
    }
    let u = reqwest::Url::parse(url.trim()).ok()?;
    let host = u.host_str()?.to_ascii_lowercase();
    let ok =
        u.scheme() == "https" && (host == "soundcloud.com" || host.ends_with(".soundcloud.com"));
    ok.then(|| format!("https://{host}{}", u.path()))
}

/// What the site says about a song, without downloading it: from yt-dlp when
/// downloads are on, otherwise from the video's page, or the site's oEmbed page.
pub async fn about(
    s: &AppState,
    page: &str,
    lookups: &mut Vec<Lookup>,
) -> Result<SourceInfo, String> {
    if !s.inner.downloader.ready()
        && let Some(id) = youtube_id_of(page)
    {
        lookups.push(lookup("www.youtube.com", "this song's details"));
        if let Some(i) = crate::lyrics::youtube_page(&s.inner.open_http, &id).await
            && i.channel.is_some()
        {
            return Ok(i);
        }
    }
    info_for(s, page, lookups).await
}

/// A song's details from its source, as a lookup result.
pub fn found_of(meta: &SongMeta, cover: Option<String>) -> crate::metadata::Found {
    crate::metadata::Found {
        source: meta.source.clone(),
        title: meta.title.clone(),
        artist: Some(meta.artist.clone()).filter(|a| !a.is_empty()),
        album: meta.album.clone(),
        year: meta.year,
        track_no: meta.track_no,
        genre: meta.genre.clone(),
        cover,
        link: meta.page.clone(),
        score: 100,
        from_source: true,
        ..Default::default()
    }
}

/// The tag edit that sets a song's details to `meta`: every field the source
/// has, and the source's address.
pub fn edit_of(meta: &SongMeta) -> Value {
    let mut m = Map::new();
    if !meta.title.trim().is_empty() {
        m.insert("title".into(), json!(meta.title));
    }
    if !meta.artist.trim().is_empty() {
        m.insert("artist".into(), json!(meta.artist));
    }
    if let Some(a) = &meta.album {
        m.insert("album".into(), json!(a));
    }
    if let Some(y) = meta.year {
        m.insert("year".into(), json!(y));
    }
    if let Some(n) = meta.track_no {
        m.insert("track_no".into(), json!(n));
    }
    if let Some(g) = &meta.genre {
        m.insert("genre".into(), json!(g));
    }
    if let Some(p) = &meta.page {
        m.insert("source".into(), json!(p));
    }
    Value::Object(m)
}

/// Writes `data` into the song's file as its cover.
pub async fn save_cover(s: &AppState, id: i64, data: Vec<u8>) -> ApiResult<()> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let path = row.track.path.clone();
    let p = path.clone();
    let kept = kept_cover_path(s, &path);
    let wrote = tokio::task::spawn_blocking(move || {
        match fluidmusic_core::tags::write_cover(&p, &data) {
            // In the file now, so a cover kept earlier is out of date.
            Ok(()) => {
                let _ = std::fs::remove_file(&kept);
                Ok(true)
            }
            // The file can't be written (a phone's shared music folders, a
            // read-only mount): keep the cover with the library, like tag
            // edits, so changing the cover always works.
            Err(e) => {
                tracing::info!("keeping the cover in the library, the file can't be written: {e}");
                if let Some(dir) = kept.parent() {
                    std::fs::create_dir_all(dir)?;
                }
                std::fs::write(&kept, &data).map(|()| false)
            }
        }
    })
    .await?
    .map_err(|e| {
        tracing::info!("couldn't keep a cover for a song: {e}");
        ApiError::new(StatusCode::CONFLICT, "the cover couldn't be saved")
    })?;
    if wrote {
        s.with_library(move |l| l.refresh_file(&path)).await?;
    }
    Ok(())
}

/// Where the cover for the song at `song` is kept when its file can't be written.
pub fn kept_cover_path(s: &AppState, song: &std::path::Path) -> std::path::PathBuf {
    use sha2::{Digest, Sha256};
    let key = hex::encode(Sha256::digest(song.to_string_lossy().as_bytes()));
    s.inner.config.data_dir.join("covers").join(key)
}

/// The cover kept for the song at `song` (see [`save_cover`]), with its type.
pub fn kept_cover(s: &AppState, song: &std::path::Path) -> Option<(&'static str, Vec<u8>)> {
    let data = std::fs::read(kept_cover_path(s, song)).ok()?;
    let mime = if data.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else {
        "image/jpeg"
    };
    Some((mime, data))
}

/// `POST /api/tracks/{id}/refresh`: fetches the song's details from its
/// source again and saves them, cover included.
pub async fn refresh_route(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<Json<Value>> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let page = row
        .track
        .source
        .clone()
        .ok_or_else(|| ApiError::bad_request("this song has no source to refresh from"))?;
    let mut lookups = Vec::new();
    let info = info_for(&s, &page, &mut lookups)
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    let meta = info.meta(&page);
    let (_, saved_in) = crate::api_library::save_edit(&s, id, edit_of(&meta)).await?;
    let mut cover = false;
    if let Some((_, data)) = fetch_cover(&s, &meta.covers, &mut lookups).await {
        match save_cover(&s, id, data).await {
            Ok(()) => cover = true,
            Err(e) => tracing::info!("refresh: {}", e.message),
        }
    }
    for l in &lookups {
        tracing::info!(to = %l.to, what = %l.what, "outside lookup");
    }
    let track = s.with_library(move |l| l.track(id)).await?;
    Ok(Json(json!({
        "track": track,
        "from": meta.source,
        "cover": cover,
        "saved_in": saved_in,
        "lookups": lookups,
    })))
}

#[derive(Deserialize)]
pub struct CoverBody {
    /// A picture's id from a lookup (`/api/media/image/{id}`).
    image: String,
}

/// `PUT /api/tracks/{id}/picture`: saves a picture from a lookup into the
/// song's file as its cover.
pub async fn cover_route(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<CoverBody>,
) -> ApiResult<Json<Value>> {
    let url = s
        .inner
        .media_catalog
        .url(&b.image)
        .ok_or_else(|| ApiError::not_found("picture (search again)"))?;
    let mut lookups = Vec::new();
    let (_, data) = fetch_cover(&s, &[url], &mut lookups).await.ok_or_else(|| {
        ApiError::new(
            StatusCode::BAD_GATEWAY,
            "that picture couldn't be loaded as a JPEG or PNG",
        )
    })?;
    save_cover(&s, id, data).await?;
    let track = s.with_library(move |l| l.track(id)).await?;
    Ok(Json(json!({ "track": track, "lookups": lookups })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn yt(title: &str, channel: &str) -> SourceInfo {
        SourceInfo {
            webpage_url: Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ".into()),
            extractor_key: Some("Youtube".into()),
            id: Some("dQw4w9WgXcQ".into()),
            title: Some(title.into()),
            channel: Some(channel.into()),
            uploader: Some(channel.into()),
            upload_date: Some("20091025".into()),
            ..SourceInfo::default()
        }
    }

    #[test]
    fn song_info_keeps_the_whole_title() {
        let i = SourceInfo {
            view_count: Some(1204),
            duration: Some(213.4),
            description: Some("  ".into()),
            ..yt(
                "Harbor Lights - Low Tide (Live at the Pier) [Official Video]",
                "Harbor Lights",
            )
        };
        let a = i.about();
        assert_eq!(
            a.title.as_deref(),
            Some("Harbor Lights - Low Tide (Live at the Pier) [Official Video]")
        );
        assert_eq!(a.channel.as_deref(), Some("Harbor Lights"));
        assert_eq!(a.artist, None);
        assert_eq!(a.uploaded.as_deref(), Some("2009-10-25"));
        assert_eq!((a.plays, a.duration_ms), (Some(1204), Some(213_400)));
        assert_eq!(a.description, None);
    }

    #[test]
    fn only_youtube_and_soundcloud_pages_are_asked() {
        assert_eq!(
            about_page("https://youtu.be/dQw4w9WgXcQ?t=3").as_deref(),
            Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        );
        assert_eq!(
            about_page("https://soundcloud.com/harbor/low-tide?in=x").as_deref(),
            Some("https://soundcloud.com/harbor/low-tide")
        );
        for bad in [
            "https://example.org/x",
            "https://notsoundcloud.com/a/b",
            "https://soundcloud.com@127.0.0.1/a",
            "http://127.0.0.1/",
            "file:///etc/passwd",
            "",
        ] {
            assert_eq!(about_page(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_channel_is_the_artist() {
        let i = yt(
            "Never Gonna Give You Up (Official Music Video)",
            "Rick Astley",
        );
        assert_eq!(
            i.title_artist(),
            ("Never Gonna Give You Up".into(), "Rick Astley".into())
        );
        let i = yt("Rick Astley - Never Gonna Give You Up", "Rick Astley");
        assert_eq!(i.title_artist().0, "Never Gonna Give You Up");
        // Someone else's name in the title stays: the channel is the artist.
        let i = yt("Daft Punk - Around the World", "Some Uploader");
        assert_eq!(
            i.title_artist(),
            (
                "Daft Punk - Around the World".into(),
                "Some Uploader".into()
            )
        );
        let i = yt("Song", "Artist - Topic");
        assert_eq!(i.title_artist().1, "Artist");
        // The site's own music details win.
        let mut i = yt("whatever", "Label");
        i.track = Some("Real Title".into());
        i.artists = Some(vec!["A".into(), "B".into()]);
        assert_eq!(i.title_artist(), ("Real Title".into(), "A, B".into()));
    }

    #[test]
    fn titles_lose_video_words_only() {
        assert_eq!(clean_title("Song (Official Video) [HD]"), "Song");
        assert_eq!(clean_title("Song (Lyric Video)"), "Song");
        assert_eq!(clean_title("Song (feat. X)"), "Song (feat. X)");
        assert_eq!(clean_title("Song (Remix)"), "Song (Remix)");
        assert_eq!(clean_title("(Official Video)"), "(Official Video)");
    }

    #[test]
    fn full_details() {
        let i = yt("Never Gonna Give You Up", "Rick Astley");
        let m = i.meta("");
        assert_eq!(m.year, Some(2009));
        assert_eq!(m.source, "YouTube");
        assert_eq!(
            m.page.as_deref(),
            Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
        );
        assert_eq!(
            m.covers[0],
            "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg"
        );
        let e = edit_of(&m);
        assert_eq!(e["artist"], "Rick Astley");
        assert_eq!(e["source"], "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        assert!(e.get("album").is_none(), "no album: left as it is");
    }

    #[test]
    fn soundcloud_covers_skip_webp() {
        let i = SourceInfo {
            webpage_url: Some("https://soundcloud.com/a/b".into()),
            extractor_key: Some("Soundcloud".into()),
            title: Some("B".into()),
            uploader: Some("A".into()),
            genre: Some("House".into()),
            thumbnails: Some(vec![
                Thumb {
                    url: Some("https://i1.sndcdn.com/x-t500x500.jpg".into()),
                    width: Some(500),
                    height: Some(500),
                    preference: None,
                },
                Thumb {
                    url: Some("https://i1.sndcdn.com/x-original.webp".into()),
                    ..Thumb::default()
                },
                Thumb {
                    url: Some("https://i1.sndcdn.com/x-original.jpg".into()),
                    preference: Some(10),
                    ..Thumb::default()
                },
            ]),
            ..SourceInfo::default()
        };
        let m = i.meta("");
        assert_eq!(m.source, "SoundCloud");
        assert_eq!(m.genre.as_deref(), Some("House"));
        assert_eq!(
            m.covers,
            vec![
                "https://i1.sndcdn.com/x-original.jpg".to_owned(),
                "https://i1.sndcdn.com/x-t500x500.jpg".to_owned()
            ]
        );
    }

    #[test]
    fn reads_oembed() {
        let page = "https://soundcloud.com/a/b";
        let i = parse_oembed(
            page,
            br#"{"title":"Low Tide by Harbor Lights","author_name":"Harbor Lights","thumbnail_url":"https://i1.sndcdn.com/x-t500x500.jpg"}"#,
        )
        .unwrap();
        assert_eq!(
            i.title_artist(),
            ("Low Tide".into(), "Harbor Lights".into())
        );
        let page = "https://youtu.be/dQw4w9WgXcQ";
        let i = parse_oembed(page, br#"{"title":"T","author_name":"C - Topic"}"#).unwrap();
        assert_eq!(i.title_artist().1, "C");
        assert_eq!(i.meta(page).covers.len(), 2);
        assert!(oembed_endpoint("https://example.com/x").is_none());
    }

    #[test]
    fn youtube_ids() {
        for u in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1",
            "https://youtu.be/dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        ] {
            assert_eq!(youtube_id_of(u).as_deref(), Some("dQw4w9WgXcQ"), "{u}");
        }
        assert_eq!(
            youtube_id_of("https://example.com/watch?v=dQw4w9WgXcQ"),
            None
        );
    }
}
