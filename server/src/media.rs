//! Lyrics, internet radio and podcasts, all through this server.
//!
//! - Lyrics: embedded lyrics first; otherwise, when the app asks, LRCLIB
//!   (artist, title, album and length are sent).
//! - Radio: station search on Radio Browser (only the search words are sent).
//!   Streams play through this server.
//! - Podcasts: search on the iTunes directory (only the search words), and RSS
//!   feeds fetched by this server. Episodes play through this server.
//!
//! Devices never contact these services. Every request that leaves the server
//! is returned to the app as a lookup so it can be listed under Privacy.
//! Feeds and streams can be anywhere, so requests to private, loopback and
//! link-local addresses are refused (no reaching into your network through
//! the server).

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::discover::Lookup;

const KEEP: Duration = Duration::from_secs(24 * 3600);
const MAX_ITEMS: usize = 20_000;
pub const LRCLIB: &str = "https://lrclib.net/api/get";
pub const RADIO_BROWSER: &str = "https://de1.api.radio-browser.info/json/stations/search";
pub const ITUNES: &str = "https://itunes.apple.com/search";
/// Biggest feed or image this server reads.
pub const MAX_FEED: usize = 40 * 1024 * 1024;

pub fn lookup(to: &str, what: impl Into<String>) -> Lookup {
    Lookup {
        at: crate::sync::now(),
        to: to.into(),
        what: what.into(),
    }
}

/// Whether an address is on the public internet.
pub fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_unspecified()
                || v4.is_documentation()
                || o[0] == 0
                || (o[0] == 100 && (64..128).contains(&o[1])) // carrier-grade NAT
                || o[0] >= 224)
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xfe00) == 0xfc00 // unique local
                || (s[0] & 0xffc0) == 0xfe80 // link local
                || v6.to_ipv4_mapped().is_some_and(|m| !public_ip(IpAddr::V4(m))))
        }
    }
}

/// Checks a URL from outside (a feed, a stream) before the server fetches it:
/// http or https, and the host must resolve only to public addresses.
pub async fn check_public(url: &reqwest::Url) -> Result<(), &'static str> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("only http and https addresses work");
    }
    let host = url.host_str().ok_or("the address has no host")?;
    if host.ends_with(".onion") {
        return Ok(()); // reached through Tor, which can't reach the local network
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<_> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port))
        .await
        .map_err(|_| "couldn't find that address")?
        .collect();
    if addrs.is_empty() || addrs.iter().any(|a| !public_ip(a.ip())) {
        return Err("that address is on a private network");
    }
    Ok(())
}

/// The sound type a stream's address suggests (`.mp3`, `.m4a`...), for hosts
/// that don't say.
pub fn audio_type(url: &str) -> Option<&'static str> {
    let path = reqwest::Url::parse(url).ok()?.path().to_ascii_lowercase();
    let ext = path.rsplit_once('.')?.1;
    Some(match ext {
        "mp3" => "audio/mpeg",
        "m4a" | "m4b" | "mp4" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/ogg; codecs=opus",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "webm" => "audio/webm",
        _ => return None,
    })
}

/// Podcast hosts often send an episode through several tracking and
/// analytics addresses before the file itself; browsers follow up to 20.
pub const MAX_REDIRECTS: usize = 12;

