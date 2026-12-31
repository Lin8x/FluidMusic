//! JavaScript bindings (built with `--features wasm` for
//! `wasm32-unknown-unknown`, then `wasm-bindgen --target web`).
//!
//! Profiles cross the boundary as JSON strings, which the front end stores.
//! Sessions stay inside WebAssembly memory; JavaScript only gets a number.
//! Errors are thrown as JSON strings: `{"code": "...", "wait_secs": n}`.

use std::cell::RefCell;
use std::collections::HashMap;

use base64::Engine as _;
use serde_json::json;
use wasm_bindgen::prelude::*;

use crate::lock::{self, LockKind, Secret};
use crate::profile::{Mode, Profile, ProfileError, Session};

thread_local! {
    static SESSIONS: RefCell<HashMap<u32, Session>> = RefCell::new(HashMap::new());
    static NEXT: RefCell<u32> = const { RefCell::new(1) };
}

fn err(e: ProfileError) -> JsValue {
    let (code, wait) = match &e {
        ProfileError::Wrong { wait_secs } => ("wrong", *wait_secs),
        ProfileError::Wait { wait_secs } => ("wait", *wait_secs),
        ProfileError::Lock(lock::LockError::PinLength) => ("pin_length", 0),
        ProfileError::Lock(lock::LockError::PinNotDigits) => ("pin_digits", 0),
        ProfileError::Lock(lock::LockError::PasswordLength) => ("password_length", 0),
        ProfileError::DecoySameAsNormal => ("decoy_same", 0),
        ProfileError::DecoyNeedsLock => ("decoy_needs_lock", 0),
        ProfileError::Name => ("name", 0),
        ProfileError::Color => ("color", 0),
        ProfileError::NotNormal => ("not_normal", 0),
        _ => ("other", 0),
    };
    JsValue::from_str(
        &json!({ "code": code, "wait_secs": wait, "message": e.to_string() }).to_string(),
    )
}

fn bad(msg: &str) -> JsValue {
    JsValue::from_str(&json!({ "code": "other", "wait_secs": 0, "message": msg }).to_string())
}

fn parse(profile: &str) -> Result<Profile, JsValue> {
    serde_json::from_str(profile).map_err(|_| bad("profile record is damaged"))
}

fn dump(p: &Profile) -> String {
    serde_json::to_string(p).expect("profile serializes")
}

fn kind(k: &str) -> Result<LockKind, JsValue> {
    match k {
        "pin" => Ok(LockKind::Pin),
        "password" => Ok(LockKind::Password),
        _ => Err(bad("lock kind must be pin or password")),
    }
}

fn device(ds: Option<String>) -> Result<Option<Vec<u8>>, JsValue> {
    ds.map(|s| {
        base64::engine::general_purpose::STANDARD
            .decode(s)
            .map_err(|_| bad("device secret must be base64"))
    })
    .transpose()
}

fn store(s: Session) -> u32 {
    let id = NEXT.with(|n| {
        let mut n = n.borrow_mut();
        let id = *n;
        *n = n.wrapping_add(1).max(1);
        id
    });
    SESSIONS.with(|m| m.borrow_mut().insert(id, s));
    id
}

fn with_session<T>(h: u32, f: impl FnOnce(&Session) -> Result<T, JsValue>) -> Result<T, JsValue> {
    SESSIONS.with(|m| {
        let m = m.borrow();
        let s = m.get(&h).ok_or_else(|| bad("session is closed"))?;
        f(s)
    })
}

fn mode_str(m: Mode) -> &'static str {
    match m {
        Mode::Normal => "normal",
        Mode::Decoy => "decoy",
    }
}

/// Checks a PIN or password against the rules. Returns an error code or "".
#[wasm_bindgen]
pub fn validate_secret(lock_kind: &str, secret: &str) -> Result<String, JsValue> {
    Ok(
        match lock::validate(kind(lock_kind)?, &Secret::from(secret)) {
            Ok(()) => String::new(),
            Err(lock::LockError::PinLength) => "pin_length".into(),
            Err(lock::LockError::PinNotDigits) => "pin_digits".into(),
            Err(lock::LockError::PasswordLength) => "password_length".into(),
            Err(_) => "other".into(),
        },
    )
}

