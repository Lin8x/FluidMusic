//! Operations endpoints: health checks, metrics and the server's own updates.
//!
//! - `GET /healthz`: the process is up.
//! - `GET /readyz`: the databases answer.
//! - `GET /metrics`: Prometheus metrics (counts only), when `metrics = true`.
//! - `GET /api/server/update` (admin): the running and newest version, and how to update.
//! - `POST /api/server/update` (admin): update the Docker container (needs `updates.mode = "auto"`
//!   and the Docker socket).

use axum::extract::State;
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};

use crate::api::Admin;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

pub fn root_router(state: &AppState) -> Router<AppState> {
    let r = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/readyz", get(readyz));
    if state.inner.config.metrics {
        r.route("/metrics", get(metrics))
    } else {
        r
    }
}

pub fn api_router() -> Router<AppState> {
    Router::new().route("/server/update", get(update_status).post(update_now))
}

async fn readyz(State(s): State<AppState>) -> impl IntoResponse {
    let lib = s.with_library(|l| l.stats()).await;
    let tok = s.with_tokens(|t| t.count()).await;
    if lib.is_ok() && tok.is_ok() {
        (StatusCode::OK, "ready")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "not ready")
    }
}

async fn metrics(State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    let stats = s.with_library(|l| l.stats()).await?;
    let v = serde_json::to_value(stats).unwrap_or_default();
    let n = |k: &str| v.get(k).and_then(|x| x.as_u64()).unwrap_or(0);
    let players = s.inner.players.count();
    let body = format!(
        "# HELP fluidmusic_tracks Songs in the library.\n# TYPE fluidmusic_tracks gauge\nfluidmusic_tracks {}\n\
         # HELP fluidmusic_albums Albums in the library.\n# TYPE fluidmusic_albums gauge\nfluidmusic_albums {}\n\
         # HELP fluidmusic_artists Artists in the library.\n# TYPE fluidmusic_artists gauge\nfluidmusic_artists {}\n\
         # HELP fluidmusic_players Open apps that can play (Play on).\n# TYPE fluidmusic_players gauge\nfluidmusic_players {}\n\
         # HELP fluidmusic_uptime_seconds Seconds since the server started.\n# TYPE fluidmusic_uptime_seconds counter\nfluidmusic_uptime_seconds {}\n\
         # HELP fluidmusic_build_info The running version.\n# TYPE fluidmusic_build_info gauge\nfluidmusic_build_info{{version=\"{}\"}} 1\n",
        n("tracks"),
        n("albums"),
        n("artists"),
        players,
        s.inner.started.elapsed().as_secs(),
        env!("CARGO_PKG_VERSION"),
    );
    Ok(([(header::CONTENT_TYPE, "text/plain; version=0.0.4")], body))
}

async fn update_status(_: Admin, State(s): State<AppState>) -> Json<serde_json::Value> {
    let st = s.inner.updates.status(&s.inner.config).await;
    Json(serde_json::json!({
        "current": st.version,
        "latest": st.latest,
        "notes": "",
        "canUpdate": st.can_update,
        "command": st.command,
        "image": st.image,
    }))
}

async fn update_now(_: Admin, State(s): State<AppState>) -> ApiResult<impl IntoResponse> {
    crate::update::start(&s.inner.config)
        .await
        .map_err(|e| ApiError::new(StatusCode::CONFLICT, e))?;
    Ok((
        StatusCode::ACCEPTED,
        Json(serde_json::json!({ "ok": true, "restarting": true })),
    ))
}
