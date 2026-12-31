//! Routes for lyrics, internet radio and podcasts (see `media.rs`).

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::get;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::api::Auth;
use crate::error::{ApiError, ApiResult};
use crate::media::{self, Lyrics, lookup};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/tracks/{id}/lyrics", get(lyrics).put(crate::lyrics::save))
        .route("/radio/search", get(radio_search))
        .route("/radio/station/{uuid}", get(radio_station))
        .route("/radio/stream/{id}", get(radio_stream))
        .route("/podcasts/search", get(podcast_search))
        .route("/podcasts/top", get(podcast_top))
        .route("/podcasts/feed", get(podcast_feed))
        .route("/podcasts/stream/{id}", get(podcast_stream))
        .route("/media/image/{id}", get(image))
        .route("/external/search", axum::routing::post(external_search))
        .route("/external/playlist", axum::routing::post(external_playlist))
        .route("/external/find", axum::routing::post(external_find))
        .route("/external/similar", axum::routing::post(external_similar))
        .route("/external/releases", axum::routing::post(external_releases))
        .route("/external/artist", axum::routing::post(external_artist))
        .route(
            "/external/artist/songs",
            axum::routing::post(external_artist_songs),
        )
        .route("/external/about", axum::routing::post(external_about))
        .route(
            "/listenbrainz/submit",
            axum::routing::post(listenbrainz_submit),
        )
}

fn off(what: &str) -> ApiError {
    ApiError::new(
        StatusCode::FORBIDDEN,
        format!("{what} is turned off on this server"),
    )
}

fn log(lookups: &[crate::discover::Lookup]) {
    for l in lookups {
        tracing::info!(to = %l.to, what = %l.what, "outside lookup");
    }
}

#[derive(Deserialize)]
struct LyricsQuery {
    /// Look online (LRCLIB) when the file has none. The app sends 0 in decoy
    /// mode or when the person turned online lookups off.
    #[serde(default)]
    online: u8,
}

async fn lyrics(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<LyricsQuery>,
) -> ApiResult<Json<Value>> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let path = row.track.path.clone();
    // Lyrics saved in the app for a file that can't be written come first.
    if let Some(text) = crate::lyrics::kept(&s, &path) {
        return Ok(Json(
            json!({ "lyrics": Lyrics::from_text(&text, "file"), "lookups": [] }),
        ));
    }
    let embedded = tokio::task::spawn_blocking(move || fluidmusic_core::tags::read_lyrics(&path))
        .await?
        .ok()
        .flatten();
    if let Some(text) = embedded {
        return Ok(Json(
            json!({ "lyrics": Lyrics::from_text(&text, "file"), "lookups": [] }),
        ));
    }
    let cfg = &s.inner.config.lookups;
    if q.online == 0 || !cfg.lyrics {
        return Ok(Json(json!({ "lyrics": null, "lookups": [] })));
    }
    if let Some(cached) = s.inner.lyrics_cache.get(id) {
        return Ok(Json(json!({ "lyrics": cached, "lookups": [] })));
    }
    // Found online before: remembered with the library, not looked up again.
    if let Some(found) = crate::lyrics::remembered(&s, &row.track.path) {
        return Ok(Json(json!({ "lyrics": found, "lookups": [] })));
    }
    let t = &row.track;
    let (Some(title), Some(artist)) = (
        t.title.as_deref(),
        t.artist.as_deref().or(t.album_artist.as_deref()),
    ) else {
        return Ok(Json(json!({ "lyrics": null, "lookups": [] })));
    };
    let lookups = vec![lookup("lrclib.net", format!("lyrics: {artist} – {title}"))];
    log(&lookups);
    let found = media::lrclib(
        &s.inner.open_http,
        &cfg.lrclib,
        artist,
        title,
        t.album.as_deref(),
        t.duration_ms / 1000,
    )
    .await;
    if let Some(l) = &found {
        crate::lyrics::remember(&s, &row.track.path, l);
    }
    s.inner.lyrics_cache.put(id, found.clone());
    Ok(Json(json!({ "lyrics": found, "lookups": lookups })))
}

#[derive(Deserialize)]
struct RadioQuery {
    #[serde(default)]
    q: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    country: String,
    limit: Option<u32>,
}

