//! The plugins that come with FluidMusic. Each uses only the sites in its
//! manifest, and the source plugins only offer songs those sites let anyone
//! download (Creative Commons, public domain, or downloads the artist turned
//! on). Playlist links copies song lists only: no audio is downloaded from
//! streaming services.

use serde_json::Value;

use super::{Field, Installed, Kind, Manifest, Playlist};
use crate::discover::{Lookup, SongMeta, Suggestion};
use crate::external::Key;
use crate::state::AppState;

/// Installed and on the first time a server starts.
pub const DEFAULTS: &[&str] = &["links", "archive"];

pub const DEEZER_API: &str = "https://api.deezer.com";
pub const AUDIUS_API: &str = "https://api.audius.co";
pub const LYRICS_OVH: &str = "https://api.lyrics.ovh";

fn man(
    id: &str,
    name: &str,
    kind: Kind,
    about: &str,
    hosts: &[&str],
    adds_files: bool,
    settings: Vec<Field>,
) -> Manifest {
    Manifest {
        id: id.into(),
        name: name.into(),
        by: "FluidMusic".into(),
        version: "1.0.0".into(),
        kind,
        about: about.into(),
        hosts: hosts.iter().map(|h| (*h).to_owned()).collect(),
        adds_files,
        settings,
    }
}

pub fn catalog() -> Vec<Manifest> {
    vec![
        man(
            "links",
            "Playlist links",
            Kind::Import,
            "Paste a playlist link from YouTube, Spotify, Deezer, Apple Music or SoundCloud. Copies the song list only and matches it to your music. Spotify and SoundCloud links use the keys in Settings › Services.",
            &[
                "youtube.com",
                "deezer.com",
                "spotify.com",
                "music.apple.com",
                "soundcloud.com",
            ],
            false,
            vec![],
        ),
        man(
            "archive",
            "Internet Archive",
            Kind::Source,
            "Search and download public-domain and Creative Commons recordings the archive allows, including live concerts.",
            &["archive.org"],
            true,
            vec![],
        ),
        man(
            "jamendo",
            "Jamendo",
            Kind::Source,
            "Free Creative Commons music. Downloads songs the artist allows, with the license saved in the tags.",
            &["jamendo.com", "api.openverse.org"],
            true,
            vec![],
        ),
        man(
            "ccmixter",
            "ccMixter",
            Kind::Source,
            "Remixes and samples under Creative Commons.",
            &["ccmixter.org", "api.openverse.org"],
            true,
            vec![],
        ),
        man(
            "audius",
            "Audius",
            Kind::Source,
            "Finds tracks on Audius and offers only the ones the artist turned downloads on for.",
            &["audius.co"],
            true,
            vec![],
        ),
        man(
            "lyrics-ovh",
            "Lyrics Plus",
            Kind::Lyrics,
            "Looks for lyrics on lyrics.ovh when a song has none in its file and LRCLIB has none either.",
            &["lyrics.ovh"],
            false,
            vec![],
        ),
    ]
}

pub fn manifest(id: &str) -> Option<Manifest> {
    catalog().into_iter().find(|m| m.id == id)
}

/// The tile colour, like the mockup's.
pub fn color(id: &str) -> String {
    match id {
        "links" => "#5E5CE6",
        "archive" => "#8E8E93",
        "jamendo" => "#34C759",
        "ccmixter" => "#AC8E68",
        "audius" => "#BF5AF2",
        "lyrics-ovh" => "#FF9F0A",
        _ => {
            let h = id
                .bytes()
                .fold(0u32, |a, b| a.wrapping_mul(31).wrapping_add(b as u32));
            return [
                "#0A84FF", "#30B0C7", "#FF453A", "#FF9F0A", "#64D2FF", "#5856D6",
            ][(h % 6) as usize]
                .into();
        }
    }
    .into()
}

fn lookup(to: &str, what: impl Into<String>) -> Lookup {
    Lookup {
        at: crate::sync::now(),
        to: to.into(),
        what: what.into(),
    }
}

async fn get_json(http: &reqwest::Client, url: &str) -> Result<Value, String> {
    let r = http
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    if !r.status().is_success() {
        return Err(format!("answered {}", r.status().as_u16()));
    }
    r.json()
        .await
        .map_err(|_| "sent something unexpected".to_owned())
}

