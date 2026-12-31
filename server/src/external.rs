//! Search on YouTube, Spotify and SoundCloud for the apps.
//!
//! - YouTube: its public search page, with no account or key. Results play
//!   in YouTube's own embedded player.
//! - Spotify: the official Web API, with a developer app's client ID and
//!   secret that the person pastes into Settings › Services (client
//!   credentials, so no Spotify sign-in). Results play in Spotify's embed,
//!   or the app finds a copy in your library or free music.
//! - SoundCloud: the official API, the same way, with a client ID and
//!   secret. Results play in SoundCloud's own player.
//!
//! Only the words typed are sent. Every request is listed in the app's
//! Privacy log. Covers go through this server like every other image.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use fluidmusic_core::matching;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::discover::Lookup;
use crate::media::{Catalog, lookup};

pub const YOUTUBE: &str = "https://www.youtube.com";
pub const YOUTUBE_MUSIC: &str = "https://music.youtube.com";
pub const SPOTIFY_API: &str = "https://api.spotify.com";
pub const SPOTIFY_ACCOUNTS: &str = "https://accounts.spotify.com";
pub const SOUNDCLOUD_API: &str = "https://api.soundcloud.com";
pub const SOUNDCLOUD_AUTH: &str = "https://secure.soundcloud.com";
pub const DEEZER_API: &str = "https://api.deezer.com";

pub(crate) const UA: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/// Where each service is reached. Tests point these at a local server.
#[derive(Debug, Clone)]
pub struct Endpoints {
    pub youtube: String,
    pub youtube_music: String,
    pub spotify_api: String,
    pub spotify_accounts: String,
    pub soundcloud_api: String,
    pub soundcloud_auth: String,
    /// Deezer's open API, for artists that sound alike (no key needed).
    pub deezer: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            youtube: YOUTUBE.into(),
            youtube_music: YOUTUBE_MUSIC.into(),
            spotify_api: SPOTIFY_API.into(),
            spotify_accounts: SPOTIFY_ACCOUNTS.into(),
            soundcloud_api: SOUNDCLOUD_API.into(),
            soundcloud_auth: SOUNDCLOUD_AUTH.into(),
            deezer: DEEZER_API.into(),
        }
    }
}

/// A developer app's client ID and secret.
#[derive(Debug, Clone, Deserialize)]
pub struct Key {
    pub client_id: String,
    pub client_secret: String,
}

/// What the app asks for: the words, and which services to use.
#[derive(Debug, Clone, Deserialize)]
pub struct Request {
    pub q: String,
    #[serde(default)]
    pub youtube: bool,
    pub spotify: Option<Key>,
    pub soundcloud: Option<Key>,
    /// How many results to ask each service for (12 when not given, at most 40).
    #[serde(default)]
    pub limit: Option<usize>,
    /// Look for playlists too (in `Response::playlists`). Older apps don't ask.
    #[serde(default)]
    pub playlists: bool,
    /// Artists the person plays most or follows, and artists that sound like
    /// them. Only used here to put their songs a little higher: they're never
    /// sent on. Older apps don't send any.
    #[serde(default)]
    pub taste: Vec<String>,
    #[serde(default)]
    pub alike: Vec<String>,
}

/// Results per service when the app doesn't say.
const DEFAULT_LIMIT: usize = 12;
/// The most results per service.
pub const MAX_LIMIT: usize = 40;

/// One result.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Hit {
    /// youtube, spotify or soundcloud.
    pub service: &'static str,
    pub id: String,
    pub title: String,
    pub artist: Option<String>,
    pub duration_ms: Option<u64>,
    /// Image id for /api/media/image/{id}.
    pub image: Option<String>,
    /// The page on the service.
    pub url: String,
    /// The service's own embedded player, to play it in the app.
    pub embed: Option<String>,
    /// The service lists it as a song, not just any video.
    pub song: bool,
    /// How often it was played or watched, when the service says.
    pub plays: Option<u64>,
    /// How good a result it is, in percent (see [`rank`]). Results come best
    /// first; under 60 is a loose match.
    pub score: u32,
}

/// How one service did.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Source {
    pub service: &'static str,
    pub found: usize,
    pub error: Option<String>,
}

/// One playlist found on a service.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PlaylistHit {
    /// youtube, spotify or soundcloud.
    pub service: &'static str,
    pub id: String,
    pub title: String,
    /// Who made it.
    pub owner: Option<String>,
    /// How many songs it has, when the service says.
    pub count: Option<u32>,
    /// Image id for /api/media/image/{id}.
    pub image: Option<String>,
    /// The playlist's page on the service (yt-dlp can save it from here).
    pub url: String,
    /// The service's own embedded player for the whole playlist.
    pub embed: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Response {
    pub results: Vec<Hit>,
    /// Playlists, when the request asked for them.
    pub playlists: Vec<PlaylistHit>,
    pub sources: Vec<Source>,
    pub lookups: Vec<Lookup>,
    /// What YouTube thinks was meant, when the search looks misspelled.
    pub corrected: Option<String>,
}

/// A YouTube uploader's name as the artist: "Velvet Comet - Topic" is Velvet Comet.
fn yt_artist(owner: String) -> String {
    match owner.strip_suffix(" - Topic") {
        Some(a) if !a.trim().is_empty() => a.trim().to_owned(),
        _ => owner,
    }
}

fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The first number in "25 videos" or "1,204 songs".
fn count_in(s: &str) -> Option<u32> {
    let digits: String = s
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit() || *c == ',' || *c == '.')
        .filter(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

/// "1,234,567 views", "1.2M views" or "2.3B plays" as a number.
fn plays_in(s: &str) -> Option<u64> {
    let first = s.split_whitespace().next()?.replace(',', "");
    let (n, times) = match first.chars().last()?.to_ascii_uppercase() {
        'K' => (&first[..first.len() - 1], 1e3),
        'M' => (&first[..first.len() - 1], 1e6),
        'B' => (&first[..first.len() - 1], 1e9),
        c if c.is_ascii_digit() => (first.as_str(), 1.0),
        _ => return None,
    };
    let n: f64 = n.parse().ok()?;
    (n >= 0.0 && n.is_finite()).then_some((n * times) as u64)
}

/// The words YouTube corrected a misspelled search to, from "Showing results
/// for" or "Did you mean".
fn corrected_query(v: &Value) -> Option<String> {
    match v {
        Value::Object(o) => ["showingResultsForRenderer", "didYouMeanRenderer"]
            .iter()
            .find_map(|k| o.get(*k)?.get("correctedQuery").and_then(text))
            .or_else(|| o.values().find_map(corrected_query)),
        Value::Array(a) => a.iter().find_map(corrected_query),
        _ => None,
    }
}

/// "5:59" or "1:02:03" in milliseconds.
pub fn parse_length(s: &str) -> Option<u64> {
    let mut total = 0u64;
    let parts: Vec<&str> = s.trim().split(':').collect();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    for p in parts {
        total = total * 60 + p.trim().parse::<u64>().ok()?;
    }
    Some(total * 1000)
}

pub(crate) fn text(v: &Value) -> Option<String> {
    v.get("simpleText")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| {
            v.get("runs").and_then(Value::as_array).map(|r| {
                r.iter()
                    .filter_map(|x| x.get("text").and_then(Value::as_str))
                    .collect::<String>()
            })
        })
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
}

/// The `ytInitialData` JSON in a YouTube results page.
pub fn yt_initial_data(html: &str) -> Option<Value> {
    for marker in [
        "var ytInitialData = ",
        "window[\"ytInitialData\"] = ",
        "ytInitialData = ",
    ] {
        if let Some(start) = html.find(marker) {
            let rest = &html[start + marker.len()..];
            let end = rest.find(";</script>").unwrap_or(rest.len());
            if let Ok(v) = serde_json::from_str(rest[..end].trim()) {
                return Some(v);
            }
        }
    }
    None
}

/// Videos in a YouTube results page (channels, Shorts shelves and ads are skipped).
pub fn youtube_hits(html: &str, catalog: &Catalog, limit: usize) -> Vec<Hit> {
    let Some(data) = yt_initial_data(html) else {
        return Vec::new();
    };
    let sections = data
        .pointer(
            "/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents",
        )
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for sec in sections {
        let Some(items) = sec
            .pointer("/itemSectionRenderer/contents")
            .and_then(Value::as_array)
        else {
            continue;
        };
        for it in items {
            let Some(v) = it.get("videoRenderer") else {
                continue;
            };
            let Some(id) = v.get("videoId").and_then(Value::as_str) else {
                continue;
            };
            if !id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                continue;
            }
            let Some(title) = v.get("title").and_then(text) else {
                continue;
            };
            let thumb = format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg");
            out.push(Hit {
                service: "youtube",
                id: id.to_owned(),
                title,
                artist: v.get("ownerText").and_then(text).map(yt_artist),
                duration_ms: v
                    .get("lengthText")
                    .and_then(text)
                    .and_then(|l| parse_length(&l)),
                image: Some(catalog.put(&thumb)),
                url: format!("https://www.youtube.com/watch?v={id}"),
                embed: Some(format!(
                    "https://www.youtube-nocookie.com/embed/{id}?autoplay=1"
                )),
                song: false,
                plays: ["viewCountText", "shortViewCountText"]
                    .iter()
                    .find_map(|k| plays_in(&text(v.get(*k)?)?)),
                score: 0,
            });
            if out.len() >= limit {
                return out;
            }
        }
    }
    out
}

/// The items of every results section in a YouTube results page.
fn yt_items(data: &Value) -> Vec<Value> {
    data.pointer(
        "/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents",
    )
    .and_then(Value::as_array)
    .into_iter()
    .flatten()
    .filter_map(|sec| {
        sec.pointer("/itemSectionRenderer/contents")
            .and_then(Value::as_array)
    })
    .flatten()
    .cloned()
    .collect()
}

fn yt_playlist(
    id: &str,
    title: String,
    owner: Option<String>,
    count: Option<u32>,
    thumb: Option<&str>,
    catalog: &Catalog,
) -> Option<PlaylistHit> {
    if !safe_id(id) {
        return None;
    }
    // A mix ("RD…") is made up for each viewer and can't be saved. YouTube
    // Music's own playlists ("RDCLAK…") are the same for everyone.
    if id.starts_with("RD") && !id.starts_with("RDCLAK") {
        return None;
    }
    Some(PlaylistHit {
        service: "youtube",
        id: id.to_owned(),
        title,
        owner: owner.map(yt_artist),
        count,
        image: thumb
            .filter(|u| u.starts_with("https://"))
            .map(|u| catalog.put(u.split('?').next().unwrap_or(u))),
        url: format!("https://www.youtube.com/playlist?list={id}"),
        embed: Some(format!(
            "https://www.youtube-nocookie.com/embed/videoseries?list={id}&autoplay=1"
        )),
    })
}

/// Playlists in a YouTube results page, in both the older `playlistRenderer`
/// shape and the newer `lockupViewModel` one.
pub fn youtube_playlists(html: &str, catalog: &Catalog, limit: usize) -> Vec<PlaylistHit> {
    let Some(data) = yt_initial_data(html) else {
        return Vec::new();
    };
    let mut out: Vec<PlaylistHit> = Vec::new();
    for it in yt_items(&data) {
        let hit = if let Some(p) = it.get("playlistRenderer") {
            let Some(id) = p.get("playlistId").and_then(Value::as_str) else {
                continue;
            };
            let Some(title) = p.get("title").and_then(text) else {
                continue;
            };
            let owner = p
                .get("shortBylineText")
                .or_else(|| p.get("longBylineText"))
                .and_then(text);
            let count = p
                .get("videoCount")
                .and_then(|c| {
                    c.as_str()
                        .map(str::to_owned)
                        .or_else(|| c.as_u64().map(|n| n.to_string()))
                })
                .and_then(|c| count_in(&c));
            let thumb = p
                .pointer("/thumbnails/0/thumbnails")
                .and_then(Value::as_array)
                .and_then(|t| t.last())
                .and_then(|t| t.get("url"))
                .and_then(Value::as_str);
            yt_playlist(id, title, owner, count, thumb, catalog)
        } else if let Some(l) = it.get("lockupViewModel") {
            let kind = l.get("contentType").and_then(Value::as_str).unwrap_or("");
            if kind != "LOCKUP_CONTENT_TYPE_PLAYLIST" && kind != "LOCKUP_CONTENT_TYPE_ALBUM" {
                continue;
            }
            let Some(id) = l.get("contentId").and_then(Value::as_str) else {
                continue;
            };
            let meta = l.pointer("/metadata/lockupMetadataViewModel");
            let Some(title) = meta
                .and_then(|m| m.pointer("/title/content"))
                .and_then(Value::as_str)
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            // The first metadata row is who made it ("Velvet Comet • Playlist").
            let owner = meta
                .and_then(|m| {
                    m.pointer("/metadata/contentMetadataViewModel/metadataRows/0/metadataParts/0/text/content")
                })
                .and_then(Value::as_str)
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty() && s != "Playlist");
            let thumb_vm = l.pointer(
                "/contentImage/collectionThumbnailViewModel/primaryThumbnail/thumbnailViewModel",
            );
            let thumb = thumb_vm
                .and_then(|t| t.pointer("/image/sources"))
                .and_then(Value::as_array)
                .and_then(|s| s.last())
                .and_then(|s| s.get("url"))
                .and_then(Value::as_str);
            // "25 videos" sits on a badge over the picture.
            let count = thumb_vm
                .and_then(|t| t.get("overlays"))
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|o| {
                    o.pointer("/thumbnailOverlayBadgeViewModel/thumbnailBadges")
                        .and_then(Value::as_array)
                })
                .flatten()
                .filter_map(|b| {
                    b.pointer("/thumbnailBadgeViewModel/text")
                        .and_then(Value::as_str)
                })
                .find_map(count_in);
            yt_playlist(id, title, owner, count, thumb, catalog)
        } else {
            None
        };
        if let Some(h) = hit
            && !out.iter().any(|x| x.id == h.id)
        {
            out.push(h);
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

/// The text of a YouTube Music list item's column.
fn ytm_runs(item: &Value, col: usize) -> Vec<Value> {
    item.pointer(&format!(
        "/flexColumns/{col}/musicResponsiveListItemFlexColumnRenderer/text/runs"
    ))
    .and_then(Value::as_array)
    .cloned()
    .unwrap_or_default()
}

fn run_text(r: &Value) -> &str {
    r.get("text").and_then(Value::as_str).unwrap_or("")
}

fn page_type(r: &Value) -> &str {
    r.pointer("/navigationEndpoint/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType")
        .and_then(Value::as_str)
        .unwrap_or("")
}

/// One song in a YouTube Music list.
fn ytm_song(it: &Value, catalog: &Catalog) -> Option<Hit> {
    let title_runs = ytm_runs(it, 0);
    let id = it
        .pointer("/playlistItemData/videoId")
        .or_else(|| {
            title_runs
                .first()
                .and_then(|r| r.pointer("/navigationEndpoint/watchEndpoint/videoId"))
        })
        .or_else(|| {
            it.pointer("/overlay/musicItemThumbnailOverlayRenderer/content/musicPlayButtonRenderer/playNavigationEndpoint/watchEndpoint/videoId")
        })
        .and_then(Value::as_str);
    let id = id.filter(|i| safe_id(i))?;
    let title: String = title_runs
        .iter()
        .map(run_text)
        .collect::<String>()
        .trim()
        .to_owned();
    if title.is_empty() {
        return None;
    }
    // "Velvet Comet & Mira Okafor • Glass Weather • 6:09", split at the dots.
    let mut parts: Vec<Vec<&Value>> = vec![Vec::new()];
    let info = ytm_runs(it, 1);
    for r in &info {
        if run_text(r).trim() == "•" {
            parts.push(Vec::new());
        } else if let Some(p) = parts.last_mut() {
            p.push(r);
        }
    }
    let joined = |p: &Vec<&Value>| {
        p.iter()
            .map(|r| run_text(r))
            .collect::<String>()
            .trim()
            .to_owned()
    };
    let is_artist = |r: &&Value| {
        matches!(
            page_type(r),
            "MUSIC_PAGE_TYPE_ARTIST" | "MUSIC_PAGE_TYPE_USER_CHANNEL"
        )
    };
    let artist = parts
        .iter()
        .find(|p| p.iter().any(is_artist))
        .map(joined)
        .or_else(|| {
            parts.iter().map(joined).find(|s| {
                !s.is_empty()
                    && !matches!(s.as_str(), "Song" | "Video")
                    && parse_length(s).is_none()
            })
        })
        .filter(|s| !s.is_empty());
    let duration_ms = parts
        .iter()
        .rev()
        .map(joined)
        .find_map(|s| parse_length(&s))
        .or_else(|| {
            it.pointer("/fixedColumns/0/musicResponsiveListItemFixedColumnRenderer/text")
                .and_then(text)
                .and_then(|s| parse_length(&s))
        });
    let thumb = it
        .pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails")
        .and_then(Value::as_array)
        .and_then(|t| t.last())
        .and_then(|t| t.get("url"))
        .and_then(Value::as_str)
        .filter(|u| u.starts_with("https://"))
        .map(|u| match u.rfind("=w") {
            // Album art at a size worth looking at.
            Some(i) if u.starts_with("https://lh3.googleusercontent.com/") => {
                format!("{}=w544-h544-l90-rj", &u[..i])
            }
            _ => u.to_owned(),
        })
        .unwrap_or_else(|| format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
    Some(Hit {
        service: "youtube",
        id: id.to_owned(),
        title,
        artist,
        duration_ms,
        image: Some(catalog.put(&thumb)),
        url: format!("https://www.youtube.com/watch?v={id}"),
        embed: Some(format!(
            "https://www.youtube-nocookie.com/embed/{id}?autoplay=1"
        )),
        song: true,
        plays: (1..5).find_map(|col| {
            let s: String = ytm_runs(it, col).iter().map(run_text).collect();
            s.split('•')
                .find(|p| p.trim_end().ends_with(" plays"))
                .and_then(plays_in)
        }),
        score: 0,
    })
}

/// Songs in a YouTube Music search answer. YouTube Music knows which artist a
/// song is by, so these are the official tracks (from "Artist - Topic"
/// channels), not whoever uploaded a video named after the artist.
pub fn youtube_music_songs(v: &Value, catalog: &Catalog, limit: usize) -> Vec<Hit> {
    let mut items: Vec<&Value> = Vec::new();
    for tab in v
        .pointer("/contents/tabbedSearchResultsRenderer/tabs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        for sec in tab
            .pointer("/tabRenderer/content/sectionListRenderer/contents")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            for it in sec
                .pointer("/musicShelfRenderer/contents")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                if let Some(r) = it.get("musicResponsiveListItemRenderer") {
                    items.push(r);
                }
            }
        }
    }
    let mut out: Vec<Hit> = Vec::new();
    for h in items.into_iter().filter_map(|it| ytm_song(it, catalog)) {
        if out.iter().any(|x| x.id == h.id) {
            continue;
        }
        out.push(h);
        if out.len() >= limit {
            break;
        }
    }
    out
}