/// Creates a profile. Returns `{"profile": "<json>", "session": n}`.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn create_profile(
    name: &str,
    color: &str,
    photo: Option<String>,
    lock_kind: Option<String>,
    secret: Option<String>,
    app_data: &str,
    now: f64,
    device_secret: Option<String>,
) -> Result<String, JsValue> {
    let ds = device(device_secret)?;
    let sec = secret.map(Secret::from);
    let lock = match (lock_kind.as_deref(), &sec) {
        (Some(k), Some(s)) => Some((kind(k)?, s)),
        _ => None,
    };
    let (p, s) = Profile::create(
        name,
        color,
        photo,
        lock,
        app_data,
        now as u64,
        ds.as_deref(),
    )
    .map_err(err)?;
    Ok(json!({ "profile": dump(&p), "session": store(s) }).to_string())
}

/// Opens a profile without a lock. Returns a session handle.
#[wasm_bindgen]
pub fn open_profile(profile: &str, device_secret: Option<String>) -> Result<u32, JsValue> {
    let p = parse(profile)?;
    let ds = device(device_secret)?;
    Ok(store(p.open(ds.as_deref()).map_err(err)?))
}

/// Tries a PIN or password. Always returns the (possibly updated) profile,
/// which must be saved: `{"profile": "<json>", "session": n|null,
/// "mode": "normal"|"decoy"|null, "error": {...}|null}`.
#[wasm_bindgen]
pub fn unlock_profile(
    profile: &str,
    secret: &str,
    now: f64,
    device_secret: Option<String>,
) -> Result<String, JsValue> {
    let mut p = parse(profile)?;
    let ds = device(device_secret)?;
    let r = p.unlock(&Secret::from(secret), now as u64, ds.as_deref());
    Ok(match r {
        Ok(s) => {
            let mode = mode_str(s.mode);
            json!({ "profile": dump(&p), "session": store(s), "mode": mode, "error": null })
        }
        Err(e) => {
            let e: serde_json::Value =
                serde_json::from_str(&err(e).as_string().unwrap_or_default()).unwrap_or_default();
            json!({ "profile": dump(&p), "session": null, "mode": null, "error": e })
        }
    }
    .to_string())
}

#[wasm_bindgen]
pub fn session_mode(session: u32) -> Result<String, JsValue> {
    with_session(session, |s| Ok(mode_str(s.mode).to_owned()))
}

#[wasm_bindgen]
pub fn close_session(session: u32) {
    SESSIONS.with(|m| m.borrow_mut().remove(&session));
}

#[wasm_bindgen]
pub fn read_data(profile: &str, session: u32) -> Result<String, JsValue> {
    let p = parse(profile)?;
    with_session(session, |s| p.read(s).map_err(err))
}

/// Returns the updated profile JSON.
#[wasm_bindgen]
pub fn write_data(profile: &str, session: u32, app_data: &str) -> Result<String, JsValue> {
    let mut p = parse(profile)?;
    with_session(session, |s| p.write(s, app_data).map_err(err))?;
    Ok(dump(&p))
}

#[wasm_bindgen]
pub fn decoy_enabled(profile: &str, session: u32) -> Result<bool, JsValue> {
    let p = parse(profile)?;
    with_session(session, |s| p.decoy_enabled(s).map_err(err))
}

/// Decoy data from the normal mode, or undefined when decoy mode is off.
#[wasm_bindgen]
pub fn read_decoy(profile: &str, session: u32) -> Result<Option<String>, JsValue> {
    let p = parse(profile)?;
    with_session(session, |s| p.read_decoy(s).map_err(err))
}

