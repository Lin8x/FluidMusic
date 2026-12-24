//! Routes for discovery and remote playback.

use std::time::Duration;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::json;

use crate::api::Auth;
use crate::discover;
use crate::error::{ApiError, ApiResult};
use crate::players::{Command, PlayerError, PlayerState};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/discover", get(discover_songs))
        .route("/discover/search", get(search_songs))
        .route(
            "/discover/save/{id}",
            axum::routing::post(crate::api_library::save_found),
        )
        .route("/discover/stream/{id}", get(stream))
        .route("/discover/cover/{id}", get(cover))
        .route("/players", get(list_players).post(register))
        .route("/players/{id}", get(get_player).delete(unregister))
        .route("/players/{id}/state", put(report))
        .route(
            "/players/{id}/commands",
            get(take_commands).post(send_command),
        )
}

impl From<PlayerError> for ApiError {
    fn from(e: PlayerError) -> Self {
        match e {
            PlayerError::NotFound => ApiError::not_found("player"),
            PlayerError::Invalid(w) => ApiError::bad_request(format!("invalid {w}")),
        }
    }
}

#[derive(Deserialize)]
struct DiscoverQuery {
    #[serde(default)]
    genres: String,
    #[serde(default)]
    artists: String,
    limit: Option<usize>,
}

async fn discover_songs(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<DiscoverQuery>,
) -> ApiResult<impl IntoResponse> {
    let cfg = &s.inner.config.discovery;
    if !cfg.enabled {
        return Err(ApiError::new(
            StatusCode::NOT_IMPLEMENTED,
            "discovery is turned off on this server",
        ));
    }
    let genres = discover::clean_terms(&q.genres);
    let artists = discover::clean_terms(&q.artists);
    if genres.is_empty() && artists.is_empty() {
        return Err(ApiError::bad_request("give at least one genre or artist"));
    }
    let limit = q.limit.unwrap_or(12).clamp(1, 40);
    let d = discover::discover(
        &s.inner.http,
        &s.inner.catalog,
        &genres,
        &artists,
        limit,
        &cfg.endpoint,
        &cfg.archive,
    )
    .await;
    for l in &d.lookups {
        tracing::info!(to = %l.to, what = %l.what, "discovery lookup");
    }
    Ok(Json(d))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    limit: Option<usize>,
}

