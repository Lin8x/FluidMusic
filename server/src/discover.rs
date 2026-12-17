//! Discovery: songs you don't have yet, from free and Creative Commons
//! catalogues that need no account (Openverse, which indexes Jamendo,
//! ccMixter and Wikimedia audio).
//!
//! Only genre and artist names leave the server, never song titles, plays or
//! anything about who is listening. Every lookup is returned to the app so it
//! can show it under Privacy. Suggested songs stream through this server
//! (from an allowlist of hosts, only URLs it handed out itself), so devices
//! never contact those services directly. `.onion`-only setups can send the
//! lookups through Tor with `tor.socks_proxy`.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

const OPENVERSE: &str = "https://api.openverse.org/v1/audio/";
const MAX_TERMS: usize = 5;
const MAX_TERM_LEN: usize = 60;
const KEEP: Duration = Duration::from_secs(6 * 3600);
const MAX_ITEMS: usize = 2000;

/// Hosts suggested songs and covers may be fetched from.
pub const ALLOWED_HOSTS: &[&str] = &[
    "api.openverse.org",
    "jamendo.com",
    "ccmixter.org",
    "upload.wikimedia.org",
    "freesound.org",
    "archive.org",
];

pub fn host_allowed(host: &str) -> bool {
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    ALLOWED_HOSTS
        .iter()
        .any(|a| h == *a || h.ends_with(&format!(".{a}")))
}

/// One suggested song, as the apps see it.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Suggestion {
    /// Server-assigned id for streaming through `/api/discover/stream/{id}`.
    pub id: String,
    pub title: String,
    pub artist: String,
    pub source: String,
    /// e.g. "CC BY 3.0"
    pub license: String,
    pub duration_ms: u64,
    /// The song's page on the source site.
    pub page: Option<String>,
    pub genres: Vec<String>,
    /// e.g. "Because you play Folk"
    pub because: String,
    pub has_cover: bool,
}

/// One request that left the server.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Lookup {
    pub at: i64,
    pub to: String,
    pub what: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Discovery {
    pub suggestions: Vec<Suggestion>,
    pub lookups: Vec<Lookup>,
}

#[derive(Deserialize)]
struct OvPage {
    #[serde(default)]
    results: Vec<OvItem>,
}

#[derive(Deserialize)]
struct OvItem {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    creator: Option<String>,
    #[serde(default)]
    license: Option<String>,
    #[serde(default)]
    license_version: Option<String>,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    foreign_landing_url: Option<String>,
    #[serde(default)]
    duration: Option<u64>,
    #[serde(default)]
    genres: Option<Vec<String>>,
    #[serde(default)]
    thumbnail: Option<String>,
}

/// What a song in the catalogue is, so it can be tagged when it's saved.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SongMeta {
    pub title: String,
    pub artist: String,
    pub genre: Option<String>,
    /// The site, as shown to people ("YouTube", "Jamendo"…).
    pub source: String,
    pub license: String,
    /// The song's page on that site: kept with the song as its source.
    pub page: Option<String>,
    pub album: Option<String>,
    pub year: Option<u16>,
    pub track_no: Option<u32>,
    /// Pictures that could be its cover, best first (the first that loads
    /// is kept in the file).
    pub covers: Vec<String>,
}

impl SongMeta {
    pub(crate) fn of(s: &Suggestion) -> Self {
        Self {
            title: s.title.clone(),
            artist: s.artist.clone(),
            genre: s.genres.first().cloned(),
            source: s.source.clone(),
            license: s.license.clone(),
            page: s.page.clone(),
            ..Self::default()
        }
    }
}

struct Item {
    url: String,
    cover: Option<String>,
    meta: Option<SongMeta>,
    added: Instant,
    /// Sites a plugin was allowed to use, besides the built-in allowlist.
    hosts: Vec<String>,
    /// Extra ways to reach it, for plugins that sign in (SoundCloud, Nextcloud).
    access: Access,
}

/// How a plugin's song is fetched, besides its sites.
#[derive(Clone, Default)]
pub struct Access {
    /// Sent as the Authorization header (never to another site).
    pub auth: Option<String>,
    /// A server you set up yourself, such as Nextcloud at home, as
    /// `scheme://host:port`: it may be on your own network and plain http.
    pub origin: Option<String>,
}