/// YouTube Music's songs first (the artist's own tracks), then the YouTube
/// videos that aren't the same song, `limit` in all. A few videos always make
/// it in, so live versions and music videos still show.
pub fn merge_youtube(music: Vec<Hit>, web: Vec<Hit>, limit: usize) -> Vec<Hit> {
    let web: Vec<Hit> = web
        .into_iter()
        .filter(|w| !music.iter().any(|m| m.id == w.id))
        .collect();
    let keep_music = music
        .len()
        .min(limit.saturating_sub(web.len()).max(limit * 2 / 3));
    let mut out: Vec<Hit> = music.into_iter().take(keep_music).collect();
    let room = limit.saturating_sub(out.len());
    out.extend(web.into_iter().take(room));
    out
}

/// Playlists in a Spotify Web API search answer (Spotify leaves gaps as null).
pub fn spotify_playlists(v: &Value, catalog: &Catalog, limit: usize) -> Vec<PlaylistHit> {
    v.pointer("/playlists/items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let id = p.get("id")?.as_str()?.to_owned();
            if !id.chars().all(|c| c.is_ascii_alphanumeric()) || id.is_empty() {
                return None;
            }
            Some(PlaylistHit {
                service: "spotify",
                title: p.get("name")?.as_str()?.trim().to_owned(),
                owner: p
                    .pointer("/owner/display_name")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                count: p
                    .pointer("/items/total")
                    .or_else(|| p.pointer("/tracks/total"))
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok()),
                image: p
                    .pointer("/images/0/url")
                    .and_then(Value::as_str)
                    .filter(|u| u.starts_with("https://"))
                    .map(|u| catalog.put(u)),
                url: format!("https://open.spotify.com/playlist/{id}"),
                embed: Some(format!("https://open.spotify.com/embed/playlist/{id}")),
                id,
            })
        })
        .take(limit)
        .collect()
}

/// Playlists ("sets") in a SoundCloud API search answer.
pub fn soundcloud_playlists(v: &Value, catalog: &Catalog, limit: usize) -> Vec<PlaylistHit> {
    let list = v
        .as_array()
        .or_else(|| v.get("collection").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default();
    list.iter()
        .filter_map(|p| {
            let id = p.get("id").and_then(|i| {
                i.as_u64()
                    .map(|n| n.to_string())
                    .or_else(|| i.as_str().map(str::to_owned))
            })?;
            let page = p.get("permalink_url")?.as_str()?;
            if !page.starts_with("https://soundcloud.com/") {
                return None;
            }
            let embed = reqwest::Url::parse_with_params(
                "https://w.soundcloud.com/player/",
                &[("url", page), ("auto_play", "true")],
            )
            .ok()
            .map(String::from);
            Some(PlaylistHit {
                service: "soundcloud",
                id,
                title: p.get("title")?.as_str()?.trim().to_owned(),
                owner: p
                    .pointer("/user/username")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                count: p
                    .get("track_count")
                    .and_then(Value::as_u64)
                    .and_then(|n| u32::try_from(n).ok()),
                image: p
                    .get("artwork_url")
                    .and_then(Value::as_str)
                    .or_else(|| p.pointer("/user/avatar_url").and_then(Value::as_str))
                    .filter(|u| u.starts_with("https://"))
                    .map(|u| catalog.put(&u.replace("-large.", "-t500x500."))),
                url: page.to_owned(),
                embed,
            })
        })
        .take(limit)
        .collect()
}

/// Tracks in a Spotify Web API search answer.
/// One song from the Spotify Web API.
fn spotify_song(t: &Value, catalog: &Catalog) -> Option<Hit> {
    let id = t.get("id")?.as_str()?.to_owned();
    if !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    let artists: Vec<&str> = t
        .get("artists")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get("name").and_then(Value::as_str))
                .collect()
        })
        .unwrap_or_default();
    let image = t
        .pointer("/album/images/0/url")
        .and_then(Value::as_str)
        .filter(|u| u.starts_with("https://"))
        .map(|u| catalog.put(u));
    Some(Hit {
        service: "spotify",
        title: t.get("name")?.as_str()?.trim().to_owned(),
        artist: (!artists.is_empty()).then(|| artists.join(", ")),
        duration_ms: t.get("duration_ms").and_then(Value::as_u64),
        image,
        url: format!("https://open.spotify.com/track/{id}"),
        embed: Some(format!("https://open.spotify.com/embed/track/{id}")),
        song: true,
        plays: None,
        score: 0,
        id,
    })
}

pub fn spotify_hits(v: &Value, catalog: &Catalog, limit: usize) -> Vec<Hit> {
    v.pointer("/tracks/items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|t| spotify_song(t, catalog))
        .take(limit)
        .collect()
}

/// Tracks in a SoundCloud API search answer (a list, or `collection` with paging).
pub fn soundcloud_hits(v: &Value, catalog: &Catalog, limit: usize) -> Vec<Hit> {
    let list = v
        .as_array()
        .or_else(|| v.get("collection").and_then(Value::as_array))
        .cloned()
        .unwrap_or_default();
    list.iter()
        .filter_map(|t| {
            // Tracks the artist blocked here, or that aren't streamable, can't play.
            if t.get("access").and_then(Value::as_str) == Some("blocked")
                || t.get("streamable").and_then(Value::as_bool) == Some(false)
            {
                return None;
            }
            let id = t.get("id").and_then(|i| {
                i.as_u64()
                    .map(|n| n.to_string())
                    .or_else(|| i.as_str().map(str::to_owned))
            })?;
            let page = t.get("permalink_url")?.as_str()?;
            if !page.starts_with("https://soundcloud.com/") {
                return None;
            }
            let art = t
                .get("artwork_url")
                .and_then(Value::as_str)
                .or_else(|| t.pointer("/user/avatar_url").and_then(Value::as_str))
                .filter(|u| u.starts_with("https://"))
                .map(|u| catalog.put(&u.replace("-large.", "-t500x500.")));
            let embed = reqwest::Url::parse_with_params(
                "https://w.soundcloud.com/player/",
                &[("url", page), ("auto_play", "true")],
            )
            .ok()
            .map(String::from);
            Some(Hit {
                service: "soundcloud",
                id,
                title: t.get("title")?.as_str()?.trim().to_owned(),
                artist: t
                    .pointer("/user/username")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                duration_ms: t.get("duration").and_then(Value::as_u64),
                image: art,
                url: page.to_owned(),
                embed,
                song: false,
                plays: t.get("playback_count").and_then(Value::as_u64),
                score: 0,
            })
        })
        .take(limit)
        .collect()
}

/// Access tokens from client credentials, kept until shortly before they expire.
static TOKENS: Mutex<Option<HashMap<String, (String, Instant)>>> = Mutex::new(None);

pub(crate) async fn token(http: &reqwest::Client, url: &str, key: &Key) -> Result<String, String> {
    let cache_key = format!("{url}|{}", key.client_id);
    if let Some((t, until)) = TOKENS
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get_or_insert_with(HashMap::new)
        .get(&cache_key)
        && *until > Instant::now()
    {
        return Ok(t.clone());
    }
    let r = http
        .post(url)
        .basic_auth(key.client_id.trim(), Some(key.client_secret.trim()))
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .header(reqwest::header::ACCEPT, "application/json")
        .body("grant_type=client_credentials")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    if r.status() == reqwest::StatusCode::BAD_REQUEST
        || r.status() == reqwest::StatusCode::UNAUTHORIZED
    {
        return Err("the client ID or secret isn't right".into());
    }
    if !r.status().is_success() {
        return Err(format!("answered {}", r.status().as_u16()));
    }
    let v: Value = r
        .json()
        .await
        .map_err(|_| "sent something unexpected".to_owned())?;
    let t = v
        .get("access_token")
        .and_then(Value::as_str)
        .ok_or("sent no token")?
        .to_owned();
    let secs = v
        .get("expires_in")
        .and_then(Value::as_u64)
        .unwrap_or(3600)
        .max(120);
    TOKENS
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get_or_insert_with(HashMap::new)
        .insert(
            cache_key,
            (t.clone(), Instant::now() + Duration::from_secs(secs - 60)),
        );
    Ok(t)
}

async fn get_json(req: reqwest::RequestBuilder) -> Result<Value, String> {
    let r = req
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    if r.status() == reqwest::StatusCode::UNAUTHORIZED
        || r.status() == reqwest::StatusCode::FORBIDDEN
    {
        return Err("didn't accept the key".into());
    }
    if r.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("asked to slow down; try again in a minute".into());
    }
    if !r.status().is_success() {
        return Err(format!("answered {}", r.status().as_u16()));
    }
    r.json()
        .await
        .map_err(|_| "sent something unexpected".to_owned())
}