#[wasm_bindgen]
pub fn write_decoy(profile: &str, session: u32, app_data: &str) -> Result<String, JsValue> {
    let mut p = parse(profile)?;
    with_session(session, |s| p.write_decoy(s, app_data).map_err(err))?;
    Ok(dump(&p))
}

/// Sets or removes the lock. Returns `{"profile": "<json>", "session": n}`;
/// the old session handle is closed.
#[wasm_bindgen]
pub fn set_lock(
    profile: &str,
    session: u32,
    lock_kind: Option<String>,
    secret: Option<String>,
    device_secret: Option<String>,
) -> Result<String, JsValue> {
    let mut p = parse(profile)?;
    let ds = device(device_secret)?;
    let sec = secret.map(Secret::from);
    let lock = match (lock_kind.as_deref(), &sec) {
        (Some(k), Some(s)) => Some((kind(k)?, s)),
        _ => None,
    };
    let new = with_session(session, |s| p.set_lock(s, lock, ds.as_deref()).map_err(err))?;
    close_session(session);
    Ok(json!({ "profile": dump(&p), "session": store(new) }).to_string())
}

/// Turns decoy mode on (with a secret) or off (without). Returns the profile.
#[wasm_bindgen]
pub fn set_decoy(
    profile: &str,
    session: u32,
    secret: Option<String>,
    initial_data: &str,
    device_secret: Option<String>,
) -> Result<String, JsValue> {
    let mut p = parse(profile)?;
    let ds = device(device_secret)?;
    let sec = secret.map(Secret::from);
    with_session(session, |s| {
        p.set_decoy(s, sec.as_ref(), initial_data, ds.as_deref())
            .map_err(err)
    })?;
    Ok(dump(&p))
}

#[wasm_bindgen]
pub fn set_public(
    profile: &str,
    name: &str,
    color: &str,
    photo: Option<String>,
) -> Result<String, JsValue> {
    let mut p = parse(profile)?;
    p.set_public(name, color, photo).map_err(err)?;
    Ok(dump(&p))
}

/// Seconds to wait after `failures` wrong tries.
/// Uses lighter keys (64 MiB) for new and upgraded profiles on devices with
/// little memory, such as phones in a browser. Call once at start.
#[wasm_bindgen]
pub fn set_light_keys(light: bool) {
    crate::crypto::set_strength(if light {
        crate::crypto::Strength::Light
    } else {
        crate::crypto::Strength::Standard
    });
}

#[wasm_bindgen]
pub fn wait_after(failures: u32) -> f64 {
    crate::profile::wait_after(failures) as f64
}

// ---------- sync ----------

fn b64key(s: &str) -> Result<[u8; 32], JsValue> {
    base64::engine::general_purpose::STANDARD
        .decode(s)
        .ok()
        .and_then(|v| v.try_into().ok())
        .ok_or_else(|| bad("key must be 32 bytes of base64"))
}

fn crypto_err(e: crate::crypto::CryptoError) -> JsValue {
    bad(&e.to_string())
}

/// New private device keys (JSON; keep it inside the profile vault).
#[wasm_bindgen]
pub fn sync_device_keys() -> Result<String, JsValue> {
    let k = crate::sync::DeviceKeys::generate().map_err(crypto_err)?;
    Ok(serde_json::to_string(&k).expect("serializes"))
}

#[wasm_bindgen]
pub fn sync_device_public(keys: &str) -> Result<String, JsValue> {
    let k: crate::sync::DeviceKeys =
        serde_json::from_str(keys).map_err(|_| bad("device keys are damaged"))?;
    k.public().map_err(crypto_err)
}

/// A new random sync key, base64.
#[wasm_bindgen]
pub fn sync_new_key() -> Result<String, JsValue> {
    let k = crate::sync::new_sync_key().map_err(crypto_err)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(k.as_ref()))
}

#[wasm_bindgen]
pub fn sync_new_id() -> Result<String, JsValue> {
    crate::sync::new_id().map_err(crypto_err)
}