async fn get_page(http: &reqwest::Client, url: &str) -> Result<String, String> {
    let r = http
        .get(url)
        .header(reqwest::header::USER_AGENT, crate::external::UA)
        .header(reqwest::header::ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .header(reqwest::header::COOKIE, "SOCS=CAI")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    if !r.status().is_success() {
        return Err(format!("answered {}", r.status().as_u16()));
    }
    r.text().await.map_err(|_| "was cut off".to_owned())
}

// ---------- sources ----------

pub async fn search(
    s: &AppState,
    m: &Manifest,
    _i: &Installed,
    q: &str,
) -> Result<(Vec<Suggestion>, Vec<Lookup>), String> {
    let cfg = &s.inner.config.discovery;
    let because = format!("Found for “{q}”");
    match m.id.as_str() {
        "archive" => {
            let base = if cfg.archive == "off" {
                crate::discover::ARCHIVE_URL
            } else {
                cfg.archive.as_str()
            };
            let songs =
                crate::discover::archive_search(&s.inner.http, &s.inner.catalog, base, q, 8).await;
            Ok(tag(
                songs,
                "Internet Archive",
                vec![lookup("archive.org", format!("search: {q}"))],
            ))
        }
        "jamendo" | "ccmixter" => {
            let songs = crate::discover::openverse_from(
                &s.inner.http,
                &s.inner.catalog,
                &cfg.endpoint,
                q,
                &because,
                30_000,
                &m.id,
            )
            .await;
            Ok(tag(
                songs,
                &m.name,
                vec![lookup(
                    "api.openverse.org",
                    format!("search {}: {q}", m.name),
                )],
            ))
        }
        "audius" => audius(s, m, q).await,
        _ => Err("unknown plugin".into()),
    }
}

fn tag(
    mut songs: Vec<Suggestion>,
    name: &str,
    lookups: Vec<Lookup>,
) -> (Vec<Suggestion>, Vec<Lookup>) {
    for x in &mut songs {
        x.because = format!("From {name}");
    }
    (songs, lookups)
}

/// Audius tracks the artist allows downloading, from an audius.co node.
/// One downloadable Audius track: id, title, artist, length (ms), page and artwork.
pub type AudiusHit = (String, String, String, u64, Option<String>, Option<String>);

pub fn audius_hits(v: &Value) -> Vec<AudiusHit> {
    v.get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|t| {
            t.get("is_downloadable")
                .or_else(|| t.get("downloadable"))
                .and_then(Value::as_bool)
                == Some(true)
                && t.get("is_streamable").and_then(Value::as_bool) != Some(false)
        })
        .filter_map(|t| {
            let id = t.get("id")?.as_str()?.to_owned();
            if !id.chars().all(|c| c.is_ascii_alphanumeric()) {
                return None;
            }
            let title = t.get("title")?.as_str()?.to_owned();
            let artist = t
                .pointer("/user/name")
                .and_then(Value::as_str)
                .unwrap_or("Unknown artist")
                .to_owned();
            let secs = t.get("duration").and_then(Value::as_u64).unwrap_or(0);
            let page = t
                .get("permalink")
                .and_then(Value::as_str)
                .map(|p| format!("https://audius.co{p}"));
            let art = t
                .pointer("/artwork/480x480")
                .and_then(Value::as_str)
                .map(str::to_owned);
            Some((id, title, artist, secs * 1000, page, art))
        })
        .take(20)
        .collect()
}

