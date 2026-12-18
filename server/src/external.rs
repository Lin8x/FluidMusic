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

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::discover::Lookup;
use crate::media::{Catalog, lookup};

pub const YOUTUBE: &str = "https://www.youtube.com";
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
}

/// How one service did.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Source {
    pub service: &'static str,
    pub found: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Response {
    pub results: Vec<Hit>,
    pub sources: Vec<Source>,
    pub lookups: Vec<Lookup>,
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
                artist: v.get("ownerText").and_then(text),
                duration_ms: v
                    .get("lengthText")
                    .and_then(text)
                    .and_then(|l| parse_length(&l)),
                image: Some(catalog.put(&thumb)),
                url: format!("https://www.youtube.com/watch?v={id}"),
                embed: Some(format!(
                    "https://www.youtube-nocookie.com/embed/{id}?autoplay=1"
                )),
            });
            if out.len() >= limit {
                return out;
            }
        }
    }
    out
}

/// Tracks in a Spotify Web API search answer.
pub fn spotify_hits(v: &Value, catalog: &Catalog, limit: usize) -> Vec<Hit> {
    let items = v
        .pointer("/tracks/items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    items
        .iter()
        .filter_map(|t| {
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
                id,
            })
        })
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

async fn youtube(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    catalog: &Catalog,
    limit: usize,
) -> Result<Vec<Hit>, String> {
    let url =
        reqwest::Url::parse_with_params(&format!("{}/results", ep.youtube), &[("search_query", q)])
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
    Ok(youtube_hits(&html, catalog, limit))
}

async fn spotify(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    key: &Key,
    catalog: &Catalog,
    limit: usize,
) -> Result<Vec<Hit>, String> {
    let t = token(http, &format!("{}/api/token", ep.spotify_accounts), key).await?;
    let n = limit.to_string();
    let url = reqwest::Url::parse_with_params(
        &format!("{}/v1/search", ep.spotify_api),
        &[("q", q), ("type", "track"), ("limit", n.as_str())],
    )
    .map_err(|_| "bad address".to_owned())?;
    let v = get_json(http.get(url).bearer_auth(t)).await?;
    Ok(spotify_hits(&v, catalog, limit))
}

async fn soundcloud(
    http: &reqwest::Client,
    ep: &Endpoints,
    q: &str,
    key: &Key,
    catalog: &Catalog,
    limit: usize,
) -> Result<Vec<Hit>, String> {
    let t = token(http, &format!("{}/oauth/token", ep.soundcloud_auth), key).await?;
    let n = limit.to_string();
    let url = reqwest::Url::parse_with_params(
        &format!("{}/tracks", ep.soundcloud_api),
        &[
            ("q", q),
            ("limit", n.as_str()),
            ("linked_partitioning", "true"),
            ("access", "playable,preview"),
        ],
    )
    .map_err(|_| "bad address".to_owned())?;
    let v = get_json(
        http.get(url)
            .header(reqwest::header::AUTHORIZATION, format!("OAuth {t}"))
            .header(reqwest::header::ACCEPT, "application/json"),
    )
    .await?;
    Ok(soundcloud_hits(&v, catalog, limit))
}

fn done(
    service: &'static str,
    r: Result<Vec<Hit>, String>,
    results: &mut Vec<Hit>,
    sources: &mut Vec<Source>,
) {
    match r {
        Ok(h) => {
            sources.push(Source {
                service,
                found: h.len(),
                error: None,
            });
            results.extend(h);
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
    let mut lookups = Vec::new();
    if req.youtube {
        lookups.push(lookup("youtube.com", format!("search: {q}")));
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
    let (yt, spr, scr) = tokio::join!(
        async {
            if req.youtube && !q.is_empty() {
                Some(youtube(http, ep, &q, catalog, limit).await)
            } else {
                None
            }
        },
        async {
            match sp {
                Some(k) if !q.is_empty() => Some(spotify(http, ep, &q, k, catalog, limit).await),
                _ => None,
            }
        },
        async {
            match sc {
                Some(k) if !q.is_empty() => Some(soundcloud(http, ep, &q, k, catalog, limit).await),
                _ => None,
            }
        },
    );
    let (mut results, mut sources) = (Vec::new(), Vec::new());
    if let Some(r) = yt {
        done("youtube", r, &mut results, &mut sources);
    }
    if let Some(r) = spr {
        done("spotify", r, &mut results, &mut sources);
    }
    if let Some(r) = scr {
        done("soundcloud", r, &mut results, &mut sources);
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
    Response {
        results,
        sources,
        lookups,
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

/// The id of the Deezer artist best matching `name`: an exact name match, or
/// none (a near miss would recommend some other artist's sound).
pub fn deezer_artist_id(v: &Value, name: &str) -> Option<u64> {
    let want = norm(name);
    v.get("data")?
        .as_array()?
        .iter()
        .find(|a| a.get("name").and_then(Value::as_str).map(norm).as_deref() == Some(&want))
        .and_then(|a| a.get("id")?.as_u64())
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
            .route("/results", get(move || {
                let d = data.clone();
                async move { axum::response::Html(page(&d)) }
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
            .route("/v1/search", get(|h: axum::http::HeaderMap| async move {
                assert_eq!(h.get("authorization").unwrap(), "Bearer tok");
                axum::Json(json!({"tracks": {"items": [{"id": "abc", "name": "Low Tide", "artists": [{"name": "Harbor Lights"}], "duration_ms": 1000}]}}))
            }))
            .route("/oauth/token", post(|| async { axum::Json(json!({"access_token": "sc", "expires_in": 3600})) }))
            .route("/tracks", get(|h: axum::http::HeaderMap| async move {
                assert_eq!(h.get("authorization").unwrap(), "OAuth sc");
                axum::Json(json!({"collection": [{"id": 1, "title": "harbor demo", "permalink_url": "https://soundcloud.com/a/b", "user": {"username": "Okon"}}]}))
            }));
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
        let ep = Endpoints {
            youtube: base.clone(),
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
        };
        let r = search(&http, &ep, &c, &req).await;
        assert_eq!(
            r.sources
                .iter()
                .map(|s| (s.service, s.found))
                .collect::<Vec<_>>(),
            vec![("youtube", 2), ("spotify", 1), ("soundcloud", 1)]
        );
        assert_eq!(r.results.len(), 4);
        assert_eq!(r.lookups.len(), 3);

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
}
