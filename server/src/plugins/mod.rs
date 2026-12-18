//! Plugins: import tools, download sources and lyrics sites you can add to
//! your library. Each plugin says which sites it uses and what it can do, and
//! that's all it gets. Plugins that come with FluidMusic were written and
//! reviewed here; plugins from a file run in a WebAssembly sandbox
//! ([`wasm`]). A plugin that crashes or hangs three times in a row is turned
//! off, and nothing else stops. Apps never run plugins in decoy mode.
//!
//! Routes (under `/api`):
//! - `GET /plugins`: installed plugins and the catalog
//! - `POST /plugins/{id}`: install from the catalog (admin)
//! - `PUT /plugins/{id}`: `{ "on": bool, "settings": {..} }` (admin)
//! - `DELETE /plugins/{id}` (admin)
//! - `POST /plugins/file[?confirm=1]`: a plugin file; without `confirm` it's
//!   only read, so the app can show what it asks for (admin)
//! - `GET /plugins/search?q=`: songs from every source plugin that's on
//! - `POST /plugins/import`: `{ "url": .. }`, the playlist behind a link, in
//!   the same shape as `POST /api/import`
//! - `GET /plugins/lyrics?title=&artist=`: lyrics from lyrics plugins

pub mod builtin;
pub mod wasm;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::api::{Admin, Auth};
use crate::discover::{Lookup, Suggestion};
use crate::error::{ApiError, ApiResult};
use crate::state::AppState;

/// The client for a server you set up yourself in a plugin's settings, such
/// as Nextcloud: it may be on your own network, so it never follows a
/// redirect anywhere, and the catalog only lets it reach that one origin.
pub fn own_client() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(|| {
        crate::tls::build(|| {
            reqwest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(10))
                .user_agent("FluidMusic (self-hosted music server)")
                .redirect(reqwest::redirect::Policy::none())
        })
        .expect("valid client")
    })
}

/// After this many failures in a row a plugin is turned off.
pub const MAX_CRASHES: u32 = 3;
const MAX_FILE: usize = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum Kind {
    Import,
    Source,
    Lyrics,
}

impl Kind {
    fn func(self) -> &'static str {
        match self {
            Kind::Import => "fm_import",
            Kind::Source => "fm_search",
            Kind::Lyrics => "fm_lyrics",
        }
    }
}

/// A setting a plugin needs from you, such as an address or a key.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Field {
    pub key: String,
    pub label: String,
    #[serde(default)]
    pub secret: bool,
    #[serde(default)]
    pub help: Option<String>,
}

/// What a plugin is and what it may do.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Manifest {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub by: String,
    pub version: String,
    pub kind: Kind,
    pub about: String,
    /// The only sites it may use (each one also covers its subdomains).
    #[serde(default)]
    pub hosts: Vec<String>,
    /// Can add songs to your library (through Save).
    #[serde(default)]
    pub adds_files: bool,
    #[serde(default)]
    pub settings: Vec<Field>,
}

fn domain_ok(h: &str) -> bool {
    let h = h.trim();
    h.len() <= 100
        && h.contains('.')
        && !h.starts_with('.')
        && !h.ends_with('.')
        && h.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        && !h.split('.').all(|p| p.chars().all(|c| c.is_ascii_digit()))
}

impl Manifest {
    pub fn check(&self) -> Result<(), String> {
        let id_ok = (2..=40).contains(&self.id.len())
            && self
                .id
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
        if !id_ok {
            return Err(
                "the plugin's id must be 2 to 40 lowercase letters, digits or dashes".into(),
            );
        }
        if self.name.trim().is_empty() || self.name.len() > 60 {
            return Err("the plugin needs a name of up to 60 characters".into());
        }
        if self.about.len() > 400
            || self.version.is_empty()
            || self.version.len() > 20
            || self.by.len() > 60
        {
            return Err("the plugin's description, version or author is too long".into());
        }
        if self.hosts.len() > 10 || !self.hosts.iter().all(|h| domain_ok(h)) {
            return Err("the plugin lists a site that isn't a plain domain name".into());
        }
        if self.settings.len() > 6
            || self
                .settings
                .iter()
                .any(|f| f.key.is_empty() || f.key.len() > 30 || f.label.len() > 60)
        {
            return Err("the plugin's settings aren't valid".into());
        }
        Ok(())
    }

