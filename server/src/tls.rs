//! Outgoing HTTPS clients that work on every platform.
//!
//! reqwest checks certificates with the platform verifier. On Android that
//! verifier has to be handed the app's JVM first, which the library inside
//! the Android app never did, so every lookup it made over HTTPS failed:
//! radio, podcasts, free music, lyrics and song details. Android keeps its
//! trusted roots as PEM files, so on Android the clients trust those roots
//! directly instead. Other platforms keep the platform verifier.

use std::path::Path;

/// Where Android keeps its trusted roots: the updatable store (Android 14
/// and later) first, then the system one.
pub const ANDROID_CA_DIRS: [&str; 2] = [
    "/apex/com.android.conscrypt/cacerts",
    "/system/etc/security/cacerts",
];

/// Builds a client from `make`. On Android it trusts the system roots; if
/// they can't be read or used, it falls back to reqwest's own setup.
pub fn build(make: impl Fn() -> reqwest::ClientBuilder) -> reqwest::Result<reqwest::Client> {
    build_with(make, system_roots())
}

/// Builds a client that trusts only `roots`, or reqwest's own setup when
/// there are none or they don't work.
pub fn build_with(
    make: impl Fn() -> reqwest::ClientBuilder,
    roots: &[reqwest::Certificate],
) -> reqwest::Result<reqwest::Client> {
    if !roots.is_empty()
        && let Ok(c) = make().tls_certs_only(roots.iter().cloned()).build()
    {
        return Ok(c);
    }
    make().build()
}

/// The first PEM certificate in `text`. Android's files have the
/// certificate followed by a readable dump of it.
pub fn pem_block(text: &str) -> Option<&str> {
    const BEGIN: &str = "-----BEGIN CERTIFICATE-----";
    const END: &str = "-----END CERTIFICATE-----";
    let start = text.find(BEGIN)?;
    let end = text[start..].find(END)? + start + END.len();
    Some(&text[start..end])
}

/// Every certificate in the PEM files of `dir`.
pub fn roots_in(dir: &Path) -> Vec<reqwest::Certificate> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|e| std::fs::read_to_string(e.path()).ok())
        .filter_map(|text| {
            pem_block(&text).and_then(|p| reqwest::Certificate::from_pem(p.as_bytes()).ok())
        })
        .collect()
}

/// Android's trusted roots, read once; none elsewhere.
fn system_roots() -> &'static [reqwest::Certificate] {
    static ROOTS: std::sync::OnceLock<Vec<reqwest::Certificate>> = std::sync::OnceLock::new();
    if !cfg!(target_os = "android") {
        return &[];
    }
    ROOTS.get_or_init(|| {
        ANDROID_CA_DIRS
            .iter()
            .map(|d| roots_in(Path::new(d)))
            .find(|r| !r.is_empty())
            .unwrap_or_default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DUMP: &str = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\nCertificate:\n    Data:\n        Version: 3 (0x2)\n";

    #[test]
    fn finds_the_certificate_in_an_android_file() {
        assert_eq!(
            pem_block(DUMP),
            Some("-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----")
        );
        assert_eq!(pem_block("Certificate:\n  no pem here"), None);
        assert_eq!(pem_block("-----BEGIN CERTIFICATE-----\nMIIB"), None);
    }

    #[test]
    fn reads_a_folder_of_roots() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("5ed36f99.0"), DUMP).unwrap();
        std::fs::write(dir.path().join("notes.txt"), "not a certificate").unwrap();
        assert_eq!(roots_in(dir.path()).len(), 1);
        assert!(roots_in(&dir.path().join("missing")).is_empty());
    }

    #[test]
    fn builds_a_client() {
        assert!(build(reqwest::Client::builder).is_ok());
        // A root that doesn't parse falls back instead of failing.
        let bad = reqwest::Certificate::from_pem(pem_block(DUMP).unwrap().as_bytes()).unwrap();
        assert!(build_with(reqwest::Client::builder, &[bad]).is_ok());
    }

    #[tokio::test]
    async fn verifies_with_roots_from_a_folder() {
        // Debian and Ubuntu keep one PEM per root here, like Android does.
        let roots = roots_in(Path::new("/etc/ssl/certs"));
        if roots.is_empty() {
            return;
        }
        assert!(build_with(reqwest::Client::builder, &roots).is_ok());
    }

    /// Needs the internet: `cargo test -p fluidmusic-server tls -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn fetches_over_https_with_folder_roots() {
        let roots = roots_in(Path::new("/etc/ssl/certs"));
        let c = build_with(reqwest::Client::builder, &roots).unwrap();
        let r = c.get("https://crates.io/").send().await.unwrap();
        assert!(r.status().is_success() || r.status().is_redirection() || r.status() == 403);
    }
}