async fn youtube_page(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    filter: Option<&str>,
) -> Result<String, String> {
    let mut params = vec![("search_query", q)];
    if let Some(f) = filter {
        params.push(("sp", f));
    }
    let url = reqwest::Url::parse_with_params(&format!("{}/results", ep.youtube), &params)
        .map_err(|_| "bad address".to_owned())?;
    let r = http
        .get(url)
        .header(reqwest::header::USER_AGENT, UA)
        .header(reqwest::header::ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        // Skips the cookie consent page shown in some countries.
        .header(reqwest::header::COOKIE, "SOCS=CAI")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    if !r.status().is_success() {
        return Err(format!("answered {}", r.status().as_u16()));
    }
    let html = r
        .text()
        .await
        .map_err(|_| "sent something unexpected".to_owned())?;
    if yt_initial_data(&html).is_none() {
        return Err(
            "changed its search page, so results can't be read. An update will fix it".into(),
        );
    }
    Ok(html)
}

/// YouTube Music's web client version, which it wants to be recent: today's date.
fn ytm_client_version() -> String {
    format!("1.{}.01.00", chrono::Utc::now().format("%Y%m%d"))
}

/// YouTube Music's "Songs" search filter.
const YTM_SONGS: &str = "EgWKAQIIAWoMEA4QChADEAQQCRAF";

/// Asks YouTube Music's own web interface (no account or key, like the web page).
async fn ytm_ask(
    http: &reqwest::Client,
    ep: &Endpoints,
    what: &str,
    visitor: Option<&str>,
    ask: &[(&str, &str)],
) -> Result<Value, String> {
    let mut body = serde_json::json!({
        "context": {"client": {
            "clientName": "WEB_REMIX",
            "clientVersion": ytm_client_version(),
            "hl": "en",
        }},
    });
    for (k, v) in ask {
        body[*k] = Value::from(*v);
    }
    let mut req = http
        .post(format!(
            "{}/youtubei/v1/{what}?prettyPrint=false",
            ep.youtube_music
        ))
        .header(reqwest::header::USER_AGENT, UA)
        .header(reqwest::header::ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .header(reqwest::header::ORIGIN, ep.youtube_music.as_str())
        .header(reqwest::header::REFERER, format!("{}/", ep.youtube_music))
        .header(reqwest::header::COOKIE, "SOCS=CAI");
    if let Some(v) = visitor {
        body["context"]["client"]["visitorData"] = Value::from(v);
        if let Ok(h) = reqwest::header::HeaderValue::from_str(v) {
            req = req.header("X-Goog-Visitor-Id", h);
        }
    }
    get_json(req.json(&body)).await
}

/// Songs from YouTube Music's own search.
async fn youtube_music(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    catalog: &Catalog,
    limit: usize,
) -> Result<(Vec<Hit>, Option<String>), String> {
    let v = ytm_ask(
        http,
        ep,
        "search",
        None,
        &[("query", q), ("params", YTM_SONGS)],
    )
    .await?;
    Ok((youtube_music_songs(&v, catalog, limit), corrected_query(&v)))
}

/// Songs from YouTube: YouTube Music's songs and the regular search page's
/// videos, together, and what YouTube corrected the search to. Either one
/// alone is enough.
async fn youtube(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    catalog: &Catalog,
    limit: usize,
) -> Result<(Vec<Hit>, Option<String>), String> {
    let (music, web) = tokio::join!(youtube_music(http, ep, q, catalog, limit), async {
        youtube_page(http, ep, q, None).await.map(|html| {
            (
                youtube_hits(&html, catalog, limit),
                yt_initial_data(&html).as_ref().and_then(corrected_query),
            )
        })
    },);
    match (music, web) {
        (Err(_), Err(e)) => Err(e),
        (m, w) => {
            let (music, meant) = m.unwrap_or_default();
            let (web, web_meant) = w.unwrap_or_default();
            Ok((merge_youtube(music, web, limit), meant.or(web_meant)))
        }
    }
}

/// YouTube's "Playlist" search filter.
const YT_PLAYLISTS: &str = "EgIQAw==";

async fn youtube_lists(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    catalog: &Catalog,
    limit: usize,
) -> Result<Vec<PlaylistHit>, String> {
    let html = youtube_page(http, ep, q, Some(YT_PLAYLISTS)).await?;
    Ok(youtube_playlists(&html, catalog, limit))
}

async fn spotify(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    key: &Key,
    catalog: &Catalog,
    limit: usize,
    lists: bool,
) -> Result<(Vec<Hit>, Vec<PlaylistHit>), String> {
    let t = token(http, &format!("{}/api/token", ep.spotify_accounts), key).await?;
    let n = limit.to_string();
    let kinds = if lists { "track,playlist" } else { "track" };
    let url = reqwest::Url::parse_with_params(
        &format!("{}/v1/search", ep.spotify_api),
        &[("q", q), ("type", kinds), ("limit", n.as_str())],
    )
    .map_err(|_| "bad address".to_owned())?;
    let v = get_json(http.get(url).bearer_auth(t)).await?;
    Ok((
        spotify_hits(&v, catalog, limit),
        spotify_playlists(&v, catalog, limit),
    ))
}

async fn soundcloud(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    key: &Key,
    catalog: &Catalog,
    limit: usize,
    lists: bool,
) -> Result<(Vec<Hit>, Vec<PlaylistHit>), String> {
    let t = token(http, &format!("{}/oauth/token", ep.soundcloud_auth), key).await?;
    let n = limit.to_string();
    let get = |path: &str| {
        let url = reqwest::Url::parse_with_params(
            &format!("{}/{path}", ep.soundcloud_api),
            &[
                ("q", q),
                ("limit", n.as_str()),
                ("linked_partitioning", "true"),
                ("access", "playable,preview"),
            ],
        );
        let t = t.clone();
        async move {
            let url = url.map_err(|_| "bad address".to_owned())?;
            get_json(
                http.get(url)
                    .header(reqwest::header::AUTHORIZATION, format!("OAuth {t}"))
                    .header(reqwest::header::ACCEPT, "application/json"),
            )
            .await
        }
    };
    let (tracks, sets) = tokio::join!(get("tracks"), async {
        if lists {
            Some(get("playlists").await)
        } else {
            None
        }
    });
    let tracks = soundcloud_hits(&tracks?, catalog, limit);
    // Playlists are extra: a failure there doesn't hide the songs.
    let sets = match sets {
        Some(Ok(v)) => soundcloud_playlists(&v, catalog, limit),
        _ => Vec::new(),
    };
    Ok((tracks, sets))
}

/// Which playlist's songs to read; Spotify and SoundCloud need the app's key.
#[derive(Debug, Clone, Deserialize)]
pub struct PlaylistRequest {
    pub service: String,
    pub id: String,
    #[serde(default)]
    pub key: Option<Key>,
}

/// What's in a playlist.
#[derive(Debug, Default, Serialize)]
pub struct Playlist {
    /// Its name, who made it and how many songs it has, when the answer says.
    pub title: Option<String>,
    pub owner: Option<String>,
    pub count: Option<u32>,
    pub songs: Vec<Hit>,
    /// It has more songs than were read.
    pub more: bool,
    pub lookups: Vec<Lookup>,
}

/// The most songs read from one playlist.
pub const PLAYLIST_SONGS: usize = 500;

/// The songs of a playlist found with [`search`], in its own order. A song
/// that's in it twice comes twice.
pub async fn playlist(
    http: &reqwest::Client,
    ep: &Endpoints,
    catalog: &Catalog,
    req: &PlaylistRequest,
) -> Result<Playlist, String> {
    if !safe_id(&req.id) {
        return Err("doesn't have that playlist".into());
    }
    let key = || {
        req.key
            .as_ref()
            .filter(|k| !k.client_id.trim().is_empty() && !k.client_secret.trim().is_empty())
            .ok_or_else(|| "needs a client ID and secret".to_owned())
    };
    let (host, mut p) = match req.service.as_str() {
        "youtube" => (
            "music.youtube.com",
            youtube_playlist_songs(http, ep, &req.id, catalog).await?,
        ),
        "spotify" => (
            "spotify.com",
            spotify_playlist_songs(http, ep, &req.id, key()?, catalog).await?,
        ),
        "soundcloud" => (
            "soundcloud.com",
            soundcloud_playlist_songs(http, ep, &req.id, key()?, catalog).await?,
        ),
        _ => return Err("isn't a service FluidMusic knows".into()),
    };
    if p.songs.len() > PLAYLIST_SONGS {
        p.songs.truncate(PLAYLIST_SONGS);
        p.more = true;
    }
    p.lookups = vec![lookup(host, format!("songs in playlist {}", req.id))];
    Ok(p)
}

/// A song from another app, to find on YouTube.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Wanted {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub ms: Option<u64>,
    /// Its video, when only its name is missing (Google Takeout).
    #[serde(default)]
    pub url: Option<String>,
}

/// The most songs looked for in one request.
pub const MAX_WANTED: usize = 10;

/// Finds each song on YouTube Music. None where nothing fits well enough:
/// it has to be the same song by the same artist, at about the same length.
pub async fn find_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    catalog: &Catalog,
    songs: &[Wanted],
) -> Result<Vec<Option<Hit>>, String> {
    let all = futures_join_all(
        songs
            .iter()
            .take(MAX_WANTED)
            .map(|w| find_song(http, ep, catalog, w)),
    )
    .await;
    // YouTube not answering isn't the same as not having the songs.
    if !all.is_empty() && all.iter().all(Result::is_err) {
        return Err(all.into_iter().find_map(Result::err).unwrap_or_default());
    }
    all.into_iter().collect()
}

async fn find_song(
    http: &reqwest::Client,
    ep: &Endpoints,
    catalog: &Catalog,
    w: &Wanted,
) -> Result<Option<Hit>, String> {
    if let Some(id) = w.url.as_deref().and_then(crate::source::youtube_id_of) {
        return youtube_named(http, ep, &id).await;
    }
    let artist = w.artist.as_deref().unwrap_or("");
    let q = format!("{artist} {}", crate::owned::plain_title(&w.title));
    if w.title.trim().is_empty() || q.len() > 400 {
        return Ok(None);
    }
    let (hits, _) = youtube_music(http, ep, q.trim(), catalog, 8).await?;
    Ok(best_match(hits, w))
}

/// The first result that's the same song.
pub fn best_match(hits: Vec<Hit>, w: &Wanted) -> Option<Hit> {
    // One side often names the guests ("feat. Okon") and the other doesn't.
    let key = |t: &str| crate::owned::song_key(&crate::owned::plain_title(t));
    let name = key(&w.title);
    let artist = w.artist.as_deref().unwrap_or("").trim();
    // Exports list everyone on a song ("Mira Vale, Okon"), and YouTube writes it another way.
    let lead = artist.split([',', ';']).next().unwrap_or(artist).trim();
    hits.into_iter().find(|h| {
        let theirs = key(&h.title);
        let close = match (w.ms.filter(|m| *m > 0), h.duration_ms.filter(|m| *m > 0)) {
            (Some(a), Some(b)) => a.abs_diff(b) <= 20_000,
            _ => true,
        };
        !name.is_empty()
            && close
            && theirs == name
            && (artist.is_empty()
                || h.artist.as_deref().is_some_and(|a| {
                    crate::owned::same_artist(a, artist) || crate::owned::same_artist(a, lead)
                }))
    })
}

/// A video's name, from YouTube's public oEmbed address.
async fn youtube_named(
    http: &reqwest::Client,
    ep: &Endpoints,
    id: &str,
) -> Result<Option<Hit>, String> {
    let page = format!("https://www.youtube.com/watch?v={id}");
    let url = reqwest::Url::parse_with_params(
        &format!("{}/oembed", ep.youtube),
        &[("format", "json"), ("url", &page)],
    )
    .map_err(|_| "bad address".to_owned())?;
    let r = http
        .get(url)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    // Private or gone.
    if r.status().is_client_error() && r.status() != reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Ok(None);
    }
    if !r.status().is_success() {
        return Err(format!("answered {}", r.status().as_u16()));
    }
    let v: Value = r
        .json()
        .await
        .map_err(|_| "sent something unexpected".to_owned())?;
    let get = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_owned);
    let Some(title) = get("title") else {
        return Ok(None);
    };
    Ok(Some(Hit {
        service: "youtube",
        id: id.to_owned(),
        title,
        artist: get("author_name").map(yt_artist),
        duration_ms: None,
        image: None,
        url: page,
        embed: Some(format!(
            "https://www.youtube-nocookie.com/embed/{id}?autoplay=1"
        )),
        song: false,
        plays: None,
        score: 100,
    }))
}

/// The songs in one part of a YouTube Music playlist, and the token for the next.
fn ytm_part(items: &Value, catalog: &Catalog) -> (Vec<Hit>, Option<String>) {
    let items = items.as_array().map(Vec::as_slice).unwrap_or_default();
    let songs = items
        .iter()
        .filter_map(|i| ytm_song(i.get("musicResponsiveListItemRenderer")?, catalog))
        .collect();
    let next = items
        .iter()
        .find_map(|i| {
            i.pointer("/continuationItemRenderer/continuationEndpoint/continuationCommand/token")
        })
        .and_then(Value::as_str)
        .map(str::to_owned);
    (songs, next)
}

/// YouTube Music lists any YouTube playlist, with each song's own title and
/// artist instead of the video's.
async fn youtube_playlist_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    id: &str,
    catalog: &Catalog,
) -> Result<Playlist, String> {
    let browse = format!("VL{id}");
    let v = ytm_ask(http, ep, "browse", None, &[("browseId", &browse)]).await?;
    // One that's private or gone is answered with no contents.
    let page = v
        .pointer("/contents/twoColumnBrowseResultsRenderer")
        .ok_or("doesn't have that playlist, or it's private")?;
    let shelf = page
        .pointer("/secondaryContents/sectionListRenderer/contents")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find_map(|c| c.get("musicPlaylistShelfRenderer"));
    let head = page.pointer(
        "/tabs/0/tabRenderer/content/sectionListRenderer/contents/0/musicResponsiveHeaderRenderer",
    );
    let (songs, mut next) = shelf
        .and_then(|s| s.get("contents"))
        .map(|c| ytm_part(c, catalog))
        .unwrap_or_default();
    let mut p = Playlist {
        title: head.and_then(|h| h.get("title")).and_then(text),
        owner: head
            .and_then(|h| h.pointer("/facepile/avatarStackViewModel/text/content"))
            .and_then(Value::as_str)
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty()),
        // "12K views • 220 tracks • 14 hours", in any order.
        count: head
            .and_then(|h| h.pointer("/secondSubtitle/runs"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(run_text)
            .find(|t| {
                ["song", "songs", "track", "tracks"].contains(&t.rsplit(' ').next().unwrap_or(""))
            })
            .and_then(count_in),
        songs,
        ..Playlist::default()
    };
    // Without this, YouTube starts its own playlists over instead of going on.
    let visitor = v
        .pointer("/responseContext/visitorData")
        .and_then(Value::as_str);
    let mut seen: HashSet<String> = p.songs.iter().map(|h| h.id.clone()).collect();
    while let Some(token) = next.take() {
        if p.songs.len() >= PLAYLIST_SONGS {
            p.more = true;
            break;
        }
        // The songs so far still show when a later part doesn't come.
        let Ok(v) = ytm_ask(http, ep, "browse", visitor, &[("continuation", &token)]).await else {
            p.more = true;
            break;
        };
        let (songs, after) = v
            .pointer("/onResponseReceivedActions/0/appendContinuationItemsAction/continuationItems")
            .map(|c| ytm_part(c, catalog))
            .unwrap_or_default();
        let mut fresh = false;
        for h in &songs {
            fresh |= seen.insert(h.id.clone());
        }
        // Going round in circles.
        if !fresh {
            break;
        }
        p.songs.extend(songs);
        next = after;
    }
    Ok(p)
}

async fn spotify_playlist_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    id: &str,
    key: &Key,
    catalog: &Catalog,
) -> Result<Playlist, String> {
    let t = token(http, &format!("{}/api/token", ep.spotify_accounts), key).await?;
    let mut p = Playlist::default();
    let mut from = 0;
    loop {
        let url = format!(
            "{}/v1/playlists/{id}/items?limit=50&offset={from}",
            ep.spotify_api
        );
        let v = match get_json(http.get(url).bearer_auth(&t)).await {
            Ok(v) => v,
            Err(_) if from > 0 => {
                p.more = true;
                break;
            }
            Err(e) => return Err(e),
        };
        p.count = v
            .get("total")
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok());
        let items = v.get("items").and_then(Value::as_array);
        p.songs.extend(items.into_iter().flatten().filter_map(|i| {
            // "track" is its older name.
            spotify_song(i.get("item").or_else(|| i.get("track"))?, catalog)
        }));
        from += 50;
        if items.is_none_or(Vec::is_empty) || v.get("next").is_none_or(Value::is_null) {
            break;
        }
        if from >= PLAYLIST_SONGS {
            p.more = true;
            break;
        }
    }
    Ok(p)
}

async fn soundcloud_playlist_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    id: &str,
    key: &Key,
    catalog: &Catalog,
) -> Result<Playlist, String> {
    let t = token(http, &format!("{}/oauth/token", ep.soundcloud_auth), key).await?;
    let mut p = Playlist::default();
    let mut next = Some(format!(
        "{}/playlists/soundcloud:playlists:{id}/tracks?access=playable,preview&linked_partitioning=true&limit=200",
        ep.soundcloud_api
    ));
    while let Some(url) = next.take() {
        let v = get_json(
            http.get(url)
                .header(reqwest::header::AUTHORIZATION, format!("OAuth {t}"))
                .header(reqwest::header::ACCEPT, "application/json"),
        )
        .await;
        let v = match v {
            Ok(v) => v,
            Err(_) if !p.songs.is_empty() => {
                p.more = true;
                break;
            }
            Err(e) => return Err(e),
        };
        let songs = soundcloud_hits(&v, catalog, usize::MAX);
        let none = songs.is_empty();
        p.songs.extend(songs);
        // The token only goes to SoundCloud's own address.
        let own = format!("{}/", ep.soundcloud_api);
        next = v
            .get("next_href")
            .and_then(Value::as_str)
            .filter(|n| !none && n.starts_with(&own))
            .map(str::to_owned);
        if next.is_some() && p.songs.len() >= PLAYLIST_SONGS {
            p.more = true;
            break;
        }
    }
    Ok(p)
}

/// The most artists looked at in `Request::taste` and `Request::alike`.
const MAX_TASTE: usize = 200;

/// Names in the form [`by_one_of`] compares them in.
fn artist_keys(names: &[String]) -> HashSet<String> {
    names
        .iter()
        .take(MAX_TASTE)
        .map(|n| matching::words(n).concat())
        .filter(|k| !k.is_empty())
        .collect()
}

