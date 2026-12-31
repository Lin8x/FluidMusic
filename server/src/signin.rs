//! Signing in from a browser with a name, a password and a code from an
//! authenticator app (TOTP, RFC 6238).
//!
//! Apps link with their own key; a browser can't keep one as safely, so a
//! person signs in instead. The browser then holds a token that ends after 30
//! days. Away from home, risky actions ask for the password and a new code
//! again. Passwords are stored as Argon2id hashes, and the authenticator
//! secrets encrypted with a key kept next to the server's link keys.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use axum::extract::{OriginalUri, Path, Request, State};
use axum::http::StatusCode;
use axum::http::request::Parts;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use fluidmusic_vault::crypto;
use fluidmusic_vault::lock::{self, LockKind, Secret};
use rusqlite::{OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use totp_rs::{Builder, Totp};

use crate::api::{Admin, Auth, client_ip, listener};
use crate::auth::{Role, TokenInfo, Tokens, generate_token, hash, now};
use crate::error::{ApiError, ApiResult};
use crate::link_api::{self, Peer};
use crate::state::AppState;

/// How long a browser stays signed in.
const STAY: i64 = 30 * 24 * 60 * 60;
/// How long "it's you" lasts for risky actions away from home.
const FRESH: i64 = 5 * 60;
/// Wrong tries for one name before it has to wait.
const TRIES: u32 = 10;
const WAIT: Duration = Duration::from_secs(15 * 60);
const AAD: &[u8] = b"fluidmusic signin authenticator v1";

const WRONG: &str = "That name, password or code isn’t right. Each code works once: wait for a new one, then try again.";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/signin", post(sign_in))
        .route("/signin/again", post(again))
        .route("/signin/out", post(sign_out))
        .route("/signins", get(list).post(create))
        .route("/signins/{id}/ready", post(ready))
        .route("/signins/{id}", delete(remove))
}

/// Checks one try at a time, so guesses can't race each other past the count
/// (or fill the memory with password hashing).
#[derive(Default)]
pub struct Door(tokio::sync::Mutex<HashMap<String, (u32, Instant)>>);

struct Person {
    id: i64,
    name: String,
    role: Role,
    password: String,
    secret: String,
    ready: bool,
}

impl Tokens {
    fn person(
        &self,
        column: &str,
        value: &dyn rusqlite::ToSql,
    ) -> rusqlite::Result<Option<Person>> {
        self.conn
            .query_row(
                &format!(
                    "SELECT id, name, role, password, secret, ready FROM people WHERE {column} = ?1"
                ),
                [value],
                |r| {
                    Ok(Person {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        // An unknown role gets the least.
                        role: Role::parse(&r.get::<_, String>(2)?).unwrap_or(Role::Listener),
                        password: r.get(3)?,
                        secret: r.get(4)?,
                        ready: r.get(5)?,
                    })
                },
            )
            .optional()
    }

    /// Marks a code as used. False if it, or a later one, was used before.
    fn use_step(&self, person: i64, step: i64) -> rusqlite::Result<bool> {
        let sql = "UPDATE people SET used_step = ?2 WHERE id = ?1 AND used_step < ?2";
        Ok(self.conn.execute(sql, params![person, step])? > 0)
    }

    fn start_session(&self, p: &Person) -> rusqlite::Result<String> {
        let (token, at) = (generate_token(), now());
        self.conn.execute(
            "DELETE FROM tokens WHERE expires_at IS NOT NULL AND expires_at <= ?1",
            [at],
        )?;
        self.conn.execute(
            "INSERT INTO tokens(name, role, hash, created_at, person, expires_at, proved_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?4)",
            params![p.name, p.role.as_str(), hash(&token), at, p.id, at + STAY],
        )?;
        Ok(token)
    }

    /// Whether anyone can sign in from a browser.
    pub fn has_people(&self) -> rusqlite::Result<bool> {
        let sql = "SELECT EXISTS(SELECT 1 FROM people WHERE ready)";
        self.conn.query_row(sql, [], |r| r.get(0))
    }

    /// Every signed-in browser has to prove it's the person again.
    pub fn forget_proofs(&self) -> rusqlite::Result<usize> {
        self.conn.execute("UPDATE tokens SET proved_at = NULL", [])
    }

