//! The library inside an app: desktop, Android and iOS run this server code
//! in-process on 127.0.0.1 at a random port, with a random admin token kept
//! in the app's data folder, so the apps work fully on their own. It stops
//! with the app. A remote server is then only needed for sync.

use std::path::PathBuf;

#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
pub struct Embedded {
    pub url: String,
    pub token: String,
}

/// Starts the library from `dir` on its own thread and runtime. A new
/// library starts with `first_folder` (for example the device's Music
/// folder). Call once per process.
pub fn start(dir: PathBuf, first_folder: Option<PathBuf>, name: &str) -> Result<Embedded, String> {
    let mut config = crate::config::Config {
        name: name.into(),
        bind: "127.0.0.1:0".parse().expect("address"),
        data_dir: dir.clone(),
        web_dir: None,
        announce: false,
        in_app: true,
        ..Default::default()
    };
    config.updates.mode = crate::config::UpdateMode::Off;
    config.watch = cfg!(not(any(target_os = "ios", target_os = "android")));
    let first = !dir.join("library.sqlite").exists();
    let state = crate::open_state(config).map_err(|e| e.to_string())?;
    if first && let Some(music) = first_folder.filter(|m| m.is_dir()) {
        let _ = state.inner.folders.add(music);
    }
    let token = std::fs::read_to_string(dir.join("admin-token"))
        .map_err(|e| format!("Reading the local token: {e}"))?
        .trim()
        .to_owned();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("fluidmusic-local".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => {
                    let _ = tx.send(Err(e.to_string()));
                    return;
                }
            };
            rt.block_on(async move {
                let listener = match tokio::net::TcpListener::bind("127.0.0.1:0").await {
                    Ok(l) => l,
                    Err(e) => {
                        let _ = tx.send(Err(e.to_string()));
                        return;
                    }
                };
                let _ = tx.send(listener.local_addr().map_err(|e| e.to_string()));
                if state.inner.config.watch {
                    crate::library::watch(state.clone());
                }
                tokio::spawn(crate::targets::scheduler(state.clone()));
                if crate::downloader::asset().is_some() {
                    tokio::spawn(crate::downloader::keep_updated(state.clone()));
                    tokio::spawn(crate::downloader::keep_going(state.clone()));
                }
                crate::nearby::resume(&state).await;
                let s = state.clone();
                tokio::spawn(async move {
                    let _ = crate::api::run_scan(&s).await;
                });
                let _ = axum::serve(
                    listener,
                    crate::app(state).into_make_service_with_connect_info::<std::net::SocketAddr>(),
                )
                .await;
            });
        })
        .map_err(|e| e.to_string())?;
    let addr = rx.recv().map_err(|e| e.to_string())??;
    Ok(Embedded {
        url: format!("http://{addr}"),
        token,
    })
}

#[cfg(test)]
mod tests {
    #[tokio::test(flavor = "multi_thread")]
    async fn runs_inside_an_app() {
        let data = tempfile::tempdir().unwrap();
        let music = tempfile::tempdir().unwrap();
        let lib = tokio::task::spawn_blocking({
            let d = data.path().join("library");
            let m = music.path().to_path_buf();
            move || super::start(d, Some(m), "This device").unwrap()
        })
        .await
        .unwrap();
        assert!(lib.url.starts_with("http://127.0.0.1:"));
        let c = reqwest::Client::new();
        assert!(
            c.get(format!("{}/api/health", lib.url))
                .send()
                .await
                .unwrap()
                .status()
                .is_success()
        );
        assert_eq!(
            c.get(format!("{}/api/stats", lib.url))
                .send()
                .await
                .unwrap()
                .status()
                .as_u16(),
            401
        );
        let v: serde_json::Value = c
            .get(format!("{}/api/libraries", lib.url))
            .bearer_auth(&lib.token)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(v["libraries"].as_array().unwrap().len(), 1);
    }
}
