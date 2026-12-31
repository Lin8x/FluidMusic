//! HTTP API routes under `/api`.

use axum::extract::{FromRequestParts, Path, Query, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::auth::{Role, TokenInfo};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use crate::stream;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/health", get(health))
        .route("/stats", get(stats))
        .route("/tracks", get(tracks))
        .route("/tracks/{id}", get(track))
        .route("/tracks/{id}/stream", get(stream_track))
        .route("/tracks/{id}/cover", get(cover))
        .route("/albums", get(albums))
        .route("/albums/{id}", get(album))
        .route("/artists", get(artists))
        .route("/artists/{id}", get(artist))
        .route("/search", get(search))
        .route("/scan", post(scan))
        .route("/tokens", get(list_tokens).post(create_token))
        .route("/tokens/{id}", delete(revoke_token))
        .route("/me", get(me))
        .route("/videos", get(videos))
        .route("/videos/{id}/stream", get(stream_video))
}

async fn videos(_: Auth, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.with_library(|l| l.videos()).await?))
}

/// Streams a music video file (Range requests work).
async fn stream_video(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let v = s
        .with_library(move |l| l.video(id))
        .await?
        .ok_or_else(|| ApiError::not_found("video"))?;
    stream::serve_file(&v.path, &headers).await
}

/// An authenticated caller. Accepts `Authorization: Bearer <token>`, or a
/// `token` query parameter for media URLs used directly by `<audio>`/`<img>`.
pub struct Auth(pub TokenInfo);

fn token_from_parts(parts: &Parts) -> Option<String> {
    if let Some(v) = parts.headers.get(header::AUTHORIZATION)
        && let Ok(v) = v.to_str()
        && let Some(t) = v.strip_prefix("Bearer ")
    {
        return Some(t.trim().to_owned());
    }
    parts.uri.query().and_then(|q| {
        q.split('&')
            .filter_map(|kv| kv.split_once('='))
            .find(|(k, _)| *k == "token")
            .map(|(_, v)| v.to_owned())
    })
}

impl FromRequestParts<AppState> for Auth {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> ApiResult<Self> {
        // Linked devices prove themselves with their keys, never a token.
        if let Some(l) = parts.extensions.get::<crate::link_api::Peer>() {
            return Ok(Auth(l.as_token()));
        }
        let ip = client_ip(parts, state);
        let fail = || {
            // Count wrong tokens per address; past the limit, it has to wait.
            if let Some(ip) = ip
                && !state.inner.auth_limiter.allow(ip)
            {
                return ApiError::new(
                    StatusCode::TOO_MANY_REQUESTS,
                    "too many wrong tokens; wait a minute",
                );
            }
            ApiError::unauthorized()
        };
        let token = token_from_parts(parts).ok_or_else(ApiError::unauthorized)?;
        // Tokens are fm_ + 64 hex chars; reject anything else without a lookup.
        if token.len() != 67 || !token.starts_with("fm_") {
            return Err(fail());
        }
        let info = state
            .with_tokens(move |t| t.check(&token))
            .await?
            .ok_or_else(fail)?;
        crate::signin::still_you(parts, &info)?;
        Ok(Auth(info))
    }
}

/// The caller's address for rate limiting, when the server was started with
/// connection info. Forwarding headers count only from `trusted_proxies`.
pub fn client_ip(parts: &Parts, state: &AppState) -> Option<std::net::IpAddr> {
    let peer = parts
        .extensions
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|c| c.0.ip())?;
    // The tunnel this server runs itself is its proxy too.
    let own = listener(parts).is_remote() && peer.is_loopback() && state.inner.away.runs_tunnel();
    let own = own.then(|| crate::trust::ProxyList::parse("127.0.0.1 ::1").unwrap_or_default());
    Some(crate::trust::client_ip(
        peer,
        &parts.headers,
        own.as_ref().unwrap_or(&state.inner.proxies),
    ))
}

/// Which listener the request arrived on (the LAN one when unset).
pub fn listener(parts: &Parts) -> crate::trust::Listener {
    parts
        .extensions
        .get::<crate::trust::Listener>()
        .copied()
        .unwrap_or(crate::trust::Listener::Lan)
}

/// An authenticated admin.
pub struct Admin(pub TokenInfo);

impl FromRequestParts<AppState> for Admin {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> ApiResult<Self> {
        let Auth(info) = Auth::from_request_parts(parts, state).await?;
        if info.role == Role::Admin {
            Ok(Admin(info))
        } else {
            Err(ApiError::forbidden())
        }
    }
}

async fn health(State(s): State<AppState>, mut parts: Parts) -> ApiResult<Json<Value>> {
    // Away from home, strangers don't learn what this is.
    if listener(&parts).is_remote() {
        Auth::from_request_parts(&mut parts, &s).await?;
    }
    let signin = s.with_tokens(|t| t.has_people()).await?;
    let c = &s.inner.config;
    Ok(Json(json!({
        "ok": true,
        // Whether the web page should ask for a password and code first.
        "signin": signin,
        "id": s.inner.server_id(),
        "name": c.name,
        "version": env!("CARGO_PKG_VERSION"),
        "onion_address": c.tor.onion_address,
        "transcoding": s.inner.ffmpeg.is_some(),
    })))
}

async fn me(Auth(info): Auth) -> Json<TokenInfo> {
    Json(info)
}

async fn stats(_: Auth, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.with_library(|l| l.stats()).await?))
}

#[derive(Deserialize)]
struct Page {
    limit: Option<u32>,
    offset: Option<u32>,
}

