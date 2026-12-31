//! UniFFI bindings for the Android (Kotlin) and Apple (Swift) apps: the same
//! profiles, locks, decoy mode, sync crypto and backup format as the desktop
//! and web app (which use the WebAssembly build of `fluidmusic-vault`).
//!
//! Profiles cross the boundary as JSON strings that the app stores; sessions
//! are objects whose keys stay in Rust memory.

use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use fluidmusic_server::Permission;
use fluidmusic_server::embedded::Embedded;
use fluidmusic_server::gateway;
use fluidmusic_vault::backup::{self, BackupError};
use fluidmusic_vault::crypto::CryptoError;
use fluidmusic_vault::lock::{self, LockError, LockKind, Secret};
use fluidmusic_vault::profile::{self, Mode, Profile, ProfileError};
use fluidmusic_vault::recovery;
use fluidmusic_vault::release;
use fluidmusic_vault::sync;

uniffi::setup_scaffolding!();

/// Errors the apps can show. Never contains a secret.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum VaultError {
    #[error("wrong PIN or password")]
    Wrong { wait_secs: u64 },
    #[error("too many tries")]
    Wait { wait_secs: u64 },
    #[error("PIN must be 1 to 12 digits")]
    PinLength,
    #[error("PIN must contain digits only")]
    PinDigits,
    #[error("password must be 8 to 64 characters")]
    PasswordLength,
    #[error("the decoy PIN or password must differ from the normal one")]
    DecoySame,
    #[error("decoy mode needs a lock")]
    DecoyNeedsLock,
    #[error("name must be 1 to 40 characters")]
    Name,
    #[error("colour must be #rrggbb")]
    Color,
    #[error("only the normal mode can do this")]
    NotNormal,
    #[error("the data is damaged or the key is wrong")]
    Damaged,
    #[error("wrong backup password")]
    WrongPassword,
    #[error("this backup is encrypted")]
    NeedsPassword,
    #[error("this isn't a FluidMusic backup")]
    NotABackup,
    #[error("{detail}")]
    Other { detail: String },
}

impl From<LockError> for VaultError {
    fn from(e: LockError) -> Self {
        match e {
            LockError::PinLength => Self::PinLength,
            LockError::PinNotDigits => Self::PinDigits,
            LockError::PasswordLength => Self::PasswordLength,
            other => Self::Other {
                detail: other.to_string(),
            },
        }
    }
}

impl From<ProfileError> for VaultError {
    fn from(e: ProfileError) -> Self {
        match e {
            ProfileError::Wrong { wait_secs } => Self::Wrong { wait_secs },
            ProfileError::Wait { wait_secs } => Self::Wait { wait_secs },
            ProfileError::Lock(l) => l.into(),
            ProfileError::DecoySameAsNormal => Self::DecoySame,
            ProfileError::DecoyNeedsLock => Self::DecoyNeedsLock,
            ProfileError::Name => Self::Name,
            ProfileError::Color => Self::Color,
            ProfileError::NotNormal => Self::NotNormal,
            ProfileError::Damaged | ProfileError::Crypto(_) => Self::Damaged,
            other => Self::Other {
                detail: other.to_string(),
            },
        }
    }
}

impl From<CryptoError> for VaultError {
    fn from(_: CryptoError) -> Self {
        Self::Damaged
    }
}

impl From<BackupError> for VaultError {
    fn from(e: BackupError) -> Self {
        match e {
            BackupError::WrongPassword => Self::WrongPassword,
            BackupError::NeedsPassword => Self::NeedsPassword,
            BackupError::NotABackup => Self::NotABackup,
            BackupError::Password(l) => l.into(),
            BackupError::Damaged | BackupError::Crypto(_) => Self::Damaged,
            other => Self::Other {
                detail: other.to_string(),
            },
        }
    }
}

type R<T> = Result<T, VaultError>;

fn kind(k: &str) -> R<LockKind> {
    match k {
        "pin" => Ok(LockKind::Pin),
        "password" => Ok(LockKind::Password),
        _ => Err(VaultError::Other {
            detail: "lock kind must be pin or password".into(),
        }),
    }
}