/// Which client fetches a song.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Via {
    /// The built-in allowlist.
    Allowlist,
    /// A plugin's public sites.
    Open,
    /// Your own server, maybe on your network (only its own origin, no redirects).
    Own,
}

/// `scheme://host:port` of a URL.
pub fn origin_of(u: &reqwest::Url) -> String {
    format!(
        "{}://{}:{}",
        u.scheme(),
        u.host_str().unwrap_or(""),
        u.port_or_known_default().unwrap_or(0)
    )
}

/// Remembers which URLs this server handed out, so the stream proxy can't be
/// pointed anywhere else.
#[derive(Default)]
pub struct Catalog {
    items: Mutex<HashMap<String, Item>>,
}

impl Catalog {
    #[cfg(test)]
    fn put(&self, url: String, cover: Option<String>) -> String {
        self.put_song(url, cover, None)
    }

    fn put_song(&self, url: String, cover: Option<String>, meta: Option<SongMeta>) -> String {
        self.put_plugin_song(url, cover, meta, Vec::new())
    }

    pub fn put_plugin_song(
        &self,
        url: String,
        cover: Option<String>,
        meta: Option<SongMeta>,
        hosts: Vec<String>,
    ) -> String {
        self.put_with_access(url, cover, meta, hosts, Access::default())
    }

    /// A song found by a plugin: it streams and saves only from the sites
    /// that plugin may use.
    pub fn put_with_access(
        &self,
        url: String,
        cover: Option<String>,
        meta: Option<SongMeta>,
        hosts: Vec<String>,
        access: Access,
    ) -> String {
        let id = crate::sync::random_hex();
        let mut m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.retain(|_, v| v.added.elapsed() < KEEP);
        if m.len() >= MAX_ITEMS
            && let Some(oldest) = m
                .iter()
                .min_by_key(|(_, v)| v.added)
                .map(|(k, _)| k.clone())
        {
            m.remove(&oldest);
        }
        m.insert(
            id.clone(),
            Item {
                url,
                cover,
                meta,
                added: Instant::now(),
                hosts,
                access,
            },
        );
        id
    }

    pub fn url(&self, id: &str) -> Option<String> {
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id)
            .filter(|v| v.added.elapsed() < KEEP)
            .map(|v| v.url.clone())
    }

    /// The song's URL and what it is, for saving it to the library.
    pub fn song(&self, id: &str) -> Option<(String, Option<SongMeta>)> {
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id).filter(|v| v.added.elapsed() < KEEP).map(|v| {
            let meta = v.meta.clone().map(|mut m| {
                if m.covers.is_empty() {
                    m.covers.extend(v.cover.clone());
                }
                m
            });
            (v.url.clone(), meta)
        })
    }

    /// Whether the song `id` may be fetched from `url` (the built-in
    /// allowlist, or the sites of the plugin that found it).
    pub fn may_fetch(&self, id: &str, url: &reqwest::Url) -> bool {
        if self.access(id).origin.is_some_and(|o| o == origin_of(url)) {
            return true;
        }
        if url.scheme() != "https" {
            return false;
        }
        let Some(h) = url.host_str() else {
            return false;
        };
        if host_allowed(h) {
            return true;
        }
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id)
            .is_some_and(|v| crate::plugins::wasm::url_allowed(url.as_str(), &v.hosts))
    }

    /// Whether the song came from a plugin (fetched with the open client).
    pub fn from_plugin(&self, id: &str) -> bool {
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id).is_some_and(|v| !v.hosts.is_empty())
    }

    pub fn access(&self, id: &str) -> Access {
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id).map(|v| v.access.clone()).unwrap_or_default()
    }

    /// Which client fetches `url` for song `id`, and its Authorization header.
    pub fn via(&self, id: &str, url: &reqwest::Url) -> (Via, Option<String>) {
        let a = self.access(id);
        if a.origin.as_deref() == Some(origin_of(url).as_str()) {
            return (Via::Own, a.auth);
        }
        let via = if self.from_plugin(id) {
            Via::Open
        } else {
            Via::Allowlist
        };
        (via, a.auth)
    }

    pub fn cover(&self, id: &str) -> Option<String> {
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id)
            .filter(|v| v.added.elapsed() < KEEP)
            .and_then(|v| v.cover.clone())
    }
}