async fn audius(
    s: &AppState,
    m: &Manifest,
    q: &str,
) -> Result<(Vec<Suggestion>, Vec<Lookup>), String> {
    let http = &s.inner.open_http;
    let mut lookups = vec![lookup("api.audius.co", "which node to use")];
    let nodes = get_json(http, AUDIUS_API)
        .await
        .map_err(|e| format!("Audius {e}"))?;
    let node = nodes
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .find(|n| super::wasm::url_allowed(n, &m.hosts))
        .ok_or("Audius sent no node to use")?
        .trim_end_matches('/')
        .to_owned();
    let host = url::Url::parse(&node)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_default();
    lookups.push(lookup(&host, format!("search: {q}")));
    let url = reqwest::Url::parse_with_params(
        &format!("{node}/v1/tracks/search"),
        &[("query", q), ("app_name", "FluidMusic")],
    )
    .map_err(|_| "bad search")?;
    let v = get_json(http, url.as_str())
        .await
        .map_err(|e| format!("Audius {e}"))?;
    let mut out = Vec::new();
    for (id, title, artist, ms, page, art) in audius_hits(&v) {
        let mut sug = Suggestion {
            id: String::new(),
            title,
            artist,
            source: "Audius".into(),
            license: "Download allowed by the artist".into(),
            duration_ms: ms,
            page,
            genres: vec![],
            because: "From Audius".into(),
            has_cover: art.is_some(),
        };
        let stream = format!("{node}/v1/tracks/{id}/stream?app_name=FluidMusic");
        let cover = art.filter(|a| a.starts_with("https://"));
        // Audius serves audio and art from its content nodes, wherever they are.
        let mut hosts = m.hosts.clone();
        for u in [Some(&stream), cover.as_ref()].into_iter().flatten() {
            if let Some(h) = url::Url::parse(u)
                .ok()
                .and_then(|x| x.host_str().map(str::to_owned))
            {
                hosts.push(h);
            }
        }
        sug.has_cover = cover.is_some();
        sug.id = s
            .inner
            .catalog
            .put_plugin_song(stream, cover, Some(SongMeta::of(&sug)), hosts);
        out.push(sug);
    }
    Ok((out, lookups))
}

// ---------- playlist links ----------

/// What a link points at, for the services Playlist links knows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Link {
    Deezer {
        kind: &'static str,
        id: String,
    },
    YouTube(String),
    Spotify {
        kind: &'static str,
        id: String,
    },
    SoundCloud(String),
    /// Any other page (Apple Music): its schema.org track list.
    Page(String),
}

pub fn parse_link(raw: &str) -> Option<Link> {
    let u = url::Url::parse(raw.trim()).ok()?;
    if u.scheme() != "https" {
        return None;
    }
    let host = u
        .host_str()?
        .trim_start_matches("www.")
        .trim_start_matches("m.")
        .to_ascii_lowercase();
    let segs: Vec<&str> = u
        .path_segments()
        .map(|s| s.filter(|x| !x.is_empty()).collect())
        .unwrap_or_default();
    let after = |name: &str| {
        segs.iter()
            .position(|s| *s == name)
            .and_then(|i| segs.get(i + 1))
            .map(|s| (*s).to_owned())
    };
    let digits = |s: &String| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
    let token = |s: &String| {
        !s.is_empty()
            && s.len() <= 64
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    };
    match host.as_str() {
        "deezer.com" => {
            for kind in ["playlist", "album"] {
                if let Some(id) = after(kind).filter(digits) {
                    return Some(Link::Deezer {
                        kind: if kind == "album" { "album" } else { "playlist" },
                        id,
                    });
                }
            }
            None
        }
        "youtube.com" | "music.youtube.com" => u
            .query_pairs()
            .find(|(k, _)| k == "list")
            .map(|(_, v)| v.into_owned())
            .filter(token)
            .map(Link::YouTube),
        "open.spotify.com" => {
            for kind in ["playlist", "album"] {
                if let Some(id) = after(kind).filter(token) {
                    return Some(Link::Spotify {
                        kind: if kind == "album" { "album" } else { "playlist" },
                        id,
                    });
                }
            }
            None
        }
        "soundcloud.com" => (segs.len() >= 2)
            .then(|| Link::SoundCloud(format!("https://soundcloud.com{}", u.path()))),
        "music.apple.com" => Some(Link::Page(raw.trim().to_owned())),
        _ => None,
    }
}

fn item(title: &str, artist: Option<&str>, album: Option<&str>) -> fluidmusic_core::import::Item {
    fluidmusic_core::import::Item {
        title: title.trim().to_owned(),
        artist: artist
            .map(|a| a.trim().to_owned())
            .filter(|a| !a.is_empty()),
        album: album.map(|a| a.trim().to_owned()).filter(|a| !a.is_empty()),
    }
}