fn parse(profile: &str) -> R<Profile> {
    serde_json::from_str(profile).map_err(|_| VaultError::Damaged)
}

fn dump(p: &Profile) -> String {
    serde_json::to_string(p).expect("profile serializes")
}

/// An unlocked profile. Close it to forget the key.
#[derive(uniffi::Object)]
pub struct Session {
    inner: Mutex<Option<profile::Session>>,
}

impl Session {
    fn wrap(s: profile::Session) -> Arc<Self> {
        Arc::new(Self {
            inner: Mutex::new(Some(s)),
        })
    }

    fn with<T>(&self, f: impl FnOnce(&profile::Session) -> R<T>) -> R<T> {
        let g = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let s = g.as_ref().ok_or(VaultError::Other {
            detail: "session is closed".into(),
        })?;
        f(s)
    }
}

#[uniffi::export]
impl Session {
    /// "normal" or "decoy".
    pub fn mode(&self) -> R<String> {
        self.with(|s| {
            Ok(match s.mode {
                Mode::Normal => "normal",
                Mode::Decoy => "decoy",
            }
            .to_owned())
        })
    }

    /// Forgets the key now (it is also forgotten when the object is freed).
    pub fn forget(&self) {
        self.inner.lock().unwrap_or_else(|p| p.into_inner()).take();
    }
}

#[derive(uniffi::Record)]
pub struct Opened {
    /// The (possibly updated) profile record to store.
    pub profile: String,
    pub session: Arc<Session>,
}

#[derive(uniffi::Record)]
pub struct UnlockOutcome {
    /// Always store this: it records failed tries.
    pub profile: String,
    pub session: Option<Arc<Session>>,
    pub error: Option<VaultError>,
}

/// "" when valid, otherwise an error code (pin_length, pin_digits, password_length).
#[uniffi::export]
pub fn validate_secret(lock_kind: String, secret: String) -> R<String> {
    Ok(
        match lock::validate(kind(&lock_kind)?, &Secret::from(secret)) {
            Ok(()) => String::new(),
            Err(LockError::PinLength) => "pin_length".into(),
            Err(LockError::PinNotDigits) => "pin_digits".into(),
            Err(LockError::PasswordLength) => "password_length".into(),
            Err(_) => "other".into(),
        },
    )
}

#[uniffi::export]
#[allow(clippy::too_many_arguments)]
pub fn create_profile(
    name: String,
    color: String,
    photo: Option<String>,
    lock_kind: Option<String>,
    secret: Option<String>,
    app_data: String,
    now: u64,
    device_secret: Option<Vec<u8>>,
) -> R<Opened> {
    let sec = secret.map(Secret::from);
    let lock = match (lock_kind.as_deref(), &sec) {
        (Some(k), Some(s)) => Some((kind(k)?, s)),
        _ => None,
    };
    let (p, s) = Profile::create(
        &name,
        &color,
        photo,
        lock,
        &app_data,
        now,
        device_secret.as_deref(),
    )?;
    Ok(Opened {
        profile: dump(&p),
        session: Session::wrap(s),
    })
}

#[uniffi::export]
pub fn open_profile(profile: String, device_secret: Option<Vec<u8>>) -> R<Arc<Session>> {
    Ok(Session::wrap(
        parse(&profile)?.open(device_secret.as_deref())?,
    ))
}

#[uniffi::export]
pub fn unlock_profile(
    profile: String,
    secret: String,
    now: u64,
    device_secret: Option<Vec<u8>>,
) -> R<UnlockOutcome> {
    let mut p = parse(&profile)?;
    let r = p.unlock(&Secret::from(secret), now, device_secret.as_deref());
    Ok(match r {
        Ok(s) => UnlockOutcome {
            profile: dump(&p),
            session: Some(Session::wrap(s)),
            error: None,
        },
        Err(e) => UnlockOutcome {
            profile: dump(&p),
            session: None,
            error: Some(e.into()),
        },
    })
}