    fn remove_person(&self, id: i64) -> rusqlite::Result<bool> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM tokens WHERE person = ?1", [id])?;
        let n = tx.execute("DELETE FROM people WHERE id = ?1", [id])?;
        tx.commit()?;
        Ok(n > 0)
    }
}

// ---------- the authenticator ----------

fn totp(secret: &[u8], name: &str) -> ApiResult<Totp> {
    // 6 digits, 30 seconds and SHA-1 are what every authenticator app reads;
    // one step either way covers clocks that are a little off.
    Builder::new()
        .with_secret(secret.to_vec())
        .with_skew(1)
        .with_account_name(name)
        .with_issuer(Some("FluidMusic"))
        .build()
        .map_err(|_| ApiError::bad_request("Choose a name without “:”."))
}

fn store_key(s: &AppState) -> ApiResult<[u8; 32]> {
    Ok(s.links()?.store_key()?)
}

/// The step `code` belongs to, if it's right just now.
fn step(s: &AppState, p: &Person, code: &str) -> ApiResult<Option<i64>> {
    let broken = || {
        ApiError::new(
            StatusCode::CONFLICT,
            "This sign-in can’t be read any more. Remove it and make a new one.",
        )
    };
    let sealed = B64.decode(&p.secret).map_err(|_| broken())?;
    let secret = crypto::open(&store_key(s)?, AAD, &sealed).map_err(|_| broken())?;
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let step = totp(&secret, &p.name)?.check(&code, now().max(0) as u64);
    Ok(step.and_then(|n| i64::try_from(n).ok()))
}

/// Something to compare with when the name doesn't exist, so the answer takes
/// as long either way.
fn nobody() -> &'static str {
    static HASH: OnceLock<String> = OnceLock::new();
    HASH.get_or_init(|| {
        lock::hash(
            LockKind::Password,
            &Secret::new(generate_token()[..60].to_owned()),
        )
        .unwrap_or_default()
    })
}

/// Checks a password and code, and uses the code up.
fn prove(s: &AppState, who: Option<Person>, password: &Secret, code: &str) -> ApiResult<Person> {
    let wrong = || ApiError::new(StatusCode::UNAUTHORIZED, WRONG);
    let phc = who.as_ref().map_or(nobody(), |p| &p.password);
    let right = lock::verify(phc, password).unwrap_or(false);
    let p = who.filter(|p| right && p.ready).ok_or_else(wrong)?;
    let step = step(s, &p, code)?.ok_or_else(wrong)?;
    let tokens = s.inner.tokens.lock().unwrap_or_else(|p| p.into_inner());
    if tokens.use_step(p.id, step)? {
        Ok(p)
    } else {
        Err(wrong())
    }
}

enum Who {
    Named(String),
    /// Whoever this browser's token belongs to.
    Token(i64),
}

/// [`prove`], counting wrong tries for each address and each name.
async fn knock(
    s: &AppState,
    parts: &Parts,
    who: Who,
    password: Secret,
    code: String,
) -> ApiResult<Person> {
    let slow = || {
        ApiError::new(
            StatusCode::TOO_MANY_REQUESTS,
            "Too many tries. Wait a while, then try again.",
        )
    };
    if let Some(ip) = client_ip(parts, s)
        && !s.inner.auth_limiter.allow(ip)
    {
        return Err(slow());
    }
    let mut tries = s.inner.signin.0.lock().await;
    tries.retain(|_, (_, at)| at.elapsed() < WAIT);
    let person = s
        .with_tokens(move |t| match who {
            Who::Named(n) => Ok((t.person("name", &n)?, n.to_lowercase())),
            Who::Token(id) => {
                let sql = "SELECT person FROM tokens WHERE id = ?1";
                let p: Option<i64> = t
                    .conn
                    .query_row(sql, [id], |r| r.get(0))
                    .optional()?
                    .flatten();
                let p = p.map_or(Ok(None), |p| t.person("id", &p))?;
                let name = p.as_ref().map_or(String::new(), |p| p.name.to_lowercase());
                Ok((p, name))
            }
        })
        .await?;
    let (person, key) = person;
    if tries.get(&key).is_some_and(|(n, _)| *n >= TRIES) {
        return Err(slow());
    }
    let state = s.clone();
    let out = tokio::task::spawn_blocking(move || prove(&state, person, &password, &code)).await?;
    match &out {
        Ok(_) => {
            tries.remove(&key);
        }
        // Names nobody has are counted too: a different answer would tell.
        Err(e) if e.status == StatusCode::UNAUTHORIZED && tries.len() < 10_000 => {
            let t = tries.entry(key).or_insert((0, Instant::now()));
            *t = (t.0 + 1, Instant::now());
        }
        Err(_) => {}
    }
    out
}