/// YouTube, Spotify and SoundCloud search (see `external.rs`).
#[derive(Deserialize)]
struct SimilarRequest {
    artists: Vec<String>,
    /// Artists you already have, left out of the answer.
    #[serde(default)]
    skip: Vec<String>,
}

/// Artists that sound like yours, for "Recommended from YouTube".
async fn external_similar(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<SimilarRequest>,
) -> ApiResult<Json<crate::external::Similar>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let skip: Vec<String> = req.skip.into_iter().take(2000).collect();
    let r = crate::external::similar(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &req.artists,
        &skip,
    )
    .await;
    log(&r.lookups);
    Ok(Json(r))
}

#[derive(Deserialize)]
struct ReleasesRequest {
    artists: Vec<String>,
    /// How far back to look.
    days: i64,
}

/// Songs your artists released lately, for "New from artists you like".
async fn external_releases(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<ReleasesRequest>,
) -> ApiResult<Json<crate::external::Releases>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let r = crate::external::releases(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &req.artists,
        req.days,
    )
    .await;
    log(&r.lookups);
    Ok(Json(r))
}

#[derive(Deserialize)]
struct ArtistRequest {
    name: String,
}

/// An artist's photo and releases, for the page of one you have no songs by.
async fn external_artist(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<ArtistRequest>,
) -> ApiResult<Json<crate::external::ArtistProfile>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let r = crate::external::artist_profile(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &req.name,
    )
    .await
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("Deezer {e}")))?;
    log(&r.lookups);
    Ok(Json(r))
}

#[derive(Deserialize)]
struct ArtistSongsRequest {
    name: String,
    /// Where to go on from: `next` of the part before.
    #[serde(default)]
    from: usize,
}

/// Every song by an artist, a part at a time, newest releases first.
async fn external_artist_songs(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<ArtistSongsRequest>,
) -> ApiResult<Json<crate::external::ArtistSongs>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let r = crate::external::artist_songs(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &req.name,
        req.from,
    )
    .await
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("Deezer {e}")))?;
    log(&r.lookups);
    Ok(Json(r))
}

#[derive(Deserialize)]
struct AboutRequest {
    /// The song's page on YouTube or SoundCloud.
    url: String,
}

/// What the site says about a song found online, for Song info. Nothing is
/// downloaded or saved.
async fn external_about(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<AboutRequest>,
) -> ApiResult<Json<Value>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let page = crate::source::about_page(&req.url).ok_or_else(|| {
        ApiError::bad_request("only YouTube and SoundCloud songs have more details")
    })?;
    let mut lookups = Vec::new();
    let r = crate::source::about(&s, &page, &mut lookups).await;
    log(&lookups);
    let info = r.map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({ "about": info.about(), "lookups": lookups })))
}

async fn external_search(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<crate::external::Request>,
) -> ApiResult<Json<crate::external::Response>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let r = crate::external::search(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &s.inner.media_catalog,
        &req,
    )
    .await;
    log(&r.lookups);
    Ok(Json(r))
}

/// The songs in a playlist that a search found. Nothing is downloaded.
#[derive(Deserialize)]
struct FindBody {
    songs: Vec<crate::external::Wanted>,
}

/// Finds songs from another app on YouTube, a few at a time (see
/// `external::find_songs`). One answer for each, null where nothing fits.
async fn external_find(
    _: Auth,
    State(s): State<AppState>,
    Json(b): Json<FindBody>,
) -> ApiResult<Json<Value>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    if b.songs.len() > crate::external::MAX_WANTED {
        return Err(ApiError::bad_request("too many songs at once"));
    }
    let found = crate::external::find_songs(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &s.inner.media_catalog,
        &b.songs,
    )
    .await
    .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, format!("YouTube {e}")))?;
    let lookups = vec![crate::media::lookup(
        "music.youtube.com",
        format!("{} songs you imported", b.songs.len()),
    )];
    log(&lookups);
    Ok(Json(json!({ "songs": found, "lookups": lookups })))
}