#[uniffi::export]
pub fn read_data(profile: String, session: Arc<Session>) -> R<String> {
    let p = parse(&profile)?;
    session.with(|s| Ok(p.read(s)?))
}

/// Returns the updated profile.
#[uniffi::export]
pub fn write_data(profile: String, session: Arc<Session>, app_data: String) -> R<String> {
    let mut p = parse(&profile)?;
    session.with(|s| Ok(p.write(s, &app_data)?))?;
    Ok(dump(&p))
}

#[uniffi::export]
pub fn decoy_enabled(profile: String, session: Arc<Session>) -> R<bool> {
    let p = parse(&profile)?;
    session.with(|s| Ok(p.decoy_enabled(s)?))
}

#[uniffi::export]
pub fn read_decoy(profile: String, session: Arc<Session>) -> R<Option<String>> {
    let p = parse(&profile)?;
    session.with(|s| Ok(p.read_decoy(s)?))
}

#[uniffi::export]
pub fn write_decoy(profile: String, session: Arc<Session>, app_data: String) -> R<String> {
    let mut p = parse(&profile)?;
    session.with(|s| Ok(p.write_decoy(s, &app_data)?))?;
    Ok(dump(&p))
}

/// Sets or removes the lock; returns the profile and a new session.
#[uniffi::export]
pub fn set_lock(
    profile: String,
    session: Arc<Session>,
    lock_kind: Option<String>,
    secret: Option<String>,
    device_secret: Option<Vec<u8>>,
) -> R<Opened> {
    let mut p = parse(&profile)?;
    let sec = secret.map(Secret::from);
    let lock = match (lock_kind.as_deref(), &sec) {
        (Some(k), Some(s)) => Some((kind(k)?, s)),
        _ => None,
    };
    let new = session.with(|s| Ok(p.set_lock(s, lock, device_secret.as_deref())?))?;
    session.forget();
    Ok(Opened {
        profile: dump(&p),
        session: Session::wrap(new),
    })
}

#[uniffi::export]
pub fn set_decoy(
    profile: String,
    session: Arc<Session>,
    secret: Option<String>,
    initial_data: String,
    device_secret: Option<Vec<u8>>,
) -> R<String> {
    let mut p = parse(&profile)?;
    let sec = secret.map(Secret::from);
    session
        .with(|s| Ok(p.set_decoy(s, sec.as_ref(), &initial_data, device_secret.as_deref())?))?;
    Ok(dump(&p))
}

#[uniffi::export]
pub fn set_public(
    profile: String,
    name: String,
    color: String,
    photo: Option<String>,
) -> R<String> {
    let mut p = parse(&profile)?;
    p.set_public(&name, &color, photo)?;
    Ok(dump(&p))
}

/// Uses lighter keys (64 MiB) for new and upgraded profiles on devices with
/// little memory, such as TV boxes. Call once at start.
#[uniffi::export]
pub fn set_light_keys(light: bool) {
    fluidmusic_vault::crypto::set_strength(if light {
        fluidmusic_vault::crypto::Strength::Light
    } else {
        fluidmusic_vault::crypto::Strength::Standard
    });
}

#[uniffi::export]
pub fn wait_after(failures: u32) -> u64 {
    profile::wait_after(failures)
}

// ---------- sync ----------

fn key32(b64: &str) -> R<[u8; 32]> {
    B64.decode(b64)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or(VaultError::Damaged)
}

#[uniffi::export]
pub fn sync_device_keys() -> R<String> {
    Ok(serde_json::to_string(&sync::DeviceKeys::generate()?).expect("serializes"))
}

#[uniffi::export]
pub fn sync_device_public(keys: String) -> R<String> {
    let k: sync::DeviceKeys = serde_json::from_str(&keys).map_err(|_| VaultError::Damaged)?;
    Ok(k.public()?)
}

#[uniffi::export]
pub fn sync_new_key() -> R<String> {
    Ok(B64.encode(sync::new_sync_key()?.as_ref()))
}

#[uniffi::export]
pub fn sync_new_id() -> R<String> {
    Ok(sync::new_id()?)
}

