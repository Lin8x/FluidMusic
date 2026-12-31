//! A device whose keys are in its security chip. In its own file, because the
//! chip is the process's.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};

use fluidmusic_core::db::Library;
use fluidmusic_link::approve::Permission;
use fluidmusic_server::auth::Tokens;
use fluidmusic_server::config::Config;
use fluidmusic_server::links::By;
use fluidmusic_server::sync::SyncStore;
use fluidmusic_server::trust::Listener;
use fluidmusic_server::{AppState, app_for, gateway};
use p256::ecdsa::SigningKey;
use p256::ecdsa::signature::Signer as _;

#[derive(Default)]
struct Chip(Mutex<HashMap<String, SigningKey>>);

impl gateway::Chip for Chip {
    fn make(&self, name: &str) -> Option<Vec<u8>> {
        let mut b = [0u8; 32];
        getrandom::fill(&mut b).unwrap();
        b[0] = 1;
        let k = SigningKey::from_slice(&b).unwrap();
        let p = k.verifying_key().to_sec1_point(false).as_bytes().to_vec();
        self.0.lock().unwrap().insert(name.into(), k);
        Some(p)
    }
    fn sign(&self, name: &str, msg: &[u8]) -> Option<Vec<u8>> {
        let s: p256::ecdsa::Signature = self.0.lock().unwrap().get(name)?.sign(msg);
        Some(s.to_der().as_bytes().to_vec())
    }
    fn forget(&self, name: &str) {
        self.0.lock().unwrap().remove(name);
    }
    fn seal(&self, plain: &[u8]) -> Option<Vec<u8>> {
        Some(plain.iter().map(|b| b ^ 0x5a).collect())
    }
    fn open(&self, sealed: &[u8]) -> Option<Vec<u8>> {
        self.seal(sealed)
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_device_signs_with_its_security_chip() {
    let data = tempfile::tempdir().unwrap();
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let home = l.local_addr().unwrap();
    let state = AppState::new(
        Config {
            name: "Studio".into(),
            bind: home,
            data_dir: data.path().into(),
            ..Default::default()
        },
        Library::open_in_memory().unwrap(),
        Tokens::open_in_memory().unwrap(),
        SyncStore::open_in_memory(&data.path().join("backups")).unwrap(),
        None,
    );
    let app =
        app_for(state.clone(), Listener::Lan).into_make_service_with_connect_info::<SocketAddr>();
    tokio::spawn(async move { axum::serve(l, app).await });

    let chip = Arc::new(Chip::default());
    gateway::use_chip(chip.clone());
    let made = || chip.0.lock().unwrap().len();
    let home = format!("http://{home}");
    let begin = |code: String| {
        let home = home.clone();
        async move { gateway::begin(&home, &code, "Phone", "phone", Permission::Full).await }
    };
    // Nothing stays behind when linking fails.
    assert!(begin("K7MQ-4XRD".into()).await.is_err());
    assert_eq!(made(), 0);

    let links = state.links().unwrap();
    let dir = tempfile::tempdir().unwrap();
    // Linking again replaces the key.
    for _ in 0..2 {
        let p = begin(links.new_code().unwrap().display()).await.unwrap();
        links.approve(p.id(), Permission::Full, By::Server).unwrap();
        gateway::finish(dir.path(), p).await.unwrap();
        assert_eq!(made(), 1);
    }
    assert!(
        links
            .devices()
            .unwrap()
            .iter()
            .all(|d| d.key == "Security chip")
    );
    let file = dir.path().join("link.json");
    assert!(
        std::fs::read_to_string(&file)
            .unwrap()
            .starts_with("sealed:")
    );

    let g = gateway::start(dir.path().into()).unwrap();
    let status = async |g: &fluidmusic_server::embedded::Embedded| {
        let r = reqwest::Client::new().get(format!("{}/api/tracks", g.url));
        r.bearer_auth(&g.token).send().await.unwrap().status()
    };
    assert_eq!(status(&g).await, 200);
    // The file alone, without the chip's key, is no use.
    let key = std::mem::take(&mut *chip.0.lock().unwrap());
    let g = gateway::start(dir.path().into()).unwrap();
    assert_ne!(status(&g).await, 200);
    *chip.0.lock().unwrap() = key;
    gateway::forget(dir.path());
    assert_eq!(made(), 0);
}