async fn tracks(
    _: Auth,
    State(s): State<AppState>,
    Query(p): Query<Page>,
) -> ApiResult<impl IntoResponse> {
    let limit = p.limit.unwrap_or(500).min(5000);
    let offset = p.offset.unwrap_or(0);
    Ok(Json(
        s.with_library(move |l| l.tracks(limit, offset)).await?,
    ))
}

async fn track(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<impl IntoResponse> {
    s.with_library(move |l| l.track(id))
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::not_found("track"))
}

#[derive(Deserialize)]
struct StreamQuery {
    format: Option<String>,
    bitrate: Option<u32>,
}

async fn stream_track(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Query(q): Query<StreamQuery>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let path = row.track.path;
    match q.format.as_deref() {
        None | Some("original" | "") => stream::serve_file(&path, &headers).await,
        Some(f) => {
            let fmt = stream::TranscodeFormat::parse(f).ok_or_else(|| {
                ApiError::bad_request("format must be original, opus, mp3 or aac")
            })?;
            let ffmpeg = s.inner.ffmpeg.clone().ok_or_else(|| {
                ApiError::new(
                    StatusCode::NOT_IMPLEMENTED,
                    "transcoding needs ffmpeg on the server; use format=original",
                )
            })?;
            stream::transcode(&ffmpeg, &path, fmt, stream::clamp_bitrate(q.bitrate)).await
        }
    }
}

async fn cover(_: Auth, State(s): State<AppState>, Path(id): Path<i64>) -> ApiResult<Response> {
    let row = s
        .with_library(move |l| l.track(id))
        .await?
        .ok_or_else(|| ApiError::not_found("track"))?;
    let path = row.track.path;
    let st = s.clone();
    let cover = tokio::task::spawn_blocking(move || {
        // A cover kept by the library (the file couldn't be written) wins.
        if let Some((mime, data)) = crate::source::kept_cover(&st, &path) {
            return Some(fluidmusic_core::tags::Cover {
                mime: mime.to_owned(),
                data,
            });
        }
        // An unreadable file simply has no cover.
        fluidmusic_core::tags::read_cover(&path).unwrap_or(None)
    })
    .await?
    .ok_or_else(|| ApiError::not_found("cover"))?;
    let mut r = cover.data.into_response();
    let h = r.headers_mut();
    if let Ok(v) = HeaderValue::from_str(&cover.mime) {
        h.insert(header::CONTENT_TYPE, v);
    }
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=86400"),
    );
    Ok(r)
}

async fn albums(_: Auth, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(
        s.with_library(|l| {
            let mut albums = l.albums()?;
            crate::playlist_albums::mark(l, &mut albums)?;
            Ok(albums)
        })
        .await?,
    ))
}

async fn album(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<impl IntoResponse> {
    s.with_library(move |l| {
        let mut d = l.album(id)?;
        if let Some(d) = &mut d {
            crate::playlist_albums::mark(l, std::slice::from_mut(&mut d.album))?;
        }
        Ok(d)
    })
    .await?
    .map(Json)
    .ok_or_else(|| ApiError::not_found("album"))
}

async fn artists(_: Auth, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.with_library(|l| l.artists()).await?))
}

async fn artist(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<impl IntoResponse> {
    s.with_library(move |l| l.artist(id))
        .await?
        .map(Json)
        .ok_or_else(|| ApiError::not_found("artist"))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    limit: Option<u32>,
}

async fn search(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<impl IntoResponse> {
    if q.q.chars().count() > 200 {
        return Err(ApiError::bad_request("search is limited to 200 characters"));
    }
    let limit = q.limit.unwrap_or(50).min(200);
    Ok(Json(s.with_library(move |l| l.search(&q.q, limit)).await?))
}

/// Rescans every configured library folder.
pub async fn run_scan(s: &AppState) -> ApiResult<Value> {
    let _guard = s.inner.scan_lock.lock().await;
    let roots = crate::library::roots(s);
    let reports = s
        .with_library(move |l| {
            let mut out = Vec::new();
            for root in &roots {
                let r = l.rescan(root)?;
                out.push(json!({
                    "folder": root,
                    "added": r.added,
                    "updated": r.updated,
                    "unchanged": r.unchanged,
                    "removed": r.removed,
                    "failed": r.failed.len(),
                }));
            }
            Ok(out)
        })
        .await?;
    if let Err(e) = crate::libfile::sync(s).await {
        tracing::warn!("can't update the library file: {}", e.message);
    }
    crate::trash::clear_old(s).await;
    Ok(json!({ "libraries": reports }))
}

async fn scan(_: Admin, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(run_scan(&s).await?))
}

async fn list_tokens(_: Admin, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    Ok(Json(s.with_tokens(|t| t.list()).await?))
}

#[derive(Deserialize)]
struct NewToken {
    name: String,
    #[serde(default)]
    admin: bool,
}

async fn create_token(
    _: Admin,
    State(s): State<AppState>,
    Json(req): Json<NewToken>,
) -> ApiResult<impl IntoResponse> {
    let name = req.name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 64 {
        return Err(ApiError::bad_request("name must be 1 to 64 characters"));
    }
    let role = if req.admin {
        Role::Admin
    } else {
        Role::Listener
    };
    let (info, secret) = s.with_tokens(move |t| t.create(&name, role)).await?;
    // The secret is returned once and never stored or logged.
    Ok((
        StatusCode::CREATED,
        Json(json!({ "token": secret, "info": info })),
    ))
}

async fn revoke_token(
    Admin(me): Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
) -> ApiResult<StatusCode> {
    if id == me.id {
        return Err(ApiError::bad_request("a token can't revoke itself"));
    }
    if s.with_tokens(move |t| t.revoke(id)).await? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::not_found("token"))
    }
}