/// Cleans the terms an app asked about: at most 5, each 1 to 60 characters,
/// letters, digits, spaces and a little punctuation only.
pub fn clean_terms(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in raw.split(',') {
        let t: String = t
            .chars()
            .filter(|c| c.is_alphanumeric() || " &'-.".contains(*c))
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if t.is_empty() || t.chars().count() > MAX_TERM_LEN {
            continue;
        }
        if !out.iter().any(|o| o.eq_ignore_ascii_case(&t)) {
            out.push(t);
        }
        if out.len() == MAX_TERMS {
            break;
        }
    }
    out
}

fn license_name(code: &str, version: Option<&str>) -> String {
    let c = code.to_ascii_lowercase();
    let name = match c.as_str() {
        "cc0" => return "CC0 (public domain)".into(),
        "pdm" => return "Public domain".into(),
        other => format!("CC {}", other.to_ascii_uppercase()),
    };
    match version {
        Some(v) if !v.is_empty() => format!("{name} {v}"),
        _ => name,
    }
}

fn source_name(s: &str) -> String {
    match s {
        "jamendo" => "Jamendo".into(),
        "ccmixter" => "ccMixter".into(),
        "wikimedia_audio" => "Wikimedia Commons".into(),
        "freesound" => "Freesound".into(),
        other => other.to_owned(),
    }
}

/// HTTP client for outgoing lookups, through Tor when configured.
pub fn client(socks: Option<std::net::SocketAddr>) -> reqwest::Client {
    crate::tls::build(|| {
        let mut b = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent("FluidMusic (self-hosted music server)")
            // Follow redirects only to allowed hosts over HTTPS.
            .redirect(reqwest::redirect::Policy::custom(|a| {
                let ok = a.previous().len() < 5
                    && a.url().scheme() == "https"
                    && a.url().host_str().is_some_and(host_allowed);
                if ok { a.follow() } else { a.stop() }
            }));
        if let Some(p) = socks
            && let Ok(proxy) = reqwest::Proxy::all(format!("socks5h://{p}"))
        {
            b = b.proxy(proxy);
        }
        b
    })
    .expect("valid client")
}

/// Looks up songs related to the given genres and artists.
pub async fn discover(
    http: &reqwest::Client,
    catalog: &Catalog,
    genres: &[String],
    artists: &[String],
    limit: usize,
    base: &str,
    archive_base: &str,
) -> Discovery {
    let mut lookups = Vec::new();
    let mut suggestions = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let terms: Vec<(String, String)> = genres
        .iter()
        .map(|g| (g.clone(), format!("genre: {g}")))
        .chain(artists.iter().map(|a| (a.clone(), format!("artist: {a}"))))
        .collect();
    for (term, what) in terms {
        if suggestions.len() >= limit {
            break;
        }
        lookups.push(Lookup {
            at: crate::sync::now(),
            to: "api.openverse.org".into(),
            what: what.clone(),
        });
        let because = format!("Because you play {term}");
        for sug in openverse(http, catalog, base, &term, &because, 60_000).await {
            let key = format!("{}|{}", sug.title.to_lowercase(), sug.artist.to_lowercase());
            if !seen.insert(key) {
                continue;
            }
            suggestions.push(sug);
            if suggestions.len() >= limit {
                break;
            }
        }
    }
    // Then the Internet Archive's Creative Commons audio for the genres.
    if suggestions.len() < limit && archive_base != "off" {
        for g in genres.iter().take(2) {
            if suggestions.len() >= limit {
                break;
            }
            lookups.push(Lookup {
                at: crate::sync::now(),
                to: "archive.org".into(),
                what: format!("genre: {g}"),
            });
            let q = format!("subject:\"{g}\" AND mediatype:audio AND licenseurl:*creativecommons*");
            let because = format!("Because you play {g}");
            for (mut sug, url) in archive(http, archive_base, &q, 6, &because, Some(g)).await {
                let key = format!("{}|{}", sug.title.to_lowercase(), sug.artist.to_lowercase());
                if !seen.insert(key) {
                    continue;
                }
                sug.id = catalog.put_song(url, None, Some(SongMeta::of(&sug)));
                suggestions.push(sug);
                if suggestions.len() >= limit {
                    break;
                }
            }
        }
    }
    Discovery {
        suggestions,
        lookups,
    }
}

