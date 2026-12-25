//! Artists under two names, and what people fill in about an artist.
//!
//! - `GET /api/artists/same`: pairs that look like one artist, to ask about.
//! - `POST /api/artists/same/no`: "these aren't the same", so they aren't
//!   asked about again.
//! - `POST /api/artists/{id}/merge`: puts the artist into another one.
//! - `DELETE /api/artists/{id}/aliases?name=`: undoes a merge.
//! - `PUT /api/artists/{id}`: a new name and details.
//! - `GET /api/artists/{id}/lookup?q=`: the artist on MusicBrainz, Deezer,
//!   TheAudioDB, iTunes and YouTube, to fill in their details from.
//! - `GET`/`PUT`/`DELETE /api/artists/{id}/picture`: their picture.
//!
//! Nothing here changes a music file: merges and names are kept in the
//! library, by name.

use std::time::Duration;

use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use fluidmusic_core::db::{ArtistInfo, artist_key};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::{Admin, Auth};
use crate::discover::Lookup;
use crate::error::{ApiError, ApiResult};
use crate::external::{text, yt_initial_data};
use crate::media::lookup;
use crate::metadata::{get as fetch, url};
use crate::state::AppState;

const WAIT: Duration = Duration::from_secs(10);
const PER_SOURCE: usize = 6;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/artists/same", get(same))
        .route("/artists/same/no", post(not_same))
        .route("/artists/{id}", put(edit))
        .route("/artists/{id}/merge", post(merge))
        .route("/artists/{id}/aliases", post(add_alias).delete(separate))
        .route("/artists/{id}/lookup", get(lookup_route))
        .route(
            "/artists/{id}/picture",
            get(picture).put(set_picture).delete(remove_picture),
        )
}

async fn name_of(s: &AppState, id: i64) -> ApiResult<String> {
    s.with_library(move |l| l.artist(id))
        .await?
        .map(|d| d.artist.name)
        .ok_or_else(|| ApiError::not_found("artist"))
}

/// Keeps the library file in step after a change, without holding up the answer.
fn changed(s: &AppState) {
    let s = s.clone();
    tokio::spawn(async move {
        if let Err(e) = crate::libfile::sync(&s).await {
            tracing::warn!("can't update the library file: {}", e.message);
        }
    });
}

async fn same(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let list = s.with_library(|l| l.same_artists()).await?;
    Ok(Json(json!({ "same": list })))
}

#[derive(Deserialize)]
struct Pair {
    a: i64,
    b: i64,
}

async fn not_same(
    _: Admin,
    State(s): State<AppState>,
    Json(p): Json<Pair>,
) -> ApiResult<StatusCode> {
    if s.with_library(move |l| l.not_same_artists(p.a, p.b))
        .await?
    {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::not_found("artist"))
    }
}

#[derive(Deserialize)]
struct MergeBody {
    into: i64,
}

async fn merge(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<MergeBody>,
) -> ApiResult<Json<Value>> {
    if id == b.into {
        return Err(ApiError::bad_request("that's the same artist"));
    }
    let into = b.into;
    if !s.with_library(move |l| l.merge_artists(id, into)).await? {
        return Err(ApiError::not_found("artist"));
    }
    changed(&s);
    let artist = s.with_library(move |l| l.artist(into)).await?;
    Ok(Json(json!({ "artist": artist })))
}

#[derive(Deserialize)]
struct AliasBody {
    /// Another name the artist goes by (another platform's, or one with no
    /// songs in the library yet).
    name: String,
}

/// `POST /api/artists/{id}/aliases`: songs under `name` count as this artist
/// from now on. An artist in the library called `name` is merged into it.
async fn add_alias(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<AliasBody>,
) -> ApiResult<Json<Value>> {
    let name = b.name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 200 {
        return Err(ApiError::bad_request("a name is 1 to 200 characters"));
    }
    name_of(&s, id).await?;
    if !s.with_library(move |l| l.alias_artist(&name, id)).await? {
        return Err(ApiError::bad_request("that's already this artist's name"));
    }
    changed(&s);
    let artist = s.with_library(move |l| l.artist(id)).await?;
    Ok(Json(json!({ "artist": artist })))
}