/// 24 new recovery words.
#[uniffi::export]
pub fn recovery_words() -> R<String> {
    Ok(recovery::new_words()?.to_string())
}

/// What recovery words stand for: an id in the sync space, and keys as from
/// `sync_device_keys`.
#[derive(uniffi::Record)]
pub struct Recovery {
    pub id: String,
    pub keys: String,
}

#[uniffi::export]
pub fn recovery_open(words: String) -> R<Recovery> {
    let r = recovery::from_words(&words)?;
    Ok(Recovery {
        id: r.id,
        keys: serde_json::to_string(&r.keys).expect("serializes"),
    })
}

#[uniffi::export]
pub fn sync_wrap_key(recipient_public: String, key: String, context: String) -> R<String> {
    Ok(sync::wrap_key(&recipient_public, &key32(&key)?, &context)?)
}

#[uniffi::export]
pub fn sync_unwrap_key(keys: String, wrapped: String, context: String) -> R<String> {
    let k: sync::DeviceKeys = serde_json::from_str(&keys).map_err(|_| VaultError::Damaged)?;
    Ok(B64.encode(sync::unwrap_key(&k, &wrapped, &context)?.as_ref()))
}

#[uniffi::export]
pub fn sync_verification_code(public: String, pairing_id: String) -> R<String> {
    Ok(sync::verification_code(&public, &pairing_id)?)
}

#[uniffi::export]
pub fn sync_seal(key: String, sync_id: String, epoch: u32, plain: String) -> R<Vec<u8>> {
    Ok(sync::seal_blob(
        &key32(&key)?,
        &sync_id,
        epoch,
        plain.as_bytes(),
    )?)
}

#[uniffi::export]
pub fn sync_open(key: String, sync_id: String, epoch: u32, blob: Vec<u8>) -> R<String> {
    let p = sync::open_blob(&key32(&key)?, &sync_id, epoch, &blob)?;
    String::from_utf8(p.to_vec()).map_err(|_| VaultError::Damaged)
}

// ---------- backups ----------

#[uniffi::export]
pub fn backup_create(payload: String, password: Option<String>, now: u64) -> R<Vec<u8>> {
    let pw = password.map(Secret::from);
    Ok(backup::create(&payload, pw.as_ref(), now)?)
}

#[uniffi::export]
pub fn backup_inspect(file: Vec<u8>) -> R<String> {
    Ok(serde_json::to_string(&backup::inspect(&file)?).expect("serializes"))
}

#[uniffi::export]
pub fn backup_open(file: Vec<u8>, password: Option<String>) -> R<String> {
    let pw = password.map(Secret::from);
    Ok(backup::open(&file, pw.as_ref())?.to_string())
}

// ---------- the library on this device ----------

/// Where this device's own library runs: an address on 127.0.0.1 and its
/// admin token. The app then uses it exactly like a FluidMusic server.
#[derive(uniffi::Record)]
pub struct LocalLibrary {
    pub url: String,
    pub token: String,
}

static LOCAL: std::sync::OnceLock<Result<fluidmusic_server::embedded::Embedded, String>> =
    std::sync::OnceLock::new();

/// Starts this device's own library (once per app run) with its data in
/// `data_dir`. A new library starts with `first_folder`, for example the
/// device's Music folder. No server is needed: a remote one is only for sync.
#[uniffi::export]
pub fn start_local_library(data_dir: String, first_folder: Option<String>) -> R<LocalLibrary> {
    let r = LOCAL
        .get_or_init(|| {
            fluidmusic_server::embedded::start(
                data_dir.into(),
                first_folder.map(Into::into),
                "This device",
            )
        })
        .clone();
    r.map(|e| LocalLibrary {
        url: e.url,
        token: e.token,
    })
    .map_err(|detail| VaultError::Other { detail })
}

// ---------- linking to a server ----------