/// Songs you can download for free, found by what you type.
async fn search_songs(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<impl IntoResponse> {
    let cfg = &s.inner.config.discovery;
    if !cfg.enabled {
        return Err(ApiError::new(
            StatusCode::NOT_IMPLEMENTED,
            "searching free music sites is turned off on this server",
        ));
    }
    let query = discover::clean_query(&q.q)
        .ok_or_else(|| ApiError::bad_request("type a song or artist"))?;
    let limit = q.limit.unwrap_or(24).clamp(1, 40);
    let d = discover::search(
        &s.inner.http,
        &s.inner.catalog,
        &query,
        limit,
        &cfg.endpoint,
        &cfg.archive,
    )
    .await;
    for l in &d.lookups {
        tracing::info!(to = %l.to, what = %l.what, "discovery lookup");
    }
    Ok(Json(d))
}

/// Streams a suggested song through the server (Range requests pass through).
async fn stream(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    // A YouTube result played without saving it (see listen.rs).
    if let Some(video) = crate::listen::video_of(&id) {
        return crate::listen::serve(&s, video, &headers).await;
    }
    let url = s
        .inner
        .catalog
        .url(&id)
        .ok_or_else(|| ApiError::not_found("song"))?;
    proxy(&s, &id, &url, headers.get(header::RANGE), None).await
}

async fn cover(_: Auth, State(s): State<AppState>, Path(id): Path<String>) -> ApiResult<Response> {
    if let Some(video) = crate::listen::video_of(&id) {
        return crate::listen::cover(&s, video).await;
    }
    let url = s
        .inner
        .catalog
        .cover(&id)
        .ok_or_else(|| ApiError::not_found("cover"))?;
    proxy(&s, &id, &url, None, Some(5 * 1024 * 1024)).await
}

async fn proxy(
    s: &AppState,
    id: &str,
    url: &str,
    range: Option<&HeaderValue>,
    max_len: Option<u64>,
) -> ApiResult<Response> {
    // The URL came from this server's own catalogue and its host is allowlisted;
    // check again in case anything changed.
    let parsed = reqwest::Url::parse(url).map_err(|_| ApiError::not_found("song"))?;
    if !s.inner.catalog.may_fetch(id, &parsed) {
        return Err(ApiError::not_found("song"));
    }
    // Songs from plugins come from the plugin's own sites (and their CDNs).
    let (via, auth) = s.inner.catalog.via(id, &parsed);
    let client = match via {
        crate::discover::Via::Own => crate::plugins::own_client(),
        crate::discover::Via::Open => &s.inner.open_http,
        crate::discover::Via::Allowlist => &s.inner.http,
    };
    let mut req = client.get(parsed);
    if let Some(a) = auth {
        req = req.header(reqwest::header::AUTHORIZATION, a);
    }
    if let Some(r) = range {
        req = req.header(reqwest::header::RANGE, r.as_bytes());
    }
    let up = req
        .send()
        .await
        .map_err(|_| ApiError::new(StatusCode::BAD_GATEWAY, "the music service didn't answer"))?;
    let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    if !status.is_success() {
        return Err(ApiError::new(
            StatusCode::BAD_GATEWAY,
            "the music service refused",
        ));
    }
    if let (Some(max), Some(len)) = (max_len, up.content_length())
        && len > max
    {
        return Err(ApiError::new(StatusCode::BAD_GATEWAY, "too large"));
    }
    let mut out = Response::builder().status(status);
    for h in [
        header::CONTENT_TYPE,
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
    out = out.header(header::CACHE_CONTROL, "private, max-age=3600");
    out.body(Body::from_stream(up.bytes_stream()))
        .map_err(ApiError::internal)
}

#[derive(Deserialize)]
struct RegisterBody {
    id: String,
    name: String,
    kind: String,
}

async fn register(
    _: Auth,
    State(s): State<AppState>,
    Json(b): Json<RegisterBody>,
) -> ApiResult<StatusCode> {
    s.inner.players.register(&b.id, &b.name, &b.kind)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn unregister(_: Auth, State(s): State<AppState>, Path(id): Path<String>) -> StatusCode {
    s.inner.players.unregister(&id);
    StatusCode::NO_CONTENT
}

async fn list_players(_: Auth, State(s): State<AppState>) -> impl IntoResponse {
    Json(s.inner.players.list())
}

#[derive(Deserialize)]
struct StateWait {
    /// Return once the state's `rev` is newer than this.
    after: Option<u64>,
    /// Seconds to wait for a change (at most 25).
    wait: Option<u64>,
}

async fn get_player(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<StateWait>,
) -> ApiResult<impl IntoResponse> {
    let found = match q.after {
        Some(after) => {
            let wait = std::time::Duration::from_secs(q.wait.unwrap_or(25).min(25));
            s.inner.players.wait_state(&id, after, wait).await
        }
        None => s.inner.players.get(&id),
    };
    found.map(Json).ok_or_else(|| ApiError::not_found("player"))
}

async fn report(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(st): Json<PlayerState>,
) -> ApiResult<StatusCode> {
    s.inner.players.report(&id, st)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn send_command(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(c): Json<Command>,
) -> ApiResult<impl IntoResponse> {
    let seq = s.inner.players.send(&id, c)?;
    Ok(Json(json!({ "seq": seq })))
}

#[derive(Deserialize)]
struct TakeQuery {
    #[serde(default)]
    after: u64,
    /// Seconds to wait for a command (long poll), at most 25.
    wait: Option<u64>,
}

async fn take_commands(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Query(q): Query<TakeQuery>,
) -> ApiResult<impl IntoResponse> {
    let wait = Duration::from_secs(q.wait.unwrap_or(25).min(25));
    Ok(Json(s.inner.players.take(&id, q.after, wait).await?))
}
