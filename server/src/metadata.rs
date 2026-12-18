//! Finds a song's details online, on as many services as are available, for
//! the song editor: MusicBrainz, iTunes, Deezer, TheAudioDB and LRCLIB with
//! no setup, and Last.fm, Discogs and AcoustID (identifies a song by its
//! sound) when the server has their keys.
//!
//! Only the search words are sent (and, for AcoustID, a fingerprint of the
//! sound). Every service is asked at once and given a few seconds; one that
//! is slow or down is reported and the others still answer. Every request is
//! returned to the app as a lookup so it can be listed under Privacy.

use std::path::Path;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path as UrlPath, Query, State};
use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::Admin;
use crate::discover::Lookup;
use crate::error::{ApiError, ApiResult};
use crate::library;
use crate::media::lookup;
use crate::state::AppState;

const WAIT: Duration = Duration::from_secs(10);
const PER_SOURCE: usize = 8;

/// One possible set of details for a song.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Found {
    /// The service it came from, as shown to people ("MusicBrainz", "Deezer"…).
    pub source: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<u16>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub genre: Option<String>,
    pub duration_ms: Option<u64>,
    /// A picture of the cover (shown in the app; nothing is saved from it).
    /// In the API's answer: an id for `/api/media/image/{id}`.
    pub cover: Option<String>,
    /// The song's page on that service.
    pub link: Option<String>,
    /// A MusicBrainz release id, for saving the album cover.
    pub release: Option<String>,
    /// How well it matches what was searched for, 0–100.
    pub score: u32,
    /// From the song's own source (the page it was downloaded from).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub from_source: bool,
}

/// What each service said.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SourceStatus {
    pub source: String,
    pub found: usize,
    pub error: Option<String>,
}

#[derive(Deserialize)]
pub struct LookupQuery {
    /// What to search for. Empty: the song's title and artist (or its file name).
    #[serde(default)]
    pub q: Option<String>,
}

struct Search {
    title: String,
    artist: Option<String>,
    /// Free text: what people typed, or "artist title".
    text: String,
    typed: bool,
}

fn clean(s: &str, max: usize) -> String {
    s.chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_owned()
}

/// Lowercase words, for comparing.
fn words(s: &str) -> Vec<String> {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_owned)
        .collect()
}

/// How much of what was searched for a result covers (0–100), title first.
pub fn score(f: &Found, wanted_title: &str, wanted_artist: Option<&str>, text: &str) -> u32 {
    let overlap = |want: &[String], have: &str| -> f64 {
        if want.is_empty() {
            return 1.0;
        }
        let have = words(have);
        want.iter().filter(|w| have.contains(w)).count() as f64 / want.len() as f64
    };
    let all = format!(
        "{} {} {}",
        f.title,
        f.artist.as_deref().unwrap_or(""),
        f.album.as_deref().unwrap_or("")
    );
    let t = overlap(&words(wanted_title), &f.title);
    let a = wanted_artist.map_or(0.5, |a| {
        overlap(&words(a), f.artist.as_deref().unwrap_or(""))
    });
    let x = overlap(&words(text), &all);
    let mut s = 0.5 * t + 0.25 * a + 0.25 * x;
    // Details people want filled in count a little.
    let filled = [
        f.album.is_some(),
        f.year.is_some(),
        f.genre.is_some(),
        f.cover.is_some(),
    ]
    .iter()
    .filter(|b| **b)
    .count();
    s = s * 0.9 + 0.025 * filled as f64;
    (s * 100.0).round().clamp(0.0, 100.0) as u32
}

fn year_of(s: Option<&str>) -> Option<u16> {
    s.and_then(|d| d.trim().get(..4))
        .and_then(|y| y.parse().ok())
        .filter(|y| (1000..3000).contains(y))
}

