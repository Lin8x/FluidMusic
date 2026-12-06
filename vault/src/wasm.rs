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
#[wasm_bindgen]
pub fn wait_after(failures: u32) -> f64 {
    crate::profile::wait_after(failures) as f64
}
