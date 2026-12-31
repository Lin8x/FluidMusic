//! Server configuration, from a TOML file and command-line overrides.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use serde::Deserialize;

/// Default port. Chosen to avoid common media-server ports.
pub const DEFAULT_PORT: u16 = 8920;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct Config {
    /// Name shown to clients (for example in the server list).
    pub name: String,
    /// Address to listen on. Keep it on 127.0.0.1 behind a reverse proxy or
    /// Tor hidden service; use 0.0.0.0 to serve the local network directly.
    pub bind: SocketAddr,
    /// Optional second listener for a tunnel or reverse proxy (for example
    /// `0.0.0.0:8921`, reachable only on the tunnel's Docker network).
    /// Requests on it are always treated as remote, whatever their headers say.
    pub remote_bind: Option<SocketAddr>,
    /// Proxies whose forwarding headers (`Forwarded`, `X-Forwarded-For`,
    /// `CF-Connecting-IP`, `X-Real-IP`) are read, only to find the client's
    /// address for rate limiting. Addresses or networks, like `172.20.0.2`
    /// or `10.0.0.0/8`. Empty: every forwarding header is ignored.
    pub trusted_proxies: Vec<String>,
    /// Addresses devices reach this server at, for linking: at home, over a
    /// VPN and away from home, like `http://192.168.1.20:8920` or
    /// `https://music-api.example.com`. Addresses of this computer are found
    /// by themselves; in Docker they have to be listed.
    pub addresses: Vec<String>,
    /// Also serve the web app on `remote_bind`. Off by default: strangers
    /// then can't even see which app this is.
    pub remote_web: bool,
    /// Where the server keeps its databases and the admin token.
    pub data_dir: PathBuf,
    /// Music folders to scan.
    pub libraries: Vec<PathBuf>,
    /// Folder with the built web app to serve at `/` (optional).
    pub web_dir: Option<PathBuf>,
    /// Path to ffmpeg for transcoding. If unset, `ffmpeg` is looked up on PATH.
    pub ffmpeg: Option<PathBuf>,
    /// Scan the libraries when the server starts.
    pub scan_on_start: bool,
    pub tor: TorConfig,
    /// Other FluidMusic servers to copy sync data and backups to.
    #[serde(rename = "mirror")]
    pub mirrors: Vec<crate::mirror::MirrorConfig>,
    /// Seconds between mirroring rounds.
    pub mirror_interval_secs: u64,
    pub discovery: DiscoveryConfig,
    pub updates: UpdatesConfig,
    pub lookups: LookupsConfig,
    pub away: AwayConfig,
    /// Rescan when files change in a music folder.
    pub watch: bool,
    /// Announce the server on the local network (mDNS) when it listens beyond
    /// this computer, so apps find it without typing an address.
    pub announce: bool,
    /// The library inside an app, not a server (see `embedded.rs`).
    #[serde(skip)]
    pub in_app: bool,
    /// Serve Prometheus metrics at `/metrics` (counts only, no names).
    pub metrics: bool,
    /// Failed sign-ins allowed per minute from one address before it has to
    /// wait (0 turns the limit off).
    pub auth_failures_per_minute: u32,
}

/// Online lookups this server may make for the apps: lyrics (LRCLIB), radio
/// (Radio Browser) and podcasts (the iTunes directory and RSS feeds).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct LookupsConfig {
    pub lyrics: bool,
    pub radio: bool,
    pub podcasts: bool,
    pub lrclib: String,
    pub radio_browser: String,
    pub itunes: String,
    /// Look up a song's details (title, artist, album, year, genre, cover)
    /// on MusicBrainz, iTunes, Deezer, TheAudioDB and LRCLIB when an admin
    /// asks, in the song editor. Only the search words are sent.
    pub metadata: bool,
    /// Also search Last.fm (needs a free API key from last.fm/api).
    pub lastfm_key: Option<String>,
    /// Also search Discogs (needs a personal access token from discogs.com).
    pub discogs_token: Option<String>,
    /// Also identify songs by their sound on AcoustID (needs a free client
    /// key from acoustid.org and an ffmpeg built with chromaprint).
    pub acoustid_key: Option<String>,
    /// Search YouTube, Spotify and SoundCloud when the app asks (Settings ›
    /// Services). Spotify and SoundCloud use the client ID and secret the
    /// person enters in the app.
    pub external: bool,
}