fn non_empty(s: Option<&str>) -> Option<String> {
    s.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

// ---------- the services ----------

pub fn parse_musicbrainz(body: &[u8]) -> Vec<Found> {
    library::candidates(body)
        .into_iter()
        .map(|c| Found {
            source: "MusicBrainz".into(),
            title: c.title,
            artist: c.artist,
            album: c.album,
            album_artist: c.album_artist,
            year: c.year,
            track_no: c.track_no,
            disc_no: c.disc_no,
            cover: c
                .release
                .as_ref()
                .map(|r| format!("{}/{r}/front-250", library::COVER_ART)),
            link: c
                .release
                .as_ref()
                .map(|r| format!("https://musicbrainz.org/release/{r}")),
            release: c.release,
            ..Found::default()
        })
        .collect()
}

pub fn parse_itunes(body: &[u8]) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["kind"].as_str().is_none_or(|k| k == "song"))
        .filter_map(|r| {
            Some(Found {
                source: "iTunes".into(),
                title: non_empty(r["trackName"].as_str())?,
                artist: non_empty(r["artistName"].as_str()),
                album: non_empty(r["collectionName"].as_str()),
                album_artist: non_empty(r["collectionArtistName"].as_str()),
                year: year_of(r["releaseDate"].as_str()),
                track_no: r["trackNumber"]
                    .as_u64()
                    .and_then(|n| u32::try_from(n).ok()),
                disc_no: r["discNumber"].as_u64().and_then(|n| u32::try_from(n).ok()),
                genre: non_empty(r["primaryGenreName"].as_str()),
                duration_ms: r["trackTimeMillis"].as_u64(),
                cover: r["artworkUrl100"]
                    .as_str()
                    .map(|u| u.replace("100x100bb", "600x600bb")),
                link: non_empty(r["trackViewUrl"].as_str()),
                ..Found::default()
            })
        })
        .collect()
}

pub fn parse_deezer(body: &[u8]) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            Some(Found {
                source: "Deezer".into(),
                title: non_empty(r["title"].as_str())?,
                artist: non_empty(r["artist"]["name"].as_str()),
                album: non_empty(r["album"]["title"].as_str()),
                duration_ms: r["duration"].as_u64().map(|s| s * 1000),
                cover: non_empty(r["album"]["cover_big"].as_str())
                    .or_else(|| non_empty(r["album"]["cover_medium"].as_str())),
                link: non_empty(r["link"].as_str()),
                ..Found::default()
            })
        })
        .collect()
}

pub fn parse_audiodb(body: &[u8]) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v["track"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let num = |k: &str| r[k].as_str().and_then(|s| s.trim().parse::<u64>().ok());
            Some(Found {
                source: "TheAudioDB".into(),
                title: non_empty(r["strTrack"].as_str())?,
                artist: non_empty(r["strArtist"].as_str()),
                album: non_empty(r["strAlbum"].as_str()),
                genre: non_empty(r["strGenre"].as_str()),
                track_no: num("intTrackNumber")
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|n| *n > 0),
                disc_no: num("intCD")
                    .and_then(|n| u32::try_from(n).ok())
                    .filter(|n| *n > 0),
                duration_ms: num("intDuration").filter(|n| *n > 0),
                cover: non_empty(r["strTrackThumb"].as_str()),
                link: non_empty(r["idTrack"].as_str())
                    .map(|id| format!("https://www.theaudiodb.com/track/{id}")),
                ..Found::default()
            })
        })
        .collect()
}

pub fn parse_lrclib(body: &[u8]) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            Some(Found {
                source: "LRCLIB".into(),
                title: non_empty(r["trackName"].as_str())?,
                artist: non_empty(r["artistName"].as_str()),
                album: non_empty(r["albumName"].as_str()),
                duration_ms: r["duration"].as_f64().map(|s| (s * 1000.0) as u64),
                ..Found::default()
            })
        })
        .collect()
}

pub fn parse_lastfm(body: &[u8]) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v["results"]["trackmatches"]["track"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            Some(Found {
                source: "Last.fm".into(),
                title: non_empty(r["name"].as_str())?,
                artist: non_empty(r["artist"].as_str()),
                cover: r["image"]
                    .as_array()
                    .and_then(|a| a.last())
                    .and_then(|i| non_empty(i["#text"].as_str())),
                link: non_empty(r["url"].as_str()),
                ..Found::default()
            })
        })
        .collect()
}

