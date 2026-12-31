//! Signing in from a browser with a password and an authenticator code.

use axum::Router;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use fluidmusic_server::config::Config;
use fluidmusic_server::trust::Listener;
use fluidmusic_server::{AppState, app_for, open_state};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

const PASSWORD: &str = "a long made-up password";

struct Home {
    dir: tempfile::TempDir,
    state: AppState,
    home: Router,
    away: Router,
    admin: String,
}

fn home(remote_web: bool) -> Home {
    let dir = tempfile::tempdir().unwrap();
    let state = open_state(Config {
        data_dir: dir.path().to_path_buf(),
        remote_web,
        ..Config::default()
    })
    .unwrap();
    let admin = std::fs::read_to_string(dir.path().join("admin-token")).unwrap();
    Home {
        home: app_for(state.clone(), Listener::Lan),
        away: app_for(state.clone(), Listener::Remote),
        admin: admin.trim().to_owned(),
        dir,
        state,
    }
}

async fn call(
    app: &Router,
    token: &str,
    method: &str,
    path: &str,
    body: Value,
) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(method)
        .uri(path)
        .header(header::AUTHORIZATION, format!("Bearer {token}"))
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let b = res.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&b).unwrap_or(Value::Null))
}

/// Starts a test early in a code's 30 seconds, so none of them change midway.
async fn early() {
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
        % 30;
    if at > 18 {
        tokio::time::sleep(std::time::Duration::from_secs(30 - at)).await;
    }
}

/// The code `steps` away from now, as an authenticator app would show it.
fn code(secret: &str, steps: i64) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    totp_rs::Builder::new()
        .with_secret(totp_rs::Secret::try_from_base32(secret).unwrap())
        .with_account_name("Mira")
        .build()
        .unwrap()
        .generate((now + steps * 30) as u64)
        .to_string()
}

async fn person(h: &Home, name: &str, admin: bool) -> (i64, String) {
    let b = json!({ "name": name, "password": PASSWORD, "admin": admin });
    let (s, v) = call(&h.home, &h.admin, "POST", "/api/signins", b).await;
    assert_eq!(s, StatusCode::CREATED, "{v}");
    assert!(!v["qr_rows"].as_array().unwrap().is_empty());
    let (id, secret) = (v["id"].as_i64().unwrap(), v["secret"].as_str().unwrap());
    let path = format!("/api/signins/{id}/ready");
    let b = json!({ "code": code(secret, 0) });
    let (s, _) = call(&h.home, &h.admin, "POST", &path, b).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    (id, secret.to_owned())
}

fn with(name: &str, password: &str, code: &str) -> Value {
    json!({ "name": name, "password": password, "code": code })
}