#[derive(Deserialize)]
struct AliasQuery {
    name: String,
}

async fn separate(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<AliasQuery>,
) -> ApiResult<StatusCode> {
    let name = name_of(&s, id).await?;
    let alias = q.name.clone();
    let ok = s
        .with_library(move |l| {
            if !l.aliases_of(&name)?.contains(&alias) {
                return Ok(false);
            }
            l.separate_artist(&alias)
        })
        .await?;
    if !ok {
        return Err(ApiError::not_found("merged name"));
    }
    // The songs are read again, so each goes back under the name in its file.
    let s = s.clone();
    tokio::spawn(async move {
        if let Err(e) = crate::api::run_scan(&s).await {
            tracing::warn!("scan after separating artists failed: {}", e.message);
        }
    });
    Ok(StatusCode::ACCEPTED)
}

#[derive(Deserialize)]
struct EditBody {
    /// A new name (another artist's name merges the two).
    #[serde(default)]
    name: Option<String>,
    /// Replaces what was filled in about the artist.
    #[serde(default)]
    info: Option<ArtistInfo>,
}

async fn edit(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<EditBody>,
) -> ApiResult<Json<Value>> {
    if let Some(n) = &b.name
        && (n.trim().is_empty() || n.trim().chars().count() > 200)
    {
        return Err(ApiError::bad_request("a name is 1 to 200 characters"));
    }
    let id = s
        .with_library(move |l| {
            let Some(id) = (match &b.name {
                Some(n) => l.rename_artist(id, n)?,
                None => l.artist(id)?.map(|d| d.artist.id),
            }) else {
                return Ok(None);
            };
            if let Some(info) = &b.info
                && let Some(d) = l.artist(id)?
            {
                l.set_artist_info(&d.artist.name, info)?;
            }
            Ok(Some(id))
        })
        .await?
        .ok_or_else(|| ApiError::not_found("artist"))?;
    changed(&s);
    let artist = s.with_library(move |l| l.artist(id)).await?;
    Ok(Json(json!({ "artist": artist })))
}

// ---------- picture ----------

async fn picture(_: Auth, State(s): State<AppState>, Path(id): Path<i64>) -> ApiResult<Response> {
    let name = name_of(&s, id).await?;
    let data = s
        .with_library(move |l| l.artist_picture(&name))
        .await?
        .ok_or_else(|| ApiError::not_found("picture"))?;
    let kind = if data.starts_with(b"\x89PNG") {
        "image/png"
    } else {
        "image/jpeg"
    };
    let mut r = data.into_response();
    r.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    r.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    Ok(r)
}

#[derive(Deserialize)]
struct PictureBody {
    /// A picture id from a lookup (`/api/media/image/{id}`).
    image: String,
}

async fn set_picture(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<PictureBody>,
) -> ApiResult<Json<Value>> {
    let name = name_of(&s, id).await?;
    let url = s
        .inner
        .media_catalog
        .url(&b.image)
        .ok_or_else(|| ApiError::not_found("picture (search again)"))?;
    let mut lookups = Vec::new();
    let (_, data) = crate::source::fetch_cover(&s, &[url], &mut lookups)
        .await
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "that picture couldn't be loaded as a JPEG or PNG",
            )
        })?;
    s.with_library(move |l| l.set_artist_picture(&name, Some(&data)))
        .await?;
    Ok(Json(json!({ "lookups": lookups })))
}

async fn remove_picture(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    let name = name_of(&s, id).await?;
    s.with_library(move |l| l.set_artist_picture(&name, None))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

// ---------- finding the artist online ----------

/// The artist as one service knows them.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct FoundArtist {
    /// "MusicBrainz", "Deezer", "TheAudioDB", "iTunes", "YouTube".
    pub source: String,
    pub name: String,
    pub bio: Option<String>,
    pub genre: Option<String>,
    pub country: Option<String>,
    pub started: Option<u16>,
    /// A picture. In the API's answer: an id for `/api/media/image/{id}`.
    pub picture: Option<String>,
    /// Their page on that service.
    pub link: Option<String>,
    /// Their own website, when the service knows it.
    pub website: Option<String>,
    /// A few words to tell artists with the same name apart
    /// ("UK indie band", "1.2M subscribers").
    pub about: Option<String>,
    /// How well the name matches what was searched for, 0–100.
    pub score: u32,
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|x| !x.is_empty())
        .map(str::to_owned)
}

