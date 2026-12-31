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
pub const DEFAULTS: &[&str] = &["links", "archive", "jamendo", "ccmixter", "audius", "fma"];

/// Defaults added after the first release, with the seed round that added
/// them, so servers that started earlier get them once too.
pub const LATER_DEFAULTS: &[(u32, &str)] =
    &[(2, "jamendo"), (2, "ccmixter"), (2, "audius"), (2, "fma")];

/// The newest seed round.
pub const SEED: u32 = 2;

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
            "Paste a playlist link from YouTube, Spotify, Deezer, Apple Music or SoundCloud. Copies the song list only and matches it to your music. Without a key in Settings › Services, Spotify and SoundCloud playlists play in their own player.",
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
            "fma",
            "Free Music Archive",
            Kind::Source,
            "Free and Creative Commons music from the Free Music Archive. No account needed to play or save.",
            &["freemusicarchive.org"],
            true,
            vec![],
        ),
        man(
            "soundcloud-free",
            "SoundCloud free downloads",
            Kind::Source,
            "Finds SoundCloud tracks whose artist turned on free downloads, and saves them with the artist's permission. Uses a SoundCloud app's client ID and secret (register one free at soundcloud.com/you/apps).",
            &["soundcloud.com", "sndcdn.com"],
            true,
            vec![
                Field {
                    key: "client_id".into(),
                    label: "Client ID".into(),
                    secret: false,
                    help: Some("From your app at soundcloud.com/you/apps".into()),
                },
                Field {
                    key: "client_secret".into(),
                    label: "Client secret".into(),
                    secret: true,
                    help: None,
                },
            ],
        ),
        man(
            "nextcloud",
            "Nextcloud",
            Kind::Source,
            "Searches the music in your own Nextcloud and plays or saves it. It can be on your home network. Use an app password (Nextcloud › Settings › Security), not your main password.",
            &[],
            true,
            vec![
                Field {
                    key: "url".into(),
                    label: "Nextcloud address".into(),
                    secret: false,
                    help: Some("Such as https://cloud.example.org or http://192.168.1.20".into()),
                },
                Field {
                    key: "user".into(),
                    label: "User name".into(),
                    secret: false,
                    help: None,
                },
                Field {
                    key: "password".into(),
                    label: "App password".into(),
                    secret: true,
                    help: None,
                },
            ],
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
        "fma" => "#FF453A",
        "soundcloud-free" => "#FF7700",
        "nextcloud" => "#0082C9",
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
    i: &Installed,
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
        "fma" => fma(s, m, q).await,
        "soundcloud-free" => soundcloud_free(s, m, i, q).await,
        "nextcloud" => nextcloud(s, i, q).await,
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

// ---------- Free Music Archive ----------

pub const FMA: &str = "https://freemusicarchive.org";

/// One Free Music Archive track: title, artist, page and the address it plays from.
pub type FmaHit = (String, String, Option<String>, String);

fn html_unescape(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Tracks on a search page: each has a `data-track-info='{json}'`.
pub fn fma_hits(html: &str) -> Vec<FmaHit> {
    let mut out = Vec::new();
    for part in html.split("data-track-info='").skip(1) {
        let Some(end) = part.find('\'') else { continue };
        let Ok(v) = serde_json::from_str::<Value>(&part[..end]) else {
            continue;
        };
        let (Some(title), Some(play)) = (
            v.get("title").and_then(Value::as_str),
            v.get("playbackUrl").and_then(Value::as_str),
        ) else {
            continue;
        };
        if !play.starts_with("https://freemusicarchive.org/") {
            continue;
        }
        let artist = v
            .get("artistName")
            .and_then(Value::as_str)
            .map(html_unescape)
            .unwrap_or_else(|| "Unknown artist".into());
        let page = v
            .get("url")
            .and_then(Value::as_str)
            .filter(|u| u.starts_with("https://freemusicarchive.org/"))
            .map(str::to_owned);
        out.push((html_unescape(title), artist, page, play.to_owned()));
        if out.len() >= 20 {
            break;
        }
    }
    out
}

async fn fma(
    s: &AppState,
    m: &Manifest,
    q: &str,
) -> Result<(Vec<Suggestion>, Vec<Lookup>), String> {
    let base = FMA;
    let url = reqwest::Url::parse_with_params(
        &format!("{base}/search"),
        &[("adv", "1"), ("quicksearch", q)],
    )
    .map_err(|_| "bad search")?;
    let html = get_page(&s.inner.open_http, url.as_str())
        .await
        .map_err(|e| format!("Free Music Archive {e}"))?;
    let mut out = Vec::new();
    for (title, artist, page, play) in fma_hits(&html) {
        let mut sug = Suggestion {
            id: String::new(),
            title,
            artist,
            source: "Free Music Archive".into(),
            license: "Creative Commons (see its page)".into(),
            duration_ms: 0,
            page,
            genres: vec![],
            because: "From Free Music Archive".into(),
            has_cover: false,
        };
        sug.id =
            s.inner
                .catalog
                .put_plugin_song(play, None, Some(SongMeta::of(&sug)), m.hosts.clone());
        out.push(sug);
    }
    Ok((
        out,
        vec![lookup("freemusicarchive.org", format!("search: {q}"))],
    ))
}

// ---------- SoundCloud free downloads ----------

/// A SoundCloud track the artist allows downloading: id, title, artist, length (ms), page.
pub type ScHit = (String, String, String, u64, Option<String>);

pub fn soundcloud_downloads(v: &Value) -> Vec<ScHit> {
    v.as_array()
        .or_else(|| v.get("collection").and_then(Value::as_array))
        .into_iter()
        .flatten()
        .filter(|t| {
            t.get("downloadable").and_then(Value::as_bool) == Some(true)
                && t.get("access").and_then(Value::as_str) != Some("blocked")
        })
        .filter_map(|t| {
            let id = t.get("id").and_then(|i| {
                i.as_u64()
                    .map(|n| n.to_string())
                    .or_else(|| i.as_str().map(str::to_owned))
            })?;
            // Numbers, or an urn like soundcloud:tracks:123.
            if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == ':') {
                return None;
            }
            let title = t.get("title")?.as_str()?.trim().to_owned();
            let artist = t
                .pointer("/user/username")
                .and_then(Value::as_str)
                .unwrap_or("Unknown artist")
                .to_owned();
            let page = t
                .get("permalink_url")
                .and_then(Value::as_str)
                .filter(|p| p.starts_with("https://soundcloud.com/"))
                .map(str::to_owned);
            Some((
                id,
                title,
                artist,
                t.get("duration").and_then(Value::as_u64).unwrap_or(0),
                page,
            ))
        })
        .take(20)
        .collect()
}

fn setting<'a>(i: &'a Installed, key: &str) -> Option<&'a str> {
    i.settings
        .get(key)
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
}