async fn external_playlist(
    _: Auth,
    State(s): State<AppState>,
    Json(req): Json<crate::external::PlaylistRequest>,
) -> ApiResult<Json<crate::external::Playlist>> {
    if !s.inner.config.lookups.external {
        return Err(off("Searching YouTube, Spotify and SoundCloud"));
    }
    let r = crate::external::playlist(
        &s.inner.open_http,
        &crate::external::Endpoints::default(),
        &s.inner.media_catalog,
        &req,
    )
    .await
    .map_err(|e| {
        let name = match req.service.as_str() {
            "spotify" => "Spotify",
            "soundcloud" => "SoundCloud",
            _ => "YouTube",
        };
        ApiError::new(StatusCode::BAD_GATEWAY, format!("{name} {e}"))
    })?;
    // One that was made an album here: any of its songs saved later joins it.
    if req.service == "youtube" {
        let pages: Vec<&str> = r.songs.iter().map(|h| h.url.as_str()).collect();
        crate::playlist_albums::learn(&s, format!("youtube:list:{}", req.id), &pages).await?;
    }
    log(&r.lookups);
    Ok(Json(r))
}

fn clean(s: &str, max: usize) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || " &'-.,".contains(*c))
        .take(max)
        .collect::<String>()
        .trim()
        .to_owned()
}

async fn radio_search(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<RadioQuery>,
) -> ApiResult<Json<Value>> {
    let cfg = &s.inner.config.lookups;
    if !cfg.radio {
        return Err(off("Radio"));
    }
    let (name, tag, country) = (clean(&q.q, 80), clean(&q.tag, 40), clean(&q.country, 40));
    let limit = q.limit.unwrap_or(40).clamp(1, 100).to_string();
    let mut params = vec![
        ("limit", limit.as_str()),
        ("hidebroken", "true"),
        ("order", "clickcount"),
        ("reverse", "true"),
    ];
    if !name.is_empty() {
        params.push(("name", &name));
    }
    if !tag.is_empty() {
        params.push(("tag", &tag));
    }
    if !country.is_empty() {
        params.push(("country", &country));
    }
    let what = [("", &name), ("genre ", &tag), ("country ", &country)]
        .iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(k, v)| format!("{k}{v}"))
        .collect::<Vec<_>>()
        .join(", ");
    let lookups = vec![lookup(
        "radio-browser.info",
        if what.is_empty() {
            "popular stations".into()
        } else {
            format!("stations: {what}")
        },
    )];
    log(&lookups);
    let url = reqwest::Url::parse_with_params(&cfg.radio_browser, &params)
        .map_err(|_| ApiError::bad_request("bad search"))?;
    let body = s
        .inner
        .open_http
        .get(url)
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Radio Browser didn't answer"))?
        .bytes()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Radio Browser didn't answer"))?;
    let stations = media::stations_from(&body, &s.inner.media_catalog);
    Ok(Json(json!({ "stations": stations, "lookups": lookups })))
}

/// A saved station again, by its Radio Browser id (server ids expire).
async fn radio_station(
    _: Auth,
    State(s): State<AppState>,
    Path(uuid): Path<String>,
) -> ApiResult<Json<Value>> {
    let cfg = &s.inner.config.lookups;
    if !cfg.radio {
        return Err(off("Radio"));
    }
    if uuid.len() > 64 || !uuid.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return Err(ApiError::bad_request("bad station id"));
    }
    let base = cfg
        .radio_browser
        .trim_end_matches("/search")
        .trim_end_matches('/')
        .to_owned();
    let lookups = vec![lookup("radio-browser.info", "a saved station")];
    log(&lookups);
    let body = s
        .inner
        .open_http
        .get(format!("{base}/byuuid/{uuid}"))
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Radio Browser didn't answer"))?
        .bytes()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "Radio Browser didn't answer"))?;
    let station = media::stations_from(&body, &s.inner.media_catalog)
        .into_iter()
        .next()
        .ok_or_else(|| ApiError::not_found("station"))?;
    Ok(Json(json!({ "station": station, "lookups": lookups })))
}

#[derive(Deserialize)]
struct PodcastQuery {
    #[serde(default)]
    q: String,
}

