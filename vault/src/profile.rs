//! Profiles on a device, each with its own lock, encrypted data and decoy mode.
//!
//! A [`Profile`] is a plain record the app stores wherever it keeps data
//! (a file, IndexedDB...). Its name, colour and photo are public so the
//! "Who's listening?" picker can show them. Everything else the app saves for
//! the profile (settings, likes, playlists, history) goes through
//! [`Profile::write`] and is encrypted.
//!
//! Every profile has two slots:
//!
//! - **normal**: opened by the PIN or password;
//! - **decoy**: opened by a second PIN or password and showing only what the
//!   owner chose. When decoy mode is off, the decoy slot holds random bytes
//!   of the same shape, so the stored record never reveals whether decoy mode
//!   is on, and unlocking takes the same time either way.
//!
//! The normal slot also keeps the decoy key, so the owner can preview and
//! edit decoy mode without knowing (or typing) the decoy secret.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD_NO_PAD as B64;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::crypto::{self, CryptoError, KEY_LEN, KdfParams, Key, SALT_LEN};
use crate::lock::{self, LockError, LockKind, Secret};

/// Wrong attempts allowed before waiting kicks in.
pub const FREE_ATTEMPTS: u32 = 5;
/// The first wait, doubling with each further wrong attempt.
pub const FIRST_WAIT_SECS: u64 = 30;
/// The longest wait.
pub const MAX_WAIT_SECS: u64 = 60 * 60;