/// Whether one of the artists credited ("Mira Vale, Okon & Kite") is in `keys`.
fn by_one_of(artist: &str, keys: &HashSet<String>) -> bool {
    if keys.is_empty() {
        return false;
    }
    let has = |name: &str| {
        let k = matching::words(name).concat();
        keys.contains(&k) || k.strip_suffix("vevo").is_some_and(|k| keys.contains(k))
    };
    has(artist)
        || artist
            .replace(" feat. ", ",")
            .replace(" ft. ", ",")
            .replace(" x ", ",")
            .split([',', '&', ';'])
            .any(has)
}

/// Scores the results and puts the best first. How well a result matches
/// what was typed (or what YouTube says was meant) counts most. Then come
/// what the service lists as a song, how often it was played, artists the
/// person plays or that sound like them, and the service's own order. A
/// video that isn't listed as a song goes down.
///
/// YouTube Music finds songs by more than their name (a line from the
/// lyrics, say), so its first few count as close when nothing else does.
pub fn rank(
    results: &mut [Hit],
    q: &str,
    corrected: Option<&str>,
    taste: &[String],
    alike: &[String],
) {
    let typed = matching::Query::new(q);
    let meant = corrected.map(matching::Query::new);
    let (taste, alike) = (artist_keys(taste), artist_keys(alike));
    let matches: Vec<f64> = results
        .iter()
        .map(|h| {
            let artist = h.artist.as_deref().unwrap_or("");
            let m = typed.score(&h.title, artist);
            let c = meant.as_ref().map_or(0.0, |x| x.score(&h.title, artist));
            m.max(c * 0.98)
        })
        .collect();
    let any_close = matches.iter().any(|m| *m >= matching::CLOSE);
    let mut place: HashMap<&'static str, usize> = HashMap::new();
    for (h, m) in results.iter_mut().zip(matches) {
        let nth = place.entry(h.service).or_default();
        let trusted = h.service == "youtube" && h.song && *nth < 3 && !any_close;
        let artist = h.artist.as_deref().unwrap_or("");
        let mut s = if trusted { m.max(matching::CLOSE) } else { m };
        let close = s >= matching::CLOSE;
        if h.song {
            s += 0.1;
        } else if h.service == "youtube" {
            s *= 0.85;
        }
        // A thousand plays says nothing yet, a billion is as popular as it gets.
        let plays = h.plays.unwrap_or(0).max(1) as f64;
        s += ((plays.log10() - 3.0) / 6.0).clamp(0.0, 1.0) * 0.15;
        if by_one_of(artist, &taste) {
            s += 0.1;
        } else if by_one_of(artist, &alike) {
            s += 0.06;
        }
        s += 0.05 / (1.0 + *nth as f64 / 4.0);
        *nth += 1;
        // Popular doesn't make it what was typed, and the reverse.
        s = if close {
            s.max(matching::CLOSE)
        } else {
            s.min(matching::CLOSE - 0.01)
        };
        h.score = (s * 100.0).round() as u32;
    }
    results.sort_by_key(|h| std::cmp::Reverse(h.score));
}

fn done(
    service: &'static str,
    r: Result<(Vec<Hit>, Vec<PlaylistHit>), String>,
    results: &mut Vec<Hit>,
    playlists: &mut Vec<PlaylistHit>,
    sources: &mut Vec<Source>,
) {
    match r {
        Ok((h, p)) => {
            sources.push(Source {
                service,
                found: h.len(),
                error: None,
            });
            results.extend(h);
            playlists.extend(p);
        }
        Err(e) => sources.push(Source {
            service,
            found: 0,
            error: Some(e),
        }),
    }
}

/// Searches the services the request turned on, all at once.
pub async fn search(
    http: &reqwest::Client,
    ep: &Endpoints,
    catalog: &Catalog,
    req: &Request,
) -> Response {
    let q: String = req
        .q
        .chars()
        .filter(|c| !c.is_control())
        .take(120)
        .collect::<String>()
        .trim()
        .to_owned();
    let limit = req.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    // Fewer playlists than songs: a search is mostly for songs.
    let list_limit = limit.min(12);
    let lists = req.playlists;
    let mut lookups = Vec::new();
    if req.youtube {
        lookups.push(lookup("youtube.com", format!("search: {q}")));
        lookups.push(lookup("music.youtube.com", format!("search: {q}")));
    }
    let sp = req
        .spotify
        .as_ref()
        .filter(|k| !k.client_id.trim().is_empty() && !k.client_secret.trim().is_empty());
    let sc = req
        .soundcloud
        .as_ref()
        .filter(|k| !k.client_id.trim().is_empty() && !k.client_secret.trim().is_empty());
    if sp.is_some() {
        lookups.push(lookup("spotify.com", format!("search: {q}")));
    }
    if sc.is_some() {
        lookups.push(lookup("soundcloud.com", format!("search: {q}")));
    }
    let mut corrected = None;
    let mut no_lists = false;
    let (yt, spr, scr) = tokio::join!(
        async {
            if req.youtube && !q.is_empty() {
                let (songs, pl) = tokio::join!(youtube(http, ep, &q, catalog, limit), async {
                    if lists {
                        youtube_lists(http, ep, &q, catalog, list_limit).await
                    } else {
                        Ok(Vec::new())
                    }
                });
                Some(songs.map(|(s, c)| {
                    corrected = c;
                    // Songs still show when only the playlists fail, but the app hears about it.
                    no_lists = pl.is_err();
                    (s, pl.unwrap_or_default())
                }))
            } else {
                None
            }
        },
        async {
            match sp {
                Some(k) if !q.is_empty() => {
                    Some(spotify(http, ep, &q, k, catalog, limit, lists).await)
                }
                _ => None,
            }
        },
        async {
            match sc {
                Some(k) if !q.is_empty() => {
                    Some(soundcloud(http, ep, &q, k, catalog, limit, lists).await)
                }
                _ => None,
            }
        },
    );
    let (mut results, mut playlists, mut sources) = (Vec::new(), Vec::new(), Vec::new());
    if let Some(r) = yt {
        done("youtube", r, &mut results, &mut playlists, &mut sources);
        if no_lists && let Some(s) = sources.last_mut() {
            s.error = Some("playlists couldn't be searched".into());
        }
    }
    if let Some(r) = spr {
        done("spotify", r, &mut results, &mut playlists, &mut sources);
    }
    if let Some(r) = scr {
        done("soundcloud", r, &mut results, &mut playlists, &mut sources);
    }
    if req.spotify.is_some() && sp.is_none() {
        sources.push(Source {
            service: "spotify",
            found: 0,
            error: Some("needs a client ID and secret".into()),
        });
    }
    if req.soundcloud.is_some() && sc.is_none() {
        sources.push(Source {
            service: "soundcloud",
            found: 0,
            error: Some("needs a client ID and secret".into()),
        });
    }
    let corrected = corrected.filter(|c: &String| matching::words(c) != matching::words(&q));
    rank(
        &mut results,
        &q,
        corrected.as_deref(),
        &req.taste,
        &req.alike,
    );
    Response {
        results,
        playlists,
        sources,
        lookups,
        corrected,
    }
}

/// Artists that sound like the given ones, for recommendations.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SimilarArtist {
    pub name: String,
    /// The artist of yours it sounds like.
    pub like: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Similar {
    pub artists: Vec<SimilarArtist>,
    pub lookups: Vec<Lookup>,
}

/// The most artists asked about at once, and the most alike ones per artist.
pub const MAX_SIMILAR_SEEDS: usize = 8;
const SIMILAR_PER_SEED: usize = 6;

fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// The Deezer artist best matching `name`: an exact name match, or none (a
/// near miss would recommend some other artist's sound).
fn deezer_artist<'a>(v: &'a Value, name: &str) -> Option<&'a Value> {
    let want = norm(name);
    v.get("data")?
        .as_array()?
        .iter()
        .find(|a| a.get("name").and_then(Value::as_str).map(norm).as_deref() == Some(&want))
}

pub fn deezer_artist_id(v: &Value, name: &str) -> Option<u64> {
    deezer_artist(v, name)?.get("id")?.as_u64()
}

/// The image id of that artist's photo (see `media::PICTURES`), if they have
/// one. Deezer writes its name only inside the photo's address.
fn deezer_artist_picture(v: &Value, name: &str) -> Option<String> {
    let url = deezer_artist(v, name)?.get("picture_big")?.as_str()?;
    let md5 = url.split_once("/images/artist/")?.1.split('/').next()?;
    is_md5(md5).then(|| format!("dza-{md5}"))
}

fn is_md5(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Names from Deezer's related-artists answer.
pub fn deezer_related(v: &Value, limit: usize) -> Vec<String> {
    v.get("data")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|x| x.get("name").and_then(Value::as_str))
                .map(|n| n.trim().to_owned())
                .filter(|n| !n.is_empty())
                .take(limit)
                .collect()
        })
        .unwrap_or_default()
}

async fn related(http: &reqwest::Client, ep: &Endpoints, name: &str) -> Vec<String> {
    let Ok(url) = reqwest::Url::parse_with_params(
        &format!("{}/search/artist", ep.deezer),
        &[("q", name), ("limit", "5")],
    ) else {
        return Vec::new();
    };
    let Ok(v) = get_json(http.get(url)).await else {
        return Vec::new();
    };
    let Some(id) = deezer_artist_id(&v, name) else {
        return Vec::new();
    };
    match get_json(http.get(format!("{}/artist/{id}/related?limit=20", ep.deezer))).await {
        Ok(v) => deezer_related(&v, SIMILAR_PER_SEED * 2),
        Err(_) => Vec::new(),
    }
}

/// Artists like the given ones (Deezer's related artists), leaving out the
/// given ones and anyone in `skip` (artists you already have). Only the
/// artist names are sent.
pub async fn similar(
    http: &reqwest::Client,
    ep: &Endpoints,
    artists: &[String],
    skip: &[String],
) -> Similar {
    let seeds: Vec<String> = artists
        .iter()
        .map(|a| {
            a.chars()
                .filter(|c| !c.is_control())
                .take(80)
                .collect::<String>()
                .trim()
                .to_owned()
        })
        .filter(|a| !a.is_empty())
        .take(MAX_SIMILAR_SEEDS)
        .collect();
    let lookups = seeds
        .iter()
        .map(|a| lookup("api.deezer.com", format!("artists like: {a}")))
        .collect();
    let found = futures_join_all(seeds.iter().map(|a| related(http, ep, a))).await;
    let mut taken: std::collections::HashSet<String> =
        seeds.iter().chain(skip.iter()).map(|a| norm(a)).collect();
    // One from each artist in turn, so every one of yours gets a say.
    let mut out = Vec::new();
    for round in 0..SIMILAR_PER_SEED * 2 {
        for (seed, names) in seeds.iter().zip(&found) {
            let Some(n) = names.get(round) else { continue };
            if out
                .iter()
                .filter(|s: &&SimilarArtist| &s.like == seed)
                .count()
                >= SIMILAR_PER_SEED
            {
                continue;
            }
            if taken.insert(norm(n)) {
                out.push(SimilarArtist {
                    name: n.clone(),
                    like: seed.clone(),
                });
            }
        }
    }
    Similar {
        artists: out,
        lookups,
    }
}

/// One song from a new release.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct NewSong {
    /// The artist asked about, as the app wrote it.
    pub artist: String,
    pub title: String,
    /// The single, EP or album it's on.
    pub release: String,
    /// single, ep or album.
    pub kind: String,
    /// The day it came out, as YYYY-MM-DD.
    pub date: String,
    pub duration_ms: Option<u64>,
    /// Image id for /api/media/image/{id}.
    pub image: String,
    /// The release's page on Deezer.
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Releases {
    pub songs: Vec<NewSong>,
    /// The artists Deezer has no exact match for, so nothing is known about
    /// what they release.
    pub unknown: Vec<String>,
    /// The artists whose lookup failed: ask again later.
    pub failed: Vec<String>,
    /// Image ids of the artists' photos, by the name asked about.
    pub pictures: HashMap<String, String>,
    pub lookups: Vec<Lookup>,
}

/// The most artists asked about at once.
pub const MAX_RELEASE_ARTISTS: usize = 10;
/// The newest releases looked at per artist.
const RELEASES_PER_ARTIST: usize = 3;
/// Songs taken from an EP or album, the most played first (a single gives one).
const SONGS_PER_ALBUM: usize = 3;
/// Deezer answers 50 requests in 5 seconds, so they go out one by one.
const DEEZER_PAUSE: Duration = Duration::from_millis(110);

/// The image id of a release's cover. It names the picture instead of a
/// catalog entry, so the apps can keep it for weeks and across restarts.
/// The picture itself (see `media::PICTURES`) comes straight from Deezer's
/// image host, without asking the API where it is first.
fn deezer_cover(r: &DeezerRelease) -> String {
    match &r.cover {
        Some(md5) => format!("dz-{md5}"),
        None => format!("deezer-{}", r.id),
    }
}

/// The address behind a `deezer-` id from `deezer_cover`; anything else is none.
pub fn deezer_cover_url(image: &str) -> Option<String> {
    let id = image.strip_prefix("deezer-")?;
    (!id.is_empty() && id.len() < 20 && id.bytes().all(|b| b.is_ascii_digit()))
        .then(|| format!("{DEEZER_API}/album/{id}/image?size=big"))
}

/// Waits for a turn to ask Deezer's API for a cover, so a page full of them
/// stays within its limit.
pub async fn deezer_turn() {
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _turn = TURN.lock().await;
    tokio::time::sleep(DEEZER_PAUSE).await;
}

/// One release in Deezer's list of an artist's albums.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeezerRelease {
    pub id: u64,
    pub title: String,
    pub kind: String,
    pub date: String,
    /// The name of its cover on Deezer's image host.
    pub cover: Option<String>,
}

/// The releases that came out from `since` to `until` (YYYY-MM-DD), newest
/// first. Compilations are left out: their songs are rarely new.
pub fn deezer_releases(v: &Value, since: &str, until: &str) -> Vec<DeezerRelease> {
    let mut out: Vec<DeezerRelease> = v
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(deezer_release)
        .filter(|r| {
            r.date.as_str() >= since && r.date.as_str() <= until && !r.kind.starts_with("compil")
        })
        .collect();
    out.sort_by(|a, b| b.date.cmp(&a.date));
    // The clean and explicit versions of one release are listed apart.
    let mut seen = std::collections::HashSet::new();
    out.retain(|r| seen.insert(norm(&r.title)));
    out
}

/// One release as Deezer describes it; none without a date or a title.
fn deezer_release(a: &Value) -> Option<DeezerRelease> {
    let s = |k: &str| a.get(k).and_then(Value::as_str).map(str::to_owned);
    Some(DeezerRelease {
        id: a.get("id")?.as_u64()?,
        title: s("title").filter(|t| !t.trim().is_empty())?,
        kind: s("record_type").unwrap_or_else(|| "album".into()),
        date: s("release_date")?,
        cover: s("md5_image").filter(|m| is_md5(m)),
    })
}

/// A release's songs to show, as (title, length): the most played ones first.
pub fn deezer_songs(v: &Value, limit: usize) -> Vec<(String, Option<u64>)> {
    let mut songs: Vec<&Value> = v
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .collect();
    songs.sort_by_key(|t| std::cmp::Reverse(t.get("rank").and_then(Value::as_u64).unwrap_or(0)));
    songs
        .iter()
        .filter_map(|t| {
            let title = t.get("title")?.as_str()?.trim();
            let secs = t.get("duration").and_then(Value::as_u64);
            (!title.is_empty()).then(|| (title.to_owned(), secs.map(|s| s * 1000)))
        })
        .take(limit)
        .collect()
}