async fn podcast_search(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<PodcastQuery>,
) -> ApiResult<Json<Value>> {
    let cfg = &s.inner.config.lookups;
    if !cfg.podcasts {
        return Err(off("Podcasts"));
    }
    let term = clean(&q.q, 80);
    if term.is_empty() {
        return Err(ApiError::bad_request("type something to search for"));
    }
    let lookups = vec![lookup("itunes.apple.com", format!("podcasts: {term}"))];
    log(&lookups);
    let url = reqwest::Url::parse_with_params(
        &cfg.itunes,
        &[
            ("media", "podcast"),
            ("limit", "30"),
            ("term", term.as_str()),
        ],
    )
    .map_err(|_| ApiError::bad_request("bad search"))?;
    let body = s
        .inner
        .open_http
        .get(url)
        .send()
        .await
        .map_err(|_| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "the podcast directory didn't answer",
            )
        })?
        .bytes()
        .await
        .map_err(|_| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "the podcast directory didn't answer",
            )
        })?;
    Ok(Json(
        json!({ "podcasts": media::podcast_hits(&body, &s.inner.media_catalog), "lookups": lookups }),
    ))
}

#[derive(Deserialize)]
struct TopQuery {
    /// One of Apple's podcast genre ids (`media::PODCAST_GENRES`); none for every show.
    genre: Option<u32>,
}

/// Charts change slowly: each list is kept this long.
const TOP_KEEP: std::time::Duration = std::time::Duration::from_secs(6 * 3600);

type TopCache = std::sync::Mutex<std::collections::HashMap<u32, (std::time::Instant, Value)>>;

fn top_cache() -> &'static TopCache {
    static C: std::sync::OnceLock<TopCache> = std::sync::OnceLock::new();
    C.get_or_init(Default::default)
}

/// Browse: the top free shows in Apple's podcast directory, overall or in
/// one category. Two lookups (the chart, then the shows' feeds), both on
/// itunes.apple.com like search. If the chart can't be read, the category's
/// name is searched instead, so Browse still shows something.
async fn podcast_top(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<TopQuery>,
) -> ApiResult<Json<Value>> {
    let cfg = &s.inner.config.lookups;
    if !cfg.podcasts {
        return Err(off("Podcasts"));
    }
    let genre = q.genre.filter(|g| media::genre_name(*g).is_some());
    let key = genre.unwrap_or(0);
    if let Some((at, v)) = top_cache().lock().expect("cache").get(&key)
        && at.elapsed() < TOP_KEEP
    {
        return Ok(Json(v.clone()));
    }
    let base = cfg.itunes.trim_end_matches('/').trim_end_matches("/search");
    let what = genre.and_then(media::genre_name).unwrap_or("all");
    let mut lookups = vec![lookup("itunes.apple.com", format!("top podcasts: {what}"))];
    let http = &s.inner.open_http;
    let get = |url: String| async move {
        let r = http.get(url).send().await.ok()?;
        if !r.status().is_success() {
            return None;
        }
        r.bytes().await.ok()
    };
    let chart = match genre {
        Some(g) => format!("{base}/us/rss/toppodcasts/limit=40/genre={g}/json"),
        None => format!("{base}/us/rss/toppodcasts/limit=40/json"),
    };
    let ids = get(chart)
        .await
        .map(|b| media::chart_ids(&b))
        .unwrap_or_default();
    let mut hits = vec![];
    if !ids.is_empty()
        && let Some(b) = get(format!("{base}/lookup?id={}", ids.join(","))).await
    {
        hits = media::ordered_hits(&b, &ids, &s.inner.media_catalog);
    }
    if hits.is_empty() {
        // The chart didn't answer: search the category instead.
        let term = genre.and_then(media::genre_name).unwrap_or("podcast");
        lookups.push(lookup("itunes.apple.com", format!("podcasts: {term}")));
        let mut params = vec![
            ("media", "podcast".to_owned()),
            ("limit", "40".to_owned()),
            ("term", term.to_owned()),
        ];
        if let Some(g) = genre {
            params.push(("genreId", g.to_string()));
        }
        let url = reqwest::Url::parse_with_params(&cfg.itunes, &params)
            .map_err(|_| ApiError::bad_request("bad search"))?;
        let body = get(url.to_string()).await.ok_or_else(|| {
            ApiError::new(
                StatusCode::BAD_GATEWAY,
                "the podcast directory didn't answer",
            )
        })?;
        hits = media::podcast_hits(&body, &s.inner.media_catalog);
    }
    log(&lookups);
    let out = json!({ "podcasts": hits, "lookups": lookups });
    if !hits.is_empty() {
        top_cache()
            .lock()
            .expect("cache")
            .insert(key, (std::time::Instant::now(), out.clone()));
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
struct FeedQuery {
    url: String,
}

async fn podcast_feed(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<FeedQuery>,
) -> ApiResult<Json<Value>> {
    if !s.inner.config.lookups.podcasts {
        return Err(off("Podcasts"));
    }
    let url = reqwest::Url::parse(q.url.trim())
        .map_err(|_| ApiError::bad_request("that isn't a web address"))?;
    media::check_public(&url)
        .await
        .map_err(ApiError::bad_request)?;
    let host = url.host_str().unwrap_or_default().to_owned();
    let lookups = vec![lookup(&host, "podcast feed")];
    log(&lookups);
    let resp = s
        .inner
        .open_http
        .get(url)
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the feed didn't answer"))?;
    if resp
        .content_length()
        .is_some_and(|l| l as usize > media::MAX_FEED)
    {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "the feed is too large",
        ));
    }
    let body = resp
        .bytes()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the feed didn't answer"))?;
    if body.len() > media::MAX_FEED {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "the feed is too large",
        ));
    }
    let catalog = &s.inner.media_catalog;
    let feed = media::parse_feed(&body, catalog, 300).map_err(ApiError::bad_request)?;
    Ok(Json(json!({ "feed": feed, "lookups": lookups })))
}