// ---------- signing in ----------

#[derive(Deserialize)]
struct SignIn {
    name: String,
    password: String,
    code: String,
}

async fn sign_in(
    State(s): State<AppState>,
    parts: Parts,
    Json(b): Json<SignIn>,
) -> ApiResult<Json<Value>> {
    // Away from home there's only something to sign in to when the web page is on.
    if listener(&parts).is_remote() && !s.inner.config.remote_web {
        return Err(ApiError::not_found("page"));
    }
    if b.name.len() > 256 || b.password.len() > 1024 || b.code.len() > 32 {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, WRONG));
    }
    let who = Who::Named(b.name.trim().to_owned());
    let p = knock(&s, &parts, who, b.password.into(), b.code).await?;
    let token = s.with_tokens(move |t| t.start_session(&p)).await?;
    Ok(Json(json!({ "token": token })))
}

#[derive(Deserialize)]
struct Again {
    password: String,
    code: String,
}

/// "It's still you", before a risky action away from home.
async fn again(
    Auth(me): Auth,
    State(s): State<AppState>,
    parts: Parts,
    Json(b): Json<Again>,
) -> ApiResult<StatusCode> {
    if !me.is_browser() || b.password.len() > 1024 || b.code.len() > 32 {
        return Err(ApiError::bad_request("this browser isn’t signed in"));
    }
    knock(&s, &parts, Who::Token(me.id), b.password.into(), b.code)
        .await
        // 401 would sign the browser out; it's only this answer that was wrong.
        .map_err(|e| match e.status {
            StatusCode::UNAUTHORIZED => ApiError::new(
                StatusCode::FORBIDDEN,
                "That password or code isn’t right. Each code works once: wait for a new one, then try again.",
            ),
            _ => e,
        })?;
    s.with_tokens(move |t| {
        t.conn.execute(
            "UPDATE tokens SET proved_at = ?2 WHERE id = ?1",
            params![me.id, now()],
        )
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn sign_out(Auth(me): Auth, State(s): State<AppState>) -> ApiResult<StatusCode> {
    // A device's own token stays: only signed-in browsers end here.
    if me.is_browser() {
        s.with_tokens(move |t| t.revoke(me.id)).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Called for every token. A signed-in browser away from home has to have
/// proved it's the person within the last minutes to do something risky.
pub(crate) fn still_you(parts: &Parts, info: &TokenInfo) -> ApiResult<()> {
    if !listener(parts).is_remote() {
        return Ok(());
    }
    if let Some(n) = parts.extensions.get::<Note>() {
        let _ = n.0.set(info.name.clone());
    }
    let path = parts
        .extensions
        .get::<OriginalUri>()
        .map_or(parts.uri.path(), |u| u.0.path());
    let fresh = info
        .proved_at
        .is_some_and(|at| (0..FRESH).contains(&(now() - at)));
    if info.is_browser() && !fresh && link_api::risky(&parts.method, path) {
        return Err(ApiError::new(
            StatusCode::PRECONDITION_REQUIRED,
            "enter your password and a code first",
        ));
    }
    Ok(())
}

/// Whose token a request used.
#[derive(Clone, Default)]
struct Note(Arc<OnceLock<String>>);

/// On the listener for away from home: linked devices are told about risky
/// things done with a token too.
pub(crate) async fn note(State(s): State<AppState>, mut req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    let what = link_api::in_words(req.method(), &path);
    if req.extensions().get::<Peer>().is_some() || !link_api::risky(req.method(), &path) {
        return next.run(req).await;
    }
    let who = Note::default();
    req.extensions_mut().insert(who.clone());
    let res = next.run(req).await;
    if res.status().is_success()
        && let (Some(name), Some(what)) = (who.0.get().cloned(), what)
    {
        let noted = link_api::blocking(move || {
            let l = s.links()?;
            let since = l.last_event()?;
            l.record(&name, what)?;
            l.was_away("", &name, since)
        });
        if noted.await.is_err() {
            tracing::warn!("couldn't note what was done away from home");
        }
    }
    res
}

// ---------- who can sign in ----------

async fn list(_: Admin, State(s): State<AppState>) -> ApiResult<Json<Value>> {
    let people = s
        .with_tokens(|t| {
            let mut q = t.conn.prepare(
                "SELECT id, name, role, (SELECT COUNT(*) FROM tokens
                   WHERE person = people.id AND expires_at > ?1)
                 FROM people WHERE ready ORDER BY id",
            )?;
            q.query_map([now()], |r| {
                Ok(json!({
                    "id": r.get::<_, i64>(0)?,
                    "name": r.get::<_, String>(1)?,
                    "role": r.get::<_, String>(2)?,
                    "browsers": r.get::<_, i64>(3)?,
                }))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()
        })
        .await?;
    // Away from home the web page may be off; the app says so.
    Ok(Json(
        json!({ "people": people, "away": s.inner.config.remote_web }),
    ))
}

#[derive(Deserialize)]
struct New {
    name: String,
    password: String,
    #[serde(default)]
    admin: bool,
}

/// Starts a sign-in. It works once a first code proves the authenticator app
/// has it, so nobody is locked out by a QR code they never scanned.
async fn create(
    _: Admin,
    State(s): State<AppState>,
    Json(b): Json<New>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let name = b.name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 64 || name.contains(':') {
        return Err(ApiError::bad_request(
            "Choose a name of 1 to 64 characters, without “:”.",
        ));
    }
    let role = if b.admin { Role::Admin } else { Role::Listener };
    let password = Secret::new(b.password);
    let phc = tokio::task::spawn_blocking(move || lock::hash(LockKind::Password, &password))
        .await?
        .map_err(|_| ApiError::bad_request("Choose a password of 8 to 64 characters."))?;
    // 160 bits, as RFC 4226 recommends.
    let mut secret = [0u8; 20];
    getrandom::fill(&mut secret)
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "no randomness"))?;
    let t = totp(&secret, &name)?;
    let (uri, typed) = (
        t.to_url()
            .map_err(|_| ApiError::bad_request("Choose another name."))?,
        totp_rs::Secret::from(secret.to_vec()).to_base32(),
    );
    let sealed = crypto::seal(&store_key(&s)?, AAD, &secret)
        .map(|b| B64.encode(b))
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "couldn’t save it"))?;
    let id = s
        .with_tokens(move |t| {
            t.conn.execute(
                "DELETE FROM people WHERE NOT ready AND (name = ?1 OR created_at < ?2)",
                params![name, now() - 3600],
            )?;
            if t.person("name", &name)?.is_some() {
                return Ok(None);
            }
            t.conn.execute(
                "INSERT INTO people(name, role, password, secret, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![name, role.as_str(), phc, sealed, now()],
            )?;
            Ok(Some(t.conn.last_insert_rowid()))
        })
        .await?
        .ok_or_else(|| {
            ApiError::new(
                StatusCode::CONFLICT,
                "Someone already signs in with that name.",
            )
        })?;
    Ok((
        StatusCode::CREATED,
        // Shown once, for the authenticator app.
        Json(json!({ "id": id, "secret": typed, "qr_rows": link_api::qr_rows(&uri) })),
    ))
}

#[derive(Deserialize)]
struct Code {
    code: String,
}

async fn ready(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<i64>,
    Json(b): Json<Code>,
) -> ApiResult<StatusCode> {
    let p = s
        .with_tokens(move |t| t.person("id", &id))
        .await?
        .ok_or_else(|| ApiError::not_found("sign-in"))?;
    let state = s.clone();
    let right = tokio::task::spawn_blocking(move || step(&state, &p, &b.code)).await??;
    if right.is_none() {
        return Err(ApiError::bad_request(
            "That code isn’t right. Check that your phone’s and the server’s clocks are right, then try the next code.",
        ));
    }
    s.with_tokens(move |t| {
        t.conn
            .execute("UPDATE people SET ready = 1 WHERE id = ?1", [id])
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Also signs out every browser that person is signed in on.
async fn remove(_: Admin, State(s): State<AppState>, Path(id): Path<i64>) -> ApiResult<Response> {
    if s.with_tokens(move |t| t.remove_person(id)).await? {
        Ok(StatusCode::NO_CONTENT.into_response())
    } else {
        Err(ApiError::not_found("sign-in"))
    }
}