/// 24 new recovery words.
#[wasm_bindgen]
pub fn recovery_words() -> Result<String, JsValue> {
    Ok(crate::recovery::new_words()
        .map_err(crypto_err)?
        .to_string())
}

/// `{ id, keys }` for recovery words: their id in the sync space, and keys as
/// from `sync_device_keys`.
#[wasm_bindgen]
pub fn recovery_open(words: &str) -> Result<String, JsValue> {
    let r = crate::recovery::from_words(words).map_err(crypto_err)?;
    let keys = serde_json::to_string(&r.keys).expect("serializes");
    Ok(serde_json::json!({ "id": r.id, "keys": keys }).to_string())
}

#[wasm_bindgen]
pub fn sync_wrap_key(recipient_public: &str, key: &str, context: &str) -> Result<String, JsValue> {
    crate::sync::wrap_key(recipient_public, &b64key(key)?, context).map_err(crypto_err)
}

#[wasm_bindgen]
pub fn sync_unwrap_key(keys: &str, wrapped: &str, context: &str) -> Result<String, JsValue> {
    let k: crate::sync::DeviceKeys =
        serde_json::from_str(keys).map_err(|_| bad("device keys are damaged"))?;
    let key = crate::sync::unwrap_key(&k, wrapped, context).map_err(crypto_err)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(key.as_ref()))
}

#[wasm_bindgen]
pub fn sync_verification_code(public: &str, pairing_id: &str) -> Result<String, JsValue> {
    crate::sync::verification_code(public, pairing_id).map_err(crypto_err)
}

#[wasm_bindgen]
pub fn sync_seal(key: &str, sync_id: &str, epoch: u32, plain: &str) -> Result<Vec<u8>, JsValue> {
    crate::sync::seal_blob(&b64key(key)?, sync_id, epoch, plain.as_bytes()).map_err(crypto_err)
}

#[wasm_bindgen]
pub fn sync_open(key: &str, sync_id: &str, epoch: u32, blob: &[u8]) -> Result<String, JsValue> {
    let p = crate::sync::open_blob(&b64key(key)?, sync_id, epoch, blob).map_err(crypto_err)?;
    String::from_utf8(p.to_vec()).map_err(|_| bad("sync data is damaged"))
}

// ---------- backups ----------

fn backup_err(e: crate::backup::BackupError) -> JsValue {
    use crate::backup::BackupError as E;
    let code = match e {
        E::NotABackup => "not_a_backup",
        E::NewerFormat(_) => "newer_format",
        E::Damaged => "damaged",
        E::WrongPassword => "wrong_password",
        E::NeedsPassword => "needs_password",
        E::Password(_) => "password_length",
        E::Crypto(_) => "other",
    };
    JsValue::from_str(
        &json!({ "code": code, "wait_secs": 0, "message": e.to_string() }).to_string(),
    )
}

#[wasm_bindgen]
pub fn backup_create(
    payload: &str,
    password: Option<String>,
    now: f64,
) -> Result<Vec<u8>, JsValue> {
    let pw = password.map(Secret::from);
    crate::backup::create(payload, pw.as_ref(), now as u64).map_err(backup_err)
}

/// The header as JSON (no password needed). Also checks the file is complete.
#[wasm_bindgen]
pub fn backup_inspect(file: &[u8]) -> Result<String, JsValue> {
    let h = crate::backup::inspect(file).map_err(backup_err)?;
    Ok(serde_json::to_string(&h).expect("serializes"))
}

#[wasm_bindgen]
pub fn backup_open(file: &[u8], password: Option<String>) -> Result<String, JsValue> {
    let pw = password.map(Secret::from);
    crate::backup::open(file, pw.as_ref())
        .map(|s| s.to_string())
        .map_err(backup_err)
}

/// Whether `candidate` is newer than `current` (semver; betas sort before
/// their release).
#[wasm_bindgen]
pub fn release_is_newer(current: &str, candidate: &str) -> bool {
    crate::release::is_newer(current, candidate)
}
