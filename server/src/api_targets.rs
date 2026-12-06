//! Admin routes for backup destinations (see `targets.rs`).

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::api::Admin;
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use crate::targets::{self, Destination, Retention, Schedule, Target};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/targets", get(list).post(create))
        .route("/targets/test", post(test_new))
        .route("/targets/{id}", get(one).put(update).delete(delete))
        .route("/targets/{id}/run", post(run_now))
        .route("/targets/{id}/backups", get(backups))
}

#[derive(Deserialize)]
struct Body {
    name: String,
    dest: Destination,
    schedule: Schedule,
    #[serde(default)]
    retention: Retention,
    /// Backup password; empty keeps the current one when editing. Send
    /// `"encrypt": false` to store copies unencrypted.
    #[serde(default)]
    password: String,
    #[serde(default = "yes")]
    encrypt: bool,
}

fn yes() -> bool {
    true
}

fn check(b: &Body) -> ApiResult<()> {
    if b.name.trim().is_empty() || b.name.chars().count() > 60 {
        return Err(ApiError::bad_request("name it (up to 60 characters)"));
    }
    b.schedule.validate().map_err(ApiError::bad_request)?;
    if let Destination::Folder { path } = &b.dest
        && !std::path::Path::new(path).is_absolute()
    {
        return Err(ApiError::bad_request(
            "use a full folder path, like /backups",
        ));
    }
    Ok(())
}

fn password_ok(p: &str) -> ApiResult<()> {
    let n = p.chars().count();
    if !(8..=64).contains(&n) {
        return Err(ApiError::bad_request(
            "the backup password must be 8 to 64 characters",
        ));
    }
    Ok(())
}

async fn list(_: Admin, State(s): State<AppState>) -> Json<Value> {
    Json(json!({ "targets": s.inner.targets.all().iter().map(Target::public).collect::<Vec<_>>() }))
}

async fn one(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let t = s
        .inner
        .targets
        .get(&id)
        .ok_or_else(|| ApiError::not_found("destination"))?;
    Ok(Json(t.public()))
}

async fn create(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<Body>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    check(&b)?;
    if b.encrypt {
        password_ok(&b.password)?;
    }
    let mut dest = b.dest;
    // Check it works first; SFTP remembers the server's key from now on.
    if let Some(fp) = targets::test(&dest).await.map_err(ApiError::bad_request)?
        && let Destination::Sftp { fingerprint, .. } = &mut dest
    {
        *fingerprint = fp;
    }
    let t = Target {
        id: crate::sync::random_hex(),
        name: b.name.trim().to_owned(),
        dest,
        schedule: b.schedule,
        retention: b.retention,
        password: if b.encrypt { b.password } else { String::new() },
        history: vec![],
        last_hash: String::new(),
        failures: 0,
        retry_at: 0,
    };
    s.inner.targets.upsert(t.clone())?;
    Ok((StatusCode::CREATED, Json(t.public())))
}

async fn update(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<Body>,
) -> ApiResult<Json<Value>> {
    check(&b)?;
    let mut t = s
        .inner
        .targets
        .get(&id)
        .ok_or_else(|| ApiError::not_found("destination"))?;
    let mut dest = b.dest;
    dest.keep_secrets_from(&t.dest);
    if dest != t.dest
        && let Some(fp) = targets::test(&dest).await.map_err(ApiError::bad_request)?
        && let Destination::Sftp { fingerprint, .. } = &mut dest
        && fingerprint.is_empty()
    {
        *fingerprint = fp;
    }
    t.name = b.name.trim().to_owned();
    t.dest = dest;
    t.schedule = b.schedule;
    t.retention = b.retention;
    if !b.encrypt {
        t.password.clear();
    } else if !b.password.is_empty() {
        password_ok(&b.password)?;
        t.password = b.password;
    } else if t.password.is_empty() {
        return Err(ApiError::bad_request("choose a backup password"));
    }
    t.last_hash.clear(); // settings changed: make a fresh copy next time
    s.inner.targets.upsert(t.clone())?;
    Ok(Json(t.public()))
}

async fn delete(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<StatusCode> {
    if s.inner.targets.remove(&id)? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::not_found("destination"))
    }
}

async fn test_new(_: Admin, Json(d): Json<Destination>) -> ApiResult<Json<Value>> {
    let fp = targets::test(&d).await.map_err(ApiError::bad_request)?;
    Ok(Json(json!({ "ok": true, "fingerprint": fp })))
}

async fn run_now(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let r = targets::run(&s, &id, true)
        .await
        .map_err(ApiError::bad_request)?;
    Ok(Json(json!({ "run": r })))
}

async fn backups(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let t = s
        .inner
        .targets
        .get(&id)
        .ok_or_else(|| ApiError::not_found("destination"))?;
    let names = targets::list(&t.dest)
        .await
        .map_err(|e| ApiError::new(StatusCode::BAD_GATEWAY, e))?;
    Ok(Json(json!({ "backups": names })))
}