/// Full songs from Openverse (Jamendo, ccMixter, Wikimedia Commons) for a
/// search term, each put in the catalogue. Songs shorter than `min_ms` are
/// left out.
async fn openverse(
    http: &reqwest::Client,
    catalog: &Catalog,
    base: &str,
    term: &str,
    because: &str,
    min_ms: u64,
) -> Vec<Suggestion> {
    openverse_from(
        http,
        catalog,
        base,
        term,
        because,
        min_ms,
        "jamendo,ccmixter,wikimedia_audio",
    )
    .await
}

/// Openverse limited to some of its sources (the Jamendo and ccMixter plugins).
pub(crate) async fn openverse_from(
    http: &reqwest::Client,
    catalog: &Catalog,
    base: &str,
    term: &str,
    because: &str,
    min_ms: u64,
    sources: &str,
) -> Vec<Suggestion> {
    let Ok(url) = reqwest::Url::parse_with_params(
        base,
        &[
            ("q", term),
            ("page_size", "20"),
            // Full songs, not sound effects.
            ("source", sources),
            ("mature", "false"),
        ],
    ) else {
        return vec![];
    };
    let Ok(resp) = http.get(url).send().await else {
        return vec![];
    };
    let Ok(page) = resp.json::<OvPage>().await else {
        return vec![];
    };
    let mut out = Vec::new();
    for it in page.results {
        let (Some(title), Some(url)) = (it.title.clone(), it.url.clone()) else {
            continue;
        };
        let Ok(parsed) = reqwest::Url::parse(&url) else {
            continue;
        };
        if parsed.scheme() != "https" || !parsed.host_str().is_some_and(host_allowed) {
            continue;
        }
        let duration_ms = it.duration.unwrap_or(0);
        if duration_ms < min_ms {
            continue;
        }
        let cover = it.thumbnail.clone().filter(|t| {
            reqwest::Url::parse(t)
                .ok()
                .and_then(|u| u.host_str().map(host_allowed))
                .unwrap_or(false)
        });
        let mut sug = Suggestion {
            id: String::new(),
            title,
            artist: it.creator.unwrap_or_else(|| "Unknown artist".into()),
            source: source_name(it.source.as_deref().unwrap_or("openverse")),
            license: license_name(
                it.license.as_deref().unwrap_or("by"),
                it.license_version.as_deref(),
            ),
            duration_ms,
            page: it.foreign_landing_url,
            genres: it.genres.unwrap_or_default(),
            because: because.to_owned(),
            has_cover: cover.is_some(),
        };
        sug.id = catalog.put_song(url, cover, Some(SongMeta::of(&sug)));
        out.push(sug);
    }
    out
}

/// Cleans a typed search: letters, digits, spaces and a little punctuation,
/// at most 80 characters.
pub fn clean_query(raw: &str) -> Option<String> {
    let q: String = raw
        .chars()
        .filter(|c| c.is_alphanumeric() || " &'-.".contains(*c))
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let q: String = q.chars().take(80).collect();
    (!q.trim().is_empty()).then(|| q.trim().to_owned())
}

/// Searches free and Creative Commons catalogues for songs you can download:
/// Openverse (Jamendo, ccMixter, Wikimedia Commons) and the Internet Archive.
/// Only the typed words leave the server.
pub async fn search(
    http: &reqwest::Client,
    catalog: &Catalog,
    q: &str,
    limit: usize,
    base: &str,
    archive_base: &str,
) -> Discovery {
    let mut lookups = vec![Lookup {
        at: crate::sync::now(),
        to: "api.openverse.org".into(),
        what: format!("search: {q}"),
    }];
    let because = format!("Found for “{q}”");
    let mut seen = std::collections::HashSet::new();
    let mut suggestions = Vec::new();
    for sug in openverse(http, catalog, base, q, &because, 30_000).await {
        let key = format!("{}|{}", sug.title.to_lowercase(), sug.artist.to_lowercase());
        if seen.insert(key) {
            suggestions.push(sug);
        }
    }
    if archive_base != "off" {
        lookups.push(Lookup {
            at: crate::sync::now(),
            to: "archive.org".into(),
            what: format!("search: {q}"),
        });
        // Only words go into the archive's query language.
        let words: String = q
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '\'' {
                    c
                } else {
                    ' '
                }
            })
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let iq = format!(
            "({words}) AND mediatype:audio AND (licenseurl:*creativecommons* OR licenseurl:*publicdomain*)"
        );
        for (mut sug, url) in archive(http, archive_base, &iq, 8, &because, None).await {
            let key = format!("{}|{}", sug.title.to_lowercase(), sug.artist.to_lowercase());
            if !seen.insert(key) {
                continue;
            }
            sug.id = catalog.put_song(url, None, Some(SongMeta::of(&sug)));
            suggestions.push(sug);
        }
    }
    suggestions.truncate(limit);
    Discovery {
        suggestions,
        lookups,
    }
}