impl Default for LookupsConfig {
    fn default() -> Self {
        Self {
            lyrics: true,
            radio: true,
            podcasts: true,
            lrclib: crate::media::LRCLIB.into(),
            radio_browser: crate::media::RADIO_BROWSER.into(),
            itunes: crate::media::ITUNES.into(),
            metadata: true,
            lastfm_key: None,
            discogs_token: None,
            acoustid_key: None,
            external: true,
        }
    }
}

/// "Connect away from home" (see `away.rs`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct AwayConfig {
    /// Cloudflare's API.
    pub cloudflare: String,
    /// Your own cloudflared program. Unset: the one on this computer, or else
    /// the official release is downloaded when it's first needed.
    pub cloudflared: Option<PathBuf>,
    /// What answers instead of the internet, in tests.
    #[serde(skip)]
    pub stand_in: Option<String>,
}

impl Default for AwayConfig {
    fn default() -> Self {
        Self {
            cloudflare: crate::cloudflare::API.into(),
            cloudflared: None,
            stand_in: None,
        }
    }
}

/// Whether the server looks for new versions and may update itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateMode {
    /// Never check.
    Off,
    /// Check and tell admins in the apps (the default).
    Notify,
    /// Also let an admin update from the app (Docker, with the socket mounted).
    Auto,
}

/// Updates for the server itself (see `update.rs`).
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct UpdatesConfig {
    pub mode: UpdateMode,
    /// The release metadata to check.
    pub release_url: String,
    /// This server's image, shown to admins.
    pub image: String,
    /// The Docker socket, for updating from the app.
    pub docker_socket: PathBuf,
    /// The one-shot updater that recreates the container.
    pub watchtower_image: String,
}

impl Default for UpdatesConfig {
    fn default() -> Self {
        Self {
            mode: UpdateMode::Notify,
            release_url: "https://github.com/Lin8x/FluidMusic/releases/latest/download/latest.json"
                .into(),
            image: "ghcr.io/lin8x/fluidmusic:latest".into(),
            docker_socket: PathBuf::from("/var/run/docker.sock"),
            watchtower_image: "nickfedor/watchtower:latest".into(),
        }
    }
}

/// Song suggestions from free and Creative Commons catalogues (Openverse).
/// Only genre and artist names are sent; turn it off to send nothing.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct DiscoveryConfig {
    pub enabled: bool,
    /// Openverse audio search endpoint.
    pub endpoint: String,
    /// The Internet Archive ("off" to leave it out).
    pub archive: String,
}

impl Default for DiscoveryConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            endpoint: crate::discover::OPENVERSE_URL.into(),
            archive: crate::discover::ARCHIVE_URL.into(),
        }
    }
}

/// Optional Tor settings. FluidMusic does not bundle Tor: run your own Tor
/// daemon with a hidden service pointing at `bind`, then put its address here
/// so clients are offered it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields, default)]
pub struct TorConfig {
    /// The `.onion` address of your hidden service, for example
    /// `abcdef...xyz.onion` (without a scheme).
    pub onion_address: Option<String>,
    /// SOCKS5 proxy (your Tor daemon) used for any outgoing lookups,
    /// for example `127.0.0.1:9050`.
    pub socks_proxy: Option<SocketAddr>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            name: "FluidMusic".into(),
            bind: SocketAddr::from(([127, 0, 0, 1], DEFAULT_PORT)),
            remote_bind: None,
            trusted_proxies: Vec::new(),
            addresses: Vec::new(),
            remote_web: false,
            data_dir: PathBuf::from("fluidmusic-data"),
            libraries: Vec::new(),
            web_dir: None,
            ffmpeg: None,
            scan_on_start: true,
            tor: TorConfig::default(),
            mirrors: Vec::new(),
            mirror_interval_secs: 300,
            discovery: DiscoveryConfig::default(),
            updates: UpdatesConfig::default(),
            lookups: LookupsConfig::default(),
            away: AwayConfig::default(),
            watch: true,
            announce: true,
            in_app: false,
            metrics: false,
            auth_failures_per_minute: 30,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("could not read {path}: {source}")]
    Read {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("invalid config {path}: {source}")]
    Parse {
        path: PathBuf,
        source: Box<toml::de::Error>,
    },
    #[error("invalid onion address {0:?}: expected a v3 address ending in .onion")]
    Onion(String),
    #[error(transparent)]
    Proxy(#[from] crate::trust::ProxyListError),
    #[error("remote_bind must differ from bind ({0})")]
    SameListener(SocketAddr),
    #[error("address {0:?} must start with http:// or https://")]
    Address(String),
    #[error("mirror {0:?} needs an http(s) URL and an admin token (fm_...) from that server")]
    Mirror(String),
}