fn year(v: Option<String>) -> Option<u16> {
    v.and_then(|y| y.get(..4).and_then(|y| y.parse().ok()))
        .filter(|y| *y > 0)
}

fn json_of(body: &[u8]) -> Value {
    serde_json::from_slice(body).unwrap_or(Value::Null)
}

fn list<'a>(v: &'a Value, k: &str) -> Vec<&'a Value> {
    v.get(k)
        .and_then(Value::as_array)
        .map(|a| a.iter().collect())
        .unwrap_or_default()
}

pub fn parse_musicbrainz(body: &[u8]) -> Vec<FoundArtist> {
    let v = json_of(body);
    list(&v, "artists")
        .into_iter()
        .filter_map(|a| {
            let name = s(a, "name")?;
            let id = s(a, "id")?;
            let mut tags: Vec<(i64, String)> = list(a, "tags")
                .into_iter()
                .filter_map(|t| Some((t.get("count")?.as_i64().unwrap_or(0), s(t, "name")?)))
                .collect();
            tags.sort_by_key(|t| std::cmp::Reverse(t.0));
            let about = [s(a, "disambiguation"), s(a, "type")]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
            Some(FoundArtist {
                source: "MusicBrainz".into(),
                name,
                genre: tags.into_iter().next().map(|t| t.1),
                country: a
                    .pointer("/area/name")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                started: year(
                    a.pointer("/life-span/begin")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                ),
                link: Some(format!("https://musicbrainz.org/artist/{id}")),
                about: Some(about).filter(|x| !x.is_empty()),
                ..FoundArtist::default()
            })
        })
        .collect()
}

pub fn parse_deezer(body: &[u8]) -> Vec<FoundArtist> {
    let v = json_of(body);
    list(&v, "data")
        .into_iter()
        .filter_map(|a| {
            let fans = a.get("nb_fan").and_then(Value::as_u64);
            Some(FoundArtist {
                source: "Deezer".into(),
                name: s(a, "name")?,
                picture: s(a, "picture_xl").or_else(|| s(a, "picture_big")),
                link: s(a, "link"),
                about: fans.map(|n| format!("{} fans", short_count(n))),
                ..FoundArtist::default()
            })
        })
        .collect()
}

pub fn parse_audiodb(body: &[u8]) -> Vec<FoundArtist> {
    let v = json_of(body);
    list(&v, "artists")
        .into_iter()
        .filter_map(|a| {
            let website = s(a, "strWebsite").map(|w| {
                if w.starts_with("http") {
                    w
                } else {
                    format!("https://{w}")
                }
            });
            Some(FoundArtist {
                source: "TheAudioDB".into(),
                name: s(a, "strArtist")?,
                bio: s(a, "strBiographyEN"),
                genre: s(a, "strGenre"),
                country: s(a, "strCountry"),
                started: year(s(a, "intFormedYear").or_else(|| s(a, "intBornYear"))),
                picture: s(a, "strArtistThumb"),
                link: s(a, "idArtist").map(|id| format!("https://www.theaudiodb.com/artist/{id}")),
                website,
                about: s(a, "strStyle"),
                ..FoundArtist::default()
            })
        })
        .collect()
}

pub fn parse_itunes(body: &[u8]) -> Vec<FoundArtist> {
    let v = json_of(body);
    list(&v, "results")
        .into_iter()
        .filter_map(|a| {
            Some(FoundArtist {
                source: "iTunes".into(),
                name: s(a, "artistName")?,
                genre: s(a, "primaryGenreName"),
                link: s(a, "artistLinkUrl"),
                ..FoundArtist::default()
            })
        })
        .collect()
}