pub const ARCHIVE_URL: &str = "https://archive.org";

/// The Internet Archive alone (its plugin): songs whose license allows downloading.
pub(crate) async fn archive_search(
    http: &reqwest::Client,
    catalog: &Catalog,
    base: &str,
    q: &str,
    rows: usize,
) -> Vec<Suggestion> {
    let words: String = q
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '\'' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if words.is_empty() {
        return vec![];
    }
    let iq = format!(
        "({words}) AND mediatype:audio AND (licenseurl:*creativecommons* OR licenseurl:*publicdomain*)"
    );
    let because = format!("Found for “{q}”");
    let mut out = Vec::new();
    for (mut sug, url) in archive(http, base, &iq, rows, &because, None).await {
        sug.id = catalog.put_song(url, None, Some(SongMeta::of(&sug)));
        out.push(sug);
    }
    out
}

#[derive(Deserialize)]
struct IaSearch {
    response: IaResponse,
}

#[derive(Deserialize)]
struct IaResponse {
    #[serde(default)]
    docs: Vec<IaDoc>,
}

#[derive(Deserialize)]
struct IaDoc {
    identifier: String,
    #[serde(default)]
    title: Option<serde_json::Value>,
    #[serde(default)]
    creator: Option<serde_json::Value>,
    #[serde(default)]
    licenseurl: Option<String>,
}

#[derive(Deserialize)]
struct IaMeta {
    #[serde(default)]
    files: Vec<IaFile>,
}

#[derive(Deserialize)]
struct IaFile {
    name: String,
    #[serde(default)]
    format: Option<String>,
    #[serde(default)]
    length: Option<String>,
    #[serde(default)]
    title: Option<String>,
}

fn first_text(v: &Option<serde_json::Value>) -> Option<String> {
    match v {
        Some(serde_json::Value::String(s)) => Some(s.clone()),
        Some(serde_json::Value::Array(a)) => a.first().and_then(|x| x.as_str()).map(str::to_owned),
        _ => None,
    }
}

/// "https://creativecommons.org/licenses/by-sa/4.0/" → "CC BY-SA 4.0".
pub fn license_from_url(u: &str) -> Option<String> {
    let rest = u.split("creativecommons.org/").nth(1)?;
    let parts: Vec<&str> = rest.split('/').filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        ["publicdomain", ..] => Some("CC0 (public domain)".into()),
        ["licenses", code, version, ..] => Some(license_name(code, Some(version))),
        ["licenses", code] => Some(license_name(code, None)),
        _ => None,
    }
}