/// The device's security chip, which the app reaches through the system
/// (Android Keystore, Secure Enclave and Keychain). See `gateway::Chip`.
#[uniffi::export(with_foreign)]
pub trait SecurityChip: Send + Sync {
    /// Makes a P-256 signing key that never leaves the chip; returns its
    /// public point (X9.63), or nothing if there's no chip.
    fn make(&self, name: String) -> Option<Vec<u8>>;
    /// ECDSA with SHA-256, as DER.
    fn sign(&self, name: String, msg: Vec<u8>) -> Option<Vec<u8>>;
    fn forget(&self, name: String);
    fn seal(&self, plain: Vec<u8>) -> Option<Vec<u8>>;
    // Not "open": that's a word of the Swift language.
    fn unseal(&self, sealed: Vec<u8>) -> Option<Vec<u8>>;
}

struct FromApp(std::sync::Arc<dyn SecurityChip>);

impl gateway::Chip for FromApp {
    fn make(&self, name: &str) -> Option<Vec<u8>> {
        self.0.make(name.into())
    }
    fn sign(&self, name: &str, msg: &[u8]) -> Option<Vec<u8>> {
        self.0.sign(name.into(), msg.into())
    }
    fn forget(&self, name: &str) {
        self.0.forget(name.into());
    }
    fn seal(&self, plain: &[u8]) -> Option<Vec<u8>> {
        self.0.seal(plain.into())
    }
    fn open(&self, sealed: &[u8]) -> Option<Vec<u8>> {
        self.0.unseal(sealed.into())
    }
}

/// Keeps this device's keys in its security chip from now on. Call it once,
/// at the start.
#[uniffi::export]
pub fn use_security_chip(chip: std::sync::Arc<dyn SecurityChip>) {
    gateway::use_chip(std::sync::Arc::new(FromApp(chip)));
}

/// A link that was asked for: `digits` must be the same on the other screen.
#[derive(uniffi::Record)]
pub struct LinkAsked {
    pub digits: String,
    pub id: String,
}

static LINK_PENDING: Mutex<Option<gateway::Pending>> = Mutex::new(None);
static LINK_OPEN: Mutex<Option<Embedded>> = Mutex::new(None);

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn other(detail: impl ToString) -> VaultError {
    VaultError::Other {
        detail: detail.to_string(),
    }
}

/// Runs the linking calls. It stays, because the asked-for link keeps its
/// connection open between `link_begin` and `link_finish`.
fn link_runtime() -> R<&'static tokio::runtime::Runtime> {
    static RT: OnceLock<std::io::Result<tokio::runtime::Runtime>> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
    })
    .as_ref()
    .map_err(other)
}

/// Asks the server at `address` to link this device, with a code from it.
/// `kind` is "phone", "tablet" or "tv". Blocks for the network.
#[uniffi::export]
pub fn link_begin(address: String, code: String, name: String, kind: String) -> R<LinkAsked> {
    let p = link_runtime()?
        .block_on(gateway::begin(
            &address,
            &code,
            &name,
            &kind,
            Permission::Full,
        ))
        .map_err(other)?;
    let asked = LinkAsked {
        digits: p.digits().to_owned(),
        id: p.id().to_owned(),
    };
    *held(&LINK_PENDING) = Some(p);
    Ok(asked)
}

/// FluidMusic servers and apps on this network, as JSON. `hints` are the ones
/// the system's own search (NsdManager, Bonjour) heard, as JSON; `own_id` is
/// this device's own library. Asks the network, so it takes a few seconds.
#[uniffi::export]
pub fn find_nearby(hints: String, own_id: String) -> R<String> {
    let hints = serde_json::from_str(&hints).map_err(other)?;
    let found = link_runtime()?.block_on(fluidmusic_server::nearby::find(hints, &own_id));
    serde_json::to_string(&found).map_err(other)
}

/// Blocks until the link is approved on the other screen, keeps it in
/// `data_dir`, and returns the server's name.
#[uniffi::export]
pub fn link_finish(data_dir: String) -> R<String> {
    let p = held(&LINK_PENDING)
        .take()
        .ok_or_else(|| other("Start again with a new code."))?;
    let name = link_runtime()?
        .block_on(gateway::finish(data_dir.as_ref(), p))
        .map_err(other)?;
    *held(&LINK_OPEN) = None;
    Ok(name)
}