/// Discogs finds releases: "Artist - Album" with year and genre.
pub fn parse_discogs(body: &[u8], title: &str) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    v["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let full = r["title"].as_str()?;
            let (artist, album) = match full.split_once(" - ") {
                Some((a, b)) => (non_empty(Some(a)), non_empty(Some(b))),
                None => (None, non_empty(Some(full))),
            };
            Some(Found {
                source: "Discogs".into(),
                title: title.to_owned(),
                artist: artist.clone(),
                album,
                album_artist: artist,
                year: year_of(r["year"].as_str()),
                genre: r["style"]
                    .as_array()
                    .and_then(|a| a.first())
                    .or_else(|| r["genre"].as_array().and_then(|a| a.first()))
                    .and_then(|g| non_empty(g.as_str())),
                cover: non_empty(r["cover_image"].as_str()),
                link: non_empty(r["uri"].as_str()).map(|u| format!("https://www.discogs.com{u}")),
                ..Found::default()
            })
        })
        .collect()
}

pub fn parse_acoustid(body: &[u8]) -> Vec<Found> {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    let mut out = Vec::new();
    for r in v["results"].as_array().into_iter().flatten() {
        let sure = r["score"].as_f64().unwrap_or(0.0);
        for rec in r["recordings"].as_array().into_iter().flatten() {
            let Some(title) = non_empty(rec["title"].as_str()) else {
                continue;
            };
            let artist = rec["artists"].as_array().map(|a| {
                a.iter()
                    .map(|x| {
                        format!(
                            "{}{}",
                            x["name"].as_str().unwrap_or(""),
                            x["joinphrase"].as_str().unwrap_or("")
                        )
                    })
                    .collect::<String>()
            });
            let group = rec["releasegroups"].as_array().and_then(|g| g.first());
            out.push(Found {
                source: "AcoustID".into(),
                title,
                artist: non_empty(artist.as_deref()),
                album: group.and_then(|g| non_empty(g["title"].as_str())),
                duration_ms: rec["duration"].as_f64().map(|s| (s * 1000.0) as u64),
                link: non_empty(rec["id"].as_str())
                    .map(|id| format!("https://musicbrainz.org/recording/{id}")),
                // It heard the song itself: trust it more than a name search.
                score: (sure * 100.0).round() as u32,
                ..Found::default()
            });
        }
    }
    out
}