/// Songs in a genre from the Internet Archive (Creative Commons only),
/// each resolved to one MP3 of 1 to 15 minutes.
async fn archive(
    http: &reqwest::Client,
    base: &str,
    q: &str,
    rows: usize,
    because: &str,
    genre: Option<&str>,
) -> Vec<(Suggestion, String)> {
    let rows = rows.to_string();
    let Ok(url) = reqwest::Url::parse_with_params(
        &format!("{base}/advancedsearch.php"),
        &[
            ("q", q),
            ("fl[]", "identifier"),
            ("fl[]", "title"),
            ("fl[]", "creator"),
            ("fl[]", "licenseurl"),
            ("rows", rows.as_str()),
            ("sort[]", "downloads desc"),
            ("output", "json"),
        ],
    ) else {
        return vec![];
    };
    let Ok(r) = http.get(url).send().await else {
        return vec![];
    };
    let Ok(found) = r.json::<IaSearch>().await else {
        return vec![];
    };
    let mut out = Vec::new();
    for d in found.response.docs {
        let Some(license) = d.licenseurl.as_deref().and_then(license_from_url) else {
            continue;
        };
        let Ok(r) = http
            .get(format!("{base}/metadata/{}", d.identifier))
            .send()
            .await
        else {
            continue;
        };
        let Ok(meta) = r.json::<IaMeta>().await else {
            continue;
        };
        let pick = meta.files.iter().find(|f| {
            let mp3 = f.name.to_lowercase().ends_with(".mp3")
                || f.format.as_deref().is_some_and(|x| x.contains("MP3"));
            let secs = f
                .length
                .as_deref()
                .and_then(|l| l.parse::<f64>().ok())
                .unwrap_or(0.0);
            mp3 && (60.0..=900.0).contains(&secs)
        });
        let Some(f) = pick else { continue };
        let secs = f
            .length
            .as_deref()
            .and_then(|l| l.parse::<f64>().ok())
            .unwrap_or(0.0);
        let name: String = f
            .name
            .split('/')
            .map(url_escape)
            .collect::<Vec<_>>()
            .join("/");
        let file_url = format!("{base}/download/{}/{name}", d.identifier);
        let title = f
            .title
            .clone()
            .or_else(|| first_text(&d.title))
            .unwrap_or_else(|| d.identifier.clone());
        out.push((
            Suggestion {
                id: String::new(),
                title,
                artist: first_text(&d.creator).unwrap_or_else(|| "Unknown artist".into()),
                source: "Internet Archive".into(),
                license,
                duration_ms: (secs * 1000.0) as u64,
                page: Some(format!("https://archive.org/details/{}", d.identifier)),
                genres: genre.map(|g| vec![g.to_owned()]).unwrap_or_default(),
                because: because.to_owned(),
                has_cover: false,
            },
            file_url,
        ));
    }
    out
}

fn url_escape(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

pub const OPENVERSE_URL: &str = OPENVERSE;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searches_are_cleaned() {
        assert_eq!(clean_query("  Low   Tide "), Some("Low Tide".into()));
        assert_eq!(clean_query("\"x\" OR y:*"), Some("x OR y".into()));
        assert_eq!(clean_query("<>"), None);
        assert_eq!(clean_query(&"a".repeat(200)).unwrap().len(), 80);
    }

    #[test]
    fn terms_are_cleaned_and_capped() {
        assert_eq!(clean_terms("Folk, folk ,  Jazz"), ["Folk", "Jazz"]);
        assert_eq!(clean_terms("a,b,c,d,e,f,g").len(), 5);
        assert_eq!(clean_terms("<script>x</script>"), ["scriptxscript"]);
        assert!(clean_terms(&"x".repeat(61)).is_empty());
        assert_eq!(clean_terms("Drum & Bass"), ["Drum & Bass"]);
    }

    #[test]
    fn only_allowed_hosts() {
        assert!(host_allowed("prod-1.storage.jamendo.com"));
        assert!(host_allowed("api.openverse.org"));
        assert!(!host_allowed("jamendo.com.evil.example"));
        assert!(!host_allowed("127.0.0.1"));
        assert!(!host_allowed("192.168.1.10"));
        assert!(!host_allowed("notjamendo.com"));
    }

    #[test]
    fn archive_licenses() {
        assert_eq!(
            license_from_url("https://creativecommons.org/licenses/by-sa/4.0/").as_deref(),
            Some("CC BY-SA 4.0")
        );
        assert_eq!(
            license_from_url("http://creativecommons.org/publicdomain/zero/1.0/").as_deref(),
            Some("CC0 (public domain)")
        );
        assert_eq!(license_from_url("https://example.com/"), None);
        assert!(host_allowed("ia800500.us.archive.org"));
    }

    #[test]
    fn licenses_read_well() {
        assert_eq!(license_name("by-sa", Some("4.0")), "CC BY-SA 4.0");
        assert_eq!(license_name("cc0", Some("1.0")), "CC0 (public domain)");
    }

    #[test]
    fn catalog_only_knows_what_it_handed_out() {
        let c = Catalog::default();
        let id = c.put("https://prod-1.storage.jamendo.com/x.mp3".into(), None);
        assert_eq!(
            c.url(&id).as_deref(),
            Some("https://prod-1.storage.jamendo.com/x.mp3")
        );
        assert!(c.url("0123456789abcdef0123456789abcdef").is_none());
    }
}