/// Where the app reaches its linked server: an address on this device that
/// leads there through the encrypted channel. Starts it on first use, or
/// `again` (iOS can close it while the app sleeps).
#[uniffi::export]
pub fn link_open(data_dir: String, again: bool) -> R<LocalLibrary> {
    let mut open = held(&LINK_OPEN);
    if again {
        *open = None;
    }
    let e = match &*open {
        Some(e) => e.clone(),
        None => {
            let e = gateway::start(data_dir.into()).map_err(other)?;
            open.insert(e).clone()
        }
    };
    Ok(LocalLibrary {
        url: e.url,
        token: e.token,
    })
}

/// Forgets the link on this device.
#[uniffi::export]
pub fn link_forget(data_dir: String) {
    gateway::forget(data_dir.as_ref());
    *held(&LINK_OPEN) = None;
}

// ---------- updates ----------

/// Whether this build has the official updater key (otherwise updates can't
/// be verified and must not be installed).
#[uniffi::export]
pub fn release_has_key() -> bool {
    release::has_official_key()
}

/// Checks a downloaded update before installing it: `SHA256SUMS` must carry
/// the official signature (`SHA256SUMS.sig`), and `sha256_hex` (the file's
/// SHA-256) must match its line for `name`. Returns `None` when it's good, or
/// what's wrong.
#[uniffi::export]
pub fn release_check_file(
    sums: String,
    sig: String,
    name: String,
    sha256_hex: String,
) -> Option<String> {
    release::check_file(&sums, &sig, &name, &sha256_hex)
        .err()
        .map(|e| e.to_string())
}

/// Whether `candidate` is newer than `current` (semver; betas sort before
/// their release).
#[uniffi::export]
pub fn release_is_newer(current: String, candidate: String) -> bool {
    release::is_newer(&current, &candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn profile_through_the_ffi_surface() {
        let c = create_profile(
            "Sam".into(),
            "#5E5CE6".into(),
            None,
            Some("pin".into()),
            Some("2468".into()),
            "{}".into(),
            1,
            Some(vec![9; 32]),
        )
        .unwrap();
        assert_eq!(c.session.mode().unwrap(), "normal");
        let p = write_data(c.profile, c.session.clone(), r#"{"a":1}"#.into()).unwrap();
        let bad = unlock_profile(p.clone(), "1111".into(), 1, Some(vec![9; 32])).unwrap();
        assert_eq!(bad.error, Some(VaultError::Wrong { wait_secs: 0 }));
        let ok = unlock_profile(bad.profile, "2468".into(), 1, Some(vec![9; 32])).unwrap();
        let s = ok.session.unwrap();
        assert_eq!(
            read_data(ok.profile.clone(), s.clone()).unwrap(),
            r#"{"a":1}"#
        );
        s.forget();
        assert!(read_data(ok.profile, s).is_err());
        assert_eq!(
            validate_secret("pin".into(), "12a".into()).unwrap(),
            "pin_digits"
        );
    }

    #[test]
    fn sync_and_backup_through_the_ffi_surface() {
        let keys = sync_device_keys().unwrap();
        let public = sync_device_public(keys.clone()).unwrap();
        let key = sync_new_key().unwrap();
        let w = sync_wrap_key(public, key.clone(), "s".into()).unwrap();
        assert_eq!(sync_unwrap_key(keys, w, "s".into()).unwrap(), key);
        let blob = sync_seal(key.clone(), "s".into(), 1, "hi".into()).unwrap();
        assert_eq!(sync_open(key, "s".into(), 1, blob).unwrap(), "hi");
        let f = backup_create("{}".into(), Some("backup password".into()), 1).unwrap();
        assert_eq!(
            backup_open(f.clone(), None).unwrap_err(),
            VaultError::NeedsPassword
        );
        assert_eq!(
            backup_open(f, Some("backup password".into())).unwrap(),
            "{}"
        );
    }
}