/// A Deezer playlist or album from its public API (no key needed).
pub fn deezer_items(v: &Value) -> Vec<fluidmusic_core::import::Item> {
    let album = v
        .get("title")
        .and_then(Value::as_str)
        .filter(|_| v.get("record_type").is_some());
    let list = v.pointer("/tracks/data").or_else(|| v.get("data"));
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|t| {
            Some(item(
                t.get("title")?.as_str()?,
                t.pointer("/artist/name").and_then(Value::as_str),
                t.pointer("/album/title").and_then(Value::as_str).or(album),
            ))
        })
        .collect()
}

/// Every `playlistVideoRenderer` in a YouTube playlist page's data.
pub fn youtube_items(data: &Value) -> Vec<fluidmusic_core::import::Item> {
    fn walk(v: &Value, out: &mut Vec<fluidmusic_core::import::Item>) {
        match v {
            Value::Object(o) => {
                if let Some(r) = o.get("playlistVideoRenderer")
                    && let Some(t) = r
                        .pointer("/title/runs/0/text")
                        .or_else(|| r.pointer("/title/simpleText"))
                        .and_then(Value::as_str)
                {
                    let by = r
                        .pointer("/shortBylineText/runs/0/text")
                        .and_then(Value::as_str);
                    // Music uploads are often "Artist - Title".
                    let (artist, title) = match (by, t.split_once(" - ")) {
                        (Some(b), Some((a, rest)))
                            if b.ends_with("- Topic")
                                || b.to_lowercase().contains(&a.to_lowercase()) =>
                        {
                            (Some(a), rest)
                        }
                        (Some(b), _) => (Some(b.trim_end_matches(" - Topic")), t),
                        (None, Some((a, rest))) => (Some(a), rest),
                        (None, None) => (None, t),
                    };
                    out.push(item(title, artist, None));
                    return;
                }
                for x in o.values() {
                    walk(x, out);
                }
            }
            Value::Array(a) => a.iter().for_each(|x| walk(x, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(data, &mut out);
    out
}

fn youtube_title(data: &Value) -> Option<String> {
    data.pointer("/metadata/playlistMetadataRenderer/title")
        .or_else(|| data.pointer("/header/playlistHeaderRenderer/title/simpleText"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

/// The schema.org track list on a page (Apple Music and others).
pub fn jsonld_playlist(html: &str) -> Option<(String, Vec<fluidmusic_core::import::Item>)> {
    let mut rest = html;
    while let Some(i) = rest.find("application/ld+json") {
        rest = &rest[i..];
        let start = rest.find('>')? + 1;
        let end = rest[start..].find("</script>")? + start;
        let body = &rest[start..end];
        rest = &rest[end..];
        let Ok(v) = serde_json::from_str::<Value>(body) else {
            continue;
        };
        let candidates: Vec<&Value> = match &v {
            Value::Array(a) => a.iter().collect(),
            x => vec![x],
        };
        for c in candidates {
            let ty = c.get("@type").and_then(Value::as_str).unwrap_or("");
            if !matches!(ty, "MusicPlaylist" | "MusicAlbum") {
                continue;
            }
            let name = c
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Imported playlist")
                .to_owned();
            let album = (ty == "MusicAlbum").then_some(name.as_str());
            let album_artist = c
                .pointer("/byArtist/name")
                .or_else(|| c.pointer("/byArtist/0/name"))
                .and_then(Value::as_str);
            let tracks = c
                .get("track")
                .map(|t| t.get("itemListElement").unwrap_or(t));
            let items: Vec<_> = tracks
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|t| {
                    let t = t.get("item").unwrap_or(t);
                    let artist = t
                        .pointer("/byArtist/name")
                        .or_else(|| t.pointer("/byArtist/0/name"))
                        .and_then(Value::as_str)
                        .or(album_artist);
                    Some(item(
                        t.get("name")?.as_str()?,
                        artist,
                        t.pointer("/inAlbum/name").and_then(Value::as_str).or(album),
                    ))
                })
                .collect();
            if !items.is_empty() {
                return Some((name, items));
            }
        }
    }
    None
}

/// A Spotify playlist or album page of tracks.
pub fn spotify_items(v: &Value) -> Vec<fluidmusic_core::import::Item> {
    let album = v
        .get("name")
        .and_then(Value::as_str)
        .filter(|_| v.get("album_type").is_some());
    v.pointer("/tracks/items")
        .or_else(|| v.get("items"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|x| {
            let t = x.get("track").filter(|t| t.is_object()).unwrap_or(x);
            Some(item(
                t.get("name")?.as_str()?,
                t.pointer("/artists/0/name").and_then(Value::as_str),
                t.pointer("/album/name").and_then(Value::as_str).or(album),
            ))
        })
        .collect()
}

pub async fn import(
    s: &AppState,
    m: &Manifest,
    url: &str,
    spotify: Option<&Key>,
    soundcloud: Option<&Key>,
) -> Result<(Option<Playlist>, Vec<Lookup>), String> {
    if m.id != "links" {
        return Ok((None, vec![]));
    }
    let Some(link) = parse_link(url) else {
        return Ok((None, vec![]));
    };
    let http = &s.inner.open_http;
    let mut lookups = Vec::new();
    let p = match link {
        Link::Deezer { kind, id } => {
            lookups.push(lookup("api.deezer.com", format!("{kind} {id}")));
            let mut v = get_json(http, &format!("{DEEZER_API}/{kind}/{id}"))
                .await
                .map_err(|e| format!("Deezer {e}"))?;
            if let Some(err) = v.pointer("/error/message").and_then(Value::as_str) {
                return Err(format!("Deezer says: {err}"));
            }
            let name = v
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Deezer playlist")
                .to_owned();
            let mut items = deezer_items(&v);
            // Long playlists come in pages.
            for _ in 0..20 {
                let Some(next) = v
                    .pointer("/tracks/next")
                    .or_else(|| v.get("next"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                else {
                    break;
                };
                if !next.starts_with(DEEZER_API) {
                    break;
                }
                v = get_json(http, &next)
                    .await
                    .map_err(|e| format!("Deezer {e}"))?;
                items.extend(deezer_items(&v));
            }
            Playlist {
                name,
                source: "Deezer".into(),
                items,
            }
        }
        Link::YouTube(list) => {
            lookups.push(lookup("www.youtube.com", format!("playlist {list}")));
            let html = get_page(
                http,
                &format!("{}/playlist?list={list}", crate::external::YOUTUBE),
            )
            .await
            .map_err(|e| format!("YouTube {e}"))?;
            let data = crate::external::yt_initial_data(&html)
                .ok_or("YouTube sent a page FluidMusic can't read")?;
            let items = youtube_items(&data);
            Playlist {
                name: youtube_title(&data).unwrap_or_else(|| "YouTube playlist".into()),
                source: "YouTube".into(),
                items,
            }
        }
        Link::Spotify { kind, id } => {
            let key = spotify.ok_or("Spotify links need your Spotify client ID and secret. Add them in Settings › Services › Spotify")?;
            lookups.push(lookup("api.spotify.com", format!("{kind} {id}")));
            let t = crate::external::token(
                http,
                &format!("{}/api/token", crate::external::SPOTIFY_ACCOUNTS),
                key,
            )
            .await
            .map_err(|e| format!("Spotify {e}"))?;
            let mut v = auth_json(
                http,
                &format!("{}/v1/{kind}s/{id}", crate::external::SPOTIFY_API),
                &format!("Bearer {t}"),
            )
            .await
            .map_err(|e| format!("Spotify {e}"))?;
            let name = v
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Spotify playlist")
                .to_owned();
            let album_name = (kind == "album").then(|| name.clone());
            let mut items = spotify_items(&v);
            for _ in 0..50 {
                let Some(next) = v
                    .pointer("/tracks/next")
                    .or_else(|| v.get("next"))
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                else {
                    break;
                };
                if !next.starts_with(crate::external::SPOTIFY_API) {
                    break;
                }
                v = auth_json(http, &next, &format!("Bearer {t}"))
                    .await
                    .map_err(|e| format!("Spotify {e}"))?;
                let mut more = spotify_items(&v);
                if let Some(a) = &album_name {
                    more.iter_mut()
                        .for_each(|i| i.album = i.album.clone().or(Some(a.clone())));
                }
                items.extend(more);
            }
            Playlist {
                name,
                source: "Spotify".into(),
                items,
            }
        }
        Link::SoundCloud(page) => {
            let key = soundcloud.ok_or("SoundCloud links need your SoundCloud client ID and secret. Add them in Settings › Services › SoundCloud")?;
            lookups.push(lookup("api.soundcloud.com", "playlist link"));
            let t = crate::external::token(
                http,
                &format!("{}/oauth/token", crate::external::SOUNDCLOUD_AUTH),
                key,
            )
            .await
            .map_err(|e| format!("SoundCloud {e}"))?;
            let url = reqwest::Url::parse_with_params(
                &format!("{}/resolve", crate::external::SOUNDCLOUD_API),
                &[("url", page.as_str())],
            )
            .map_err(|_| "bad link")?;
            let v = auth_json(http, url.as_str(), &format!("OAuth {t}"))
                .await
                .map_err(|e| format!("SoundCloud {e}"))?;
            let name = v
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("SoundCloud playlist")
                .to_owned();
            let items = v
                .get("tracks")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|t| {
                    Some(item(
                        t.get("title")?.as_str()?,
                        t.pointer("/user/username").and_then(Value::as_str),
                        None,
                    ))
                })
                .collect();
            Playlist {
                name,
                source: "SoundCloud".into(),
                items,
            }
        }
        Link::Page(page) => {
            let host = url::Url::parse(&page)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .unwrap_or_default();
            lookups.push(lookup(&host, "playlist page"));
            let html = get_page(http, &page)
                .await
                .map_err(|e| format!("{host} {e}"))?;
            let (name, items) = jsonld_playlist(&html).ok_or_else(|| {
                format!("{host} sent a page without a song list FluidMusic can read")
            })?;
            Playlist {
                name,
                source: "Apple Music".into(),
                items,
            }
        }
    };
    if p.items.is_empty() {
        return Err(format!("{} sent an empty playlist", p.source));
    }
    Ok((Some(p), lookups))
}

async fn auth_json(http: &reqwest::Client, url: &str, auth: &str) -> Result<Value, String> {
    let r = http
        .get(url)
        .header(reqwest::header::AUTHORIZATION, auth)
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "didn't answer".to_owned())?;
    match r.status().as_u16() {
        200..=299 => r
            .json()
            .await
            .map_err(|_| "sent something unexpected".to_owned()),
        404 => Err("can't find that playlist (it may be private)".into()),
        401 | 403 => Err("won't share that playlist with your key".into()),
        c => Err(format!("answered {c}")),
    }
}

// ---------- lyrics ----------

pub async fn lyrics(
    s: &AppState,
    m: &Manifest,
    title: &str,
    artist: &str,
) -> Result<(Option<String>, Vec<Lookup>), String> {
    if m.id != "lyrics-ovh" {
        return Ok((None, vec![]));
    }
    let enc = |x: &str| {
        url::form_urlencoded::byte_serialize(x.as_bytes())
            .collect::<String>()
            .replace('+', "%20")
    };
    let lookups = vec![lookup("api.lyrics.ovh", format!("{artist} – {title}"))];
    let r = s
        .inner
        .open_http
        .get(format!("{LYRICS_OVH}/v1/{}/{}", enc(artist), enc(title)))
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|_| "lyrics.ovh didn't answer".to_owned())?;
    if r.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok((None, lookups));
    }
    if !r.status().is_success() {
        return Err(format!("lyrics.ovh answered {}", r.status().as_u16()));
    }
    let v: Value = r
        .json()
        .await
        .map_err(|_| "lyrics.ovh sent something unexpected".to_owned())?;
    Ok((
        v.get("lyrics")
            .and_then(Value::as_str)
            .map(|t| t.replace("\r\n", "\n").trim().to_owned()),
        lookups,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn the_catalog_is_valid() {
        for m in catalog() {
            m.check().unwrap_or_else(|e| panic!("{}: {e}", m.id));
        }
        for d in DEFAULTS {
            assert!(manifest(d).is_some());
        }
    }

    #[test]
    fn links_it_knows() {
        assert_eq!(
            parse_link("https://www.deezer.com/en/playlist/908622995"),
            Some(Link::Deezer {
                kind: "playlist",
                id: "908622995".into()
            })
        );
        assert_eq!(
            parse_link("https://www.deezer.com/album/302127"),
            Some(Link::Deezer {
                kind: "album",
                id: "302127".into()
            })
        );
        assert_eq!(
            parse_link(
                "https://music.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG"
            ),
            Some(Link::YouTube("PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG".into()))
        );
        assert_eq!(
            parse_link("https://www.youtube.com/watch?v=abc&list=PL1234"),
            Some(Link::YouTube("PL1234".into()))
        );
        assert_eq!(
            parse_link("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x"),
            Some(Link::Spotify {
                kind: "playlist",
                id: "37i9dQZF1DXcBWIGoYBM5M".into()
            })
        );
        assert_eq!(
            parse_link("https://soundcloud.com/mira-vale/sets/tidal"),
            Some(Link::SoundCloud(
                "https://soundcloud.com/mira-vale/sets/tidal".into()
            ))
        );
        assert!(matches!(
            parse_link("https://music.apple.com/us/playlist/x/pl.123"),
            Some(Link::Page(_))
        ));
        assert_eq!(parse_link("http://www.deezer.com/playlist/1"), None);
        assert_eq!(parse_link("https://example.org/playlist/1"), None);
        assert_eq!(
            parse_link("https://www.youtube.com/playlist?list=bad%20id"),
            None
        );
    }

    #[test]
    fn reads_deezer_spotify_youtube_and_page_lists() {
        let d = json!({ "title": "Tidal", "tracks": { "data": [
            { "title": "Harbor Lights", "artist": { "name": "Mira Vale" }, "album": { "title": "Tidal" } },
            { "title": "Low Tide", "artist": { "name": "Mira Vale" }, "album": { "title": "Tidal" } } ] } });
        let items = deezer_items(&d);
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].artist.as_deref(), Some("Mira Vale"));

        let sp = json!({ "name": "Mix", "tracks": { "items": [
            { "track": { "name": "Paper Moons", "artists": [{ "name": "Juniper" }], "album": { "name": "Paper" } } },
            { "track": null } ] } });
        let items = spotify_items(&sp);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].album.as_deref(), Some("Paper"));

        let yt = json!({ "metadata": { "playlistMetadataRenderer": { "title": "Evening" } }, "contents": [ { "x": [
            { "playlistVideoRenderer": { "title": { "runs": [{ "text": "Mira Vale - Harbor Lights (Official Audio)" }] }, "shortBylineText": { "runs": [{ "text": "Mira Vale" }] } } },
            { "playlistVideoRenderer": { "title": { "runs": [{ "text": "Low Tide" }] }, "shortBylineText": { "runs": [{ "text": "Mira Vale - Topic" }] } } } ] } ] });
        let items = youtube_items(&yt);
        assert_eq!(youtube_title(&yt).as_deref(), Some("Evening"));
        assert_eq!(items[0].title, "Harbor Lights (Official Audio)");
        assert_eq!(items[0].artist.as_deref(), Some("Mira Vale"));
        assert_eq!(items[1].artist.as_deref(), Some("Mira Vale"));

        let page = r#"<html><script type="application/ld+json">{"@type":"MusicPlaylist","name":"Late Night","track":[{"@type":"MusicRecording","name":"Harbor Lights","byArtist":{"@type":"MusicGroup","name":"Mira Vale"}},{"@type":"MusicRecording","name":"Paper Moons","byArtist":[{"name":"Juniper"}]}]}</script></html>"#;
        let (name, items) = jsonld_playlist(page).unwrap();
        assert_eq!(name, "Late Night");
        assert_eq!(items[1].artist.as_deref(), Some("Juniper"));
        assert!(jsonld_playlist("<html></html>").is_none());
    }

    #[test]
    fn audius_offers_only_downloadable_tracks() {
        let v = json!({ "data": [
            { "id": "D8x2", "title": "Harbor Lights", "user": { "name": "Mira Vale" }, "duration": 200, "is_downloadable": true, "permalink": "/mira/harbor" },
            { "id": "Q1", "title": "Not for download", "user": { "name": "Juniper" }, "duration": 100, "is_downloadable": false },
            { "id": "../x", "title": "Bad id", "is_downloadable": true } ] });
        let hits = audius_hits(&v);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].3, 200_000);
        assert_eq!(hits[0].4.as_deref(), Some("https://audius.co/mira/harbor"));
    }
}
