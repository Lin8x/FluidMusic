//! HTTP routes for sync, device linking, backups and server-to-server mirroring.

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, FromRequestParts, Path, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use futures_core::Stream;
use serde::Deserialize;
use serde_json::json;
use tokio::io::AsyncWriteExt;

use crate::api::{Admin, Auth};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;
use crate::sync::{self, NewDevice, SpaceExport, SyncError, SyncStore};

/// Largest backup file accepted.
pub const MAX_BACKUP: u64 = 1024 * 1024 * 1024;

pub fn router() -> Router<AppState> {
    let sync_limit = DefaultBodyLimit::max(sync::MAX_BLOB * 2);
    Router::new()
        .route("/sync", post(create).layer(sync_limit))
        .route("/sync/recover", get(recover))
        .route(
            "/sync/{id}",
            get(get_blob)
                .put(put_blob)
                .delete(delete_space)
                .layer(sync_limit),
        )
        .route("/sync/{id}/devices", get(devices).post(add_device))
        .route("/sync/{id}/public-keys", get(public_keys))
        .route("/sync/{id}/key", get(my_key))
        .route("/sync/{id}/rotate", post(rotate).layer(sync_limit))
        .route("/pair", post(start_pair))
        .route("/pair/{code}", get(get_pair))
        .route("/pair/{code}/answer", get(take_answer).post(answer_pair))
        .route("/backups/{ns}", get(list_backups))
        .route(
            "/backups/{ns}/{name}",
            put(upload_backup)
                .get(download_backup)
                .delete(delete_backup)
                .layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/mirror/sync/{id}",
            get(mirror_get).put(mirror_space).layer(sync_limit),
        )
        .route("/mirror/changes", get(mirror_changes))
        .route(
            "/mirror/backups/{ns}/{name}",
            put(mirror_backup)
                .get(mirror_download)
                .layer(DefaultBodyLimit::disable()),
        )
}

impl From<SyncError> for ApiError {
    fn from(e: SyncError) -> Self {
        match e {
            SyncError::NotFound => ApiError::not_found("sync space"),
            SyncError::NotLinked => {
                ApiError::new(StatusCode::FORBIDDEN, "this device isn't linked")
            }
            SyncError::Exists => ApiError::new(StatusCode::CONFLICT, "already exists"),
            SyncError::Conflict { version, epoch } => ApiError::new(
                StatusCode::CONFLICT,
                format!("changed elsewhere: version {version}, epoch {epoch}"),
            ),
            SyncError::Invalid(what) => ApiError::bad_request(format!("invalid {what}")),
            SyncError::Db(e) => ApiError::internal(e),
        }
    }
}

/// Runs `f` with the sync store on a blocking thread.
pub(crate) async fn with_sync<T, F>(s: &AppState, f: F) -> ApiResult<T>
where
    F: FnOnce(&mut SyncStore) -> sync::Result<T> + Send + 'static,
    T: Send + 'static,
{
    let inner = s.inner.clone();
    let out = tokio::task::spawn_blocking(move || {
        let mut st = inner.sync.lock().unwrap_or_else(|p| p.into_inner());
        f(&mut st)
    })
    .await?;
    Ok(out?)
}

fn device_header(h: &HeaderMap) -> ApiResult<String> {
    let d = h
        .get("x-device")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::bad_request("missing X-Device"))?;
    if !sync::valid_id(d) {
        return Err(ApiError::bad_request("invalid X-Device"));
    }
    Ok(d.to_owned())
}

fn num_header(h: &HeaderMap, name: &str) -> ApiResult<i64> {
    h.get(name)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| ApiError::bad_request(format!("missing {name}")))
}

/// A request's headers, and the linked device it came from, if any.
struct Caller {
    h: HeaderMap,
    link: Option<String>,
}

impl std::ops::Deref for Caller {
    type Target = HeaderMap;
    fn deref(&self) -> &HeaderMap {
        &self.h
    }
}

impl<S: Sync> FromRequestParts<S> for Caller {
    type Rejection = std::convert::Infallible;
    async fn from_request_parts(p: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        Ok(Self {
            h: p.headers.clone(),
            link: p
                .extensions
                .get::<crate::link_api::Peer>()
                .map(|p| p.id.clone()),
        })
    }
}

/// Checks the calling device belongs to the space.
async fn linked(s: &AppState, id: &str, h: &Caller) -> ApiResult<String> {
    let dev = device_header(h)?;
    let (i, d, l) = (id.to_owned(), dev.clone(), h.link.clone());
    with_sync(s, move |st| st.touch(&i, &d, l.as_deref())).await?;
    Ok(dev)
}