async fn radio_stream(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Response> {
    let url = s
        .inner
        .media_catalog
        .url(&id)
        .ok_or_else(|| ApiError::not_found("station"))?;
    relay(&s, &url, None, None, true).await
}

async fn podcast_stream(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let url = s
        .inner
        .media_catalog
        .url(&id)
        .ok_or_else(|| ApiError::not_found("episode"))?;
    relay(&s, &url, headers.get(header::RANGE), None, false).await
}

async fn image(_: Auth, State(s): State<AppState>, Path(id): Path<String>) -> ApiResult<Response> {
    let url = match crate::external::deezer_cover_url(&id) {
        Some(url) => {
            crate::external::deezer_turn().await;
            url
        }
        None => s
            .inner
            .media_catalog
            .url(&id)
            .ok_or_else(|| ApiError::not_found("image"))?,
    };
    let r = relay(&s, &url, None, Some(4 * 1024 * 1024), false).await?;
    let ok = r
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("image/"));
    if !ok {
        return Err(ApiError::not_found("image"));
    }
    Ok(r)
}

/// Streams a URL this server handed out. Radio streams never end, so they get
/// no overall timeout; nothing is buffered.
async fn relay(
    s: &AppState,
    url: &str,
    range: Option<&HeaderValue>,
    max_len: Option<u64>,
    live: bool,
) -> ApiResult<Response> {
    let parsed = reqwest::Url::parse(url).map_err(|_| ApiError::not_found("stream"))?;
    media::check_public(&parsed)
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    let mut req = s.inner.open_http.get(parsed);
    if let Some(r) = range {
        req = req.header(reqwest::header::RANGE, r.as_bytes());
    }
    // Pictures get a time limit. Streams don't: the player pauses its download
    // once it has enough buffered and carries on later on the same
    // connection, so a long episode can keep one open for hours, and cutting
    // it showed "Can't play" partway through.
    if max_len.is_some() {
        req = req.timeout(std::time::Duration::from_secs(60));
    }
    let up = req
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the stream didn't answer"))?;
    let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    if !status.is_success() {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "the stream refused"));
    }
    if let (Some(max), Some(len)) = (max_len, up.content_length())
        && len > max
    {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "too large"));
    }
    let mut out = Response::builder().status(status);
    // Many podcast hosts label episodes "application/octet-stream" (or not at
    // all), which some players refuse: name the type from the file's name.
    let labelled = up
        .headers()
        .get(header::CONTENT_TYPE.as_str())
        .and_then(|v| v.to_str().ok())
        .map(|v| v.to_ascii_lowercase());
    let vague = labelled.as_deref().is_none_or(|v| {
        !(v.starts_with("audio/")
            || v.starts_with("video/")
            || v.starts_with("image/")
            || v.contains("mpegurl"))
    });
    if let Some(t) = max_len
        .is_none()
        .then(|| media::audio_type(url))
        .flatten()
        .filter(|_| vague)
    {
        out = out.header(header::CONTENT_TYPE, t);
    } else if let Some(v) = up
        .headers()
        .get(header::CONTENT_TYPE.as_str())
        .and_then(|v| HeaderValue::from_bytes(v.as_bytes()).ok())
    {
        out = out.header(header::CONTENT_TYPE, v);
    }
    for h in [
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
    ] {
        if let Some(v) = up
            .headers()
            .get(h.as_str())
            .and_then(|v| HeaderValue::from_bytes(v.as_bytes()).ok())
        {
            out = out.header(h, v);
        }
    }
    out = out.header(
        header::CACHE_CONTROL,
        if live {
            "no-store"
        } else {
            "private, max-age=3600"
        },
    );
    out.body(Body::from_stream(up.bytes_stream()))
        .map_err(ApiError::internal)
}

