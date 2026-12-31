//! Two apps without a server: one finds the other, both show the same number,
//! and then they sync through the encrypted channel.

use std::time::Duration;

use fluidmusic_server::embedded::{self, Embedded};
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};

struct App {
    _dir: tempfile::TempDir,
    at: Embedded,
    http: reqwest::Client,
}

fn app(name: &'static str) -> App {
    let dir = tempfile::tempdir().unwrap();
    let at = embedded::start(dir.path().join("library"), None, name).unwrap();
    App {
        _dir: dir,
        at,
        http: reqwest::Client::new(),
    }
}

impl App {
    async fn call(&self, m: Method, path: &str, body: Value) -> (StatusCode, Value) {
        let to = Embedded {
            url: format!("{}/api", self.at.url),
            token: self.at.token.clone(),
        };
        self.to(&to, m, path, body).await
    }

    async fn to(&self, e: &Embedded, m: Method, path: &str, body: Value) -> (StatusCode, Value) {
        let r = self
            .http
            .request(m, format!("{}{path}", e.url))
            .bearer_auth(&e.token)
            .json(&body)
            .send()
            .await
            .unwrap();
        let status = r.status();
        let text = r.text().await.unwrap();
        (status, serde_json::from_str(&text).unwrap_or(Value::Null))
    }

    async fn visible(&self, name: &str) -> Value {
        let (st, v) = self
            .call(Method::POST, "/nearby/visible", json!({ "name": name }))
            .await;
        assert_eq!(st, 200, "{v}");
        v
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_apps_find_each_other_and_sync() {
    let (den, phone) = (app("den"), app("phone"));

    // Nothing is open to the network before someone wants it.
    let seen = den.visible("Den computer").await;
    let port = seen["port"].as_u64().unwrap();
    let there = format!("http://127.0.0.1:{port}");
    phone.visible("Phone").await;

    // Anyone on the network learns its name while it's visible, nothing else.
    let out = reqwest::Client::new();
    let h: Value = out
        .get(format!("{there}/api/health"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        (&h["name"], &h["app"]),
        (&json!("Den computer"), &json!(true))
    );
    for p in [
        "/api/tracks",
        "/api/tokens",
        "/api/nearby/pairs?device=x",
        "/",
    ] {
        let r = out
            .get(format!("{there}{p}"))
            .bearer_auth(&den.at.token)
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 404, "{p}");
    }

    // Found, with an address that isn't right among the hints.
    let hint = json!({ "id": seen["id"], "name": "Den computer", "app": true,
        "urls": ["http://127.0.0.1:1", there] });
    let (_, found) = phone
        .call(Method::POST, "/nearby/find", json!({ "hints": [hint] }))
        .await;
    let f = found
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["id"] == seen["id"])
        .expect("found");
    assert_eq!(f["reachable"], true);
    assert_eq!(f["name"], "Den computer");

    // Ask, compare, approve.
    let ask = json!({ "address": there, "name": "Phone", "kind": "phone" });
    let (st, asked) = phone.call(Method::POST, "/nearby/link", ask.clone()).await;
    assert_eq!(st, 200, "{asked}");
    let seen = den.visible("Den computer").await;
    let r = &seen["requests"][0];
    assert_eq!(r["digits"], asked["digits"]);
    assert_eq!(r["wants"], "sync");
    let path = format!("/link/requests/{}/approve", r["id"].as_str().unwrap());
    let (st, _) = den
        .call(Method::POST, &path, json!({ "permission": "full" }))
        .await;
    assert_eq!(st, 400, "never more than sync");
    let (st, ok) = den
        .call(Method::POST, &path, json!({ "permission": "sync" }))
        .await;
    assert_eq!(st, 200);
    let (st, done) = phone.call(Method::POST, "/nearby/finish", json!({})).await;
    assert_eq!(
        (st, &done["name"]),
        (StatusCode::OK, &json!("Den computer"))
    );

    // Through the channel: sync yes, the other's music and settings no.
    let (_, e) = phone.call(Method::POST, "/nearby/open", json!({})).await;
    let e = Embedded {
        url: format!("{}/api", e["url"].as_str().unwrap()),
        token: e["token"].as_str().unwrap().into(),
    };
    let get = |p: &'static str| phone.to(&e, Method::GET, p, Value::Null);
    assert_eq!(get("/players").await.0, 200);
    for p in [
        "/tracks",
        "/link/devices",
        "/tokens",
        "/nearby/pairs?device=x",
    ] {
        assert_eq!(get(p).await.0, 403, "{p}");
    }
    let pair = json!({ "public_key": "pk", "name": "Phone" });
    let (st, code) = phone.to(&e, Method::POST, "/pair", pair).await;
    assert_eq!(st, 201);
    let device = ok["device"].as_str().unwrap();
    let (_, p) = den
        .call(
            Method::GET,
            &format!("/nearby/pairs?device={device}"),
            Value::Null,
        )
        .await;
    assert_eq!(
        (&p["code"], &p["public_key"]),
        (&code["code"], &json!("pk"))
    );
    let (_, none) = den
        .call(Method::GET, "/nearby/pairs?device=other", Value::Null)
        .await;
    assert_eq!(none, Value::Null);

    // Once its page is closed it gives no name and takes no requests, but the
    // linked device still gets through.
    tokio::time::sleep(Duration::from_secs(16)).await;
    let h: Value = out
        .get(format!("{there}/api/health"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(h["name"], Value::Null);
    let (st, e2) = phone.call(Method::POST, "/nearby/link", ask).await;
    assert_eq!(st, 502);
    assert!(
        e2["error"].as_str().unwrap().contains("isn’t ready"),
        "{e2}"
    );
    assert_eq!(get("/players").await.0, 200);

    // Removed there, it's out.
    let (st, _) = den
        .call(
            Method::DELETE,
            &format!("/link/devices/{device}"),
            Value::Null,
        )
        .await;
    assert_eq!(st, 204);
    assert_eq!(get("/players").await.0, 401);
}

/// Needs a FluidMusic server on another computer of this network:
/// `cargo test --test nearby -- --ignored`
#[tokio::test]
#[ignore]
async fn finds_a_real_server() {
    let found = fluidmusic_server::nearby::find(vec![], "").await;
    println!("{found:#?}");
    assert!(found.iter().any(|f| f.reachable));
}