fn conflict_response(e: SyncError) -> Response {
    match e {
        SyncError::Conflict { version, epoch } => (
            StatusCode::CONFLICT,
            Json(json!({ "error": "changed elsewhere", "version": version, "epoch": epoch })),
        )
            .into_response(),
        other => ApiError::from(other).into_response(),
    }
}

#[derive(Deserialize)]
struct DeviceBody {
    id: String,
    name: String,
    public_key: String,
    wrapped_key: String,
}

impl DeviceBody {
    fn as_new(&self) -> NewDevice<'_> {
        NewDevice {
            id: &self.id,
            name: &self.name,
            public_key: &self.public_key,
            wrapped_key: &self.wrapped_key,
        }
    }
}

#[derive(Deserialize)]
struct CreateBody {
    id: String,
    data: String,
    device: DeviceBody,
}

async fn create(
    _: Auth,
    State(s): State<AppState>,
    Json(b): Json<CreateBody>,
) -> ApiResult<Response> {
    let data = B64
        .decode(&b.data)
        .map_err(|_| ApiError::bad_request("data must be base64"))?;
    let v = with_sync(&s, move |st| st.create(&b.id, &data, &b.device.as_new())).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "version": v, "epoch": 1 })),
    )
        .into_response())
}

/// Finds the sync space for recovery words, by the id they give (in
/// `X-Device`, so it's in no address). Everything in it stays sealed; only the
/// words open it.
async fn recover(_: Auth, State(s): State<AppState>, h: Caller) -> ApiResult<impl IntoResponse> {
    let id = device_header(&h)?;
    let space = with_sync(&s, move |st| st.find_recovery(&id)).await?;
    Ok(Json(json!({ "sync": space })))
}

async fn get_blob(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
) -> ApiResult<Response> {
    linked(&s, &id, &h).await?;
    // A linked device can be removed here, on the command line or from another
    // device, so look now, before anyone reads what it could read.
    let i = id.clone();
    let any = with_sync(&s, move |st| Ok(!st.links(&i)?.is_empty())).await?;
    let still: Vec<String> = if any {
        let l = s.links()?;
        crate::link_api::blocking(move || l.devices())
            .await?
            .into_iter()
            .map(|d| d.id)
            .collect()
    } else {
        vec![]
    };
    let (new_key, b) = with_sync(&s, move |st| {
        let new_key = st.settle(&id, |l| still.iter().any(|s| s == l))?;
        Ok((new_key, st.blob(&id)?))
    })
    .await?;
    let mut r = b.data.into_response();
    let hm = r.headers_mut();
    hm.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    hm.insert("x-version", HeaderValue::from(b.version));
    hm.insert("x-epoch", HeaderValue::from(b.epoch));
    if new_key {
        hm.insert("x-new-key", HeaderValue::from_static("1"));
    }
    hm.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(r)
}

async fn put_blob(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
    body: Bytes,
) -> ApiResult<Response> {
    linked(&s, &id, &h).await?;
    let (v, e) = (num_header(&h, "x-version")?, num_header(&h, "x-epoch")?);
    let inner = s.inner.clone();
    let r = tokio::task::spawn_blocking(move || {
        let mut st = inner.sync.lock().unwrap_or_else(|p| p.into_inner());
        st.put(&id, v, e, &body)
    })
    .await?;
    Ok(match r {
        Ok(nv) => Json(json!({ "version": nv, "epoch": e })).into_response(),
        Err(err) => conflict_response(err),
    })
}