impl Config {
    pub fn load(path: &Path) -> Result<Self, ConfigError> {
        let text = std::fs::read_to_string(path).map_err(|source| ConfigError::Read {
            path: path.into(),
            source,
        })?;
        Self::parse(&text).map_err(|e| match e {
            ConfigError::Parse { source, .. } => ConfigError::Parse {
                path: path.into(),
                source,
            },
            other => other,
        })
    }

    pub fn parse(text: &str) -> Result<Self, ConfigError> {
        let cfg: Config = toml::from_str(text).map_err(|source| ConfigError::Parse {
            path: PathBuf::new(),
            source: Box::new(source),
        })?;
        cfg.validate()?;
        Ok(cfg)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        self.proxies()?;
        if self.remote_bind == Some(self.bind) {
            return Err(ConfigError::SameListener(self.bind));
        }
        for a in &self.addresses {
            let host = a.strip_prefix("http://").or(a.strip_prefix("https://"));
            if host.is_none_or(|h| h.is_empty() || a.contains([',', '&', ' '])) {
                return Err(ConfigError::Address(a.clone()));
            }
        }
        for m in &self.mirrors {
            let ok = (m.url.starts_with("http://") || m.url.starts_with("https://"))
                && m.token.len() == 67
                && m.token.starts_with("fm_");
            if !ok {
                return Err(ConfigError::Mirror(m.url.clone()));
            }
        }
        if let Some(onion) = &self.tor.onion_address
            && !is_v3_onion(onion)
        {
            return Err(ConfigError::Onion(onion.clone()));
        }
        Ok(())
    }
}

impl Config {
    /// `trusted_proxies`, parsed.
    pub fn proxies(&self) -> Result<crate::trust::ProxyList, crate::trust::ProxyListError> {
        crate::trust::ProxyList::from_entries(self.trusted_proxies.iter().map(String::as_str))
    }
}

/// A v3 onion address: 56 base32 characters followed by `.onion`.
pub fn is_v3_onion(addr: &str) -> bool {
    addr.strip_suffix(".onion").is_some_and(|host| {
        host.len() == 56
            && host
                .bytes()
                .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_full_config() {
        let onion = format!("{}.onion", "a".repeat(56));
        let cfg = Config::parse(&format!(
            r#"
            name = "Living room"
            bind = "0.0.0.0:9000"
            data_dir = "/var/lib/fluidmusic"
            libraries = ["/music", "/more"]
            scan_on_start = false
            [tor]
            onion_address = "{onion}"
            socks_proxy = "127.0.0.1:9050"
            [[mirror]]
            url = "https://nas.home.lan:8920"
            token = "fm_{tok}"
            "#,
            tok = "0".repeat(64)
        ))
        .unwrap();
        assert_eq!(cfg.name, "Living room");
        assert_eq!(cfg.bind.port(), 9000);
        assert_eq!(cfg.libraries.len(), 2);
        assert_eq!(cfg.tor.onion_address.as_deref(), Some(onion.as_str()));
        assert_eq!(cfg.mirrors.len(), 1);
        assert!(Config::parse("[[mirror]]\nurl = \"ftp://x\"\ntoken = \"fm_1\"").is_err());
    }

    #[test]
    fn defaults_and_rejections() {
        let cfg = Config::parse("").unwrap();
        assert_eq!(cfg.bind.port(), DEFAULT_PORT);
        assert!(cfg.bind.ip().is_loopback());
        assert!(Config::parse("nope = 1").is_err());
        assert!(cfg.remote_bind.is_none() && cfg.trusted_proxies.is_empty());
        let r =
            Config::parse("remote_bind = \"0.0.0.0:8921\"\ntrusted_proxies = [\"172.20.0.0/16\"]")
                .unwrap();
        assert_eq!(r.remote_bind.unwrap().port(), 8921);
        assert!(r.proxies().unwrap().contains("172.20.1.1".parse().unwrap()));
        assert!(Config::parse("trusted_proxies = [\"proxy.lan\"]").is_err());
        assert!(Config::parse("bind = \"0.0.0.0:1\"\nremote_bind = \"0.0.0.0:1\"").is_err());
        assert!(Config::parse("[tor]\nonion_address = \"example.com\"").is_err());
        assert!(!is_v3_onion(&format!("{}.onion", "A".repeat(56))));
        assert!(!is_v3_onion("short.onion"));
    }
}