async fn soundcloud_free(
    s: &AppState,
    m: &Manifest,
    i: &Installed,
    q: &str,
) -> Result<(Vec<Suggestion>, Vec<Lookup>), String> {
    let (Some(id), Some(secret)) = (setting(i, "client_id"), setting(i, "client_secret")) else {
        // Not set up yet: nothing to search, and not a failure.
        return Ok((vec![], vec![]));
    };
    let key = Key {
        client_id: id.to_owned(),
        client_secret: secret.to_owned(),
    };
    let ep = crate::external::Endpoints::default();
    let http = &s.inner.open_http;
    let t = crate::external::token(http, &format!("{}/oauth/token", ep.soundcloud_auth), &key)
        .await
        .map_err(|e| format!("SoundCloud {e}"))?;
    let url = reqwest::Url::parse_with_params(
        &format!("{}/tracks", ep.soundcloud_api),
        &[
            ("q", q),
            ("limit", "50"),
            ("linked_partitioning", "true"),
            ("access", "playable"),
        ],
    )
    .map_err(|_| "bad search")?;
    let r = http
        .get(url)
        .header(reqwest::header::AUTHORIZATION, format!("OAuth {t}"))
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "SoundCloud didn't answer".to_owned())?;
    if !r.status().is_success() {
        return Err(format!("SoundCloud answered {}", r.status().as_u16()));
    }
    let v: Value = r
        .json()
        .await
        .map_err(|_| "SoundCloud sent something unexpected".to_owned())?;
    let mut out = Vec::new();
    for (tid, title, artist, ms, page) in soundcloud_downloads(&v) {
        let mut sug = Suggestion {
            id: String::new(),
            title,
            artist,
            source: "SoundCloud".into(),
            license: "Free download allowed by the artist".into(),
            duration_ms: ms,
            page,
            genres: vec![],
            because: "From SoundCloud free downloads".into(),
            has_cover: false,
        };
        // The download address answers with a short-lived link to SoundCloud's file servers.
        let dl = format!("{}/tracks/{tid}/download", ep.soundcloud_api);
        let mut hosts = m.hosts.clone();
        if let Some(h) = url::Url::parse(&dl)
            .ok()
            .and_then(|u| u.host_str().map(str::to_owned))
        {
            hosts.push(h);
        }
        sug.id = s.inner.catalog.put_with_access(
            dl,
            None,
            Some(SongMeta::of(&sug)),
            hosts,
            crate::discover::Access {
                auth: Some(format!("OAuth {t}")),
                origin: None,
            },
        );
        out.push(sug);
    }
    Ok((
        out,
        vec![lookup(
            "soundcloud.com",
            format!("search free downloads: {q}"),
        )],
    ))
}