/// A client for feeds and streams anywhere: redirects are followed only to
/// http(s) hosts that aren't private IP addresses.
pub fn open_client(socks: Option<std::net::SocketAddr>) -> reqwest::Client {
    crate::tls::build(|| {
        let mut b = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .user_agent("FluidMusic (self-hosted music server)")
            .redirect(reqwest::redirect::Policy::custom(|a| {
                let u = a.url();
                let ip_ok = match u.host() {
                    Some(url::Host::Ipv4(ip)) => public_ip(IpAddr::V4(ip)),
                    Some(url::Host::Ipv6(ip)) => public_ip(IpAddr::V6(ip)),
                    Some(url::Host::Domain(d)) => !d.eq_ignore_ascii_case("localhost"),
                    None => false,
                };
                if a.previous().len() < MAX_REDIRECTS
                    && matches!(u.scheme(), "http" | "https")
                    && ip_ok
                {
                    a.follow()
                } else {
                    a.stop()
                }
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

struct Item {
    url: String,
    added: Instant,
}

/// URLs this server handed out (stations, episodes, images), by random id,
/// or by name for the pictures in `PICTURES`.
#[derive(Default)]
pub struct Catalog {
    items: Mutex<HashMap<String, Item>>,
}

/// Picture hosts whose addresses are one name between fixed parts, as
/// (id prefix, before the name, after it).
const PICTURES: [(&str, &str, &str); 6] = [
    ("yt-", "https://i.ytimg.com/vi/", "/hqdefault.jpg"),
    (
        "ytm-",
        "https://lh3.googleusercontent.com/",
        "=w544-h544-l90-rj",
    ),
    ("sp-", "https://i.scdn.co/image/", ""),
    ("sc-", "https://i1.sndcdn.com/", ""),
    (
        "dz-",
        "https://cdn-images.dzcdn.net/images/cover/",
        "/500x500-000000-80-0-0.jpg",
    ),
    (
        "dza-",
        "https://cdn-images.dzcdn.net/images/artist/",
        "/500x500-000000-80-0-0.jpg",
    ),
];

fn picture_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 400
        && !s.contains("..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// An id that says which picture it is, for the hosts in `PICTURES`. The apps
/// keep songs they found for weeks, longer than this list lasts, and a
/// random id would leave those without a picture.
fn picture_id(url: &str) -> Option<String> {
    PICTURES.iter().find_map(|(id, before, after)| {
        let name = url.strip_prefix(before)?.strip_suffix(after)?;
        picture_name(name).then(|| format!("{id}{name}"))
    })
}

/// The address behind an id from `picture_id`.
fn picture_url(id: &str) -> Option<String> {
    PICTURES.iter().find_map(|(prefix, before, after)| {
        let name = id.strip_prefix(prefix)?;
        picture_name(name).then(|| format!("{before}{name}{after}"))
    })
}

impl Catalog {
    pub fn put(&self, url: &str) -> String {
        if let Some(id) = picture_id(url) {
            return id;
        }
        let mut m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((id, _)) = m.iter().find(|(_, v)| v.url == url) {
            return id.clone();
        }
        m.retain(|_, v| v.added.elapsed() < KEEP);
        if m.len() >= MAX_ITEMS
            && let Some(oldest) = m
                .iter()
                .min_by_key(|(_, v)| v.added)
                .map(|(k, _)| k.clone())
        {
            m.remove(&oldest);
        }
        let id = crate::sync::random_hex();
        m.insert(
            id.clone(),
            Item {
                url: url.to_owned(),
                added: Instant::now(),
            },
        );
        id
    }

    pub fn url(&self, id: &str) -> Option<String> {
        if let Some(url) = picture_url(id) {
            return Some(url);
        }
        let m = self.items.lock().unwrap_or_else(|p| p.into_inner());
        m.get(id)
            .filter(|v| v.added.elapsed() < KEEP)
            .map(|v| v.url.clone())
    }
}

// ---------- lyrics ----------

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Lyrics {
    /// LRC text with [mm:ss.xx] times, when known.
    pub synced: Option<String>,
    pub plain: Option<String>,
    /// "file" or "LRCLIB".
    pub source: Option<String>,
}

impl Lyrics {
    /// Splits text that may be LRC into synced and plain forms.
    pub fn from_text(text: &str, source: &str) -> Lyrics {
        let timed = text.lines().any(|l| parse_lrc_time(l).is_some());
        let plain: String = text
            .lines()
            .map(strip_lrc_time)
            .filter(|l| !l.starts_with('[') || parse_lrc_time(l).is_some())
            .collect::<Vec<_>>()
            .join("\n");
        Lyrics {
            synced: timed.then(|| text.trim().to_owned()),
            plain: Some(plain.trim().to_owned()).filter(|p| !p.is_empty()),
            source: Some(source.into()),
        }
    }
}

/// The time of an LRC line like `[01:02.50]text`, in milliseconds.
pub fn parse_lrc_time(line: &str) -> Option<u64> {
    let rest = line.trim_start().strip_prefix('[')?;
    let (t, _) = rest.split_once(']')?;
    let (m, s) = t.split_once(':')?;
    let m: u64 = m.trim().parse().ok()?;
    let s: f64 = s.trim().parse().ok()?;
    (s < 60.0).then(|| m * 60_000 + (s * 1000.0).round() as u64)
}

fn strip_lrc_time(line: &str) -> &str {
    let mut l = line.trim();
    while parse_lrc_time(l).is_some() {
        l = l.split_once(']').map(|(_, r)| r).unwrap_or("").trim_start();
    }
    l
}

#[derive(Deserialize)]
struct LrclibAnswer {
    #[serde(rename = "syncedLyrics")]
    synced: Option<String>,
    #[serde(rename = "plainLyrics")]
    plain: Option<String>,
    #[serde(default)]
    instrumental: bool,
}

/// Remembers LRCLIB answers (and misses) so a song is looked up once.
#[derive(Default)]
pub struct LyricsCache {
    m: Mutex<HashMap<i64, (Instant, Option<Lyrics>)>>,
}

impl LyricsCache {
    pub fn get(&self, id: i64) -> Option<Option<Lyrics>> {
        let m = self.m.lock().unwrap_or_else(|p| p.into_inner());
        m.get(&id)
            .filter(|(t, _)| t.elapsed() < KEEP)
            .map(|(_, l)| l.clone())
    }
    pub fn forget(&self, id: i64) {
        let mut m = self.m.lock().unwrap_or_else(|p| p.into_inner());
        m.remove(&id);
    }
    pub fn put(&self, id: i64, l: Option<Lyrics>) {
        let mut m = self.m.lock().unwrap_or_else(|p| p.into_inner());
        if m.len() > MAX_ITEMS {
            m.clear();
        }
        m.insert(id, (Instant::now(), l));
    }
}

pub async fn lrclib(
    http: &reqwest::Client,
    base: &str,
    artist: &str,
    title: &str,
    album: Option<&str>,
    duration_s: u64,
) -> Option<Lyrics> {
    let mut q = vec![
        ("artist_name", artist.to_owned()),
        ("track_name", title.to_owned()),
        ("duration", duration_s.to_string()),
    ];
    if let Some(a) = album {
        q.push(("album_name", a.to_owned()));
    }
    let url = reqwest::Url::parse_with_params(base, &q).ok()?;
    let r = http.get(url).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    let a: LrclibAnswer = r.json().await.ok()?;
    if a.instrumental {
        return Some(Lyrics {
            synced: None,
            plain: Some("(Instrumental)".into()),
            source: Some("LRCLIB".into()),
        });
    }
    match (a.synced, a.plain) {
        (Some(s), _) if !s.trim().is_empty() => Some(Lyrics::from_text(&s, "LRCLIB")),
        (_, Some(p)) if !p.trim().is_empty() => Some(Lyrics {
            synced: None,
            plain: Some(p.trim().to_owned()),
            source: Some("LRCLIB".into()),
        }),
        _ => None,
    }
}

// ---------- radio ----------

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Station {
    /// Server id: stream at `/api/radio/stream/{id}`.
    pub id: String,
    /// Radio Browser's own id, stable across servers (for favourites).
    pub uuid: String,
    pub name: String,
    pub tags: Vec<String>,
    pub country: Option<String>,
    pub codec: Option<String>,
    pub bitrate: Option<u32>,
    pub homepage: Option<String>,
    /// Server image id: `/api/media/image/{id}`.
    pub image: Option<String>,
}

#[derive(Deserialize)]
struct RbStation {
    stationuuid: String,
    name: String,
    #[serde(default)]
    url_resolved: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    tags: Option<String>,
    #[serde(default)]
    country: Option<String>,
    #[serde(default)]
    codec: Option<String>,
    #[serde(default)]
    bitrate: Option<u32>,
    #[serde(default)]
    homepage: Option<String>,
    #[serde(default)]
    favicon: Option<String>,
    #[serde(default)]
    lastcheckok: Option<u8>,
}

fn non_empty(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

pub fn stations_from(json: &[u8], catalog: &Catalog) -> Vec<Station> {
    let list: Vec<RbStation> = serde_json::from_slice(json).unwrap_or_default();
    list.into_iter()
        .filter(|s| s.lastcheckok != Some(0))
        .filter_map(|s| {
            let url = non_empty(s.url_resolved).or(non_empty(s.url))?;
            let parsed = reqwest::Url::parse(&url).ok()?;
            if !matches!(parsed.scheme(), "http" | "https") {
                return None;
            }
            Some(Station {
                id: catalog.put(&url),
                uuid: s.stationuuid,
                name: s.name.trim().to_owned(),
                tags: s
                    .tags
                    .unwrap_or_default()
                    .split(',')
                    .map(|t| t.trim().to_owned())
                    .filter(|t| !t.is_empty())
                    .take(6)
                    .collect(),
                country: non_empty(s.country),
                codec: non_empty(s.codec),
                bitrate: s.bitrate.filter(|b| *b > 0),
                homepage: non_empty(s.homepage),
                image: non_empty(s.favicon)
                    .filter(|f| f.starts_with("https://") || f.starts_with("http://"))
                    .map(|f| catalog.put(&f)),
            })
        })
        .collect()
}

// ---------- podcasts ----------

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PodcastHit {
    pub title: String,
    pub author: Option<String>,
    /// The RSS feed URL (subscribe with it).
    pub feed: String,
    pub image: Option<String>,
}

#[derive(Deserialize)]
struct ItunesPage {
    #[serde(default)]
    results: Vec<ItunesItem>,
}

#[derive(Deserialize)]
struct ItunesItem {
    #[serde(rename = "collectionName")]
    title: Option<String>,
    #[serde(rename = "artistName")]
    author: Option<String>,
    #[serde(rename = "feedUrl")]
    feed: Option<String>,
    #[serde(rename = "artworkUrl600")]
    image: Option<String>,
}

pub fn podcast_hits(json: &[u8], catalog: &Catalog) -> Vec<PodcastHit> {
    let page: ItunesPage = serde_json::from_slice(json).unwrap_or(ItunesPage { results: vec![] });
    page.results
        .into_iter()
        .filter_map(|r| {
            Some(PodcastHit {
                title: non_empty(r.title)?,
                author: non_empty(r.author),
                feed: non_empty(r.feed).filter(|f| f.starts_with("http"))?,
                image: non_empty(r.image).map(|i| catalog.put(&i)),
            })
        })
        .collect()
}

/// Podcast categories for Browse: Apple's directory genre ids, with names.
pub const PODCAST_GENRES: &[(u32, &str)] = &[
    (1303, "Comedy"),
    (1489, "News"),
    (1488, "True crime"),
    (1324, "Society and culture"),
    (1318, "Technology"),
    (1533, "Science"),
    (1487, "History"),
    (1310, "Music"),
    (1545, "Sports"),
    (1321, "Business"),
    (1512, "Health and fitness"),
    (1304, "Education"),
    (1301, "Arts"),
    (1309, "TV and film"),
    (1483, "Fiction"),
    (1305, "Kids and family"),
    (1502, "Leisure"),
    (1314, "Religion and spirituality"),
];

pub fn genre_name(id: u32) -> Option<&'static str> {
    PODCAST_GENRES
        .iter()
        .find(|(g, _)| *g == id)
        .map(|(_, n)| *n)
}

/// The show ids in Apple's top podcasts chart (its JSON feed), best first.
pub fn chart_ids(json: &[u8]) -> Vec<String> {
    let v: serde_json::Value = serde_json::from_slice(json).unwrap_or_default();
    let entries = match &v["feed"]["entry"] {
        serde_json::Value::Array(a) => a.clone(),
        // A chart with one show has an object, not a list.
        o @ serde_json::Value::Object(_) => vec![o.clone()],
        _ => vec![],
    };
    entries
        .iter()
        .filter_map(|e| e["id"]["attributes"]["im:id"].as_str())
        .filter(|id| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        .map(str::to_owned)
        .collect()
}

/// [podcast_hits] from an id lookup, kept in the chart's order.
pub fn ordered_hits(json: &[u8], ids: &[String], catalog: &Catalog) -> Vec<PodcastHit> {
    #[derive(Deserialize)]
    struct Page {
        #[serde(default)]
        results: Vec<serde_json::Value>,
    }
    let page: Page = serde_json::from_slice(json).unwrap_or(Page { results: vec![] });
    let mut by_id: std::collections::HashMap<String, serde_json::Value> = page
        .results
        .into_iter()
        .filter_map(|r| Some((r["collectionId"].as_u64()?.to_string(), r)))
        .collect();
    let ordered: Vec<serde_json::Value> = ids.iter().filter_map(|id| by_id.remove(id)).collect();
    let body = serde_json::to_vec(&serde_json::json!({ "results": ordered })).unwrap_or_default();
    podcast_hits(&body, catalog)
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Episode {
    /// Stable id from the feed (guid), for progress and "played".
    pub guid: String,
    /// Server id: stream at `/api/podcasts/stream/{id}`.
    pub id: String,
    pub title: String,
    pub published: Option<String>,
    pub duration_s: Option<u64>,
    pub description: Option<String>,
    pub mime: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Feed {
    pub title: String,
    pub author: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
    pub link: Option<String>,
    pub episodes: Vec<Episode>,
}

/// "01:02:03", "62:03" or "3723" seconds.
fn parse_duration(s: &str) -> Option<u64> {
    let parts: Vec<u64> = s
        .trim()
        .split(':')
        .map(|p| p.trim().parse().ok())
        .collect::<Option<_>>()?;
    match parts.as_slice() {
        [s] => Some(*s),
        [m, s] => Some(m * 60 + s),
        [h, m, s] => Some(h * 3600 + m * 60 + s),
        _ => None,
    }
}

/// Plain text from feed HTML: tags removed, entities decoded, short.
fn plain_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            c if !in_tag => out.push(c),
            _ => {}
        }
    }
    let out = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let out = out.split_whitespace().collect::<Vec<_>>().join(" ");
    out.chars().take(1200).collect()
}

type OpenEpisode = Option<(Episode, Option<String>)>;

/// Handles an opening (or self-closing) tag; returns its lowercased name.
fn open_tag(
    e: &quick_xml::events::BytesStart<'_>,
    feed: &mut Feed,
    ep: &mut OpenEpisode,
    catalog: &Catalog,
    saw_channel: &mut bool,
) -> String {
    let name = e.name().as_ref().to_lowercase();
    let attr = |k: &str| {
        e.attributes()
            .flatten()
            .find(|a| a.key.as_ref().eq_ignore_ascii_case(k))
            .and_then(|a| {
                a.normalized_value(quick_xml::XmlVersion::Implicit1_0)
                    .ok()
                    .map(|v| v.to_string())
            })
    };
    match name.as_str() {
        "channel" => *saw_channel = true,
        "item" => *ep = Some((Episode::default(), None)),
        "enclosure" => {
            if let Some((e2, url)) = ep.as_mut() {
                *url = attr("url");
                e2.mime = attr("type");
            }
        }
        "itunes:image" if ep.is_none() && feed.image.is_none() => {
            feed.image = attr("href")
                .filter(|h| h.starts_with("http"))
                .map(|h| catalog.put(&h));
        }
        _ => {}
    }
    name
}

/// Parses an RSS 2.0 podcast feed (with iTunes tags). Episode audio and
/// images go into `catalog`, so apps only ever see server ids.
pub fn parse_feed(xml: &[u8], catalog: &Catalog, max_episodes: usize) -> Result<Feed, String> {
    use quick_xml::Reader;
    use quick_xml::events::Event;

    let mut r = Reader::from_reader(xml);
    r.config_mut().trim_text(false);
    let mut feed = Feed::default();
    let mut path: Vec<String> = Vec::new();
    let mut ep: OpenEpisode = None;
    let mut text = String::new();
    let mut buf = Vec::new();
    let mut saw_channel = false;
    loop {
        match r.read_event_into(&mut buf) {
            Err(e) => return Err(format!("not a valid feed: {e}")),
            Ok(Event::Eof) => break,
            Ok(Event::Start(e)) => {
                let name = open_tag(&e, &mut feed, &mut ep, catalog, &mut saw_channel);
                text.clear();
                path.push(name);
            }
            Ok(Event::Empty(e)) => {
                open_tag(&e, &mut feed, &mut ep, catalog, &mut saw_channel);
            }
            Ok(Event::Text(t)) => {
                text.push_str(&t.xml10_content());
            }
            Ok(Event::CData(t)) => text.push_str(t.as_ref()),
            Ok(Event::GeneralRef(g)) => {
                if let Ok(Some(c)) = g.resolve_char_ref() {
                    text.push(c);
                }
                let name: &str = g.as_ref();
                text.push_str(match name {
                    "amp" => "&",
                    "lt" => "<",
                    "gt" => ">",
                    "quot" => "\"",
                    "apos" => "'",
                    _ => "",
                });
            }
            Ok(Event::End(e)) => {
                let name = e.name().as_ref().to_lowercase();
                let parent = path.iter().rev().nth(1).cloned().unwrap_or_default();
                let t = text.trim().to_owned();
                if let Some((e2, _)) = ep.as_mut() {
                    match name.as_str() {
                        "title" if parent == "item" => e2.title = t.clone(),
                        "guid" => e2.guid = t.clone(),
                        "pubdate" => e2.published = Some(t.clone()),
                        "itunes:duration" => e2.duration_s = parse_duration(&t),
                        "description" | "itunes:summary" | "content:encoded"
                            if e2.description.is_none() && !t.is_empty() =>
                        {
                            e2.description = Some(plain_text(&t))
                        }
                        _ => {}
                    }
                } else if parent == "channel" {
                    match name.as_str() {
                        "title" => feed.title = t.clone(),
                        "itunes:author" => feed.author = Some(t.clone()).filter(|s| !s.is_empty()),
                        "description" => {
                            feed.description = Some(plain_text(&t)).filter(|s| !s.is_empty())
                        }
                        "link" => feed.link = Some(t.clone()).filter(|s| s.starts_with("http")),
                        _ => {}
                    }
                } else if name == "url"
                    && parent == "image"
                    && feed.image.is_none()
                    && t.starts_with("http")
                {
                    feed.image = Some(catalog.put(&t));
                }
                if name == "item"
                    && let Some((mut e2, url)) = ep.take()
                    && let Some(url) = url.filter(|u| u.starts_with("http"))
                    && feed.episodes.len() < max_episodes
                {
                    if e2.guid.is_empty() {
                        e2.guid = url.clone();
                    }
                    if e2.title.is_empty() {
                        e2.title = "Episode".into();
                    }
                    e2.id = catalog.put(&url);
                    feed.episodes.push(e2);
                }
                path.pop();
                text.clear();
            }
            Ok(_) => {}
        }
        buf.clear();
    }
    if !saw_channel || feed.title.is_empty() {
        return Err("not a podcast feed".into());
    }
    Ok(feed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_sound_types_from_addresses() {
        assert_eq!(
            audio_type("https://a.example/ep/1.MP3?x=y.json"),
            Some("audio/mpeg")
        );
        assert_eq!(audio_type("https://a.example/ep.m4a"), Some("audio/mp4"));
        assert_eq!(audio_type("https://a.example/ep"), None);
        assert_eq!(audio_type("https://a.example/feed.xml"), None);
    }

    #[test]
    fn known_pictures_outlive_the_catalog() {
        for (url, id) in [
            (
                "https://i.ytimg.com/vi/abc_DEF-123/hqdefault.jpg",
                "yt-abc_DEF-123",
            ),
            (
                "https://lh3.googleusercontent.com/Ab-c_1=w544-h544-l90-rj",
                "ytm-Ab-c_1",
            ),
            ("https://i.scdn.co/image/ab67", "sp-ab67"),
            (
                "https://i1.sndcdn.com/artworks-x1-t500x500.jpg",
                "sc-artworks-x1-t500x500.jpg",
            ),
            (
                "https://cdn-images.dzcdn.net/images/cover/0f1e/500x500-000000-80-0-0.jpg",
                "dz-0f1e",
            ),
            (
                "https://cdn-images.dzcdn.net/images/artist/0f1e/500x500-000000-80-0-0.jpg",
                "dza-0f1e",
            ),
        ] {
            assert_eq!(Catalog::default().put(url), id);
            // Another catalog, as after a restart.
            assert_eq!(Catalog::default().url(id).as_deref(), Some(url));
        }
        let c = Catalog::default();
        for bad in ["yt-", "yt-a/b", "sc-../x", "sc-a?b", "sp-a#b", "yt-a%2fb"] {
            assert_eq!(c.url(bad), None, "{bad}");
        }
        // Anything else still gets a random id.
        let other = c.put("https://i.scdn.co/image/a/b");
        assert!(!other.contains('-'));
        assert_eq!(
            c.url(&other).as_deref(),
            Some("https://i.scdn.co/image/a/b")
        );
    }

    #[test]
    fn private_addresses_are_refused() {
        for ip in [
            "127.0.0.1",
            "10.1.2.3",
            "192.168.1.10",
            "172.16.0.1",
            "169.254.1.1",
            "100.64.0.1",
            "::1",
            "fe80::1",
            "fd00::1",
            "::ffff:192.168.0.1",
            "0.0.0.0",
        ] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["1.1.1.1", "93.184.216.34", "2606:4700::1111"] {
            assert!(public_ip(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn lrc_parsing() {
        assert_eq!(parse_lrc_time("[01:02.50]Hello"), Some(62_500));
        assert_eq!(parse_lrc_time("[ar:Someone]"), None);
        let l = Lyrics::from_text(
            "[ar:Made Up]\n[00:01.00]Line one\n[00:02.50]Line two",
            "file",
        );
        assert_eq!(l.plain.as_deref(), Some("Line one\nLine two"));
        assert!(l.synced.is_some());
        let p = Lyrics::from_text("Just words\nMore words", "file");
        assert!(p.synced.is_none());
        assert_eq!(p.plain.as_deref(), Some("Just words\nMore words"));
    }

    #[test]
    fn parses_a_podcast_feed() {
        let xml = br#"<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel>
  <title>The Made-Up Hour &amp; Friends</title>
  <link>https://example.com/show</link>
  <description><![CDATA[<p>A show about <b>nothing</b>.</p>]]></description>
  <itunes:author>Sam Example</itunes:author>
  <itunes:image href="https://example.com/cover.jpg"/>
  <item>
    <title>Episode Two</title>
    <guid>ep-2</guid>
    <pubDate>Sun, 06 Dec 2026 10:00:00 GMT</pubDate>
    <itunes:duration>01:02:03</itunes:duration>
    <enclosure url="https://example.com/ep2.mp3" type="audio/mpeg" length="1"/>
  </item>
  <item>
    <title>Episode One</title>
    <itunes:duration>125</itunes:duration>
    <enclosure url="https://example.com/ep1.mp3" type="audio/mpeg"/>
  </item>
  <item><title>No audio</title></item>
</channel></rss>"#;
        let c = Catalog::default();
        let f = parse_feed(xml, &c, 100).unwrap();
        assert_eq!(f.title, "The Made-Up Hour & Friends");
        assert_eq!(f.author.as_deref(), Some("Sam Example"));
        assert_eq!(f.description.as_deref(), Some("A show about nothing ."));
        assert_eq!(
            c.url(f.image.as_deref().unwrap()).as_deref(),
            Some("https://example.com/cover.jpg")
        );
        assert_eq!(f.episodes.len(), 2);
        assert_eq!(f.episodes[0].title, "Episode Two");
        assert_eq!(f.episodes[0].guid, "ep-2");
        assert_eq!(f.episodes[0].duration_s, Some(3723));
        assert_eq!(
            c.url(&f.episodes[0].id).as_deref(),
            Some("https://example.com/ep2.mp3")
        );
        assert_eq!(f.episodes[1].guid, "https://example.com/ep1.mp3");
        assert!(parse_feed(b"<html><body>nope</body></html>", &c, 10).is_err());
    }

    #[test]
    fn stations_and_podcast_hits() {
        let c = Catalog::default();
        let s = stations_from(br#"[{"stationuuid":"u1","name":" Made-Up FM ","url_resolved":"http://stream.example.com/live","tags":"jazz,chill","country":"Nowhere","codec":"MP3","bitrate":128,"lastcheckok":1},
            {"stationuuid":"u2","name":"Broken","url_resolved":"http://x","lastcheckok":0},
            {"stationuuid":"u3","name":"Bad scheme","url_resolved":"rtsp://x"}]"#, &c);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].name, "Made-Up FM");
        assert_eq!(s[0].tags, vec!["jazz", "chill"]);
        assert_eq!(
            c.url(&s[0].id).as_deref(),
            Some("http://stream.example.com/live")
        );
        let h = podcast_hits(br#"{"results":[{"collectionName":"Show","artistName":"Sam","feedUrl":"https://example.com/feed.xml"},{"collectionName":"No feed"}]}"#, &c);
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].feed, "https://example.com/feed.xml");
    }

    #[test]
    fn podcast_chart_keeps_its_order() {
        let c = Catalog::default();
        let ids = chart_ids(br#"{"feed":{"entry":[{"id":{"attributes":{"im:id":"22"}}},{"id":{"attributes":{"im:id":"11"}}},{"id":{"attributes":{"im:id":"bad"}}}]}}"#);
        assert_eq!(ids, vec!["22", "11"]);
        let one = chart_ids(br#"{"feed":{"entry":{"id":{"attributes":{"im:id":"5"}}}}}"#);
        assert_eq!(one, vec!["5"]);
        assert!(chart_ids(b"not json").is_empty());
        let h = ordered_hits(
            br#"{"results":[{"collectionId":11,"collectionName":"Eleven","feedUrl":"https://example.com/11.xml"},{"collectionId":22,"collectionName":"Twenty-two","feedUrl":"https://example.com/22.xml"}]}"#,
            &ids,
            &c,
        );
        assert_eq!(
            h.iter().map(|x| x.title.as_str()).collect::<Vec<_>>(),
            vec!["Twenty-two", "Eleven"]
        );
        assert_eq!(genre_name(1303), Some("Comedy"));
        assert_eq!(genre_name(1), None);
    }
}