/// Channels in a YouTube results page.
pub fn parse_youtube(html: &str) -> Vec<FoundArtist> {
    let Some(data) = yt_initial_data(html) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let sections = data
        .pointer(
            "/contents/twoColumnSearchResultsRenderer/primaryContents/sectionListRenderer/contents",
        )
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for sec in sections {
        let items = sec
            .pointer("/itemSectionRenderer/contents")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for it in &items {
            let Some(c) = it.get("channelRenderer") else {
                continue;
            };
            let Some(id) = s(c, "channelId").filter(|id| {
                id.chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
            }) else {
                continue;
            };
            let Some(name) = c.get("title").and_then(text) else {
                continue;
            };
            let picture = c
                .pointer("/thumbnail/thumbnails")
                .and_then(Value::as_array)
                .and_then(|t| t.last())
                .and_then(|t| s(t, "url"))
                .map(|u| {
                    let u = if u.starts_with("//") {
                        format!("https:{u}")
                    } else {
                        u
                    };
                    // Ask for a bigger picture than the results page shows.
                    match u.find("=s") {
                        Some(i) => match u[i + 2..].find('-') {
                            Some(j) => format!("{}=s800{}", &u[..i], &u[i + 2 + j..]),
                            None => u,
                        },
                        None => u,
                    }
                });
            // YouTube moved the subscriber count between these over time.
            let about = ["subscriberCountText", "videoCountText"]
                .iter()
                .filter_map(|k| c.get(*k).and_then(text))
                .find(|t| t.contains("subscriber"));
            out.push(FoundArtist {
                source: "YouTube".into(),
                name,
                bio: c.get("descriptionSnippet").and_then(text),
                picture,
                link: Some(format!("https://www.youtube.com/channel/{id}")),
                about,
                ..FoundArtist::default()
            });
        }
    }
    out
}

fn short_count(n: u64) -> String {
    match n {
        0..1_000 => n.to_string(),
        1_000..1_000_000 => format!("{:.1}K", n as f64 / 1e3).replace(".0K", "K"),
        _ => format!("{:.1}M", n as f64 / 1e6).replace(".0M", "M"),
    }
}

/// How well `found` matches `wanted`, 0–100.
pub fn score(found: &str, wanted: &str) -> u32 {
    let (f, w) = (artist_key(found), artist_key(wanted));
    if f.is_empty() || w.is_empty() {
        0
    } else if f == w {
        100
    } else if f.starts_with(&w) || w.starts_with(&f) {
        70
    } else if f.contains(&w) || w.contains(&f) {
        40
    } else {
        10
    }
}

type Asked = (String, Result<Vec<FoundArtist>, String>);

async fn youtube(http: &reqwest::Client, q: &str) -> Result<Vec<FoundArtist>, String> {
    // "sp" asks for channels only.
    let u = url(
        &format!("{}/results", crate::external::YOUTUBE),
        &[("search_query", q), ("sp", "EgIQAg==")],
    )?;
    let r = http
        .get(u)
        .header(reqwest::header::USER_AGENT, crate::external::UA)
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
    Ok(parse_youtube(&html))
}