// ---------- Nextcloud ----------

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// The WebDAV search for audio files whose name contains `q`.
pub fn nextcloud_query(user: &str, q: &str) -> String {
    // % and _ are wildcards in a WebDAV "like".
    let q: String = q.chars().filter(|c| *c != '%' && *c != '_').collect();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<d:searchrequest xmlns:d="DAV:">
  <d:basicsearch>
    <d:select><d:prop><d:displayname/><d:getcontenttype/></d:prop></d:select>
    <d:from><d:scope><d:href>/files/{user}</d:href><d:depth>infinity</d:depth></d:scope></d:from>
    <d:where><d:and>
      <d:like><d:prop><d:getcontenttype/></d:prop><d:literal>audio/%</d:literal></d:like>
      <d:like><d:prop><d:displayname/></d:prop><d:literal>%{q}%</d:literal></d:like>
    </d:and></d:where>
    <d:orderby/>
    <d:limit><d:nresults>30</d:nresults></d:limit>
  </d:basicsearch>
</d:searchrequest>"#,
        user = xml_escape(user),
        q = xml_escape(&q),
    )
}

/// Text inside each `<x:tag>` (any namespace prefix).
fn tag_texts<'a>(xml: &'a str, tag: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(start) = rest.find(&format!(":{tag}>")) {
        // Skip closing tags like </d:href>.
        let open = rest[..start].rfind('<').unwrap_or(0);
        let after = &rest[start + tag.len() + 2..];
        if rest[open..].starts_with("</") {
            rest = after;
            continue;
        }
        let Some(end) = after.find("</") else { break };
        out.push(&after[..end]);
        rest = &after[end..];
    }
    out
}

/// Audio files in a WebDAV answer: the path and the title and artist guessed from it.
pub fn nextcloud_files(xml: &str) -> Vec<(String, String, String)> {
    let mut out = Vec::new();
    for resp in xml.split(":response>").filter(|r| r.contains(":href>")) {
        let (Some(href), Some(kind)) = (
            tag_texts(resp, "href").first().copied(),
            tag_texts(resp, "getcontenttype").first().copied(),
        ) else {
            continue;
        };
        if !kind.trim().starts_with("audio/") || !href.starts_with("/remote.php/dav/files/") {
            continue;
        }
        let parts: Vec<String> = href
            .split('/')
            .filter(|p| !p.is_empty())
            .map(|p| html_unescape(&percent_decode(p)))
            .collect();
        let file = parts.last().cloned().unwrap_or_default();
        let stem = file.rsplit_once('.').map_or(file.as_str(), |(a, _)| a);
        // "01 - Song", "01. Song" or "01 Song" → "Song".
        let title = stem
            .trim_start_matches(|c: char| c.is_ascii_digit())
            .trim_start_matches(['.', '-', ' ', '_'])
            .trim();
        let title = if title.is_empty() { stem } else { title };
        // Artist/Album/Song.mp3 under the user's files.
        let artist = if parts.len() >= 7 {
            parts[parts.len() - 3].clone()
        } else {
            "Nextcloud".into()
        };
        out.push((html_unescape(href), title.to_owned(), artist));
    }
    out.truncate(30);
    out
}