pub const LISTENBRAINZ: &str = "https://api.listenbrainz.org/1";

#[derive(Deserialize)]
struct Listen {
    listened_at: i64,
    track: String,
    artist: String,
    #[serde(default)]
    album: Option<String>,
    #[serde(default)]
    duration_ms: Option<u64>,
}

#[derive(Deserialize)]
struct ListenBody {
    /// The person's ListenBrainz user token (kept in their profile, not here).
    token: String,
    listens: Vec<Listen>,
    /// Just check the token.
    #[serde(default)]
    check: bool,
}

/// Sends listens to ListenBrainz for the app, so devices never contact it.
/// The token passes through and is never stored or logged.
async fn listenbrainz_submit(
    _: Auth,
    State(s): State<AppState>,
    Json(b): Json<ListenBody>,
) -> ApiResult<Json<Value>> {
    let token = b.token.trim();
    if token.len() < 8
        || token.len() > 100
        || !token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err(ApiError::bad_request("that isn't a ListenBrainz token"));
    }
    if b.check {
        let r = s
            .inner
            .open_http
            .get(format!("{LISTENBRAINZ}/validate-token"))
            .header("Authorization", format!("Token {token}"))
            .send()
            .await
            .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "ListenBrainz didn't answer"))?;
        let v: Value = r.json().await.unwrap_or_default();
        return Ok(Json(
            json!({ "valid": v["valid"].as_bool().unwrap_or(false), "user": v["user_name"], "lookups": [lookup("listenbrainz.org", "checked your token")] }),
        ));
    }
    if b.listens.is_empty() || b.listens.len() > 500 {
        return Err(ApiError::bad_request("send 1 to 500 listens"));
    }
    let payload: Vec<Value> = b
        .listens
        .iter()
        .map(|l| {
            let mut info = json!({ "media_player": "FluidMusic", "submission_client": "FluidMusic", "submission_client_version": env!("CARGO_PKG_VERSION") });
            if let Some(d) = l.duration_ms {
                info["duration_ms"] = json!(d);
            }
            json!({ "listened_at": l.listened_at, "track_metadata": { "artist_name": l.artist, "track_name": l.track, "release_name": l.album, "additional_info": info } })
        })
        .collect();
    let body = json!({ "listen_type": if payload.len() == 1 { "single" } else { "import" }, "payload": payload });
    let r = s
        .inner
        .open_http
        .post(format!("{LISTENBRAINZ}/submit-listens"))
        .header("Authorization", format!("Token {token}"))
        .json(&body)
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "ListenBrainz didn't answer"))?;
    if !r.status().is_success() {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            format!("ListenBrainz answered {}", r.status()),
        ));
    }
    let n = b.listens.len();
    Ok(Json(
        json!({ "sent": n, "lookups": [lookup("listenbrainz.org", format!("{n} listen(s)"))] }),
    ))
}