    /// What it can do, in words, for the permission prompt and its details.
    pub fn perms(&self) -> Vec<String> {
        let mut out = Vec::new();
        for f in self.settings.iter().filter(|f| f.secret) {
            out.push(format!("Uses your {}", f.label.to_lowercase()));
        }
        match self.hosts.as_slice() {
            [] if self.settings.iter().any(|f| f.key == "url") => out.push(
                "Network: only the address you enter, which may be on your home network".into(),
            ),
            [] => out.push("No network".into()),
            [one] => out.push(format!("Network: {one} only")),
            many => out.push(format!("Network: {}", many.join(", "))),
        }
        if self.adds_files {
            out.push("Add files to your library".into());
        }
        out
    }
}

/// What this server remembers about one installed plugin.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Installed {
    pub on: bool,
    #[serde(default)]
    pub crashes: u32,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub settings: BTreeMap<String, String>,
    /// Installed from a file (not from the catalog).
    #[serde(default)]
    pub file: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Saved {
    #[serde(default)]
    installed: BTreeMap<String, Installed>,
    /// Set once the defaults were installed, so removing them sticks.
    #[serde(default)]
    seeded: bool,
    /// The last seed round applied (see `builtin::LATER_DEFAULTS`).
    #[serde(default)]
    seed: u32,
}

/// Installs the built-in defaults a server has not had yet. Each one is added
/// once only, so removing it sticks.
fn seed_defaults(saved: &mut Saved) {
    let add: Vec<&str> = if !saved.seeded {
        builtin::DEFAULTS.to_vec()
    } else {
        builtin::LATER_DEFAULTS
            .iter()
            .filter(|(round, _)| *round > saved.seed.max(1))
            .map(|(_, id)| *id)
            .collect()
    };
    for id in add {
        saved.installed.entry(id.to_owned()).or_insert(Installed {
            on: true,
            ..Default::default()
        });
    }
    saved.seeded = true;
    saved.seed = builtin::SEED;
}

/// A plugin installed from a file: what it says it is, and its code.
type FilePlugin = (Manifest, Arc<Vec<u8>>);

/// Plugins on this server.
pub struct Plugins {
    dir: PathBuf,
    saved: Mutex<Saved>,
    files: Mutex<BTreeMap<String, FilePlugin>>,
}