fn percent_decode(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={}", s.replace('+', "%2B")).as_bytes())
        .next()
        .map(|(_, v)| v.into_owned())
        .unwrap_or_else(|| s.to_owned())
}

async fn nextcloud(
    s: &AppState,
    i: &Installed,
    q: &str,
) -> Result<(Vec<Suggestion>, Vec<Lookup>), String> {
    let (Some(base), Some(user), Some(pass)) = (
        setting(i, "url"),
        setting(i, "user"),
        setting(i, "password"),
    ) else {
        return Ok((vec![], vec![]));
    };
    let base = url::Url::parse(base.trim_end_matches('/'))
        .map_err(|_| "the Nextcloud address isn't valid".to_owned())?;
    if !matches!(base.scheme(), "http" | "https") || base.host_str().is_none() {
        return Err("the Nextcloud address must start with https:// or http://".into());
    }
    let origin = crate::discover::origin_of(&base);
    let root = base.as_str().trim_end_matches('/').to_owned();
    use base64::Engine;
    let auth = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{user}:{pass}"))
    );
    let r = super::own_client()
        .request(
            reqwest::Method::from_bytes(b"SEARCH").expect("method"),
            format!("{root}/remote.php/dav/"),
        )
        .header(reqwest::header::AUTHORIZATION, &auth)
        .header(reqwest::header::CONTENT_TYPE, "text/xml; charset=utf-8")
        .body(nextcloud_query(user, q))
        .timeout(std::time::Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| "Nextcloud didn't answer".to_owned())?;
    match r.status().as_u16() {
        207 => {}
        401 => return Err("Nextcloud didn't accept the user name or app password".into()),
        n => return Err(format!("Nextcloud answered {n}")),
    }
    let xml = r
        .text()
        .await
        .map_err(|_| "Nextcloud's answer was cut off".to_owned())?;
    let host = base.host_str().unwrap_or("Nextcloud").to_owned();
    let mut out = Vec::new();
    for (href, title, artist) in nextcloud_files(&xml) {
        let Ok(u) = base.join(&href) else { continue };
        if crate::discover::origin_of(&u) != origin {
            continue;
        }
        let mut sug = Suggestion {
            id: String::new(),
            title,
            artist,
            source: "Nextcloud".into(),
            license: "Your own file".into(),
            duration_ms: 0,
            page: None,
            genres: vec![],
            because: "From your Nextcloud".into(),
            has_cover: false,
        };
        sug.id = s.inner.catalog.put_with_access(
            u.to_string(),
            None,
            Some(SongMeta::of(&sug)),
            vec![],
            crate::discover::Access {
                auth: Some(auth.clone()),
                origin: Some(origin.clone()),
            },
        );
        out.push(sug);
    }
    Ok((out, vec![lookup(&host, format!("search your files: {q}"))]))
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
    /// What SoundCloud's Share button copies on a phone.
    SoundCloudShort(String),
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
        "on.soundcloud.com" => segs
            .first()
            .map(|s| (*s).to_owned())
            .filter(token)
            .map(|s| Link::SoundCloudShort(format!("https://on.soundcloud.com/{s}"))),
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
        ..Default::default()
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
    let Some(mut link) = parse_link(url) else {
        return Ok((None, vec![]));
    };
    let http = &s.inner.open_http;
    let mut lookups = Vec::new();
    if let Link::SoundCloudShort(short) = &link {
        lookups.push(lookup("on.soundcloud.com", "where a shared link goes"));
        link = follow_soundcloud(http, short).await?;
    }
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
                player: None,
            }
        }
        Link::YouTube(list) => {
            lookups.push(lookup("www.youtube.com", format!("playlist {list}")));
            // YouTube Music has each song's own name and artist; the plain
            // page is for a playlist it doesn't list.
            let req = crate::external::PlaylistRequest {
                service: "youtube".into(),
                id: list.clone(),
                key: None,
            };
            let ep = crate::external::Endpoints::default();
            match crate::external::playlist(http, &ep, &s.inner.media_catalog, &req).await {
                Ok(p) if !p.songs.is_empty() => Playlist {
                    name: p.title.unwrap_or_else(|| "YouTube playlist".into()),
                    source: "YouTube".into(),
                    items: p
                        .songs
                        .into_iter()
                        .map(|h| fluidmusic_core::import::Item {
                            url: Some(h.url),
                            ms: h.duration_ms,
                            ..item(&h.title, h.artist.as_deref(), None)
                        })
                        .collect(),
                    player: None,
                },
                _ => {
                    let html = get_page(
                        http,
                        &format!("{}/playlist?list={list}", crate::external::YOUTUBE),
                    )
                    .await
                    .map_err(|e| format!("YouTube {e}"))?;
                    let data = crate::external::yt_initial_data(&html)
                        .ok_or("YouTube sent a page FluidMusic can't read")?;
                    Playlist {
                        name: youtube_title(&data).unwrap_or_else(|| "YouTube playlist".into()),
                        source: "YouTube".into(),
                        items: youtube_items(&data),
                        player: None,
                    }
                }
            }
        }
        Link::Spotify { kind, id } if spotify.is_none() => {
            let page = format!("https://open.spotify.com/{kind}/{id}");
            lookups.push(lookup("open.spotify.com", format!("name of {kind} {id}")));
            Playlist {
                name: oembed_title(http, "https://open.spotify.com/oembed", &page)
                    .await
                    .map_err(|e| format!("Spotify {e}"))?,
                source: "Spotify".into(),
                items: vec![],
                player: Some(format!("https://open.spotify.com/embed/{kind}/{id}")),
            }
        }
        Link::SoundCloud(page) if soundcloud.is_none() => {
            lookups.push(lookup("soundcloud.com", "name of a playlist"));
            Playlist {
                name: oembed_title(http, "https://soundcloud.com/oembed", &page)
                    .await
                    .map_err(|e| format!("SoundCloud {e}"))?,
                source: "SoundCloud".into(),
                items: vec![],
                player: soundcloud_player(&page),
            }
        }
        // Turned into the page's own address above.
        Link::SoundCloudShort(_) => return Ok((None, vec![])),
        Link::Spotify { kind, id } => {
            let key = spotify.ok_or("Spotify needs a key")?;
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
                player: None,
            }
        }
        Link::SoundCloud(page) => {
            let key = soundcloud.ok_or("SoundCloud needs a key")?;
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
                player: None,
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
                player: None,
            }
        }
    };
    if p.items.is_empty() && p.player.is_none() {
        return Err(format!("{} sent an empty playlist", p.source));
    }
    Ok((Some(p), lookups))
}