/// A fingerprint of the song's sound (Chromaprint, through ffmpeg), and its
/// length in seconds. None when ffmpeg can't make one.
async fn fingerprint(ffmpeg: &Path, file: &Path, secs: u64) -> Option<(String, u64)> {
    let out = tokio::time::timeout(
        Duration::from_secs(20),
        crate::host::command(ffmpeg)
            .args(["-v", "error", "-t", "120", "-i"])
            .arg(file)
            .args(["-f", "chromaprint", "-fp_format", "base64", "-"])
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    let fp = String::from_utf8(out.stdout).ok()?.trim().to_owned();
    (out.status.success() && !fp.is_empty()).then_some((fp, secs))
}

// ---------- asking everyone ----------

type Asked = (String, Result<Vec<Found>, String>);

pub(crate) async fn get(
    http: &reqwest::Client,
    url: reqwest::Url,
    headers: &[(&str, String)],
) -> Result<Vec<u8>, String> {
    let mut r = http
        .get(url)
        .header(reqwest::header::USER_AGENT, library::UA);
    for (k, v) in headers {
        r = r.header(*k, v);
    }
    let res = r.send().await.map_err(|_| "didn't answer".to_owned())?;
    if res.status() == StatusCode::TOO_MANY_REQUESTS
        || res.status() == StatusCode::SERVICE_UNAVAILABLE
    {
        return Err("is busy, try again in a moment".into());
    }
    if !res.status().is_success() {
        return Err(format!("answered {}", res.status().as_u16()));
    }
    let b = res.bytes().await.map_err(|_| "didn't answer".to_owned())?;
    Ok(b.to_vec())
}

pub(crate) fn url(base: &str, q: &[(&str, &str)]) -> Result<reqwest::Url, String> {
    reqwest::Url::parse_with_params(base, q).map_err(|_| "bad search".to_owned())
}

async fn ask_all(
    s: &AppState,
    search: &Search,
    file: &Path,
    duration_ms: u64,
    lookups: &mut Vec<Lookup>,
) -> Vec<Asked> {
    let cfg = s.inner.config.lookups.clone();
    let http = s.inner.open_http.clone();
    let mut set: tokio::task::JoinSet<Asked> = tokio::task::JoinSet::new();
    let text = search.text.clone();
    let say = |to: &str, lookups: &mut Vec<Lookup>| {
        lookups.push(lookup(to, format!("song details: {text}")))
    };

    // MusicBrainz: by field when searching the song's own tags.
    say("musicbrainz.org", lookups);
    let mb = if search.typed {
        search.text.clone()
    } else {
        library::mb_query(&search.title, search.artist.as_deref(), None)
    };
    let h = http.clone();
    set.spawn(async move {
        let r = match url(
            library::MUSICBRAINZ,
            &[("query", &mb), ("fmt", "json"), ("limit", "8")],
        ) {
            Ok(u) => get(&h, u, &[]).await.map(|b| parse_musicbrainz(&b)),
            Err(e) => Err(e),
        };
        ("MusicBrainz".into(), r)
    });

    say("itunes.apple.com", lookups);
    let (h, t, base) = (http.clone(), text.clone(), cfg.itunes.clone());
    set.spawn(async move {
        let r = match url(
            &base,
            &[
                ("term", &t),
                ("media", "music"),
                ("entity", "song"),
                ("limit", "10"),
            ],
        ) {
            Ok(u) => get(&h, u, &[]).await.map(|b| parse_itunes(&b)),
            Err(e) => Err(e),
        };
        ("iTunes".into(), r)
    });

    say("api.deezer.com", lookups);
    let (h, t) = (http.clone(), text.clone());
    set.spawn(async move {
        let r = match url(
            "https://api.deezer.com/search",
            &[("q", &t), ("limit", "10")],
        ) {
            Ok(u) => get(&h, u, &[]).await.map(|b| parse_deezer(&b)),
            Err(e) => Err(e),
        };
        ("Deezer".into(), r)
    });

    say("lrclib.net", lookups);
    let (h, t) = (http.clone(), text.clone());
    set.spawn(async move {
        let r = match url("https://lrclib.net/api/search", &[("q", &t)]) {
            Ok(u) => get(&h, u, &[]).await.map(|b| parse_lrclib(&b)),
            Err(e) => Err(e),
        };
        ("LRCLIB".into(), r)
    });

    // TheAudioDB needs the artist and the title apart.
    if let Some(artist) = search.artist.clone().filter(|_| !search.typed) {
        say("theaudiodb.com", lookups);
        let (h, title) = (http.clone(), search.title.clone());
        set.spawn(async move {
            let r = match url(
                "https://www.theaudiodb.com/api/v1/json/123/searchtrack.php",
                &[("s", &artist), ("t", &title)],
            ) {
                Ok(u) => get(&h, u, &[]).await.map(|b| parse_audiodb(&b)),
                Err(e) => Err(e),
            };
            ("TheAudioDB".into(), r)
        });
    }

    if let Some(key) = cfg.lastfm_key.clone().filter(|k| !k.trim().is_empty()) {
        say("ws.audioscrobbler.com", lookups);
        let (h, t) = (http.clone(), text.clone());
        set.spawn(async move {
            let r = match url(
                "https://ws.audioscrobbler.com/2.0/",
                &[
                    ("method", "track.search"),
                    ("track", &t),
                    ("api_key", &key),
                    ("format", "json"),
                    ("limit", "8"),
                ],
            ) {
                Ok(u) => get(&h, u, &[]).await.map(|b| parse_lastfm(&b)),
                Err(e) => Err(e),
            };
            ("Last.fm".into(), r)
        });
    }

    if let Some(token) = cfg.discogs_token.clone().filter(|k| !k.trim().is_empty()) {
        say("api.discogs.com", lookups);
        let (h, t, title) = (http.clone(), text.clone(), search.title.clone());
        set.spawn(async move {
            let r = match url(
                "https://api.discogs.com/database/search",
                &[("q", &t), ("type", "release"), ("per_page", "8")],
            ) {
                Ok(u) => get(
                    &h,
                    u,
                    &[("Authorization", format!("Discogs token={token}"))],
                )
                .await
                .map(|b| parse_discogs(&b, &title)),
                Err(e) => Err(e),
            };
            ("Discogs".into(), r)
        });
    }

    if let Some(key) = cfg.acoustid_key.clone().filter(|k| !k.trim().is_empty())
        && let Some(ffmpeg) = crate::stream::find_ffmpeg(s.inner.config.ffmpeg.as_deref())
    {
        say("api.acoustid.org", lookups);
        if let Some(l) = lookups.last_mut() {
            l.what = "song details: a fingerprint of the song's sound".into();
        }
        let (h, file) = (http.clone(), file.to_path_buf());
        set.spawn(async move {
            let r = match fingerprint(&ffmpeg, &file, duration_ms / 1000).await {
                None => Err("couldn't fingerprint this file (ffmpeg needs chromaprint)".to_owned()),
                Some((fp, secs)) => {
                    let secs = secs.to_string();
                    match url(
                        "https://api.acoustid.org/v2/lookup",
                        &[
                            ("client", &key),
                            ("meta", "recordings releasegroups"),
                            ("duration", &secs),
                            ("fingerprint", &fp),
                        ],
                    ) {
                        Ok(u) => get(&h, u, &[]).await.map(|b| parse_acoustid(&b)),
                        Err(e) => Err(e),
                    }
                }
            };
            ("AcoustID".into(), r)
        });
    }

    let mut out = Vec::new();
    let deadline = tokio::time::Instant::now() + WAIT;
    while !set.is_empty() {
        match tokio::time::timeout_at(deadline, set.join_next()).await {
            Ok(Some(Ok(a))) => out.push(a),
            Ok(Some(Err(_))) => {}
            Ok(None) => break,
            Err(_) => {
                set.abort_all();
                break;
            }
        }
    }
    out
}

/// Puts every service's answers together: best first, the same song from
/// two services only once (the one with more details), at most
/// [`PER_SOURCE`] from each.
pub fn combine(
    asked: Vec<Asked>,
    title: &str,
    artist: Option<&str>,
    text: &str,
) -> (Vec<Found>, Vec<SourceStatus>) {
    let mut all = Vec::new();
    let mut status = Vec::new();
    for (source, r) in asked {
        match r {
            Ok(list) => {
                let list: Vec<Found> = list.into_iter().take(PER_SOURCE).collect();
                status.push(SourceStatus {
                    source,
                    found: list.len(),
                    error: None,
                });
                all.extend(list);
            }
            Err(e) => status.push(SourceStatus {
                source,
                found: 0,
                error: Some(e),
            }),
        }
    }
    for f in &mut all {
        let named = score(f, title, artist, text);
        f.score = if f.source == "AcoustID" {
            f.score.max(named)
        } else {
            named
        };
    }
    let detail = |f: &Found| {
        [
            f.album.is_some(),
            f.year.is_some(),
            f.genre.is_some(),
            f.cover.is_some(),
            f.track_no.is_some(),
        ]
        .iter()
        .filter(|b| **b)
        .count()
    };
    all.sort_by(|a, b| b.score.cmp(&a.score).then(detail(b).cmp(&detail(a))));
    let mut seen = std::collections::HashSet::new();
    all.retain(|f| {
        seen.insert((
            words(&f.title).join(" "),
            words(f.artist.as_deref().unwrap_or("")).join(" "),
            words(f.album.as_deref().unwrap_or("")).join(" "),
        ))
    });
    status.sort_by(|a, b| a.source.cmp(&b.source));
    (all, status)
}

/// `GET /api/tracks/{id}/lookup?q=`: details for a song from every service.
pub async fn lookup_route(
    _: Admin,
    State(s): State<AppState>,
    UrlPath(id): UrlPath<i64>,
    Query(q): Query<LookupQuery>,
) -> ApiResult<Json<Value>> {
    if !s.inner.config.lookups.metadata {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "looking up song details is turned off on this server",
        ));
    }
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let t = &row.track;
    let typed =
        q.q.as_deref()
            .map(|q| clean(q, 200))
            .filter(|q| !q.is_empty());
    let (name_title, name_artist) = fluidmusic_core::tags::name_parts(&t.path);
    let title = t.title.clone().or(name_title).unwrap_or_default();
    let artist = t
        .artist
        .clone()
        .or_else(|| t.album_artist.clone())
        .or(name_artist);
    let search = match typed {
        Some(text) => {
            let (a, b) = match text.split_once(" - ") {
                Some((a, b)) => (Some(a.trim().to_owned()), b.trim().to_owned()),
                None => (None, text.clone()),
            };
            Search {
                title: b,
                artist: a,
                text,
                typed: true,
            }
        }
        None => Search {
            text: clean(
                &format!("{} {}", artist.as_deref().unwrap_or(""), title),
                200,
            ),
            title: title.clone(),
            artist: artist.clone(),
            typed: false,
        },
    };
    if search.text.is_empty() {
        return Err(ApiError::bad_request("type something to search for"));
    }
    let mut lookups = Vec::new();
    // The song's own source is asked too (unless a search was typed), and
    // listed first.
    let from_source = async {
        let page = t.source.clone().filter(|_| !search.typed)?;
        let mut l = Vec::new();
        let r = crate::source::info_for(&s, &page, &mut l).await;
        Some((page, r, l))
    };
    let (asked, from_source) = tokio::join!(
        ask_all(&s, &search, &t.path, t.duration_ms, &mut lookups),
        from_source
    );
    for l in &lookups {
        tracing::info!(to = %l.to, what = %l.what, "outside lookup");
    }
    let (mut found, mut sources) =
        combine(asked, &search.title, search.artist.as_deref(), &search.text);
    if let Some((page, r, l)) = from_source {
        lookups.extend(l);
        let site = fluidmusic_core::tags::source_name(&page);
        match r {
            Ok(info) => {
                let meta = info.meta(&page);
                // The first picture that loads (YouTube's full-size one isn't
                // there for every video).
                let cover = crate::source::fetch_cover(&s, &meta.covers, &mut lookups)
                    .await
                    .map(|(u, _)| u);
                found.insert(0, crate::source::found_of(&meta, cover));
                sources.push(SourceStatus {
                    source: site,
                    found: 1,
                    error: None,
                });
            }
            Err(e) => sources.push(SourceStatus {
                source: site,
                found: 0,
                error: Some(e),
            }),
        }
    }
    // Covers are shown through this server (/api/media/image/{id}), so the
    // device never contacts the services itself.
    for f in &mut found {
        f.cover = f.cover.take().map(|u| s.inner.media_catalog.put(&u));
    }
    Ok(Json(json!({
        "query": search.text,
        "results": found,
        "sources": sources,
        "lookups": lookups,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_service() {
        let it = br#"{"results":[{"kind":"song","trackName":"Low Tide","artistName":"Harbor Lights","collectionName":"Salt","releaseDate":"2019-05-03T07:00:00Z","trackNumber":3,"discNumber":1,"primaryGenreName":"Indie","trackTimeMillis":201000,"artworkUrl100":"https://x/100x100bb.jpg","trackViewUrl":"https://music.apple.com/x"}]}"#;
        let f = &parse_itunes(it)[0];
        assert_eq!(
            (f.title.as_str(), f.year, f.track_no),
            ("Low Tide", Some(2019), Some(3))
        );
        assert_eq!(f.cover.as_deref(), Some("https://x/600x600bb.jpg"));

        let dz = br#"{"data":[{"title":"Low Tide","duration":201,"link":"https://deezer.com/t/1","artist":{"name":"Harbor Lights"},"album":{"title":"Salt","cover_big":"https://c"}}]}"#;
        let f = &parse_deezer(dz)[0];
        assert_eq!(
            (f.album.as_deref(), f.duration_ms),
            (Some("Salt"), Some(201_000))
        );

        let adb = br#"{"track":[{"idTrack":"9","strTrack":"Low Tide","strArtist":"Harbor Lights","strAlbum":"Salt","strGenre":"Indie","intTrackNumber":"3","intCD":"1","intDuration":"201000","strTrackThumb":null}]}"#;
        let f = &parse_audiodb(adb)[0];
        assert_eq!((f.genre.as_deref(), f.track_no), (Some("Indie"), Some(3)));

        let lrc = br#"[{"trackName":"Low Tide","artistName":"Harbor Lights","albumName":"Salt","duration":201.0}]"#;
        assert_eq!(parse_lrclib(lrc)[0].duration_ms, Some(201_000));

        let lfm = br##"{"results":{"trackmatches":{"track":[{"name":"Low Tide","artist":"Harbor Lights","url":"https://last.fm/x","image":[{"#text":"s"},{"#text":"https://big"}]}]}}}"##;
        assert_eq!(parse_lastfm(lfm)[0].cover.as_deref(), Some("https://big"));

        let dg = br#"{"results":[{"title":"Harbor Lights - Salt","year":"2019","genre":["Rock"],"style":["Indie Rock"],"cover_image":"https://c","uri":"/release/1"}]}"#;
        let f = &parse_discogs(dg, "Low Tide")[0];
        assert_eq!(
            (f.artist.as_deref(), f.album.as_deref(), f.genre.as_deref()),
            (Some("Harbor Lights"), Some("Salt"), Some("Indie Rock"))
        );

        let ac = br#"{"status":"ok","results":[{"score":0.93,"recordings":[{"id":"r1","title":"Low Tide","duration":201,"artists":[{"name":"Harbor Lights"}],"releasegroups":[{"title":"Salt"}]}]}]}"#;
        let f = &parse_acoustid(ac)[0];
        assert_eq!((f.score, f.album.as_deref()), (93, Some("Salt")));

        assert!(parse_itunes(b"not json").is_empty());
        assert!(parse_deezer(b"{}").is_empty());
    }

    #[test]
    fn best_matches_first_and_no_repeats() {
        let a = Found {
            source: "Deezer".into(),
            title: "Low Tide".into(),
            artist: Some("Harbor Lights".into()),
            ..Found::default()
        };
        let b = Found {
            album: Some("Salt".into()),
            year: Some(2019),
            source: "iTunes".into(),
            ..a.clone()
        };
        let c = Found {
            source: "iTunes".into(),
            title: "Something Else".into(),
            artist: Some("Nobody".into()),
            ..Found::default()
        };
        let (all, status) = combine(
            vec![
                ("Deezer".into(), Ok(vec![a])),
                ("iTunes".into(), Ok(vec![c, b])),
                ("LRCLIB".into(), Err("didn't answer".into())),
            ],
            "Low Tide",
            Some("Harbor Lights"),
            "Harbor Lights Low Tide",
        );
        assert_eq!(all[0].source, "iTunes");
        assert_eq!(all[0].album.as_deref(), Some("Salt"));
        assert_eq!(all.last().unwrap().title, "Something Else");
        assert_eq!(
            status
                .iter()
                .find(|s| s.source == "LRCLIB")
                .unwrap()
                .error
                .as_deref(),
            Some("didn't answer")
        );
    }
}