/// A Deezer answer, one request at a time. Deezer reports errors, its rate
/// limit included, as a normal answer with an `error` in it.
async fn deezer(http: &reqwest::Client, url: reqwest::Url) -> Result<Value, String> {
    let v = get_json(http.get(url)).await?;
    tokio::time::sleep(DEEZER_PAUSE).await;
    match v.get("error") {
        Some(_) => Err("couldn't answer".into()),
        None => Ok(v),
    }
}

/// What Deezer knows of one artist: their new songs, and their photo.
struct Found {
    songs: Vec<NewSong>,
    picture: Option<String>,
}

async fn artist_releases(
    http: &reqwest::Client,
    ep: &Endpoints,
    name: &str,
    since: &str,
    until: &str,
) -> Result<Option<Found>, String> {
    let at = |path: String, q: &[(&str, &str)]| {
        reqwest::Url::parse_with_params(&format!("{}{path}", ep.deezer), q)
            .map_err(|_| "isn't a valid address".to_owned())
    };
    let found = deezer(
        http,
        at("/search/artist".into(), &[("q", name), ("limit", "5")])?,
    )
    .await?;
    let Some(id) = deezer_artist_id(&found, name) else {
        return Ok(None);
    };
    let picture = deezer_artist_picture(&found, name);
    let albums = deezer(
        http,
        at(format!("/artist/{id}/albums"), &[("limit", "100")])?,
    )
    .await?;
    let mut out = Vec::new();
    for r in deezer_releases(&albums, since, until)
        .into_iter()
        .take(RELEASES_PER_ARTIST)
    {
        let tracks = deezer(
            http,
            at(format!("/album/{}/tracks", r.id), &[("limit", "50")])?,
        )
        .await?;
        let n = if r.kind == "single" {
            1
        } else {
            SONGS_PER_ALBUM
        };
        for (title, duration_ms) in deezer_songs(&tracks, n) {
            out.push(NewSong {
                artist: name.to_owned(),
                title,
                release: r.title.clone(),
                kind: r.kind.clone(),
                date: r.date.clone(),
                duration_ms,
                image: deezer_cover(&r),
                url: format!("https://www.deezer.com/album/{}", r.id),
            });
        }
    }
    Ok(Some(Found {
        songs: out,
        picture,
    }))
}

/// Songs the given artists released in the last `days` days (from Deezer,
/// which needs no key), newest first. Only the artist names are sent.
pub async fn releases(
    http: &reqwest::Client,
    ep: &Endpoints,
    artists: &[String],
    days: i64,
) -> Releases {
    let now = chrono::Utc::now().date_naive();
    // A day ahead: it's already tomorrow somewhere.
    let until = (now + chrono::Duration::days(1)).to_string();
    let since = (now - chrono::Duration::days(days.clamp(1, 365))).to_string();
    let mut r = Releases {
        songs: Vec::new(),
        unknown: Vec::new(),
        failed: Vec::new(),
        pictures: HashMap::new(),
        lookups: Vec::new(),
    };
    for name in artists.iter().take(MAX_RELEASE_ARTISTS) {
        let q: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
        if q.trim().is_empty() {
            continue;
        }
        r.lookups
            .push(lookup("api.deezer.com", format!("new releases by: {q}")));
        // One artist failing doesn't stop the rest.
        match artist_releases(http, ep, &q, &since, &until).await {
            Ok(Some(found)) => {
                r.songs.extend(found.songs);
                if let Some(p) = found.picture {
                    r.pictures.insert(name.clone(), p);
                }
            }
            Ok(None) => r.unknown.push(name.clone()),
            Err(_) => r.failed.push(name.clone()),
        }
    }
    r.songs.sort_by(|a, b| b.date.cmp(&a.date));
    r
}

/// One album, EP or single by an artist.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ArtistAlbum {
    pub title: String,
    /// single, ep or album.
    pub kind: String,
    /// The day it came out, as YYYY-MM-DD.
    pub date: String,
    /// Image id for /api/media/image/{id}.
    pub image: String,
    /// Its page on Deezer.
    pub url: String,
}

/// An artist's page for someone who may not be in your library.
#[derive(Debug, Clone, Serialize)]
pub struct ArtistProfile {
    /// Image id of their photo.
    pub picture: Option<String>,
    /// What they released, newest first.
    pub albums: Vec<ArtistAlbum>,
    pub lookups: Vec<Lookup>,
}

/// The most releases listed on an artist's page.
const PROFILE_ALBUMS: usize = 60;

/// An artist's photo and releases, by exact name (from Deezer, which needs no
/// key). Both are empty when Deezer doesn't know them. Only the name is sent.
pub async fn artist_profile(
    http: &reqwest::Client,
    ep: &Endpoints,
    name: &str,
) -> Result<ArtistProfile, String> {
    let q: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    let q = q.trim();
    let mut out = ArtistProfile {
        picture: None,
        albums: Vec::new(),
        lookups: Vec::new(),
    };
    // "!!!" has nothing to compare names by, so any other such name would match.
    if norm(q).is_empty() {
        return Ok(out);
    }
    let at = |path: String, q: &[(&str, &str)]| {
        reqwest::Url::parse_with_params(&format!("{}{path}", ep.deezer), q)
            .map_err(|_| "isn't a valid address".to_owned())
    };
    out.lookups
        .push(lookup("api.deezer.com", format!("artist: {q}")));
    let found = deezer(
        http,
        at("/search/artist".into(), &[("q", q), ("limit", "5")])?,
    )
    .await?;
    let Some(id) = deezer_artist_id(&found, q) else {
        return Ok(out);
    };
    out.picture = deezer_artist_picture(&found, q);
    // The photo is still worth showing when the releases can't be read.
    if let Ok(v) = deezer(
        http,
        at(format!("/artist/{id}/albums"), &[("limit", "100")])?,
    )
    .await
    {
        out.albums = deezer_releases(&v, "", "9999")
            .into_iter()
            .take(PROFILE_ALBUMS)
            .map(|r| ArtistAlbum {
                image: deezer_cover(&r),
                url: format!("https://www.deezer.com/album/{}", r.id),
                title: r.title,
                kind: r.kind,
                date: r.date,
            })
            .collect();
    }
    Ok(out)
}

/// One song in an artist's catalogue.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CatalogueSong {
    pub title: String,
    /// Who it's by: someone else when the artist is a guest on it.
    pub artist: String,
    /// The single, EP or album it's on.
    pub release: String,
    /// single, ep, album or compile.
    pub kind: String,
    /// The day that release came out, as YYYY-MM-DD.
    pub date: String,
    pub duration_ms: Option<u64>,
    /// How much it's played on Deezer: higher is more.
    pub rank: u64,
    /// Image id for /api/media/image/{id}.
    pub image: String,
    /// Its page on Deezer.
    pub url: String,
}

/// A part of everything an artist released, newest releases first.
#[derive(Debug, Clone, Serialize)]
pub struct ArtistSongs {
    /// A song on several releases is here once for each.
    pub songs: Vec<CatalogueSong>,
    /// Where the next part starts, until there's none left.
    pub next: Option<usize>,
    pub lookups: Vec<Lookup>,
}

/// Releases read for one part of the list: a few seconds' worth.
const SONGS_PAGE: usize = 20;
/// The most releases read of one artist, in pages of 100.
const MAX_RELEASES: usize = 1000;
/// The most songs looked up where the artist is a guest.
const MAX_GUEST: usize = 40;
/// How long an artist's list of releases is kept, so each part doesn't ask again.
const KEEP_RELEASES: Duration = Duration::from_secs(1800);

type ReleaseList = std::sync::Arc<(u64, Vec<DeezerRelease>)>;

/// The releases of artists asked about lately, by address and name.
static RELEASE_LISTS: std::sync::Mutex<
    std::collections::BTreeMap<String, (std::time::Instant, ReleaseList)>,
> = std::sync::Mutex::new(std::collections::BTreeMap::new());

/// Like `deezer`, but several can wait for their answers at once: only the
/// asking takes turns.
async fn deezer_get(
    http: &reqwest::Client,
    ep: &Endpoints,
    path: &str,
    q: &[(&str, &str)],
) -> Result<Value, String> {
    let url = reqwest::Url::parse_with_params(&format!("{}{path}", ep.deezer), q)
        .map_err(|_| "isn't a valid address".to_owned())?;
    deezer_turn().await;
    let mut v = get_json(http.get(url.clone())).await?;
    // Too many questions at once (code 4): wait for its 5 seconds to pass.
    if v["error"]["code"].as_u64() == Some(4) {
        tokio::time::sleep(Duration::from_secs(5)).await;
        deezer_turn().await;
        v = get_json(http.get(url)).await?;
    }
    match v.get("error") {
        Some(_) => Err("couldn't answer".into()),
        None => Ok(v),
    }
}

/// Every release of the artist with exactly this name, newest first, or none
/// when Deezer doesn't know them.
async fn release_list(
    http: &reqwest::Client,
    ep: &Endpoints,
    name: &str,
) -> Result<Option<ReleaseList>, String> {
    let key = format!("{} {}", ep.deezer, norm(name));
    {
        let mut m = RELEASE_LISTS.lock().unwrap_or_else(|p| p.into_inner());
        m.retain(|_, (at, _)| at.elapsed() < KEEP_RELEASES);
        if let Some((_, l)) = m.get(&key) {
            return Ok(Some(l.clone()));
        }
    }
    let found = deezer_get(http, ep, "/search/artist", &[("q", name), ("limit", "5")]).await?;
    let Some(id) = deezer_artist_id(&found, name) else {
        return Ok(None);
    };
    let mut all = Vec::new();
    for from in (0..MAX_RELEASES).step_by(100) {
        let v = deezer_get(
            http,
            ep,
            &format!("/artist/{id}/albums"),
            &[("limit", "100"), ("index", &from.to_string())],
        )
        .await?;
        all.extend(
            v.get("data")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(deezer_release),
        );
        if v.get("next").and_then(Value::as_str).is_none() {
            break;
        }
    }
    all.sort_by(|a, b| b.date.cmp(&a.date).then(b.id.cmp(&a.id)));
    // The clean and explicit versions of one release come out together.
    // Another day's release by the same name can have other songs.
    let mut seen = std::collections::HashSet::new();
    all.retain(|r| seen.insert((norm(&r.title), r.date.clone())));
    let list = std::sync::Arc::new((id, all));
    RELEASE_LISTS
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(key, (std::time::Instant::now(), list.clone()));
    Ok(Some(list))
}

/// One song as Deezer lists it, on release `r`.
fn catalogue_song(t: &Value, r: &DeezerRelease) -> Option<CatalogueSong> {
    let title = t.get("title")?.as_str()?.trim();
    if title.is_empty() {
        return None;
    }
    Some(CatalogueSong {
        title: title.to_owned(),
        artist: t.get("artist")?.get("name")?.as_str()?.to_owned(),
        release: r.title.clone(),
        kind: r.kind.clone(),
        date: r.date.clone(),
        duration_ms: t.get("duration").and_then(Value::as_u64).map(|s| s * 1000),
        rank: t.get("rank").and_then(Value::as_u64).unwrap_or(0),
        image: deezer_cover(r),
        url: format!("https://www.deezer.com/track/{}", t.get("id")?.as_u64()?),
    })
}

/// The artist's songs on one of their releases. Others' songs on it, such as
/// on a soundtrack, are left out.
async fn release_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    artist: u64,
    r: &DeezerRelease,
) -> Result<Vec<CatalogueSong>, String> {
    let path = format!("/album/{}/tracks", r.id);
    let v = deezer_get(http, ep, &path, &[("limit", "200")]).await?;
    Ok(v.get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|t| t["artist"]["id"].as_u64() == Some(artist))
        .filter_map(|t| catalogue_song(t, r))
        .collect())
}

/// Well-known songs of theirs on other artists' releases, as a guest.
async fn guest_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    list: &(u64, Vec<DeezerRelease>),
) -> Result<Vec<CatalogueSong>, String> {
    let (id, releases) = list;
    let path = format!("/artist/{id}/top");
    let top = deezer_get(http, ep, &path, &[("limit", "100")]).await?;
    let guest: Vec<(&Value, u64)> = top
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|t| t["artist"]["id"].as_u64() != Some(*id))
        .filter_map(|t| Some((t, t["album"]["id"].as_u64()?)))
        .filter(|(_, album)| !releases.iter().any(|r| r.id == *album))
        .take(MAX_GUEST)
        .collect();
    let found = futures_join_all(guest.iter().map(|(t, album)| async move {
        // The list doesn't say when it came out; its release does.
        let v = deezer_get(http, ep, &format!("/album/{album}"), &[])
            .await
            .ok()?;
        catalogue_song(t, &deezer_release(&v)?)
    }))
    .await;
    Ok(found.into_iter().flatten().collect())
}

/// Every song by an artist, by exact name, a part at a time from `from` (from
/// Deezer, which needs no key). Empty when Deezer doesn't know them. Only the
/// name is sent.
pub async fn artist_songs(
    http: &reqwest::Client,
    ep: &Endpoints,
    name: &str,
    from: usize,
) -> Result<ArtistSongs, String> {
    let q: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    let q = q.trim();
    let mut out = ArtistSongs {
        songs: Vec::new(),
        next: None,
        lookups: Vec::new(),
    };
    // "!!!" has nothing to compare names by, so any other such name would match.
    if norm(q).is_empty() {
        return Ok(out);
    }
    out.lookups
        .push(lookup("api.deezer.com", format!("songs by: {q}")));
    let Some(list) = release_list(http, ep, q).await? else {
        return Ok(out);
    };
    let (id, releases) = &*list;
    if from >= releases.len() {
        // Their own songs are all there, so the page does without these.
        out.songs = guest_songs(http, ep, &list).await.unwrap_or_default();
        return Ok(out);
    }
    let part = &releases[from..releases.len().min(from + SONGS_PAGE)];
    let found = futures_join_all(part.iter().map(|r| release_songs(http, ep, *id, r))).await;
    // One release failing doesn't stop the rest, but no answer at all does.
    if found.iter().all(Result::is_err) {
        return Err("couldn't answer".into());
    }
    out.songs = found.into_iter().flatten().flatten().collect();
    out.next = Some(from + part.len());
    Ok(out)
}