/// How long to wait after `failures` wrong attempts.
pub fn wait_after(failures: u32) -> u64 {
    if failures < FREE_ATTEMPTS {
        return 0;
    }
    let doublings = (failures - FREE_ATTEMPTS).min(20);
    FIRST_WAIT_SECS
        .saturating_mul(1u64 << doublings)
        .min(MAX_WAIT_SECS)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Normal,
    Decoy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StoredKind {
    Pin,
    Password,
}

impl From<LockKind> for StoredKind {
    fn from(k: LockKind) -> Self {
        match k {
            LockKind::Pin => StoredKind::Pin,
            LockKind::Password => StoredKind::Password,
        }
    }
}

impl From<&StoredKind> for LockKind {
    fn from(k: &StoredKind) -> Self {
        match k {
            StoredKind::Pin => LockKind::Pin,
            StoredKind::Password => LockKind::Password,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Slot {
    /// Base64 salt for Argon2id.
    salt: String,
    /// Base64 verifier tag.
    verifier: String,
    /// Base64 sealed data.
    data: String,
}

/// A profile record. Serialize it as JSON to store it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    /// `#rrggbb`
    pub color: String,
    /// A small image (for example a data URL), or `None` for the initial.
    pub photo: Option<String>,
    pub created_at: u64,
    /// `None` when the profile has no lock.
    pub lock: Option<StoredKind>,
    /// Wrong attempts since the last successful unlock.
    pub failures: u32,
    /// Unix seconds until which unlocking is refused.
    pub locked_until: u64,
    slots: [Slot; 2],
    /// Base64 random key; only for profiles without a lock.
    open_key: Option<String>,
    /// Argon2id parameters for both slots (always the same for both, so they
    /// say nothing about decoy mode). Missing in profiles made before they
    /// were stored: [`KdfParams::LEGACY`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kdf: Option<KdfParams>,
}

/// An unlocked profile. Holds the data key in memory (zeroed on drop).
pub struct Session {
    pub profile_id: String,
    pub mode: Mode,
    key: Key,
}

impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Session")
            .field("profile_id", &self.profile_id)
            .field("mode", &self.mode)
            .field("key", &"[redacted]")
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ProfileError {
    #[error(transparent)]
    Lock(#[from] LockError),
    #[error(transparent)]
    Crypto(#[from] CryptoError),
    #[error("wrong PIN or password")]
    Wrong {
        /// Seconds to wait before the next try (0 if none).
        wait_secs: u64,
    },
    #[error("too many tries; wait {wait_secs} seconds")]
    Wait { wait_secs: u64 },
    #[error("this profile has no lock")]
    NoLock,
    #[error("this profile has a lock; unlock it")]
    HasLock,
    #[error("only the normal mode can do this")]
    NotNormal,
    #[error("the session is for another profile")]
    OtherProfile,
    #[error("decoy mode needs a lock")]
    DecoyNeedsLock,
    #[error("the decoy PIN or password must differ from the normal one")]
    DecoySameAsNormal,
    #[error("name must be 1 to 40 characters")]
    Name,
    #[error("colour must be #rrggbb")]
    Color,
    #[error("profile data is damaged")]
    Damaged,
}

pub type Result<T> = std::result::Result<T, ProfileError>;

/// What the normal slot stores: the app's data plus the decoy key.
#[derive(Serialize, Deserialize)]
struct NormalEnvelope {
    app: String,
    /// Base64 decoy data key, when decoy mode is on.
    decoy_key: Option<String>,
}

fn b64(bytes: &[u8]) -> String {
    B64.encode(bytes)
}

fn unb64(s: &str) -> Result<Vec<u8>> {
    B64.decode(s).map_err(|_| ProfileError::Damaged)
}

fn unb64_arr<const N: usize>(s: &str) -> Result<[u8; N]> {
    unb64(s)?.try_into().map_err(|_| ProfileError::Damaged)
}

fn aad(id: &str, mode: Mode) -> Vec<u8> {
    format!("fluidmusic profile v1|{id}|{mode:?}").into_bytes()
}

/// A decoy slot that matches nothing and decrypts to nothing, shaped like a
/// real one.
fn dummy_slot(len_hint: usize) -> Result<Slot> {
    let salt: [u8; SALT_LEN] = crypto::random_array()?;
    let verifier: [u8; 32] = crypto::random_array()?;
    let mut data = vec![0u8; len_hint.max(1 + 24 + 16)];
    crypto::random(&mut data)?;
    data[0] = 1;
    Ok(Slot {
        salt: b64(&salt),
        verifier: b64(&verifier),
        data: b64(&data),
    })
}

fn validate_name(name: &str) -> Result<String> {
    let n = name.trim();
    if n.is_empty() || n.chars().count() > 40 {
        return Err(ProfileError::Name);
    }
    Ok(n.to_owned())
}

fn validate_color(c: &str) -> Result<()> {
    let ok = c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit());
    if ok { Ok(()) } else { Err(ProfileError::Color) }
}

/// A new random profile id (32 hex characters).
fn new_id() -> Result<String> {
    let b: [u8; 16] = crypto::random_array()?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

impl Profile {
    /// Creates a profile. With `lock`, the profile is protected by that PIN or
    /// password; without, its data is sealed with a random key (plus the
    /// device secret, if any). Returns the profile and an open session.
    pub fn create(
        name: &str,
        color: &str,
        photo: Option<String>,
        lock: Option<(LockKind, &Secret)>,
        app_data: &str,
        now: u64,
        device_secret: Option<&[u8]>,
    ) -> Result<(Profile, Session)> {
        let name = validate_name(name)?;
        validate_color(color)?;
        let id = new_id()?;
        let mut p = Profile {
            id: id.clone(),
            name,
            color: color.to_owned(),
            photo,
            created_at: now,
            lock: None,
            failures: 0,
            locked_until: 0,
            slots: [dummy_slot(0)?, dummy_slot(0)?],
            open_key: None,
            kdf: Some(KdfParams::preferred()),
        };
        let session = match lock {
            Some((kind, secret)) => {
                lock::validate(kind, secret)?;
                p.lock = Some(kind.into());
                let (slot, key) = Self::new_slot(secret, device_secret, p.params())?;
                p.slots[0] = slot;
                Session {
                    profile_id: id,
                    mode: Mode::Normal,
                    key,
                }
            }
            None => {
                let raw: [u8; KEY_LEN] = crypto::random_array()?;
                p.open_key = Some(b64(&raw));
                Session {
                    profile_id: id,
                    mode: Mode::Normal,
                    key: crypto::open_key(&raw, device_secret),
                }
            }
        };
        p.write_normal(&session, app_data, None)?;
        p.reshape_dummy_known(false)?;
        Ok((p, session))
    }

    /// The Argon2id parameters both slots use.
    fn params(&self) -> KdfParams {
        self.kdf.unwrap_or(KdfParams::LEGACY)
    }

    /// Whether this profile's keys are weaker than this device would make
    /// them now. They're upgraded on the next unlock while decoy mode is off.
    pub fn kdf_outdated(&self) -> bool {
        self.lock.is_some() && self.params() != KdfParams::preferred()
    }

    fn new_slot(
        secret: &Secret,
        device_secret: Option<&[u8]>,
        kdf: KdfParams,
    ) -> Result<(Slot, Key)> {
        let salt: [u8; SALT_LEN] = crypto::random_array()?;
        let d = crypto::derive(secret.expose().as_bytes(), &salt, device_secret, kdf)?;
        Ok((
            Slot {
                salt: b64(&salt),
                verifier: b64(&d.verifier),
                data: String::new(),
            },
            d.key,
        ))
    }

    pub fn has_lock(&self) -> bool {
        self.lock.is_some()
    }

    /// Opens a profile that has no lock.
    pub fn open(&self, device_secret: Option<&[u8]>) -> Result<Session> {
        if self.lock.is_some() {
            return Err(ProfileError::HasLock);
        }
        let raw: [u8; KEY_LEN] = unb64_arr(self.open_key.as_deref().ok_or(ProfileError::Damaged)?)?;
        Ok(Session {
            profile_id: self.id.clone(),
            mode: Mode::Normal,
            key: crypto::open_key(&raw, device_secret),
        })
    }

    /// Seconds until another try is allowed at `now`.
    pub fn wait_secs(&self, now: u64) -> u64 {
        self.locked_until.saturating_sub(now)
    }

    /// Tries `secret` against both slots. On success returns a session for the
    /// slot it opened (normal or decoy) and clears the failure count. On a
    /// wrong secret, records the failure (save the profile afterwards!).
    pub fn unlock(
        &mut self,
        secret: &Secret,
        now: u64,
        device_secret: Option<&[u8]>,
    ) -> Result<Session> {
        if self.lock.is_none() {
            return Err(ProfileError::NoLock);
        }
        let wait = self.wait_secs(now);
        if wait > 0 {
            return Err(ProfileError::Wait { wait_secs: wait });
        }
        // Always derive for both slots so timing doesn't reveal decoy mode.
        let kdf = self.params();
        let mut opened = None;
        for (i, slot) in self.slots.iter().enumerate() {
            let salt: [u8; SALT_LEN] = unb64_arr(&slot.salt)?;
            let d = crypto::derive(secret.expose().as_bytes(), &salt, device_secret, kdf)?;
            let stored = unb64(&slot.verifier)?;
            if crypto::ct_eq(&d.verifier, &stored) && opened.is_none() {
                opened = Some((i, d.key));
            }
        }
        match opened {
            Some((i, key)) => {
                self.failures = 0;
                self.locked_until = 0;
                let session = Session {
                    profile_id: self.id.clone(),
                    mode: if i == 0 { Mode::Normal } else { Mode::Decoy },
                    key,
                };
                if i == 0 && self.kdf_outdated() {
                    return self.upgrade_kdf(session, secret, device_secret);
                }
                Ok(session)
            }
            None => {
                self.failures = self.failures.saturating_add(1);
                let wait = wait_after(self.failures);
                self.locked_until = now.saturating_add(wait);
                Err(ProfileError::Wrong { wait_secs: wait })
            }
        }
    }

    /// Re-derives the normal slot with this device's preferred parameters.
    /// Only while decoy mode is off: the decoy secret isn't known here, and
    /// both slots must always use the same parameters.
    fn upgrade_kdf(
        &mut self,
        normal: Session,
        secret: &Secret,
        device_secret: Option<&[u8]>,
    ) -> Result<Session> {
        let env = self.read_envelope(&normal)?;
        if env.decoy_key.is_some() {
            return Ok(normal);
        }
        let kdf = KdfParams::preferred();
        let (slot, key) = Self::new_slot(secret, device_secret, kdf)?;
        self.slots[0] = slot;
        self.kdf = Some(kdf);
        let session = Session {
            profile_id: self.id.clone(),
            mode: Mode::Normal,
            key,
        };
        self.write_normal(&session, &env.app, None)?;
        self.reshape_dummy_known(false)?;
        Ok(session)
    }

    fn check(&self, s: &Session) -> Result<()> {
        if s.profile_id != self.id {
            return Err(ProfileError::OtherProfile);
        }
        Ok(())
    }

    fn read_envelope(&self, s: &Session) -> Result<NormalEnvelope> {
        let blob = unb64(&self.slots[0].data)?;
        let plain = crypto::open(&s.key, &aad(&self.id, Mode::Normal), &blob)?;
        serde_json::from_slice(&plain).map_err(|_| ProfileError::Damaged)
    }

    fn write_normal(&mut self, s: &Session, app: &str, decoy_key: Option<String>) -> Result<()> {
        let env = NormalEnvelope {
            app: app.to_owned(),
            decoy_key,
        };
        let plain = Zeroizing::new(serde_json::to_vec(&env).map_err(|_| ProfileError::Damaged)?);
        self.slots[0].data = b64(&crypto::seal(&s.key, &aad(&self.id, Mode::Normal), &plain)?);
        Ok(())
    }

    fn decoy_key(&self, normal: &Session) -> Result<Option<Key>> {
        match self.read_envelope(normal)?.decoy_key {
            None => Ok(None),
            Some(k) => Ok(Some(Zeroizing::new(unb64_arr(&k)?))),
        }
    }

    /// Reads the app data for the session's mode.
    pub fn read(&self, s: &Session) -> Result<String> {
        self.check(s)?;
        match s.mode {
            Mode::Normal => Ok(self.read_envelope(s)?.app),
            Mode::Decoy => {
                let blob = unb64(&self.slots[1].data)?;
                let plain = crypto::open(&s.key, &aad(&self.id, Mode::Decoy), &blob)?;
                String::from_utf8(plain.to_vec()).map_err(|_| ProfileError::Damaged)
            }
        }
    }

    /// Replaces the app data for the session's mode.
    pub fn write(&mut self, s: &Session, app_data: &str) -> Result<()> {
        self.check(s)?;
        match s.mode {
            Mode::Normal => {
                let decoy = self.read_envelope(s)?.decoy_key;
                let on = decoy.is_some();
                self.write_normal(s, app_data, decoy)?;
                if !on {
                    self.reshape_dummy_known(false)?;
                }
                Ok(())
            }
            Mode::Decoy => self.seal_decoy(&s.key, app_data),
        }
    }

    fn seal_decoy(&mut self, key: &[u8; KEY_LEN], app_data: &str) -> Result<()> {
        self.slots[1].data = b64(&crypto::seal(
            key,
            &aad(&self.id, Mode::Decoy),
            app_data.as_bytes(),
        )?);
        Ok(())
    }

    /// While decoy mode is off, keep the dummy decoy slot the same size as the
    /// normal slot, so its size gives nothing away.
    fn reshape_dummy_known(&mut self, decoy_on: bool) -> Result<()> {
        if self.lock.is_some() && !decoy_on {
            let len = unb64(&self.slots[0].data)?.len();
            self.slots[1] = dummy_slot(len)?;
        }
        Ok(())
    }

    /// Whether decoy mode is on. Needs the normal session: the stored record
    /// alone doesn't tell.
    pub fn decoy_enabled(&self, normal: &Session) -> Result<bool> {
        self.check(normal)?;
        if normal.mode != Mode::Normal {
            return Err(ProfileError::NotNormal);
        }
        Ok(self.read_envelope(normal)?.decoy_key.is_some())
    }

    /// Reads decoy mode's data from the normal mode (for "Preview decoy mode"
    /// and for choosing what it shows). `None` when decoy mode is off.
    pub fn read_decoy(&self, normal: &Session) -> Result<Option<String>> {
        if !self.decoy_enabled(normal)? {
            return Ok(None);
        }
        let key = self.decoy_key(normal)?.ok_or(ProfileError::Damaged)?;
        let s = Session {
            profile_id: self.id.clone(),
            mode: Mode::Decoy,
            key,
        };
        self.read(&s).map(Some)
    }

    /// Writes decoy mode's data from the normal mode.
    pub fn write_decoy(&mut self, normal: &Session, app_data: &str) -> Result<()> {
        if !self.decoy_enabled(normal)? {
            return Err(ProfileError::DecoyNeedsLock);
        }
        let key = self.decoy_key(normal)?.ok_or(ProfileError::Damaged)?;
        self.seal_decoy(&key, app_data)
    }

    /// Sets, changes or removes the lock. Changing the kind or removing the
    /// lock also turns decoy mode off (as in the approved design: "Switching
    /// clears your old one and your decoy one"). Returns a new normal session.
    pub fn set_lock(
        &mut self,
        normal: &Session,
        lock: Option<(LockKind, &Secret)>,
        device_secret: Option<&[u8]>,
    ) -> Result<Session> {
        self.check(normal)?;
        if normal.mode != Mode::Normal {
            return Err(ProfileError::NotNormal);
        }
        let env = self.read_envelope(normal)?;
        let same_kind =
            matches!((&self.lock, &lock), (Some(a), Some((b, _))) if LockKind::from(a) == *b);
        let keep_decoy = if same_kind {
            env.decoy_key.clone()
        } else {
            None
        };
        let new_session = match lock {
            Some((kind, secret)) => {
                lock::validate(kind, secret)?;
                // The new secret must not open the decoy slot.
                if keep_decoy.is_some() {
                    let salt: [u8; SALT_LEN] = unb64_arr(&self.slots[1].salt)?;
                    let d = crypto::derive(
                        secret.expose().as_bytes(),
                        &salt,
                        device_secret,
                        self.params(),
                    )?;
                    if crypto::ct_eq(&d.verifier, &unb64(&self.slots[1].verifier)?) {
                        return Err(ProfileError::DecoySameAsNormal);
                    }
                }
                // With decoy mode kept, both slots must stay on the same
                // parameters; otherwise this is a chance to upgrade them.
                if keep_decoy.is_none() {
                    self.kdf = Some(KdfParams::preferred());
                }
                let (mut slot, key) = Self::new_slot(secret, device_secret, self.params())?;
                slot.data = String::new();
                self.slots[0] = slot;
                self.lock = Some(kind.into());
                self.open_key = None;
                Session {
                    profile_id: self.id.clone(),
                    mode: Mode::Normal,
                    key,
                }
            }
            None => {
                let raw: [u8; KEY_LEN] = crypto::random_array()?;
                self.open_key = Some(b64(&raw));
                self.lock = None;
                self.slots[0] = dummy_slot(0)?;
                Session {
                    profile_id: self.id.clone(),
                    mode: Mode::Normal,
                    key: crypto::open_key(&raw, device_secret),
                }
            }
        };
        let decoy_on = keep_decoy.is_some();
        self.write_normal(&new_session, &env.app, keep_decoy)?;
        if !decoy_on {
            self.reshape_dummy_known(false)?;
            if self.lock.is_none() {
                self.slots[1] = dummy_slot(0)?;
            }
        }
        self.failures = 0;
        self.locked_until = 0;
        Ok(new_session)
    }

    /// Turns decoy mode on (or changes its secret) with `secret`, or off with
    /// `None`. The decoy secret must be the same kind as the lock and differ
    /// from the normal one. Turning it on keeps existing decoy data, or starts
    /// with `initial_data`.
    pub fn set_decoy(
        &mut self,
        normal: &Session,
        secret: Option<&Secret>,
        initial_data: &str,
        device_secret: Option<&[u8]>,
    ) -> Result<()> {
        self.check(normal)?;
        if normal.mode != Mode::Normal {
            return Err(ProfileError::NotNormal);
        }
        let kind: LockKind = self
            .lock
            .as_ref()
            .ok_or(ProfileError::DecoyNeedsLock)?
            .into();
        let env = self.read_envelope(normal)?;
        let Some(secret) = secret else {
            self.write_normal(normal, &env.app, None)?;
            return self.reshape_dummy_known(false);
        };
        lock::validate(kind, secret)?;
        // Must differ from the normal secret.
        let salt0: [u8; SALT_LEN] = unb64_arr(&self.slots[0].salt)?;
        let d0 = crypto::derive(
            secret.expose().as_bytes(),
            &salt0,
            device_secret,
            self.params(),
        )?;
        if crypto::ct_eq(&d0.verifier, &unb64(&self.slots[0].verifier)?) {
            return Err(ProfileError::DecoySameAsNormal);
        }
        // Keep the decoy's data if decoy mode was already on.
        let existing = match &env.decoy_key {
            Some(_) => self.read_decoy(normal)?,
            None => None,
        };
        let (slot, key) = Self::new_slot(secret, device_secret, self.params())?;
        self.slots[1] = slot;
        self.seal_decoy(&key, existing.as_deref().unwrap_or(initial_data))?;
        self.write_normal(normal, &env.app, Some(b64(key.as_ref())))?;
        Ok(())
    }

    /// Updates the public parts: name, colour and photo.
    pub fn set_public(&mut self, name: &str, color: &str, photo: Option<String>) -> Result<()> {
        let n = validate_name(name)?;
        validate_color(color)?;
        self.name = n;
        self.color = color.to_owned();
        self.photo = photo;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;

    fn pin(s: &str) -> Secret {
        Secret::from(s)
    }

    fn locked(device: Option<&[u8]>) -> (Profile, Session) {
        Profile::create(
            "Sam",
            "#5E5CE6",
            None,
            Some((LockKind::Pin, &pin("2468"))),
            r#"{"likes":[1]}"#,
            NOW,
            device,
        )
        .unwrap()
    }

    #[test]
    fn open_profile_round_trip() {
        let (p, s) = Profile::create("Guest", "#3A3A44", None, None, "{}", NOW, None).unwrap();
        assert!(!p.has_lock());
        assert_eq!(p.read(&s).unwrap(), "{}");
        let json = serde_json::to_string(&p).unwrap();
        let mut back: Profile = serde_json::from_str(&json).unwrap();
        let s2 = back.open(None).unwrap();
        back.write(&s2, r#"{"theme":"rose"}"#).unwrap();
        assert_eq!(
            back.read(&back.open(None).unwrap()).unwrap(),
            r#"{"theme":"rose"}"#
        );
        assert_eq!(
            back.unlock(&pin("1"), NOW, None).unwrap_err(),
            ProfileError::NoLock
        );
    }

    #[test]
    fn locked_profile_unlocks_only_with_its_pin() {
        let (mut p, _) = locked(None);
        assert_eq!(p.open(None).unwrap_err(), ProfileError::HasLock);
        let s = p.unlock(&pin("2468"), NOW, None).unwrap();
        assert_eq!(s.mode, Mode::Normal);
        assert_eq!(p.read(&s).unwrap(), r#"{"likes":[1]}"#);
        assert!(matches!(
            p.unlock(&pin("1357"), NOW, None),
            Err(ProfileError::Wrong { wait_secs: 0 })
        ));
        assert_eq!(p.failures, 1);
        p.unlock(&pin("2468"), NOW, None).unwrap();
        assert_eq!(p.failures, 0);
        // Nothing readable leaks into the stored record.
        let json = serde_json::to_string(&p).unwrap();
        assert!(!json.contains("2468") && !json.contains("likes"));
    }

    #[test]
    fn device_secret_is_required_when_used() {
        let (mut p, _) = locked(Some(b"device-secret-from-keystore"));
        assert!(matches!(
            p.unlock(&pin("2468"), NOW, None),
            Err(ProfileError::Wrong { .. })
        ));
        p.failures = 0;
        assert!(
            p.unlock(&pin("2468"), NOW, Some(b"device-secret-from-keystore"))
                .is_ok()
        );
    }

    #[test]
    fn waits_grow_after_five_wrong_tries() {
        assert_eq!((0..5).map(wait_after).collect::<Vec<_>>(), [0, 0, 0, 0, 0]);
        assert_eq!(wait_after(5), 30);
        assert_eq!(wait_after(6), 60);
        assert_eq!(wait_after(7), 120);
        assert_eq!(wait_after(40), MAX_WAIT_SECS);
        let (mut p, _) = locked(None);
        for _ in 0..4 {
            assert!(matches!(
                p.unlock(&pin("0000"), NOW, None),
                Err(ProfileError::Wrong { wait_secs: 0 })
            ));
        }
        assert_eq!(
            p.unlock(&pin("0000"), NOW, None).unwrap_err(),
            ProfileError::Wrong { wait_secs: 30 }
        );
        // Even the right PIN waits.
        assert_eq!(
            p.unlock(&pin("2468"), NOW + 10, None).unwrap_err(),
            ProfileError::Wait { wait_secs: 20 }
        );
        assert!(p.unlock(&pin("2468"), NOW + 30, None).is_ok());
    }

    #[test]
    fn decoy_mode() {
        let (mut p, normal) = locked(None);
        assert!(!p.decoy_enabled(&normal).unwrap());
        let before = serde_json::to_value(&p).unwrap();
        // Same PIN as normal: refused.
        assert_eq!(
            p.set_decoy(&normal, Some(&pin("2468")), "{}", None)
                .unwrap_err(),
            ProfileError::DecoySameAsNormal
        );
        // Wrong kind for the lock: refused by validation.
        assert!(
            p.set_decoy(&normal, Some(&Secret::from("a password")), "{}", None)
                .is_err()
        );
        p.set_decoy(&normal, Some(&pin("0000")), r#"{"albums":[3]}"#, None)
            .unwrap();
        assert!(p.decoy_enabled(&normal).unwrap());
        // The record keeps the same shape either way.
        let after = serde_json::to_value(&p).unwrap();
        assert_eq!(
            before.as_object().unwrap().keys().collect::<Vec<_>>(),
            after.as_object().unwrap().keys().collect::<Vec<_>>()
        );

        let d = p.unlock(&pin("0000"), NOW, None).unwrap();
        assert_eq!(d.mode, Mode::Decoy);
        assert_eq!(p.read(&d).unwrap(), r#"{"albums":[3]}"#);
        // Decoy can't see or change the normal side.
        assert_eq!(p.decoy_enabled(&d).unwrap_err(), ProfileError::NotNormal);
        assert_eq!(
            p.set_lock(&d, None, None).unwrap_err(),
            ProfileError::NotNormal
        );
        p.write(&d, r#"{"albums":[3],"likes":[9]}"#).unwrap();

        // Normal can preview and edit decoy without the decoy PIN.
        let n = p.unlock(&pin("2468"), NOW, None).unwrap();
        assert_eq!(p.read(&n).unwrap(), r#"{"likes":[1]}"#);
        assert_eq!(
            p.read_decoy(&n).unwrap().unwrap(),
            r#"{"albums":[3],"likes":[9]}"#
        );
        p.write_decoy(&n, r#"{"albums":[4]}"#).unwrap();
        let d = p.unlock(&pin("0000"), NOW, None).unwrap();
        assert_eq!(p.read(&d).unwrap(), r#"{"albums":[4]}"#);

        // Changing the decoy PIN keeps its data; the old one stops working.
        let n = p.unlock(&pin("2468"), NOW, None).unwrap();
        p.set_decoy(&n, Some(&pin("1111")), "{}", None).unwrap();
        assert!(matches!(
            p.unlock(&pin("0000"), NOW, None),
            Err(ProfileError::Wrong { .. })
        ));
        let d = p.unlock(&pin("1111"), NOW, None).unwrap();
        assert_eq!(p.read(&d).unwrap(), r#"{"albums":[4]}"#);

        // Turning decoy off: its PIN stops working.
        let n = p.unlock(&pin("2468"), NOW, None).unwrap();
        p.set_decoy(&n, None, "{}", None).unwrap();
        assert!(!p.decoy_enabled(&n).unwrap());
        assert!(matches!(
            p.unlock(&pin("1111"), NOW, None),
            Err(ProfileError::Wrong { .. })
        ));
    }

    #[test]
    fn changing_the_lock() {
        let (mut p, n) = locked(None);
        p.set_decoy(&n, Some(&pin("0000")), "{}", None).unwrap();
        // New PIN of the same kind keeps decoy mode, but can't equal the decoy PIN.
        assert_eq!(
            p.set_lock(&n, Some((LockKind::Pin, &pin("0000"))), None)
                .unwrap_err(),
            ProfileError::DecoySameAsNormal
        );
        let n = p
            .set_lock(&n, Some((LockKind::Pin, &pin("97531"))), None)
            .unwrap();
        assert_eq!(p.read(&n).unwrap(), r#"{"likes":[1]}"#);
        assert!(p.decoy_enabled(&n).unwrap());
        assert!(matches!(
            p.unlock(&pin("2468"), NOW, None),
            Err(ProfileError::Wrong { .. })
        ));
        assert_eq!(p.unlock(&pin("0000"), NOW, None).unwrap().mode, Mode::Decoy);

        // Switching to a password clears the decoy.
        let n = p.unlock(&pin("97531"), NOW, None).unwrap();
        let pw = Secret::from("correct horse battery");
        let n = p
            .set_lock(&n, Some((LockKind::Password, &pw)), None)
            .unwrap();
        assert!(!p.decoy_enabled(&n).unwrap());
        assert_eq!(p.lock, Some(StoredKind::Password));
        assert!(matches!(
            p.unlock(&pin("0000"), NOW, None),
            Err(ProfileError::Wrong { .. })
        ));
        let n = p.unlock(&pw, NOW, None).unwrap();
        assert_eq!(p.read(&n).unwrap(), r#"{"likes":[1]}"#);

        // Removing the lock: opens without a secret, data kept.
        let n = p.set_lock(&n, None, None).unwrap();
        assert!(!p.has_lock());
        assert_eq!(p.read(&p.open(None).unwrap()).unwrap(), r#"{"likes":[1]}"#);
        assert_eq!(
            p.set_decoy(&n, Some(&pin("1")), "{}", None).unwrap_err(),
            ProfileError::DecoyNeedsLock
        );
    }

    #[test]
    fn validation_and_isolation() {
        assert_eq!(
            Profile::create(" ", "#000000", None, None, "{}", NOW, None).unwrap_err(),
            ProfileError::Name
        );
        assert_eq!(
            Profile::create("A", "red", None, None, "{}", NOW, None).unwrap_err(),
            ProfileError::Color
        );
        assert!(
            Profile::create(
                "A",
                "#000000",
                None,
                Some((LockKind::Pin, &pin("12a"))),
                "{}",
                NOW,
                None
            )
            .is_err()
        );
        let (a, sa) = locked(None);
        let (b, _) = locked(None);
        assert_ne!(a.id, b.id);
        assert_eq!(b.read(&sa).unwrap_err(), ProfileError::OtherProfile);
        let mut a2 = a.clone();
        a2.set_public(
            "Sam K",
            "#C2385A",
            Some("data:image/png;base64,AAAA".into()),
        )
        .unwrap();
        assert_eq!(a2.name, "Sam K");
        assert!(format!("{sa:?}").contains("[redacted]"));
    }

    /// A locked profile shaped like one made before Argon2id parameters were
    /// stored (no `kdf`, 19 MiB keys).
    fn legacy_locked(secret: &str, data: &str) -> Profile {
        let (mut p, s) = locked(None);
        let (slot, key) = Profile::new_slot(&pin(secret), None, KdfParams::LEGACY).unwrap();
        p.slots[0] = slot;
        p.kdf = None;
        let s = Session { key, ..s };
        p.write_normal(&s, data, None).unwrap();
        p.reshape_dummy_known(false).unwrap();
        let json = serde_json::to_string(&p).unwrap();
        assert!(
            !json.contains("\"kdf\""),
            "legacy records have no kdf field"
        );
        serde_json::from_str(&json).unwrap()
    }

    #[test]
    fn legacy_profile_opens_and_upgrades_on_unlock() {
        let mut p = legacy_locked("2468", r#"{"likes":[7]}"#);
        assert!(p.kdf_outdated());
        let s = p.unlock(&pin("2468"), NOW, None).unwrap();
        assert_eq!(p.read(&s).unwrap(), r#"{"likes":[7]}"#);
        assert_eq!(p.kdf, Some(KdfParams::preferred()));
        assert!(!p.kdf_outdated());
        // Still opens with the same PIN, and only with it.
        let back: Profile = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        let mut back = back;
        let s2 = back.unlock(&pin("2468"), NOW, None).unwrap();
        assert_eq!(back.read(&s2).unwrap(), r#"{"likes":[7]}"#);
        assert!(back.unlock(&pin("1357"), NOW, None).is_err());
    }

    #[test]
    fn legacy_profile_with_decoy_keeps_both_slots_on_the_same_parameters() {
        // Unlocking upgrades it (decoy off); then make it legacy again and
        // turn decoy mode on.
        let mut p2 = legacy_locked("2468", "{}");
        let n2 = p2.unlock(&pin("2468"), NOW, None).unwrap();
        p2.kdf = None;
        let (slot, key) = Profile::new_slot(&pin("2468"), None, KdfParams::LEGACY).unwrap();
        p2.slots[0] = slot;
        let n2 = Session { key, ..n2 };
        p2.write_normal(&n2, "{}", None).unwrap();
        p2.set_decoy(&n2, Some(&pin("0000")), "{}", None).unwrap();
        let s = p2.unlock(&pin("2468"), NOW, None).unwrap();
        assert_eq!(s.mode, Mode::Normal);
        assert_eq!(p2.kdf, None, "can't upgrade without the decoy secret");
        let d = p2.unlock(&pin("0000"), NOW, None).unwrap();
        assert_eq!(d.mode, Mode::Decoy);
        assert_eq!(p2.kdf, None);
    }

    #[test]
    fn tampered_parameters_are_refused() {
        let (p, _) = locked(None);
        let mut v: serde_json::Value = serde_json::to_value(&p).unwrap();
        v["kdf"] = serde_json::json!({"m": 8, "t": 1, "p": 1});
        let mut weak: Profile = serde_json::from_value(v).unwrap();
        assert!(weak.unlock(&pin("2468"), NOW, None).is_err());
    }
}