#[tokio::test]
async fn needs_the_password_and_a_code_used_once() {
    early().await;
    let h = home(false);
    let (id, secret) = person(&h, "Mira", false).await;
    let sign = async |b| call(&h.home, "", "POST", "/api/signin", b).await;
    let now = code(&secret, 0);

    let (s, wrong) = sign(with("Mira", "not the password", &now)).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // The same answer whichever part is wrong, so none of them can be guessed alone.
    assert_eq!(
        sign(with("Nobody", PASSWORD, &now)).await,
        (s, wrong.clone())
    );
    assert_eq!(
        sign(with("Mira", PASSWORD, "000 00")).await,
        (s, wrong.clone())
    );
    assert_eq!(
        sign(with("Mira", PASSWORD, &code(&secret, -20))).await,
        (s, wrong.clone())
    );

    let spaced = format!("{} {}", &now[..3], &now[3..]);
    let (ok, v) = sign(with(" mira ", PASSWORD, &spaced)).await;
    assert_eq!(ok, StatusCode::OK, "{v}");
    let token = v["token"].as_str().unwrap().to_owned();
    // Seen over a shoulder, the code is worth nothing.
    assert_eq!(sign(with("Mira", PASSWORD, &now)).await, (s, wrong));

    let (s, me) = call(&h.home, &token, "GET", "/api/me", Value::Null).await;
    assert_eq!((s, &me["role"]), (StatusCode::OK, &json!("listener")));
    assert!(me["expires_at"].as_i64().is_some());
    let (s, _) = call(&h.home, &token, "GET", "/api/signins", Value::Null).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (_, l) = call(&h.home, &h.admin, "GET", "/api/signins", Value::Null).await;
    assert_eq!(l["people"][0]["browsers"], 1);

    // Neither the password nor the secret is readable in the database.
    let db = std::fs::read(h.dir.path().join("server.sqlite")).unwrap();
    let wal = std::fs::read(h.dir.path().join("server.sqlite-wal")).unwrap_or_default();
    for hidden in [PASSWORD, &secret, &token] {
        for file in [&db, &wal] {
            assert!(!file.windows(hidden.len()).any(|w| w == hidden.as_bytes()));
        }
    }

    // Removing the person signs their browsers out.
    let path = format!("/api/signins/{id}");
    let (s, _) = call(&h.home, &h.admin, "DELETE", &path, Value::Null).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = call(&h.home, &token, "GET", "/api/me", Value::Null).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn doesnt_work_before_the_authenticator_is_set_up() {
    early().await;
    let h = home(false);
    let b = json!({ "name": "Mira", "password": PASSWORD });
    let (_, v) = call(&h.home, &h.admin, "POST", "/api/signins", b.clone()).await;
    let secret = v["secret"].as_str().unwrap();
    let b2 = with("Mira", PASSWORD, &code(secret, 0));
    let (s, _) = call(&h.home, "", "POST", "/api/signin", b2).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // Starting over replaces it; a finished one is never replaced.
    person(&h, "Mira", false).await;
    let (s, _) = call(&h.home, &h.admin, "POST", "/api/signins", b).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let short = json!({ "name": "Theo", "password": "short" });
    let (s, _) = call(&h.home, &h.admin, "POST", "/api/signins", short).await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn too_many_wrong_tries_have_to_wait() {
    early().await;
    let h = home(false);
    let (_, secret) = person(&h, "Mira", false).await;
    let sign = async |b| call(&h.home, "", "POST", "/api/signin", b).await.0;
    for _ in 0..10 {
        let s = sign(with("Mira", "a wrong password", "123456")).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED);
    }
    // Even the right one now, so guessing on tells nothing.
    let right = with("Mira", PASSWORD, &code(&secret, 0));
    assert_eq!(sign(right).await, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn away_from_home_risky_things_ask_again() {
    early().await;
    let h = home(true);
    let (_, secret) = person(&h, "Mira", true).await;
    let b = with("Mira", PASSWORD, &code(&secret, -1));
    let (s, v) = call(&h.away, "", "POST", "/api/signin", b).await;
    assert_eq!(s, StatusCode::OK, "{v}");
    let token = v["token"].as_str().unwrap().to_owned();
    let make = json!({ "name": "Kitchen" });
    let risky = async |app: &Router| {
        call(app, &token, "POST", "/api/tokens", make.clone())
            .await
            .0
    };
    // Just signed in: that counts.
    let links = h.state.links().unwrap();
    links.news("a-linked-phone").unwrap();
    assert_eq!(risky(&h.away).await, StatusCode::CREATED);
    let news = links.news("a-linked-phone").unwrap();
    assert_eq!(news.len(), 1);
    assert_eq!(
        (&*news[0].who, &*news[0].what),
        ("Mira", "gave someone access")
    );

    let old = async || {
        h.state
            .with_tokens(|t| t.forget_proofs())
            .await
            .unwrap_or_else(|_| panic!("the database"))
    };
    old().await;
    assert_eq!(risky(&h.away).await, StatusCode::PRECONDITION_REQUIRED);
    // At home, and for harmless things, it doesn't ask.
    assert_eq!(risky(&h.home).await, StatusCode::CREATED);
    let (s, _) = call(&h.away, &token, "GET", "/api/albums", Value::Null).await;
    assert_eq!(s, StatusCode::OK);

    let again = async |password: &str, code: String| {
        let b = json!({ "password": password, "code": code });
        call(&h.away, &token, "POST", "/api/signin/again", b)
            .await
            .0
    };
    // The code from signing in is used up.
    assert_eq!(
        again(PASSWORD, code(&secret, -1)).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        again("wrong password", code(&secret, 0)).await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        again(PASSWORD, code(&secret, 1)).await,
        StatusCode::NO_CONTENT
    );
    assert_eq!(risky(&h.away).await, StatusCode::CREATED);

    let (s, _) = call(&h.away, &token, "POST", "/api/signin/out", Value::Null).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = call(&h.away, &token, "GET", "/api/me", Value::Null).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn away_from_home_there_is_nothing_without_the_web_page() {
    early().await;
    let h = home(false);
    let (_, secret) = person(&h, "Mira", false).await;
    let b = with("Mira", PASSWORD, &code(&secret, 0));
    let (s, _) = call(&h.away, "", "POST", "/api/signin", b).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}