impl Plugins {
    pub fn load(data_dir: &std::path::Path) -> Self {
        let dir = data_dir.join("plugins");
        let mut saved: Saved = std::fs::read(dir.join("state.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        seed_defaults(&mut saved);
        let mut files = BTreeMap::new();
        for (id, i) in &saved.installed {
            if i.file
                && let Ok(b) = std::fs::read(dir.join(format!("{id}.wasm")))
                && let Ok(m) = wasm::manifest_of(&b)
            {
                files.insert(id.clone(), (m, Arc::new(b)));
            }
        }
        Self {
            dir,
            saved: Mutex::new(saved),
            files: Mutex::new(files),
        }
    }

    fn save(&self, s: &Saved) {
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(b) = serde_json::to_vec_pretty(s) {
            let tmp = self.dir.join("state.json.tmp");
            if std::fs::write(&tmp, b).is_ok() {
                let _ = std::fs::rename(tmp, self.dir.join("state.json"));
            }
        }
    }

    fn change<R>(&self, f: impl FnOnce(&mut Saved) -> R) -> R {
        let mut s = self.saved.lock().unwrap_or_else(|p| p.into_inner());
        let r = f(&mut s);
        self.save(&s);
        r
    }

    pub fn installed(&self) -> BTreeMap<String, Installed> {
        self.saved
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .installed
            .clone()
    }

    pub fn manifest(&self, id: &str) -> Option<Manifest> {
        builtin::manifest(id).or_else(|| {
            self.files
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .get(id)
                .map(|f| f.0.clone())
        })
    }

    /// Notes how a call went: three failures in a row turn the plugin off.
    pub fn record(&self, id: &str, r: &Result<(), String>) {
        self.change(|s| {
            if let Some(i) = s.installed.get_mut(id) {
                match r {
                    Ok(()) => {
                        i.crashes = 0;
                        i.error = None;
                    }
                    Err(e) => {
                        i.crashes += 1;
                        i.error = Some(e.clone());
                        if i.crashes >= MAX_CRASHES {
                            i.on = false;
                        }
                    }
                }
            }
        });
    }

    /// Plugins of this kind that are on, in a stable order.
    fn running(&self, kind: Kind) -> Vec<(Manifest, Installed)> {
        self.installed()
            .into_iter()
            .filter(|(_, i)| i.on)
            .filter_map(|(id, i)| {
                self.manifest(&id)
                    .filter(|m| m.kind == kind)
                    .map(|m| (m, i))
            })
            .collect()
    }

    fn wasm(&self, id: &str) -> Option<Arc<Vec<u8>>> {
        self.files
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(id)
            .map(|f| f.1.clone())
    }
}

/// One plugin as the apps see it.
#[derive(Debug, Serialize)]
struct View {
    id: String,
    name: String,
    by: String,
    version: String,
    kind: Kind,
    about: String,
    perms: Vec<String>,
    /// Came with FluidMusic and was reviewed.
    reviewed: bool,
    installed: bool,
    on: bool,
    crashes: u32,
    error: Option<String>,
    settings: Vec<FieldView>,
    color: String,
}

#[derive(Debug, Serialize)]
struct FieldView {
    key: String,
    label: String,
    secret: bool,
    help: Option<String>,
    /// The value, except secrets: those only say whether they're set.
    value: Option<String>,
    set: bool,
}

fn view(m: &Manifest, i: Option<&Installed>, reviewed: bool) -> View {
    let settings = m
        .settings
        .iter()
        .map(|f| {
            let v = i
                .and_then(|i| i.settings.get(&f.key))
                .filter(|v| !v.is_empty());
            FieldView {
                key: f.key.clone(),
                label: f.label.clone(),
                secret: f.secret,
                help: f.help.clone(),
                value: if f.secret { None } else { v.cloned() },
                set: v.is_some(),
            }
        })
        .collect();
    View {
        id: m.id.clone(),
        name: m.name.clone(),
        by: m.by.clone(),
        version: m.version.clone(),
        kind: m.kind,
        about: m.about.clone(),
        perms: m.perms(),
        reviewed,
        installed: i.is_some(),
        on: i.is_some_and(|i| i.on),
        crashes: i.map_or(0, |i| i.crashes),
        error: i.and_then(|i| i.error.clone()),
        settings,
        color: builtin::color(&m.id),
    }
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/plugins", get(list))
        .route("/plugins/search", get(search))
        .route("/plugins/import", post(import))
        .route("/plugins/lyrics", get(lyrics))
        .route(
            "/plugins/file",
            post(from_file).layer(axum::extract::DefaultBodyLimit::max(MAX_FILE)),
        )
        .route("/plugins/{id}", post(install).put(set).delete(remove))
}

async fn list(_: Auth, State(s): State<AppState>) -> Json<Value> {
    let p = &s.inner.plugins;
    let installed = p.installed();
    let mut plugins: Vec<View> = Vec::new();
    for (id, i) in &installed {
        if let Some(m) = p.manifest(id) {
            plugins.push(view(&m, Some(i), !i.file));
        }
    }
    let catalog: Vec<View> = builtin::catalog()
        .iter()
        .filter(|m| !installed.contains_key(&m.id))
        .map(|m| view(m, None, true))
        .collect();
    Json(json!({ "installed": plugins, "catalog": catalog }))
}

async fn install(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    if builtin::manifest(&id).is_none() {
        return Err(ApiError::not_found("plugin"));
    }
    s.inner.plugins.change(|st| {
        st.installed.entry(id.clone()).or_insert(Installed {
            on: true,
            ..Default::default()
        });
    });
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct SetBody {
    on: Option<bool>,
    settings: Option<BTreeMap<String, String>>,
}

async fn set(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
    Json(b): Json<SetBody>,
) -> ApiResult<Json<Value>> {
    let m = s
        .inner
        .plugins
        .manifest(&id)
        .ok_or_else(|| ApiError::not_found("plugin"))?;
    let found = s.inner.plugins.change(|st| {
        let Some(i) = st.installed.get_mut(&id) else {
            return false;
        };
        if let Some(on) = b.on {
            i.on = on;
            if on {
                // Turning it back on is "Try again".
                i.crashes = 0;
                i.error = None;
            }
        }
        if let Some(set) = &b.settings {
            for f in &m.settings {
                if let Some(v) = set.get(&f.key) {
                    let v = v.trim().chars().take(500).collect::<String>();
                    if v.is_empty() {
                        i.settings.remove(&f.key);
                    } else {
                        i.settings.insert(f.key.clone(), v);
                    }
                }
            }
        }
        true
    });
    if !found {
        return Err(ApiError::not_found("plugin"));
    }
    Ok(Json(json!({ "ok": true })))
}

async fn remove(
    _: Admin,
    State(s): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let p = &s.inner.plugins;
    let was = p.change(|st| st.installed.remove(&id));
    if was.is_some_and(|i| i.file) {
        p.files
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id);
        let _ = std::fs::remove_file(p.dir.join(format!("{id}.wasm")));
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct FileQuery {
    #[serde(default)]
    confirm: Option<String>,
}

async fn from_file(
    _: Admin,
    State(s): State<AppState>,
    Query(q): Query<FileQuery>,
    body: Bytes,
) -> ApiResult<Json<Value>> {
    let bytes = body.to_vec();
    let m = tokio::task::spawn_blocking({
        let b = bytes.clone();
        move || wasm::manifest_of(&b)
    })
    .await
    .map_err(|_| ApiError::bad_request("couldn't read the plugin"))?
    .map_err(ApiError::bad_request)?;
    if builtin::manifest(&m.id).is_some() {
        return Err(ApiError::bad_request(
            "a plugin that comes with FluidMusic already uses that id",
        ));
    }
    let v = view(&m, None, false);
    if q.confirm
        .as_deref()
        .is_some_and(|c| c == "1" || c == "true")
    {
        let p = &s.inner.plugins;
        std::fs::create_dir_all(&p.dir)?;
        std::fs::write(p.dir.join(format!("{}.wasm", m.id)), &bytes)?;
        p.files
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(m.id.clone(), (m.clone(), Arc::new(bytes)));
        p.change(|st| {
            st.installed.insert(
                m.id.clone(),
                Installed {
                    on: true,
                    file: true,
                    ..Default::default()
                },
            );
        });
        return Ok(Json(json!({ "installed": true, "plugin": v })));
    }
    Ok(Json(json!({ "installed": false, "plugin": v })))
}

/// Runs a plugin from a file: blocking work, fetches through the open client.
async fn run_file(
    s: &AppState,
    m: &Manifest,
    i: &Installed,
    input: Value,
) -> Result<(Value, Vec<Lookup>), String> {
    let wasm = s
        .inner
        .plugins
        .wasm(&m.id)
        .ok_or("the plugin file is missing")?;
    let http = s.inner.open_http.clone();
    let rt = tokio::runtime::Handle::current();
    let mut input = input;
    input["settings"] = json!(i.settings);
    let (hosts, func, name) = (m.hosts.clone(), m.kind.func(), m.name.clone());
    let fetch: wasm::Fetch = Box::new(move |url: &str| {
        let http = http.clone();
        let url = url.to_owned();
        rt.block_on(async move {
            let r = http
                .get(&url)
                .header(reqwest::header::USER_AGENT, "FluidMusic plugin")
                .timeout(std::time::Duration::from_secs(10))
                .send()
                .await
                .map_err(|_| "didn't answer".to_owned())?;
            let status = r.status().as_u16();
            let body = r.text().await.map_err(|_| "cut off".to_owned())?;
            Ok((status, body))
        })
    });
    let input = input.to_string();
    let out = tokio::time::timeout(
        wasm::TIME + std::time::Duration::from_secs(5),
        tokio::task::spawn_blocking(move || wasm::call(&wasm, &hosts, func, &input, fetch)),
    )
    .await
    .map_err(|_| "Timed out".to_owned())?
    .map_err(|_| "It crashed".to_owned())??;
    let v: Value = serde_json::from_str(&out.json)
        .map_err(|_| "It answered with something that isn't JSON".to_owned())?;
    let lookups = out
        .fetched
        .iter()
        .map(|u| Lookup {
            at: crate::sync::now(),
            to: url::Url::parse(u)
                .ok()
                .and_then(|x| x.host_str().map(str::to_owned))
                .unwrap_or_default(),
            what: format!("{name} plugin"),
        })
        .collect();
    Ok((v, lookups))
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
}

#[derive(Serialize)]
struct Problem {
    plugin: String,
    name: String,
    error: String,
}

/// Songs a plugin from a file found: `{"songs": [{title, artist, url, ...}]}`.
fn songs_from(v: &Value, m: &Manifest, catalog: &crate::discover::Catalog) -> Vec<Suggestion> {
    let mut out = Vec::new();
    for x in v
        .get("songs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(40)
    {
        let (Some(title), Some(url)) = (
            x.get("title").and_then(Value::as_str),
            x.get("url").and_then(Value::as_str),
        ) else {
            continue;
        };
        if !wasm::url_allowed(url, &m.hosts) {
            continue;
        }
        let cover = x
            .get("cover")
            .and_then(Value::as_str)
            .filter(|c| wasm::url_allowed(c, &m.hosts))
            .map(str::to_owned);
        let mut sug = Suggestion {
            id: String::new(),
            title: title.chars().take(200).collect(),
            artist: x
                .get("artist")
                .and_then(Value::as_str)
                .unwrap_or("Unknown artist")
                .chars()
                .take(200)
                .collect(),
            source: m.name.clone(),
            license: x
                .get("license")
                .and_then(Value::as_str)
                .unwrap_or("")
                .chars()
                .take(60)
                .collect(),
            duration_ms: x.get("duration_ms").and_then(Value::as_u64).unwrap_or(0),
            page: x
                .get("page")
                .and_then(Value::as_str)
                .filter(|p| p.starts_with("https://"))
                .map(str::to_owned),
            genres: vec![],
            because: format!("From {}", m.name),
            has_cover: cover.is_some(),
        };
        sug.id = catalog.put_plugin_song(
            url.to_owned(),
            cover,
            Some(crate::discover::SongMeta::of(&sug)),
            m.hosts.clone(),
        );
        out.push(sug);
    }
    out
}

async fn search(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<Json<Value>> {
    let query = crate::discover::clean_query(&q.q)
        .ok_or_else(|| ApiError::bad_request("type a song or artist"))?;
    let tasks = s
        .inner
        .plugins
        .running(Kind::Source)
        .into_iter()
        .map(|(m, i)| {
            let s = s.clone();
            let query = query.clone();
            async move {
                let r = if builtin::manifest(&m.id).is_some() {
                    builtin::search(&s, &m, &i, &query).await
                } else {
                    run_file(&s, &m, &i, json!({ "q": query }))
                        .await
                        .map(|(v, l)| (songs_from(&v, &m, &s.inner.catalog), l))
                };
                s.inner
                    .plugins
                    .record(&m.id, &r.as_ref().map(|_| ()).map_err(Clone::clone));
                (m, r)
            }
        });
    let mut songs = Vec::new();
    let mut lookups = Vec::new();
    let mut problems = Vec::new();
    for (m, r) in futures_join(tasks).await {
        match r {
            Ok((found, l)) => {
                songs.extend(found);
                lookups.extend(l);
            }
            Err(e) => problems.push(Problem {
                plugin: m.id.clone(),
                name: m.name.clone(),
                error: e,
            }),
        }
    }
    Ok(Json(
        json!({ "suggestions": songs, "lookups": lookups, "problems": problems }),
    ))
}

/// Runs futures at the same time and keeps their order.
async fn futures_join<F>(fs: impl IntoIterator<Item = F>) -> Vec<F::Output>
where
    F: std::future::Future + Send + 'static,
    F::Output: Send + 'static,
{
    let handles: Vec<_> = fs.into_iter().map(tokio::spawn).collect();
    let mut out = Vec::new();
    for h in handles {
        if let Ok(v) = h.await {
            out.push(v);
        }
    }
    out
}

#[derive(Deserialize)]
struct ImportBody {
    url: String,
    /// Spotify and SoundCloud playlists need the keys from Settings › Services.
    spotify: Option<crate::external::Key>,
    soundcloud: Option<crate::external::Key>,
}

/// The songs on a playlist page: name, where from, and the songs.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Playlist {
    pub name: String,
    pub source: String,
    pub items: Vec<fluidmusic_core::import::Item>,
}

async fn import(
    _: Auth,
    State(s): State<AppState>,
    Json(b): Json<ImportBody>,
) -> ApiResult<Json<Value>> {
    let url = b.url.trim().to_owned();
    if !url.starts_with("https://") || url.len() > 600 {
        return Err(ApiError::bad_request(
            "paste a playlist link that starts with https://",
        ));
    }
    let mut last: Option<String> = None;
    let mut found: Option<(Playlist, Vec<Lookup>)> = None;
    for (m, i) in s.inner.plugins.running(Kind::Import) {
        let r = if builtin::manifest(&m.id).is_some() {
            builtin::import(&s, &m, &url, b.spotify.as_ref(), b.soundcloud.as_ref()).await
        } else {
            if !wasm::url_allowed(&url, &m.hosts) {
                continue;
            }
            run_file(&s, &m, &i, json!({ "url": url }))
                .await
                .map(|(v, l)| {
                    let items = v
                        .get("songs")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter_map(|x| {
                            Some(fluidmusic_core::import::Item {
                                title: x.get("title")?.as_str()?.to_owned(),
                                artist: x.get("artist").and_then(Value::as_str).map(str::to_owned),
                                album: x.get("album").and_then(Value::as_str).map(str::to_owned),
                            })
                        })
                        .take(5000)
                        .collect();
                    let name = v
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("Imported playlist")
                        .to_owned();
                    (
                        Some(Playlist {
                            name,
                            source: m.name.clone(),
                            items,
                        }),
                        l,
                    )
                })
        };
        match r {
            Ok((Some(p), l)) => {
                s.inner.plugins.record(&m.id, &Ok(()));
                found = Some((p, l));
                break;
            }
            // Not a link this plugin knows.
            Ok((None, _)) => {}
            Err(e) => {
                s.inner.plugins.record(&m.id, &Err(e.clone()));
                last = Some(format!("{}: {e}", m.name));
            }
        }
    }
    let Some((p, lookups)) = found else {
        return Err(ApiError::bad_request(last.unwrap_or_else(|| {
            "no plugin that's on can read that link. Turn on Playlist links in Settings › Plugins".into()
        })));
    };
    let Playlist {
        name,
        source,
        items,
    } = p;
    let out = s
        .with_library(move |l| {
            let lib = l.tracks(u32::MAX, 0)?;
            let matches = fluidmusic_core::import::match_items(&items, &lib);
            let rows: Vec<Value> = items
                .iter()
                .zip(matches)
                .map(|(i, m)| json!({ "title": i.title, "artist": i.artist, "album": i.album, "track_id": m.track_id, "how": m.how }))
                .collect();
            Ok(json!({ "format": source, "playlists": [{ "name": name, "items": rows }], "likes": [] }))
        })
        .await?;
    let mut out = out;
    out["lookups"] = json!(lookups);
    Ok(Json(out))
}

#[derive(Deserialize)]
struct LyricsQuery {
    title: String,
    artist: String,
}

async fn lyrics(
    _: Auth,
    State(s): State<AppState>,
    Query(q): Query<LyricsQuery>,
) -> ApiResult<Json<Value>> {
    let (title, artist) = (q.title.trim().to_owned(), q.artist.trim().to_owned());
    if title.is_empty() || artist.is_empty() || title.len() > 200 || artist.len() > 200 {
        return Err(ApiError::bad_request("give a title and an artist"));
    }
    let (found, lookups) = plugin_lyrics(&s, &title, &artist).await;
    Ok(Json(match found {
        Some((t, name)) => json!({ "lyrics": t, "source": name, "lookups": lookups }),
        None => json!({ "lyrics": null, "lookups": lookups }),
    }))
}

/// Lyrics from the first running lyrics plugin that has them, with the
/// plugin's name, and the lookups the plugins made.
pub async fn plugin_lyrics(
    s: &AppState,
    title: &str,
    artist: &str,
) -> (Option<(String, String)>, Vec<crate::discover::Lookup>) {
    let mut lookups = Vec::new();
    for (m, i) in s.inner.plugins.running(Kind::Lyrics) {
        let r = if builtin::manifest(&m.id).is_some() {
            builtin::lyrics(s, &m, title, artist).await
        } else {
            run_file(s, &m, &i, json!({ "title": title, "artist": artist }))
                .await
                .map(|(v, l)| {
                    (
                        v.get("lyrics").and_then(Value::as_str).map(str::to_owned),
                        l,
                    )
                })
        };
        s.inner
            .plugins
            .record(&m.id, &r.as_ref().map(|_| ()).map_err(Clone::clone));
        if let Ok((text, l)) = r {
            lookups.extend(l);
            if let Some(t) = text.filter(|t| !t.trim().is_empty()) {
                return (Some((t, m.name.clone())), lookups);
            }
        }
    }
    (None, lookups)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_servers_get_the_new_defaults_once() {
        // A server that started before the free sources were defaults.
        let mut saved = Saved {
            seeded: true,
            ..Default::default()
        };
        saved.installed.insert(
            "links".into(),
            Installed {
                on: true,
                ..Default::default()
            },
        );
        seed_defaults(&mut saved);
        assert!(saved.installed["audius"].on);
        assert!(saved.installed["fma"].on);
        assert!(!saved.installed.contains_key("archive"));
        // Removing one afterwards sticks.
        saved.installed.remove("audius");
        seed_defaults(&mut saved);
        assert!(!saved.installed.contains_key("audius"));

        let mut fresh = Saved::default();
        seed_defaults(&mut fresh);
        for id in builtin::DEFAULTS {
            assert!(fresh.installed[*id].on);
        }
    }

    fn m() -> Manifest {
        Manifest {
            id: "demo".into(),
            name: "Demo".into(),
            by: "Sam".into(),
            version: "1.0.0".into(),
            kind: Kind::Source,
            about: "Songs from a made-up site.".into(),
            hosts: vec!["music.example.org".into()],
            adds_files: true,
            settings: vec![Field {
                key: "token".into(),
                label: "Access token".into(),
                secret: true,
                help: None,
            }],
        }
    }

    #[test]
    fn manifests_are_checked() {
        assert!(m().check().is_ok());
        let mut bad = m();
        bad.id = "Bad Id".into();
        assert!(bad.check().is_err());
        let mut ip = m();
        ip.hosts = vec!["192.168.1.2".into()];
        assert!(ip.check().is_err());
        let mut star = m();
        star.hosts = vec!["*".into()];
        assert!(star.check().is_err());
        assert_eq!(
            m().perms(),
            vec![
                "Uses your access token",
                "Network: music.example.org only",
                "Add files to your library"
            ]
        );
    }

    #[test]
    fn three_failures_turn_a_plugin_off_and_choices_stick() {
        let dir = tempfile::tempdir().unwrap();
        let p = Plugins::load(dir.path());
        // The defaults are installed the first time.
        assert!(p.installed().contains_key("links"));
        p.change(|s| {
            s.installed.remove("links");
            s.installed.insert(
                "archive".into(),
                Installed {
                    on: true,
                    ..Default::default()
                },
            );
        });
        for _ in 0..2 {
            p.record("archive", &Err("Timed out".into()));
        }
        assert!(p.installed()["archive"].on);
        p.record("archive", &Err("Timed out".into()));
        let a = &p.installed()["archive"];
        assert!(!a.on);
        assert_eq!(a.error.as_deref(), Some("Timed out"));
        let again = Plugins::load(dir.path());
        assert!(
            !again.installed().contains_key("links"),
            "a removed default stays removed"
        );
        assert!(!again.installed()["archive"].on);
    }

    #[test]
    fn songs_from_a_plugin_stay_on_its_sites() {
        let catalog = crate::discover::Catalog::default();
        let v = json!({ "songs": [
            { "title": "Harbor Lights", "artist": "Mira Vale", "url": "https://cdn.music.example.org/a.mp3", "license": "CC BY 4.0" },
            { "title": "Elsewhere", "url": "https://evil.example.net/b.mp3" },
            { "title": "Plain", "url": "http://music.example.org/c.mp3" }
        ]});
        let songs = songs_from(&v, &m(), &catalog);
        assert_eq!(songs.len(), 1);
        assert_eq!(songs[0].source, "Demo");
        let ok = reqwest::Url::parse("https://cdn.music.example.org/a.mp3").unwrap();
        let other = reqwest::Url::parse("https://evil.example.net/a.mp3").unwrap();
        assert!(catalog.may_fetch(&songs[0].id, &ok));
        assert!(!catalog.may_fetch(&songs[0].id, &other));
        assert!(catalog.from_plugin(&songs[0].id));
    }
}