async fn delete_space(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
) -> ApiResult<StatusCode> {
    linked(&s, &id, &h).await?;
    with_sync(&s, move |st| st.delete(&id)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn devices(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
) -> ApiResult<impl IntoResponse> {
    linked(&s, &id, &h).await?;
    Ok(Json(with_sync(&s, move |st| st.devices(&id)).await?))
}

async fn public_keys(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
) -> ApiResult<impl IntoResponse> {
    linked(&s, &id, &h).await?;
    let keys = with_sync(&s, move |st| st.public_keys(&id)).await?;
    Ok(Json(
        keys.into_iter()
            .map(|(id, pk)| json!({ "id": id, "public_key": pk }))
            .collect::<Vec<_>>(),
    ))
}

async fn my_key(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
) -> ApiResult<impl IntoResponse> {
    let dev = linked(&s, &id, &h).await?;
    let (w, e) = with_sync(&s, move |st| st.key_for(&id, &dev)).await?;
    Ok(Json(json!({ "wrapped_key": w, "epoch": e })))
}

#[derive(Deserialize)]
struct AddDeviceBody {
    epoch: i64,
    device: DeviceBody,
}

async fn add_device(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
    Json(b): Json<AddDeviceBody>,
) -> ApiResult<StatusCode> {
    linked(&s, &id, &h).await?;
    with_sync(&s, move |st| {
        st.add_device(&id, b.epoch, &b.device.as_new())
    })
    .await?;
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
struct RotateBody {
    version: i64,
    #[serde(default)]
    revoke: Vec<String>,
    keys: std::collections::BTreeMap<String, String>,
    data: String,
}

async fn rotate(
    _: Auth,
    State(s): State<AppState>,
    Path(id): Path<String>,
    h: Caller,
    Json(b): Json<RotateBody>,
) -> ApiResult<Response> {
    linked(&s, &id, &h).await?;
    let data = B64
        .decode(&b.data)
        .map_err(|_| ApiError::bad_request("data must be base64"))?;
    let keys: Vec<(String, String)> = b.keys.into_iter().collect();
    let inner = s.inner.clone();
    let r = tokio::task::spawn_blocking(move || {
        let mut st = inner.sync.lock().unwrap_or_else(|p| p.into_inner());
        st.rotate(&id, b.version, &b.revoke, &keys, &data)
    })
    .await?;
    Ok(match r {
        Ok((v, e)) => Json(json!({ "version": v, "epoch": e })).into_response(),
        Err(err) => conflict_response(err),
    })
}

#[derive(Deserialize)]
struct PairBody {
    public_key: String,
    name: String,
}

async fn start_pair(
    _: Auth,
    State(s): State<AppState>,
    peer: Option<axum::Extension<crate::link_api::Peer>>,
    Json(b): Json<PairBody>,
) -> ApiResult<impl IntoResponse> {
    let code = with_sync(&s, move |st| st.start_pairing(&b.public_key, &b.name)).await?;
    if let Some(axum::Extension(p)) = peer {
        s.inner.nearby.paired(&code, &p.id);
    }
    Ok((
        StatusCode::CREATED,
        Json(json!({ "code": code, "expires_in": sync::PAIRING_SECS })),
    ))
}

async fn get_pair(
    _: Auth,
    State(s): State<AppState>,
    Path(code): Path<String>,
) -> ApiResult<impl IntoResponse> {
    let (pk, name) = with_sync(&s, move |st| st.pairing(&code))
        .await
        .map_err(|_| ApiError::not_found("link code"))?;
    Ok(Json(json!({ "public_key": pk, "name": name })))
}

#[derive(Deserialize)]
struct AnswerBody {
    answer: String,
}

async fn answer_pair(
    _: Auth,
    State(s): State<AppState>,
    Path(code): Path<String>,
    Json(b): Json<AnswerBody>,
) -> ApiResult<StatusCode> {
    with_sync(&s, move |st| st.answer_pairing(&code, &b.answer))
        .await
        .map_err(|_| ApiError::not_found("link code"))?;
    Ok(StatusCode::NO_CONTENT)
}

async fn take_answer(
    _: Auth,
    State(s): State<AppState>,
    Path(code): Path<String>,
) -> ApiResult<Response> {
    match with_sync(&s, move |st| st.take_answer(&code))
        .await
        .map_err(|_| ApiError::not_found("link code"))?
    {
        Some(a) => Ok(Json(json!({ "answer": a })).into_response()),
        None => Ok(StatusCode::NO_CONTENT.into_response()),
    }
}

// ---------- backups ----------

pub(crate) async fn write_stream<S>(
    path: &std::path::Path,
    mut stream: S,
    max: u64,
) -> ApiResult<u64>
where
    S: Stream<Item = Result<Bytes, axum::Error>> + Unpin,
{
    if let Some(dir) = path.parent() {
        tokio::fs::create_dir_all(dir).await?;
    }
    let tmp = path.with_extension("partial");
    let mut f = tokio::fs::File::create(&tmp).await?;
    let mut total = 0u64;
    loop {
        let next = std::future::poll_fn(|cx| std::pin::Pin::new(&mut stream).poll_next(cx)).await;
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|_| ApiError::bad_request("upload interrupted"))?;
        total += chunk.len() as u64;
        if total > max {
            drop(f);
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(ApiError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "backup is too large",
            ));
        }
        f.write_all(&chunk).await?;
    }
    f.sync_all().await?;
    tokio::fs::rename(&tmp, path).await?;
    Ok(total)
}

async fn upload_backup(
    _: Auth,
    State(s): State<AppState>,
    Path((ns, name)): Path<(String, String)>,
    body: Body,
) -> ApiResult<StatusCode> {
    store_backup(&s, ns, name, body).await
}

async fn store_backup(s: &AppState, ns: String, name: String, body: Body) -> ApiResult<StatusCode> {
    let (n2, nm2) = (ns.clone(), name.clone());
    let path = with_sync(s, move |st| st.backup_path(&n2, &nm2)).await?;
    let size = write_stream(&path, body.into_data_stream(), MAX_BACKUP).await?;
    with_sync(s, move |st| st.record_backup(&ns, &name, size as i64)).await?;
    Ok(StatusCode::CREATED)
}

async fn list_backups(
    _: Auth,
    State(s): State<AppState>,
    Path(ns): Path<String>,
) -> ApiResult<impl IntoResponse> {
    if !sync::valid_id(&ns) {
        return Err(ApiError::bad_request("invalid backup space"));
    }
    Ok(Json(with_sync(&s, move |st| st.backups(&ns)).await?))
}

async fn download_backup(
    _: Auth,
    s: State<AppState>,
    path: Path<(String, String)>,
) -> ApiResult<Response> {
    send_backup(s, path).await
}

async fn send_backup(
    State(s): State<AppState>,
    Path((ns, name)): Path<(String, String)>,
) -> ApiResult<Response> {
    let path = with_sync(&s, move |st| st.backup_path(&ns, &name)).await?;
    let f = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(_) => return Err(ApiError::not_found("backup")),
    };
    let len = f.metadata().await?.len();
    let mut r = Response::new(Body::from_stream(tokio_util::io::ReaderStream::new(f)));
    let h = r.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
    Ok(r)
}