/// The name of a playlist, from the service's public oEmbed address: the
/// official way to show its player elsewhere, with no account or key.
async fn oembed_title(http: &reqwest::Client, base: &str, page: &str) -> Result<String, String> {
    let url = reqwest::Url::parse_with_params(base, &[("format", "json"), ("url", page)])
        .map_err(|_| "bad link".to_owned())?;
    let v = get_json(http, url.as_str()).await.map_err(|e| {
        // They answer 401, 403 or 404 for a playlist that isn't public.
        if ["401", "403", "404"].iter().any(|c| e.ends_with(c)) {
            "can't show that playlist. Make sure it's public".to_owned()
        } else {
            e
        }
    })?;
    v.get("title")
        .and_then(Value::as_str)
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
        .ok_or_else(|| "sent something unexpected".into())
}

/// SoundCloud's own player for a page.
pub fn soundcloud_player(page: &str) -> Option<String> {
    reqwest::Url::parse_with_params(
        "https://w.soundcloud.com/player/",
        &[("url", page), ("show_comments", "false")],
    )
    .ok()
    .map(String::from)
}

/// Where a link from SoundCloud's Share button goes.
async fn follow_soundcloud(http: &reqwest::Client, short: &str) -> Result<Link, String> {
    let r = http
        .get(short)
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "SoundCloud didn't answer".to_owned())?;
    match parse_link(r.url().as_str()) {
        Some(l @ Link::SoundCloud(_)) => Ok(l),
        _ => Err("SoundCloud doesn't know that link".into()),
    }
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
            parse_link("https://on.soundcloud.com/AbC123"),
            Some(Link::SoundCloudShort(_))
        ));
        assert!(
            soundcloud_player("https://soundcloud.com/a/sets/b")
                .unwrap()
                .contains("url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fsets%2Fb")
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

    #[test]
    fn reads_free_music_archive_pages() {
        let html = r#"<div class="play-item" data-track-info='{"id":"1","title":"Harbor Lights","artistName":"Mira Vale &amp; Friends","url":"https:\/\/freemusicarchive.org\/music\/Mira\/x\/","playbackUrl":"https:\/\/freemusicarchive.org\/track\/Harbor_Lights\/stream\/"}'></div>
            <div data-track-info='{"title":"Elsewhere","playbackUrl":"https:\/\/example.org\/x.mp3"}'></div>
            <div data-track-info='not json'></div>"#;
        let hits = fma_hits(html);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].1, "Mira Vale & Friends");
        assert_eq!(
            hits[0].3,
            "https://freemusicarchive.org/track/Harbor_Lights/stream/"
        );
    }

    #[test]
    fn soundcloud_offers_only_free_downloads() {
        let v = json!({ "collection": [
            { "id": 123, "title": "Harbor demo", "downloadable": true, "duration": 1000, "user": { "username": "Okon" }, "permalink_url": "https://soundcloud.com/okon/harbor" },
            { "id": 124, "title": "Not free", "downloadable": false },
            { "id": 125, "title": "Blocked", "downloadable": true, "access": "blocked" } ] });
        let hits = soundcloud_downloads(&v);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].0, "123");
        assert_eq!(hits[0].2, "Okon");
    }

    #[test]
    fn reads_nextcloud_search_answers() {
        let q = nextcloud_query("sam<", "50%_off & more");
        assert!(q.contains("/files/sam&lt;"));
        assert!(q.contains("%50off &amp; more%"));
        let xml = r#"<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">
<d:response><d:href>/remote.php/dav/files/sam/Music/Mira%20Vale/Tidal/01%20-%20Harbor%20Lights.mp3</d:href><d:propstat><d:prop><d:getcontenttype>audio/mpeg</d:getcontenttype></d:prop></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/sam/loose.flac</d:href><d:propstat><d:prop><d:getcontenttype>audio/flac</d:getcontenttype></d:prop></d:propstat></d:response>
<d:response><d:href>/remote.php/dav/files/sam/notes.txt</d:href><d:propstat><d:prop><d:getcontenttype>text/plain</d:getcontenttype></d:prop></d:propstat></d:response>
</d:multistatus>"#;
        let f = nextcloud_files(xml);
        assert_eq!(f.len(), 2);
        assert_eq!(f[0].1, "Harbor Lights");
        assert_eq!(f[0].2, "Mira Vale");
        assert_eq!(f[1].1, "loose");
        assert_eq!(f[1].2, "Nextcloud");
    }

    #[test]
    fn nextcloud_songs_reach_only_their_own_server() {
        let c = crate::discover::Catalog::default();
        let id = c.put_with_access(
            "http://192.168.1.20/remote.php/dav/files/sam/a.mp3".into(),
            None,
            None,
            vec![],
            crate::discover::Access {
                auth: Some("Basic x".into()),
                origin: Some("http://192.168.1.20:80".into()),
            },
        );
        let own =
            reqwest::Url::parse("http://192.168.1.20/remote.php/dav/files/sam/a.mp3").unwrap();
        let other = reqwest::Url::parse("http://192.168.1.21/a.mp3").unwrap();
        assert!(c.may_fetch(&id, &own));
        assert!(!c.may_fetch(&id, &other));
        assert_eq!(
            c.via(&id, &own),
            (crate::discover::Via::Own, Some("Basic x".into()))
        );
        assert_eq!(c.via(&id, &other).0, crate::discover::Via::Allowlist);
    }
}