async fn ask_all(s: &AppState, q: &str, lookups: &mut Vec<Lookup>) -> Vec<Asked> {
    let cfg = s.inner.config.lookups.clone();
    let http = s.inner.open_http.clone();
    let mut set: tokio::task::JoinSet<Asked> = tokio::task::JoinSet::new();
    let what = format!("artist details: {q}");
    let ask = |to: &str, lookups: &mut Vec<Lookup>| lookups.push(lookup(to, what.clone()));

    ask("musicbrainz.org", lookups);
    let (h, t) = (http.clone(), q.to_owned());
    set.spawn(async move {
        let r = match url(
            "https://musicbrainz.org/ws/2/artist",
            &[("query", &t), ("fmt", "json"), ("limit", "6")],
        ) {
            Ok(u) => fetch(&h, u, &[]).await.map(|b| parse_musicbrainz(&b)),
            Err(e) => Err(e),
        };
        ("MusicBrainz".into(), r)
    });

    ask("api.deezer.com", lookups);
    let (h, t) = (http.clone(), q.to_owned());
    set.spawn(async move {
        let r = match url(
            "https://api.deezer.com/search/artist",
            &[("q", &t), ("limit", "6")],
        ) {
            Ok(u) => fetch(&h, u, &[]).await.map(|b| parse_deezer(&b)),
            Err(e) => Err(e),
        };
        ("Deezer".into(), r)
    });

    ask("theaudiodb.com", lookups);
    let (h, t) = (http.clone(), q.to_owned());
    set.spawn(async move {
        let r = match url(
            "https://www.theaudiodb.com/api/v1/json/123/search.php",
            &[("s", &t)],
        ) {
            Ok(u) => fetch(&h, u, &[]).await.map(|b| parse_audiodb(&b)),
            Err(e) => Err(e),
        };
        ("TheAudioDB".into(), r)
    });

    ask("itunes.apple.com", lookups);
    let (h, t, base) = (http.clone(), q.to_owned(), cfg.itunes.clone());
    set.spawn(async move {
        let r = match url(
            &base,
            &[
                ("term", &t),
                ("media", "music"),
                ("entity", "musicArtist"),
                ("limit", "6"),
            ],
        ) {
            Ok(u) => fetch(&h, u, &[]).await.map(|b| parse_itunes(&b)),
            Err(e) => Err(e),
        };
        ("iTunes".into(), r)
    });

    if cfg.external {
        ask("www.youtube.com", lookups);
        let (h, t) = (http.clone(), q.to_owned());
        set.spawn(async move { ("YouTube".into(), youtube(&h, &t).await) });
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

/// Every service's answers together, best match first.
pub fn combine(asked: Vec<Asked>, wanted: &str) -> (Vec<FoundArtist>, Vec<Value>) {
    let mut all = Vec::new();
    let mut sources = Vec::new();
    for (source, r) in asked {
        match r {
            Ok(list) => {
                let list: Vec<FoundArtist> = list.into_iter().take(PER_SOURCE).collect();
                sources.push(json!({ "source": source, "found": list.len(), "error": null }));
                all.extend(list);
            }
            Err(e) => sources.push(json!({ "source": source, "found": 0, "error": e })),
        }
    }
    for f in &mut all {
        f.score = score(&f.name, wanted);
    }
    let detail = |f: &FoundArtist| {
        [
            f.bio.is_some(),
            f.picture.is_some(),
            f.genre.is_some(),
            f.country.is_some(),
            f.started.is_some(),
        ]
        .iter()
        .filter(|b| **b)
        .count()
    };
    all.sort_by(|a, b| b.score.cmp(&a.score).then(detail(b).cmp(&detail(a))));
    sources.sort_by(|a, b| a["source"].as_str().cmp(&b["source"].as_str()));
    (all, sources)
}

#[derive(Deserialize)]
struct LookupQuery {
    #[serde(default)]
    q: Option<String>,
}

async fn lookup_route(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<LookupQuery>,
) -> ApiResult<Json<Value>> {
    if !s.inner.config.lookups.metadata {
        return Err(ApiError::new(
            StatusCode::FORBIDDEN,
            "looking up details online is turned off on this server",
        ));
    }
    let name = name_of(&s, id).await?;
    let q: String =
        q.q.map(|q| q.trim().chars().take(200).collect())
            .filter(|q: &String| !q.is_empty())
            .unwrap_or(name);
    let mut lookups = Vec::new();
    let asked = ask_all(&s, &q, &mut lookups).await;
    for l in &lookups {
        tracing::info!(to = %l.to, what = %l.what, "outside lookup");
    }
    let (mut found, sources) = combine(asked, &q);
    // Pictures are shown through this server, so the device never contacts
    // the services itself.
    for f in &mut found {
        f.picture = f.picture.take().map(|u| s.inner.media_catalog.put(&u));
    }
    Ok(Json(json!({
        "query": q,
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
        let mb = br#"{"artists":[{"id":"a1","name":"Harbor Lights","type":"Group","country":"GB","area":{"name":"United Kingdom"},"life-span":{"begin":"2009-04"},"disambiguation":"indie band","tags":[{"count":1,"name":"rock"},{"count":5,"name":"indie"}]}]}"#;
        let f = &parse_musicbrainz(mb)[0];
        assert_eq!(f.genre.as_deref(), Some("indie"));
        assert_eq!(f.country.as_deref(), Some("United Kingdom"));
        assert_eq!(f.started, Some(2009));
        assert_eq!(f.about.as_deref(), Some("indie band · Group"));
        assert_eq!(f.link.as_deref(), Some("https://musicbrainz.org/artist/a1"));

        let dz = br#"{"data":[{"name":"Harbor Lights","link":"https://www.deezer.com/artist/1","picture_xl":"https://p/xl.jpg","nb_fan":12345}]}"#;
        let f = &parse_deezer(dz)[0];
        assert_eq!(f.picture.as_deref(), Some("https://p/xl.jpg"));
        assert_eq!(f.about.as_deref(), Some("12.3K fans"));

        let adb = br#"{"artists":[{"idArtist":"7","strArtist":"Harbor Lights","strBiographyEN":"A band.","strGenre":"Indie","strCountry":"Leeds, UK","intFormedYear":"2009","strArtistThumb":"https://t.jpg","strWebsite":"www.example.com"}]}"#;
        let f = &parse_audiodb(adb)[0];
        assert_eq!(f.bio.as_deref(), Some("A band."));
        assert_eq!(f.website.as_deref(), Some("https://www.example.com"));
        assert_eq!(f.started, Some(2009));
        assert!(parse_audiodb(br#"{"artists":null}"#).is_empty());

        let it = br#"{"results":[{"artistName":"Harbor Lights","primaryGenreName":"Alternative","artistLinkUrl":"https://music.apple.com/a"}]}"#;
        assert_eq!(parse_itunes(it)[0].genre.as_deref(), Some("Alternative"));

        let yt = r#"<script>var ytInitialData = {"contents":{"twoColumnSearchResultsRenderer":{"primaryContents":{"sectionListRenderer":{"contents":[{"itemSectionRenderer":{"contents":[{"channelRenderer":{"channelId":"UCabc_123","title":{"simpleText":"Harbor Lights - Topic"},"thumbnail":{"thumbnails":[{"url":"//yt3.ggpht.com/x=s88-c-k-no"}]},"descriptionSnippet":{"runs":[{"text":"Auto-generated"}]},"videoCountText":{"simpleText":"1.2K subscribers"}}},{"videoRenderer":{"videoId":"v"}}]}}]}}}}};</script>"#;
        let f = &parse_youtube(yt);
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].name, "Harbor Lights - Topic");
        assert_eq!(
            f[0].picture.as_deref(),
            Some("https://yt3.ggpht.com/x=s800-c-k-no")
        );
        assert_eq!(
            f[0].link.as_deref(),
            Some("https://www.youtube.com/channel/UCabc_123")
        );
        assert_eq!(f[0].about.as_deref(), Some("1.2K subscribers"));

        assert!(parse_deezer(b"not json").is_empty());
    }

    #[test]
    fn best_matches_first() {
        let a = |source: &str, name: &str, bio: bool| FoundArtist {
            source: source.into(),
            name: name.into(),
            bio: bio.then(|| "x".into()),
            ..FoundArtist::default()
        };
        let (all, sources) = combine(
            vec![
                (
                    "Deezer".into(),
                    Ok(vec![
                        a("Deezer", "Harbor Light Show", false),
                        a("Deezer", "Harbor Lights", false),
                    ]),
                ),
                (
                    "TheAudioDB".into(),
                    Ok(vec![a("TheAudioDB", "Harbor Lights", true)]),
                ),
                ("YouTube".into(), Err("didn't answer".into())),
            ],
            "harbor lights",
        );
        assert_eq!((all[0].source.as_str(), all[0].score), ("TheAudioDB", 100));
        assert_eq!(all[1].source, "Deezer");
        assert_eq!(all[2].name, "Harbor Light Show");
        assert_eq!(sources[2]["error"], "didn't answer");
    }
}