async fn delete_backup(
    _: Auth,
    State(s): State<AppState>,
    Path((ns, name)): Path<(String, String)>,
) -> ApiResult<StatusCode> {
    let (n2, nm2) = (ns.clone(), name.clone());
    let path = with_sync(&s, move |st| st.backup_path(&n2, &nm2)).await?;
    let existed = with_sync(&s, move |st| st.forget_backup(&ns, &name)).await?;
    let _ = tokio::fs::remove_file(&path).await;
    if existed {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(ApiError::not_found("backup"))
    }
}

// ---------- mirroring (admin tokens of peer servers) ----------

/// What changed since a time, for a linked backup server to fetch.
#[derive(serde::Serialize, Deserialize)]
pub struct Changes {
    /// Ask with this next time.
    pub until: i64,
    pub spaces: Vec<String>,
    /// (space, name)
    pub backups: Vec<(String, String)>,
}

#[derive(Deserialize)]
struct Since {
    #[serde(default)]
    since: i64,
}

async fn mirror_changes(
    _: crate::link_api::Keeps,
    State(s): State<AppState>,
    axum::extract::Query(q): axum::extract::Query<Since>,
) -> ApiResult<Json<Changes>> {
    // Overlap a little, so nothing written meanwhile is missed.
    let until = sync::now() - 60;
    let (spaces, backups) = with_sync(&s, move |st| {
        Ok((st.changed_spaces(q.since)?, st.backups_since(q.since)?))
    })
    .await?;
    Ok(Json(Changes {
        until,
        spaces,
        backups: backups.into_iter().map(|(ns, n, _)| (ns, n)).collect(),
    }))
}

async fn mirror_get(
    _: crate::link_api::Keeps,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<SpaceExport>> {
    Ok(Json(with_sync(&s, move |st| st.export_space(&id)).await?))
}

async fn mirror_download(
    _: crate::link_api::Keeps,
    s: State<AppState>,
    path: Path<(String, String)>,
) -> ApiResult<Response> {
    send_backup(s, path).await
}

async fn mirror_space(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<SpaceExport>,
) -> ApiResult<impl IntoResponse> {
    let taken = with_sync(&s, move |st| st.import_space(&id, &b)).await?;
    Ok(Json(json!({ "taken": taken })))
}

async fn mirror_backup(
    _: Admin,
    State(s): State<AppState>,
    Path((ns, name)): Path<(String, String)>,
    body: Body,
) -> ApiResult<StatusCode> {
    let (n2, nm2) = (ns.clone(), name.clone());
    let path = with_sync(&s, move |st| st.backup_path(&n2, &nm2)).await?;
    if tokio::fs::try_exists(&path).await.unwrap_or(false) {
        return Ok(StatusCode::OK);
    }
    store_backup(&s, ns, name, body).await
}