async fn futures_join_all<F: std::future::Future>(fs: impl Iterator<Item = F>) -> Vec<F::Output> {
    let mut set = Vec::new();
    for f in fs {
        set.push(f);
    }
    let mut out = Vec::with_capacity(set.len());
    // A few at a time is plenty for a handful of artists.
    let mut it = set.into_iter();
    loop {
        let (a, b, c) = (it.next(), it.next(), it.next());
        if a.is_none() {
            break;
        }
        let (ra, rb, rc) = tokio::join!(
            async {
                match a {
                    Some(f) => Some(f.await),
                    None => None,
                }
            },
            async {
                match b {
                    Some(f) => Some(f.await),
                    None => None,
                }
            },
            async {
                match c {
                    Some(f) => Some(f.await),
                    None => None,
                }
            },
        );
        out.extend([ra, rb, rc].into_iter().flatten());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(data: &Value) -> String {
        format!("<html><script>var ytInitialData = {data};</script><script>other()</script></html>")
    }

    fn yt_data() -> Value {
        json!({"contents": {"twoColumnSearchResultsRenderer": {"primaryContents": {"sectionListRenderer": {"contents": [
            {"itemSectionRenderer": {"contents": [
                {"channelRenderer": {"channelId": "UC1"}},
                {"videoRenderer": {
                    "videoId": "abc_DEF-123",
                    "title": {"runs": [{"text": "Low Tide (Live)"}]},
                    "ownerText": {"runs": [{"text": "Harbor Lights"}]},
                    "lengthText": {"simpleText": "5:59"}
                }},
                {"videoRenderer": {"videoId": "live1", "title": {"runs": [{"text": "Harbor radio 24/7"}]}, "ownerText": {"runs": [{"text": "Night Drive"}]}}},
                {"videoRenderer": {"videoId": "bad id!", "title": {"runs": [{"text": "x"}]}}}
            ]}},
            {"continuationItemRenderer": {}}
        ]}}}}})
    }

    #[test]
    fn a_song_from_another_app_is_found_only_when_it_fits() {
        let hit = |id: &str, title: &str, artist: &str, secs: u64| Hit {
            service: "youtube",
            id: id.into(),
            title: title.into(),
            artist: Some(artist.into()),
            duration_ms: Some(secs * 1000),
            image: None,
            url: String::new(),
            embed: None,
            song: true,
            plays: None,
            score: 0,
        };
        let hits = vec![
            hit("live", "Low Tide (Live)", "Harbor Lights", 200),
            hit("cover", "Low Tide", "Someone Else", 200),
            hit("long", "Low Tide", "Harbor Lights", 600),
            hit("right", "Low Tide (2011 Remaster)", "Harbor Lights", 204),
        ];
        let want = |title: &str, ms: Option<u64>| Wanted {
            title: title.into(),
            artist: Some("Harbor Lights".into()),
            ms,
            url: None,
        };
        let found = |w: Wanted| best_match(hits.clone(), &w).map(|h| h.id);
        assert_eq!(
            found(want("Low Tide", Some(200_000))).as_deref(),
            Some("right")
        );
        assert_eq!(found(want("Low Tide", None)).as_deref(), Some("long"));
        assert_eq!(found(want("High Tide", None)), None);
        assert_eq!(
            found(want("Low Tide (feat. Okon)", Some(200_000))).as_deref(),
            Some("right")
        );
        // Several artists, and guests in the name.
        let many = |title: &str, artist: &str| {
            found(Wanted {
                artist: Some(artist.into()),
                ..want(title, Some(200_000))
            })
        };
        assert_eq!(
            many("Low Tide (feat. Okon)", "Harbor Lights, Okon").as_deref(),
            Some("right")
        );
        assert_eq!(many("Low Tide", "Mira Vale; Okon"), None);
    }

    #[test]
    fn reads_youtube_results() {
        let c = Catalog::default();
        let h = youtube_hits(&page(&yt_data()), &c, 10);
        assert_eq!(h.len(), 2);
        assert_eq!(h[0].id, "abc_DEF-123");
        assert_eq!(h[0].title, "Low Tide (Live)");
        assert_eq!(h[0].artist.as_deref(), Some("Harbor Lights"));
        assert_eq!(h[0].duration_ms, Some(359_000));
        assert_eq!(h[0].url, "https://www.youtube.com/watch?v=abc_DEF-123");
        assert!(
            h[0].embed
                .as_deref()
                .unwrap()
                .starts_with("https://www.youtube-nocookie.com/embed/abc_DEF-123")
        );
        assert_eq!(
            c.url(h[0].image.as_deref().unwrap()).as_deref(),
            Some("https://i.ytimg.com/vi/abc_DEF-123/hqdefault.jpg")
        );
        // A live stream has no length.
        assert_eq!(h[1].duration_ms, None);
        assert_eq!(youtube_hits(&page(&yt_data()), &c, 1).len(), 1);
        assert!(youtube_hits("<html>changed</html>", &c, 10).is_empty());
    }

    /// Checks a real results page saved with curl:
    /// `FM_YT_HTML=page.html cargo test -p fluidmusic-server external -- --ignored`.
    #[test]
    #[ignore]
    fn reads_a_saved_youtube_page() {
        let path = std::env::var("FM_YT_HTML").expect("FM_YT_HTML");
        let html = std::fs::read_to_string(path).unwrap();
        let h = youtube_hits(&html, &Catalog::default(), 50);
        for x in &h {
            println!(
                "{} | {:?} | {:?} | {}",
                x.title, x.artist, x.duration_ms, x.id
            );
        }
        assert!(h.len() >= 5, "found {}", h.len());
        assert!(h.iter().all(|x| x.artist.is_some()));
    }

    /// `FM_YT_PLAYLIST=<id> cargo test -p fluidmusic-server external -- --ignored --nocapture`
    /// reads a real playlist from YouTube.
    #[tokio::test]
    #[ignore]
    async fn lists_a_real_playlist() {
        let id = std::env::var("FM_YT_PLAYLIST").expect("FM_YT_PLAYLIST");
        let p = playlist(
            &reqwest::Client::new(),
            &Endpoints::default(),
            &Catalog::default(),
            &PlaylistRequest {
                service: "youtube".into(),
                id,
                key: None,
            },
        )
        .await
        .unwrap();
        println!(
            "{:?} by {:?}: says {:?}, read {}, more {}",
            p.title,
            p.owner,
            p.count,
            p.songs.len(),
            p.more
        );
        for h in p.songs.iter().take(5) {
            println!("{} | {:?} | {:?}", h.title, h.artist, h.duration_ms);
        }
        assert!(!p.songs.is_empty());
        assert!(
            p.songs
                .iter()
                .all(|h| h.artist.is_some() && h.duration_ms.is_some())
        );
    }

    fn ytm_item(id: &str, title: &str, info: Value) -> Value {
        json!({"musicResponsiveListItemRenderer": {
            "playlistItemData": {"videoId": id},
            "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
                {"url": "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj"},
                {"url": "https://lh3.googleusercontent.com/abc=w120-h120-l90-rj"}
            ]}}},
            "flexColumns": [
                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [
                    {"text": title, "navigationEndpoint": {"watchEndpoint": {"videoId": id}}}
                ]}}},
                {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": info}}}
            ]
        }})
    }

    fn artist_run(name: &str) -> Value {
        json!({"text": name, "navigationEndpoint": {"browseEndpoint": {"browseId": "UC1",
            "browseEndpointContextSupportedConfigs": {"browseEndpointContextMusicConfig": {"pageType": "MUSIC_PAGE_TYPE_ARTIST"}}}}})
    }

    fn ytm_data() -> Value {
        json!({"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content": {"sectionListRenderer": {"contents": [
            {"musicShelfRenderer": {"contents": [
                ytm_item("ytmSong001", "Neon Static", json!([
                    artist_run("Velvet Comet"), {"text": " • "}, {"text": "Night Arcade"}, {"text": " • "}, {"text": "3:45"}
                ])),
                ytm_item("ytmSong002", "Paper Moons", json!([
                    artist_run("Velvet Comet"), {"text": " & "}, artist_run("Mira Okafor"),
                    {"text": " • "}, {"text": "Glass Weather"}, {"text": " • "}, {"text": "6:09"}
                ])),
                // No artist link: the first part that isn't the kind or the length.
                ytm_item("ytmSong003", "Second Sunrise", json!([
                    {"text": "Song"}, {"text": " • "}, {"text": "Velvet Comet"}, {"text": " • "}, {"text": "5:20"}
                ])),
                ytm_item("bad id!", "x", json!([])),
                ytm_item("ytmSong001", "Duplicate", json!([]))
            ]}}
        ]}}}}]}}})
    }

    #[test]
    fn reads_youtube_music_songs() {
        let c = Catalog::default();
        let h = youtube_music_songs(&ytm_data(), &c, 10);
        assert_eq!(h.len(), 3);
        assert_eq!(h[0].id, "ytmSong001");
        assert_eq!(h[0].service, "youtube");
        assert_eq!(h[0].artist.as_deref(), Some("Velvet Comet"));
        assert_eq!(h[0].duration_ms, Some(225_000));
        assert_eq!(h[0].url, "https://www.youtube.com/watch?v=ytmSong001");
        assert_eq!(
            c.url(h[0].image.as_deref().unwrap()).as_deref(),
            Some("https://lh3.googleusercontent.com/abc=w544-h544-l90-rj")
        );
        assert_eq!(h[1].artist.as_deref(), Some("Velvet Comet & Mira Okafor"));
        assert_eq!(h[1].duration_ms, Some(369_000));
        assert_eq!(h[2].artist.as_deref(), Some("Velvet Comet"));
        assert_eq!(youtube_music_songs(&ytm_data(), &c, 1).len(), 1);
        assert!(youtube_music_songs(&json!({}), &c, 10).is_empty());
    }

    fn hit(id: &str) -> Hit {
        Hit {
            service: "youtube",
            id: id.into(),
            title: id.into(),
            artist: None,
            duration_ms: None,
            image: None,
            url: String::new(),
            embed: None,
            song: id.starts_with('m'),
            plays: None,
            score: 0,
        }
    }

    fn song(title: &str, artist: &str, plays: u64) -> Hit {
        Hit {
            title: title.into(),
            artist: Some(artist.into()),
            plays: Some(plays),
            ..hit(&format!("m-{title}-{artist}"))
        }
    }

    fn video(title: &str, artist: &str, plays: u64) -> Hit {
        Hit {
            song: false,
            ..song(title, artist, plays)
        }
    }

    fn ranked(mut hits: Vec<Hit>, q: &str, taste: &[&str], alike: &[&str]) -> Vec<Hit> {
        let names = |v: &[&str]| v.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        rank(&mut hits, q, None, &names(taste), &names(alike));
        hits
    }

    #[test]
    fn songs_and_popular_ones_rank_higher() {
        let r = ranked(
            vec![
                video("Harbor Lights", "Boat Channel", 5_000_000),
                song("Harbor Lights", "Tiny Band", 900),
                song("Harbor Lights", "Mira Vale", 80_000_000),
                video("My trip past the harbor", "Boat Channel", 900_000_000),
            ],
            "harbr lights",
            &[],
            &[],
        );
        let by: Vec<_> = r.iter().map(|h| h.artist.as_deref().unwrap()).collect();
        assert_eq!(
            by,
            ["Mira Vale", "Tiny Band", "Boat Channel", "Boat Channel"]
        );
        // Plays don't turn a loose match into a close one.
        assert!(r[2].score >= 60 && r[3].score < 60, "{r:?}");
    }

    #[test]
    fn an_artists_own_songs_come_first_when_you_type_their_name() {
        let r = ranked(
            vec![
                video("Mira Vale type beat", "Beats Daily", 40_000_000),
                song("Quiet Water", "Mira Vale", 2_000),
                song("Harbor Lights", "Mira Vale", 80_000_000),
            ],
            "mira vael",
            &[],
            &[],
        );
        let titles: Vec<_> = r.iter().map(|h| h.title.as_str()).collect();
        assert_eq!(
            titles,
            ["Harbor Lights", "Quiet Water", "Mira Vale type beat"]
        );
    }

    #[test]
    fn artists_you_like_and_ones_like_them_rank_higher() {
        let hits = || {
            vec![
                song("Low Tide", "Nobody", 1_000_000),
                song("Low Tide", "Kite, Someone", 1_000_000),
                song("Low Tide", "OkonVEVO", 1_000_000),
            ]
        };
        let by = |r: Vec<Hit>| r.into_iter().filter_map(|h| h.artist).collect::<Vec<_>>();
        assert_eq!(
            by(ranked(hits(), "low tide", &["Okon"], &["Kite"])),
            ["OkonVEVO", "Kite, Someone", "Nobody"]
        );
        assert_eq!(by(ranked(hits(), "low tide", &[], &[]))[0], "Nobody");
        // Not enough to beat the song that was typed.
        let mut other = hits();
        other.push(song("Low Tide Letters", "Okon", 1_000_000));
        assert_eq!(
            by(ranked(other, "low tide nobody", &["Okon"], &[]))[0],
            "Nobody"
        );
    }

    #[test]
    fn reads_what_youtube_thinks_was_meant() {
        let v = json!({"contents": [{"x": 1}, {"showingResultsForRenderer": {
            "correctedQuery": {"runs": [{"text": "harbor"}, {"text": " lights"}]}}}]});
        assert_eq!(corrected_query(&v).as_deref(), Some("harbor lights"));
        assert_eq!(corrected_query(&json!({"a": []})), None);
        let mut hits = vec![song("Harbor Lights", "Mira Vale", 0)];
        rank(&mut hits, "habourlytes", Some("harbor lights"), &[], &[]);
        assert!(hits[0].score > 90);
        // A line from the lyrics matches no title: YouTube Music's first songs still show.
        let hits = ranked(
            (0..5)
                .map(|i| song(&format!("Song {i}"), "Okon", 0))
                .collect(),
            "under a paper moon",
            &[],
            &[],
        );
        assert_eq!(hits.iter().filter(|h| h.score >= 60).count(), 3);
    }

    #[test]
    fn reads_play_counts() {
        assert_eq!(plays_in("1,234,567 views"), Some(1_234_567));
        assert_eq!(plays_in("1.2M views"), Some(1_200_000));
        assert_eq!(plays_in("2.5B plays"), Some(2_500_000_000));
        assert_eq!(plays_in("No views"), None);
        assert_eq!(plays_in(""), None);
        let mut item = ytm_item("s1", "Low Tide", json!([artist_run("Okon")]));
        item["musicResponsiveListItemRenderer"]["flexColumns"]
            .as_array_mut()
            .unwrap()
            .push(json!({"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "14M plays"}]}}}));
        let v = json!({"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content":
            {"sectionListRenderer": {"contents": [{"musicShelfRenderer": {"contents": [item]}}]}}}}]}}});
        let h = youtube_music_songs(&v, &Catalog::default(), 5);
        assert_eq!((h[0].song, h[0].plays), (true, Some(14_000_000)));
    }

    #[test]
    fn youtube_music_songs_come_first() {
        let ids = |v: Vec<Hit>| v.into_iter().map(|h| h.id).collect::<Vec<_>>();
        let m = |n: usize| (0..n).map(|i| hit(&format!("m{i}"))).collect::<Vec<_>>();
        let w = |n: usize| (0..n).map(|i| hit(&format!("w{i}"))).collect::<Vec<_>>();
        // Room for everything.
        assert_eq!(ids(merge_youtube(m(2), w(2), 10)), ["m0", "m1", "w0", "w1"]);
        // Too many: two thirds songs, the rest videos.
        let r = ids(merge_youtube(m(20), w(20), 9));
        assert_eq!(r.len(), 9);
        assert_eq!(r.iter().filter(|x| x.starts_with('w')).count(), 3);
        // Few videos: songs fill the room.
        assert_eq!(merge_youtube(m(20), w(1), 9).len(), 9);
        // A video that is also a song shows once.
        assert_eq!(
            ids(merge_youtube(vec![hit("a")], vec![hit("a"), hit("b")], 10)),
            ["a", "b"]
        );
        // Only videos.
        assert_eq!(merge_youtube(Vec::new(), w(5), 3).len(), 3);
    }

    #[test]
    fn topic_channels_are_the_artist() {
        assert_eq!(yt_artist("Velvet Comet - Topic".into()), "Velvet Comet");
        assert_eq!(yt_artist("VelvetCometVEVO".into()), "VelvetCometVEVO");
        assert_eq!(yt_artist(" - Topic".into()), " - Topic");
    }

    fn yt_playlist_data() -> Value {
        json!({"contents": {"twoColumnSearchResultsRenderer": {"primaryContents": {"sectionListRenderer": {"contents": [
            {"itemSectionRenderer": {"contents": [
                {"lockupViewModel": {
                    "contentId": "PLnewShape01",
                    "contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST",
                    "contentImage": {"collectionThumbnailViewModel": {"primaryThumbnail": {"thumbnailViewModel": {
                        "image": {"sources": [{"url": "https://i.ytimg.com/vi/x1/hqdefault.jpg?sqp=abc"}]},
                        "overlays": [{"thumbnailOverlayBadgeViewModel": {"thumbnailBadges": [
                            {"thumbnailBadgeViewModel": {"text": "1,204 videos"}}
                        ]}}]
                    }}}},
                    "metadata": {"lockupMetadataViewModel": {
                        "title": {"content": "Velvet Comet Essentials"},
                        "metadata": {"contentMetadataViewModel": {"metadataRows": [
                            {"metadataParts": [{"text": {"content": "Velvet Comet - Topic"}}]},
                            {"metadataParts": [{"text": {"content": "View full playlist"}}]}
                        ]}}
                    }}
                }},
                {"lockupViewModel": {"contentId": "vid1", "contentType": "LOCKUP_CONTENT_TYPE_VIDEO"}},
                {"lockupViewModel": {"contentId": "RDmix", "contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST",
                    "metadata": {"lockupMetadataViewModel": {"title": {"content": "Mix - Velvet Comet"}}}}},
                {"lockupViewModel": {"contentId": "RDCLAK5uy_shape03", "contentType": "LOCKUP_CONTENT_TYPE_PLAYLIST",
                    "metadata": {"lockupMetadataViewModel": {"title": {"content": "Velvet Loft"}}}}},
                {"playlistRenderer": {
                    "playlistId": "PLoldShape02",
                    "title": {"simpleText": "Best of Velvet Comet"},
                    "videoCount": "25",
                    "shortBylineText": {"runs": [{"text": "Robot Fan"}]},
                    "thumbnails": [{"thumbnails": [{"url": "https://i.ytimg.com/vi/x2/hqdefault.jpg"}]}]
                }},
                {"playlistRenderer": {"playlistId": "bad id!", "title": {"simpleText": "x"}}}
            ]}}
        ]}}}}})
    }

    #[test]
    fn reads_youtube_playlists() {
        let c = Catalog::default();
        let p = youtube_playlists(&page(&yt_playlist_data()), &c, 10);
        assert_eq!(p.len(), 3, "a mix made for you is left out");
        assert_eq!(p[0].id, "PLnewShape01");
        assert_eq!(p[0].title, "Velvet Comet Essentials");
        assert_eq!(p[0].owner.as_deref(), Some("Velvet Comet"));
        assert_eq!(p[0].count, Some(1204));
        assert_eq!(
            p[0].url,
            "https://www.youtube.com/playlist?list=PLnewShape01"
        );
        assert_eq!(
            p[0].embed.as_deref(),
            Some("https://www.youtube-nocookie.com/embed/videoseries?list=PLnewShape01&autoplay=1")
        );
        assert_eq!(
            c.url(p[0].image.as_deref().unwrap()).as_deref(),
            Some("https://i.ytimg.com/vi/x1/hqdefault.jpg")
        );
        // One of YouTube Music's own.
        assert_eq!(p[1].id, "RDCLAK5uy_shape03");
        assert_eq!(p[2].id, "PLoldShape02");
        assert_eq!(p[2].owner.as_deref(), Some("Robot Fan"));
        assert_eq!(p[2].count, Some(25));
        assert_eq!(
            youtube_playlists(&page(&yt_playlist_data()), &c, 1).len(),
            1
        );
    }

    #[test]
    fn reads_spotify_and_soundcloud_playlists() {
        let c = Catalog::default();
        let v = json!({"playlists": {"items": [
            null,
            {"id": "37i9dQZF1DZ06evO1IPOOk", "name": "This Is Velvet Comet", "owner": {"display_name": "Spotify"},
             "tracks": {"total": 50}, "images": [{"url": "https://i.scdn.co/image/x"}]},
            {"id": "../evil", "name": "x"}
        ]}});
        let p = spotify_playlists(&v, &c, 10);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].owner.as_deref(), Some("Spotify"));
        assert_eq!(p[0].count, Some(50));
        assert_eq!(
            p[0].embed.as_deref(),
            Some("https://open.spotify.com/embed/playlist/37i9dQZF1DZ06evO1IPOOk")
        );
        let v = json!({"collection": [
            {"id": 9, "title": "night drives", "permalink_url": "https://soundcloud.com/okon/sets/night-drives",
             "track_count": 12, "user": {"username": "Okon"}},
            {"id": 10, "title": "elsewhere", "permalink_url": "https://evil.example/sets/x"}
        ]});
        let p = soundcloud_playlists(&v, &c, 10);
        assert_eq!(p.len(), 1);
        assert_eq!(p[0].count, Some(12));
        assert_eq!(p[0].url, "https://soundcloud.com/okon/sets/night-drives");
    }

    #[test]
    fn lengths() {
        assert_eq!(parse_length("5:59"), Some(359_000));
        assert_eq!(parse_length("1:02:03"), Some(3_723_000));
        assert_eq!(parse_length("LIVE"), None);
        assert_eq!(parse_length("1:2:3:4"), None);
    }

    #[test]
    fn reads_spotify_results() {
        let c = Catalog::default();
        let v = json!({"tracks": {"items": [
            {"id": "4uLU6hMCjMI75M1A2tKUQC", "name": "Low Tide", "duration_ms": 215000,
             "artists": [{"name": "Harbor Lights"}, {"name": "Mira Okafor"}],
             "album": {"images": [{"url": "https://i.scdn.co/image/ab67"}]}},
            {"id": "../evil", "name": "x", "artists": []}
        ]}});
        let h = spotify_hits(&v, &c, 10);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].artist.as_deref(), Some("Harbor Lights, Mira Okafor"));
        assert_eq!(h[0].duration_ms, Some(215_000));
        assert_eq!(
            h[0].url,
            "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC"
        );
        assert_eq!(
            h[0].embed.as_deref(),
            Some("https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC")
        );
        assert!(h[0].image.is_some());
    }

    #[test]
    fn reads_soundcloud_results() {
        let c = Catalog::default();
        let v = json!({"collection": [
            {"id": 123, "title": "harbor demo 3", "duration": 176000, "permalink_url": "https://soundcloud.com/okon/harbor-demo-3",
             "artwork_url": "https://i1.sndcdn.com/artworks-x-large.jpg", "user": {"username": "Okon & Vale"}, "access": "playable"},
            {"id": 124, "title": "blocked", "permalink_url": "https://soundcloud.com/a/b", "access": "blocked"},
            {"id": 125, "title": "elsewhere", "permalink_url": "https://evil.example/a"}
        ]});
        let h = soundcloud_hits(&v, &c, 10);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].id, "123");
        assert_eq!(h[0].artist.as_deref(), Some("Okon & Vale"));
        assert_eq!(
            c.url(h[0].image.as_deref().unwrap()).as_deref(),
            Some("https://i1.sndcdn.com/artworks-x-t500x500.jpg")
        );
        assert!(h[0].embed.as_deref().unwrap().starts_with(
            "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fokon"
        ));
        // A plain list works too.
        assert_eq!(
            soundcloud_hits(&json!([v["collection"][0]]), &c, 10).len(),
            1
        );
    }

    #[tokio::test]
    async fn searches_every_service_through_their_apis() {
        use axum::routing::{get, post};
        let data = yt_data();
        let app = axum::Router::new()
            .route("/results", get(move |q: axum::extract::Query<HashMap<String, String>>| {
                let lists = q.contains_key("sp");
                let d = if lists { yt_playlist_data() } else { data.clone() };
                // Playlists fail for this one search.
                let ok = !(lists && q["search_query"] == "Harbor Lights");
                let status = if ok { axum::http::StatusCode::OK } else { axum::http::StatusCode::BAD_GATEWAY };
                async move { (status, axum::response::Html(page(&d))) }
            }))
            .route("/youtubei/v1/search", post(|b: axum::Json<Value>| async move {
                assert!(b["query"].as_str().unwrap().eq_ignore_ascii_case("harbor lights"));
                assert_eq!(b["context"]["client"]["clientName"], "WEB_REMIX");
                axum::Json(ytm_data())
            }))
            .route("/api/token", post(|h: axum::http::HeaderMap| async move {
                // Basic "id:secret".
                let ok = h.get("authorization").and_then(|v| v.to_str().ok()) == Some("Basic aWQ6c2VjcmV0");
                if ok {
                    (axum::http::StatusCode::OK, axum::Json(json!({"access_token": "tok", "expires_in": 3600})))
                } else {
                    (axum::http::StatusCode::BAD_REQUEST, axum::Json(json!({"error": "invalid_client"})))
                }
            }))
            .route("/v1/search", get(|h: axum::http::HeaderMap, q: axum::extract::Query<HashMap<String, String>>| async move {
                assert_eq!(h.get("authorization").unwrap(), "Bearer tok");
                let mut v = json!({"tracks": {"items": [{"id": "abc", "name": "Low Tide", "artists": [{"name": "Harbor Lights"}], "duration_ms": 1000}]}});
                if q["type"].contains("playlist") {
                    v["playlists"] = json!({"items": [{"id": "pl1", "name": "Harbor mix"}]});
                }
                axum::Json(v)
            }))
            .route("/oauth/token", post(|| async { axum::Json(json!({"access_token": "sc", "expires_in": 3600})) }))
            .route("/tracks", get(|h: axum::http::HeaderMap| async move {
                assert_eq!(h.get("authorization").unwrap(), "OAuth sc");
                axum::Json(json!({"collection": [{"id": 1, "title": "harbor demo", "permalink_url": "https://soundcloud.com/a/b", "user": {"username": "Okon"}}]}))
            }))
            .route("/playlists", get(|| async {
                axum::Json(json!({"collection": [{"id": 7, "title": "harbor set", "permalink_url": "https://soundcloud.com/a/sets/b"}]}))
            }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ep = Endpoints {
            youtube: base.clone(),
            youtube_music: base.clone(),
            spotify_api: base.clone(),
            spotify_accounts: base.clone(),
            soundcloud_api: base.clone(),
            soundcloud_auth: base.clone(),
            deezer: base.clone(),
        };
        let http = reqwest::Client::new();
        let c = Catalog::default();
        let key = |s: &str| {
            Some(Key {
                client_id: "id".into(),
                client_secret: s.into(),
            })
        };
        let req = Request {
            q: "harbor lights".into(),
            youtube: true,
            spotify: key("secret"),
            soundcloud: key("secret"),
            limit: None,
            playlists: false,
            taste: Vec::new(),
            alike: Vec::new(),
        };
        let r = search(&http, &ep, &c, &req).await;
        assert_eq!(
            r.sources
                .iter()
                .map(|s| (s.service, s.found))
                .collect::<Vec<_>>(),
            vec![("youtube", 5), ("spotify", 1), ("soundcloud", 1)]
        );
        assert_eq!(r.results.len(), 7);
        // Best first: the only song by the artist typed.
        assert_eq!(r.results[0].artist.as_deref(), Some("Harbor Lights"));
        assert!(r.results.is_sorted_by(|a, b| a.score >= b.score));
        assert!(r.playlists.is_empty(), "not asked for");
        assert_eq!(r.lookups.len(), 4);

        // Playlists when asked for.
        let r = search(
            &http,
            &ep,
            &c,
            &Request {
                playlists: true,
                ..req.clone()
            },
        )
        .await;
        assert_eq!(
            r.playlists
                .iter()
                .map(|p| (p.service, p.id.as_str()))
                .collect::<Vec<_>>(),
            vec![
                ("youtube", "PLnewShape01"),
                ("youtube", "RDCLAK5uy_shape03"),
                ("youtube", "PLoldShape02"),
                ("spotify", "pl1"),
                ("soundcloud", "7"),
            ]
        );

        // When only YouTube's playlists fail, its songs still show and the app is told.
        let r = search(
            &http,
            &ep,
            &c,
            &Request {
                q: "Harbor Lights".into(),
                playlists: true,
                ..req.clone()
            },
        )
        .await;
        assert_eq!(r.sources[0].found, 5);
        assert_eq!(
            r.sources[0].error.as_deref(),
            Some("playlists couldn't be searched")
        );

        // A wrong secret says so instead of failing the whole search.
        let other = Endpoints {
            spotify_accounts: base.clone(),
            ..ep.clone()
        };
        let bad = Request {
            q: "harbor".into(),
            youtube: false,
            spotify: Some(Key {
                client_id: "id2".into(),
                client_secret: "nope".into(),
            }),
            soundcloud: key(""),
            limit: None,
            playlists: false,
            taste: Vec::new(),
            alike: Vec::new(),
        };
        let r = search(&http, &other, &c, &bad).await;
        assert_eq!(
            r.sources[0].error.as_deref(),
            Some("the client ID or secret isn't right")
        );
        assert_eq!(
            r.sources[1].error.as_deref(),
            Some("needs a client ID and secret")
        );
        assert!(r.results.is_empty());
    }

    #[tokio::test]
    async fn lists_a_playlists_songs() {
        use axum::extract::{Path, Query};
        use axum::routing::{get, post};
        let song = |id: &str, title: &str| {
            let mut i = ytm_item(id, title, json!([{"text": "Robot Fan"}]));
            i["musicResponsiveListItemRenderer"]["fixedColumns"] = json!([
                {"musicResponsiveListItemFixedColumnRenderer": {"text": {"runs": [{"text": "4:04"}]}}}]);
            i
        };
        let next = |t: &str| json!({"continuationItemRenderer": {"continuationEndpoint": {"continuationCommand": {"token": t}}}});
        let part = |items: Value| json!({"onResponseReceivedActions": [{"appendContinuationItemsAction": {"continuationItems": items}}]});
        let first = json!({
            "responseContext": {"visitorData": "vis"},
            "contents": {"twoColumnBrowseResultsRenderer": {
                "tabs": [{"tabRenderer": {"content": {"sectionListRenderer": {"contents": [{"musicResponsiveHeaderRenderer": {
                    "title": {"runs": [{"text": "Harbor mix"}]},
                    "facepile": {"avatarStackViewModel": {"text": {"content": "Robot Fan"}}},
                    "secondSubtitle": {"runs": [{"text": "12K views"}, {"text": " • "}, {"text": "1,220 tracks"}]}
                }}]}}}}],
                "secondaryContents": {"sectionListRenderer": {"contents": [{"musicPlaylistShelfRenderer": {"contents":
                    [song("a1", "Low Tide"), song("a2", "Night Drive"), song("a1", "Low Tide"), next("two")]}}]}}
            }}
        });
        let two = part(json!([song("a3", "Glass Weather"), next("three")]));
        // The same songs again: YouTube is going round in circles.
        let three = part(json!([song("a1", "Low Tide"), next("four")]));
        let app = axum::Router::new()
            .route("/youtubei/v1/browse", post(move |h: axum::http::HeaderMap, b: axum::Json<Value>| {
                let r = if b["browseId"] == "VLPL1" {
                    first.clone()
                } else if b["continuation"].is_string() {
                    assert_eq!(b["context"]["client"]["visitorData"], "vis");
                    assert_eq!(h["x-goog-visitor-id"], "vis");
                    match b["continuation"].as_str().unwrap() {
                        "two" => two.clone(),
                        "three" => three.clone(),
                        _ => panic!("went on in circles"),
                    }
                } else {
                    json!({"responseContext": {}})
                };
                async move { axum::Json(r) }
            }))
            .route("/api/token", post(|| async { axum::Json(json!({"access_token": "tok"})) }))
            .route("/oauth/token", post(|| async { axum::Json(json!({"access_token": "sc"})) }))
            .route("/v1/playlists/{id}/items", get(|Query(q): Query<HashMap<String, String>>| async move {
                let first = q["offset"] == "0";
                let t = |id: &str| json!({"id": id, "name": "Low Tide", "artists": [{"name": "Harbor Lights"}]});
                axum::Json(if first {
                    json!({"total": 3, "next": "x", "items": [{"item": t("s1")}, {"item": null}]})
                } else {
                    json!({"total": 3, "next": null, "items": [{"track": t("s2")}]})
                })
            }))
            .route("/playlists/{urn}/tracks", get(|Path(urn): Path<String>| async move {
                assert_eq!(urn, "soundcloud:playlists:7");
                axum::Json(json!({"next_href": "https://evil.example/", "collection": [
                    {"id": 1, "title": "harbor demo", "permalink_url": "https://soundcloud.com/a/b"}]}))
            }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ep = Endpoints {
            youtube: base.clone(),
            youtube_music: base.clone(),
            spotify_api: base.clone(),
            spotify_accounts: base.clone(),
            soundcloud_api: base.clone(),
            soundcloud_auth: base.clone(),
            deezer: base,
        };
        let http = reqwest::Client::new();
        let c = Catalog::default();
        let ask = |service: &str, id: &str, key: bool| PlaylistRequest {
            service: service.into(),
            id: id.into(),
            key: key.then(|| Key {
                client_id: "list".into(),
                client_secret: "s".into(),
            }),
        };
        let ids = |p: &Playlist| p.songs.iter().map(|h| h.id.clone()).collect::<Vec<_>>();

        let p = playlist(&http, &ep, &c, &ask("youtube", "PL1", false))
            .await
            .unwrap();
        assert_eq!(ids(&p), ["a1", "a2", "a1", "a3"]);
        assert_eq!(p.title.as_deref(), Some("Harbor mix"));
        assert_eq!(p.owner.as_deref(), Some("Robot Fan"));
        assert_eq!((p.count, p.more), (Some(1220), false));
        assert_eq!(p.songs[0].artist.as_deref(), Some("Robot Fan"));
        assert_eq!(p.songs[0].duration_ms, Some(244_000));
        assert_eq!(p.lookups.len(), 1);

        let gone = playlist(&http, &ep, &c, &ask("youtube", "PLgone", false)).await;
        assert!(gone.unwrap_err().contains("private"));
        assert!(
            playlist(&http, &ep, &c, &ask("youtube", "../x", false))
                .await
                .is_err()
        );

        let p = playlist(&http, &ep, &c, &ask("spotify", "pl1", true))
            .await
            .unwrap();
        assert_eq!(ids(&p), ["s1", "s2"]);
        let p = playlist(&http, &ep, &c, &ask("soundcloud", "7", true))
            .await
            .unwrap();
        assert_eq!(ids(&p), ["1"]);
        let e = playlist(&http, &ep, &c, &ask("spotify", "pl1", false)).await;
        assert_eq!(e.unwrap_err(), "needs a client ID and secret");
    }

    #[test]
    fn reads_deezer_artists() {
        let v = json!({"data": [{"id": 9, "name": "Harbor Lights Tribute"}, {"id": 4, "name": "Harbor  Lights"}]});
        assert_eq!(deezer_artist_id(&v, "harbor lights"), Some(4));
        assert_eq!(deezer_artist_id(&v, "Okon"), None);
        assert_eq!(deezer_artist_id(&json!({}), "x"), None);
        let r = json!({"data": [{"name": "Okon"}, {"name": " "}, {"name": "Tide Pool"}]});
        assert_eq!(deezer_related(&r, 5), vec!["Okon", "Tide Pool"]);
        assert_eq!(deezer_related(&r, 1), vec!["Okon"]);
    }

    #[tokio::test]
    async fn finds_similar_artists() {
        use axum::{Router, extract::Query, routing::get};
        let app = Router::new()
            .route(
                "/search/artist",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    let id = match q["q"].as_str() {
                        "Harbor Lights" => 1,
                        "Okon" => 2,
                        _ => 3,
                    };
                    axum::Json(json!({"data": [{"id": id, "name": q["q"]}]}))
                }),
            )
            .route(
                "/artist/{id}/related",
                get(|axum::extract::Path(id): axum::extract::Path<u64>| async move {
                    let names: &[&str] = match id {
                        1 => &["Okon", "Tide Pool", "Salt Flats"],
                        2 => &["Tide Pool", "Mirror Lake"],
                        _ => &[],
                    };
                    axum::Json(json!({"data": names.iter().map(|n| json!({"name": n})).collect::<Vec<_>>()}))
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ep = Endpoints {
            deezer: base,
            ..Endpoints::default()
        };
        let r = similar(
            &reqwest::Client::new(),
            &ep,
            &["Harbor Lights".into(), "Okon".into(), "Nobody".into()],
            &["salt flats".into()],
        )
        .await;
        // Your own artists and ones you have are left out; each name once.
        assert_eq!(
            r.artists
                .iter()
                .map(|a| (a.name.as_str(), a.like.as_str()))
                .collect::<Vec<_>>(),
            vec![("Tide Pool", "Okon"), ("Mirror Lake", "Okon")]
        );
        assert_eq!(r.lookups.len(), 3);
    }

    #[test]
    fn reads_deezer_releases() {
        let v = json!({"data": [
            {"id": 1, "title": "Old Salt", "release_date": "2019-05-03", "record_type": "album"},
            {"id": 2, "title": "Low Tide", "release_date": "2026-11-20", "record_type": "single"},
            {"id": 3, "title": "Breakwater", "release_date": "2026-12-18", "record_type": "ep",
             "md5_image": "0123456789abcdef0123456789abcdef"},
            {"id": 4, "title": "Low tide", "release_date": "2026-11-20", "record_type": "single"},
            {"id": 5, "title": "Best Of", "release_date": "2026-12-01", "record_type": "compile"},
            {"id": 6, "title": "Not Yet", "release_date": "2027-02-01", "record_type": "album"},
            {"id": 7, "title": "No date"}
        ]});
        let r = deezer_releases(&v, "2026-10-01", "2026-12-24");
        assert_eq!(r.iter().map(|x| x.id).collect::<Vec<_>>(), vec![3, 2]);
        assert_eq!(deezer_cover(&r[0]), "dz-0123456789abcdef0123456789abcdef");
        assert_eq!(
            Catalog::default().url(&deezer_cover(&r[0])).as_deref(),
            Some(
                "https://cdn-images.dzcdn.net/images/cover/0123456789abcdef0123456789abcdef/500x500-000000-80-0-0.jpg"
            )
        );
        // Without the cover's name, the API is asked for it.
        assert_eq!(
            deezer_cover_url(&deezer_cover(&r[1])).as_deref(),
            Some("https://api.deezer.com/album/2/image?size=big")
        );
        for bad in ["deezer-", "deezer-1/../2", "302127", "deezer--1"] {
            assert_eq!(deezer_cover_url(bad), None);
        }
        assert!(deezer_releases(&json!({}), "2026-10-01", "2026-12-24").is_empty());

        let t = json!({"data": [
            {"title": "Intro", "duration": 40, "rank": 10},
            {"title": "Breakwater", "duration": 200, "rank": 900},
            {"title": " ", "rank": 950}
        ]});
        assert_eq!(
            deezer_songs(&t, 5),
            vec![
                ("Breakwater".to_owned(), Some(200_000)),
                ("Intro".to_owned(), Some(40_000))
            ]
        );
        assert_eq!(deezer_songs(&t, 1).len(), 1);
    }

    #[tokio::test]
    async fn finds_new_releases() {
        use axum::{Router, extract::Path, extract::Query, routing::get};
        let day = (chrono::Utc::now().date_naive() - chrono::Duration::days(3)).to_string();
        let shown = day.clone();
        let app = Router::new()
            .route(
                "/search/artist",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    axum::Json(match q["q"].as_str() {
                        "Harbor Lights" => json!({"data": [{"id": 1, "name": "Harbor Lights",
                            "picture_big": "https://cdn-images.dzcdn.net/images/artist/0123456789abcdef0123456789abcdef/500x500-000000-80-0-0.jpg"}]}),
                        "Okon" => json!({"data": [{"id": 2, "name": "Okon",
                            "picture_big": "https://cdn-images.dzcdn.net/images/artist//500x500-000000-80-0-0.jpg"}]}),
                        "Busy" => json!({"error": {"code": 4, "message": "Quota limit exceeded"}}),
                        _ => json!({"data": [{"id": 3, "name": "Somebody Else"}]}),
                    })
                }),
            )
            .route(
                "/artist/{id}/albums",
                get(move |Path(id): Path<u64>| async move {
                    axum::Json(if id == 1 {
                        json!({"data": [
                            {"id": 11, "title": "Breakwater", "release_date": day, "record_type": "single"},
                            {"id": 12, "title": "Old", "release_date": "2001-01-01", "record_type": "album"}
                        ]})
                    } else {
                        json!({"data": []})
                    })
                }),
            )
            .route(
                "/album/{id}/tracks",
                get(|Path(id): Path<u64>| async move {
                    assert_eq!(id, 11);
                    axum::Json(json!({"data": [
                        {"title": "Breakwater", "duration": 200, "rank": 9},
                        {"title": "Breakwater (Remix)", "duration": 240, "rank": 2}
                    ]}))
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ep = Endpoints {
            deezer: base,
            ..Endpoints::default()
        };
        let names = ["Harbor Lights", "Okon", "Nobody", "Busy", " "].map(String::from);
        let r = releases(&reqwest::Client::new(), &ep, &names, 90).await;
        assert_eq!(r.songs.len(), 1);
        assert_eq!(r.songs[0].title, "Breakwater");
        assert_eq!(r.songs[0].date, shown);
        assert_eq!(r.songs[0].url, "https://www.deezer.com/album/11");
        assert_eq!(r.songs[0].image, "deezer-11");
        // Okon has no photo.
        assert_eq!(r.pictures.len(), 1);
        assert_eq!(
            r.pictures["Harbor Lights"],
            "dza-0123456789abcdef0123456789abcdef"
        );
        assert_eq!(r.unknown, vec!["Nobody"]);
        assert_eq!(r.failed, vec!["Busy"]);
        assert_eq!(r.lookups.len(), 4);

        // An artist's page: their photo and everything they released.
        let http = reqwest::Client::new();
        let p = artist_profile(&http, &ep, "Harbor Lights").await.unwrap();
        assert_eq!(
            p.picture.as_deref(),
            Some("dza-0123456789abcdef0123456789abcdef")
        );
        assert_eq!(
            p.albums
                .iter()
                .map(|a| a.title.as_str())
                .collect::<Vec<_>>(),
            vec!["Breakwater", "Old"]
        );
        assert_eq!(p.albums[0].image, "deezer-11");
        assert_eq!(p.lookups.len(), 1);
        // Someone Deezer only has a near miss for gets no one else's photo.
        let p = artist_profile(&http, &ep, "Nobody").await.unwrap();
        assert!(p.picture.is_none() && p.albums.is_empty());
        assert!(artist_profile(&http, &ep, "Busy").await.is_err());
        // Nothing to look up, so nothing is sent.
        let p = artist_profile(&http, &ep, " !!! ").await.unwrap();
        assert!(p.lookups.is_empty());
    }

    #[tokio::test]
    async fn lists_every_song_of_an_artist() {
        use axum::{Router, extract::Path, extract::Query, routing::get};
        let song = |id: u64, title: &str, by: u64| {
            json!({"id": id, "title": title, "duration": 200, "rank": id * 10,
            "artist": {"id": by, "name": if by == 1 { "Harbor Lights" } else { "Okon" }}})
        };
        let app = Router::new()
            .route(
                "/search/artist",
                get(|| async { axum::Json(json!({"data": [{"id": 1, "name": "Harbor Lights"}]})) }),
            )
            .route(
                "/artist/{id}/albums",
                get(|Query(q): Query<HashMap<String, String>>| async move {
                    // 101 releases: more than one page of them.
                    let from: u64 = q["index"].parse().unwrap();
                    let data: Vec<Value> = (from..(from + 100).min(101))
                        .map(|n| json!({"id": 100 + n, "title": format!("Release {n}"), "record_type": "single",
                            "release_date": format!("{}-01-01", 1900 + n)}))
                        .collect();
                    axum::Json(if from == 0 {
                        json!({"data": data, "next": "more"})
                    } else {
                        json!({"data": data})
                    })
                }),
            )
            .route(
                "/album/{id}/tracks",
                get(move |Path(id): Path<u64>| async move {
                    axum::Json(if id == 199 {
                        json!({"error": {"code": 800}})
                    } else {
                        json!({"data": [song(id, &format!("Song {id}"), 1), song(id + 500, "By someone else", 2)]})
                    })
                }),
            )
            .route(
                "/artist/{id}/top",
                get(move || async move {
                    let mut own = song(1, "Song 100", 1);
                    own["album"] = json!({"id": 100});
                    let mut guest = song(2, "Low Tide (feat. Harbor Lights)", 2);
                    guest["album"] = json!({"id": 900});
                    axum::Json(json!({"data": [own, guest]}))
                }),
            )
            .route(
                "/album/{id}",
                get(|Path(id): Path<u64>| async move {
                    axum::Json(json!({"id": id, "title": "Tides", "record_type": "album", "release_date": "2020-02-02"}))
                }),
            );
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ep = Endpoints {
            deezer: base,
            ..Endpoints::default()
        };
        let http = reqwest::Client::new();
        let r = artist_songs(&http, &ep, "harbor lights", 0).await.unwrap();
        assert_eq!(r.next, Some(20));
        assert_eq!(r.lookups.len(), 1);
        // Newest first; the release that failed and the other artist's songs are left out.
        assert_eq!(r.songs.len(), 19);
        assert_eq!(
            r.songs[0],
            CatalogueSong {
                title: "Song 200".into(),
                artist: "Harbor Lights".into(),
                release: "Release 100".into(),
                kind: "single".into(),
                date: "2000-01-01".into(),
                duration_ms: Some(200_000),
                rank: 2000,
                image: "deezer-200".into(),
                url: "https://www.deezer.com/track/200".into(),
            }
        );
        let r = artist_songs(&http, &ep, "Harbor Lights", 100)
            .await
            .unwrap();
        assert_eq!((r.songs.len(), r.next), (1, Some(101)));
        // Then songs they're a guest on, and that's all.
        let r = artist_songs(&http, &ep, "Harbor Lights", 101)
            .await
            .unwrap();
        assert_eq!(r.next, None);
        assert_eq!(r.songs.len(), 1);
        assert_eq!(
            (r.songs[0].artist.as_str(), r.songs[0].date.as_str()),
            ("Okon", "2020-02-02")
        );
        // Someone Deezer doesn't know, and a name with nothing to look up.
        let r = artist_songs(&http, &ep, "Nobody", 0).await.unwrap();
        assert!(r.songs.is_empty() && r.next.is_none());
        assert!(
            artist_songs(&http, &ep, "!!!", 0)
                .await
                .unwrap()
                .lookups
                .is_empty()
        );
    }
}
