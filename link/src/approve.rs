//! Linking a new device.
//!
//! 1. An owner makes a [`LinkCode`]: eight characters, used once, valid for
//!    ten minutes. It only lets a device ask.
//! 2. The new device commits to a random number, the server answers with its
//!    own, and the device reveals its number. Both ends then work out the
//!    same six digits ([`match_code`]). Because of the commitment, someone in
//!    the middle gets one guess in a million; this is the numeric comparison
//!    used by Bluetooth pairing.
//! 3. The person compares the digits and approves. The approval is a signed
//!    [`Statement`], made with the root key on a linked device or with the
//!    server's key on its own screen.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::keys::{DevicePublic, Identity, Public, RootKey, code_letters, hex};
use crate::{Error, Result, b64, random, unb64};

/// How long a code, and a request waiting for approval, lasts.
pub const CODE_SECS: i64 = 10 * 60;

/// What a link may do. Every link gets only what it needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Permission {
    /// Everything in the app, and approving other devices.
    Full,
    /// Browse and play.
    Listen,
    /// Move sync data and backups.
    Sync,
    /// Copy sync data and backups for safekeeping (a backup server).
    Backups,
}

impl Permission {
    pub const ALL: [Permission; 4] = [
        Permission::Full,
        Permission::Listen,
        Permission::Sync,
        Permission::Backups,
    ];
    pub fn as_str(self) -> &'static str {
        match self {
            Permission::Full => "full",
            Permission::Listen => "listen",
            Permission::Sync => "sync",
            Permission::Backups => "backups",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.as_str() == s)
    }
    /// The words every app shows.
    pub fn label(self) -> &'static str {
        match self {
            Permission::Full => "Full app",
            Permission::Listen => "Listen only",
            Permission::Sync => "Sync only",
            Permission::Backups => "Store backups",
        }
    }
}

/// A one-time code that lets a device ask to be linked.
#[derive(Clone, PartialEq, Eq)]
pub struct LinkCode(String);

impl LinkCode {
    pub fn generate() -> Result<Self> {
        Ok(Self(code_letters(&random::<8>()?).into_iter().collect()))
    }

    /// Reads a typed code: spaces, dashes and lowercase are fine, and O, I
    /// and L are taken as the digits they look like.
    pub fn parse(s: &str) -> Result<Self> {
        let c: String = s
            .chars()
            .filter(|c| !c.is_whitespace() && *c != '-')
            .map(|c| match c.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                c => c,
            })
            .collect();
        if c.len() == 8 && c.bytes().all(|b| b.is_ascii_alphanumeric()) {
            Ok(Self(c))
        } else {
            Err(Error::Format)
        }
    }

    /// `K7MQ-4XRD`
    pub fn display(&self) -> String {
        format!("{}-{}", &self.0[..4], &self.0[4..])
    }

    /// What the server keeps instead of the code.
    pub fn hash(&self) -> String {
        hex(&Sha256::digest(format!(
            "fluidmusic link code v1|{}",
            self.0
        )))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for LinkCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("LinkCode([redacted])")
    }
}

pub fn new_nonce() -> Result<String> {
    Ok(b64(&random::<32>()?))
}

/// Locks in the new device's number and keys before it sees the server's
/// number.
pub fn commitment(device: &DevicePublic, device_nonce: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"fluidmusic link commitment v1");
    h.update(device.bytes());
    h.update(device_nonce.as_bytes());
    b64(&h.finalize())
}

/// The six digits both screens show, such as `482 913`.
pub fn match_code(
    server: &Public,
    device: &DevicePublic,
    server_nonce: &str,
    device_nonce: &str,
) -> String {
    let mut h = Sha256::new();
    h.update(b"fluidmusic link match v1");
    for p in [
        server.fingerprint().as_bytes(),
        &device.bytes(),
        server_nonce.as_bytes(),
        device_nonce.as_bytes(),
    ] {
        h.update((p.len() as u32).to_be_bytes());
        h.update(p);
    }
    let d = h.finalize();
    let n = u64::from_be_bytes(d[..8].try_into().expect("eight bytes")) % 1_000_000;
    format!("{:03} {:03}", n / 1000, n % 1000)
}

/// Who approved a device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Approver {
    /// The person's root key, on a device that's already linked.
    Root,
    /// Someone at the server's own screen or command line.
    Server,
}

/// What was approved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Statement {
    /// The device id, which is made from its keys.
    pub device: String,
    /// The server this approval is for.
    pub server: String,
    pub permission: Permission,
    pub approved_at: i64,
    pub approver: Approver,
}

/// A signed [`Statement`]. The exact bytes that were signed are kept.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Approval {
    statement: String,
    signature: String,
}

const APPROVE: &str = "fluidmusic device approval v1";

impl Approval {
    pub fn by_root(root: &RootKey, s: &Statement) -> Result<Self> {
        Self::make(s, |m| root.sign(APPROVE, m))
    }

    pub fn by_server(server: &Identity, s: &Statement) -> Result<Self> {
        Self::make(s, |m| server.sign(APPROVE, m))
    }

    fn make(s: &Statement, sign: impl FnOnce(&[u8]) -> Result<Vec<u8>>) -> Result<Self> {
        let bytes = serde_json::to_vec(s).map_err(|_| Error::Format)?;
        Ok(Self {
            signature: b64(&sign(&bytes)?),
            statement: b64(&bytes),
        })
    }

    /// Checks the signature with the key of whoever the statement names, and
    /// that it's about this device and this server.
    pub fn verify(
        &self,
        device: &DevicePublic,
        server: &Public,
        root: Option<&Public>,
    ) -> Result<Statement> {
        let bytes = unb64(&self.statement)?;
        let s: Statement = serde_json::from_slice(&bytes).map_err(|_| Error::Format)?;
        let key = match s.approver {
            Approver::Root => root.ok_or(Error::Signature)?,
            Approver::Server => server,
        };
        key.verify(APPROVE, &bytes, &unb64(&self.signature)?)?;
        if s.device != device.id() || s.server != server.fingerprint() {
            return Err(Error::Signature);
        }
        Ok(s)
    }
}

/// What a QR code holds: where the server is, which server it must be, and
/// the one-time code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invite {
    pub addresses: Vec<String>,
    pub server: String,
    pub code: LinkCode,
}

impl Invite {
    pub fn to_text(&self) -> String {
        format!(
            "fluidmusic://link?v=1&k={}&c={}&a={}",
            self.server,
            self.code.as_str(),
            self.addresses.join(",")
        )
    }

    pub fn parse(s: &str) -> Result<Self> {
        let q = s
            .trim()
            .strip_prefix("fluidmusic://link?")
            .ok_or(Error::Format)?;
        let get = |k: &str| {
            q.split('&')
                .filter_map(|kv| kv.split_once('='))
                .find(|(n, _)| *n == k)
                .map(|(_, v)| v)
                .ok_or(Error::Format)
        };
        let server = get("k")?.to_owned();
        if get("v")? != "1" || server.len() != 64 || !server.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(Error::Format);
        }
        Ok(Self {
            addresses: get("a")?
                .split(',')
                .filter(|a| !a.is_empty())
                .map(str::to_owned)
                .collect(),
            server,
            code: LinkCode::parse(get("c")?)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::tests::device;

    #[test]
    fn typed_codes_are_forgiving() {
        let c = LinkCode::generate().unwrap();
        assert_eq!(LinkCode::parse(&c.display()).unwrap(), c);
        assert_eq!(
            LinkCode::parse(&format!(" {} ", c.display().to_lowercase())).unwrap(),
            c
        );
        assert_eq!(LinkCode::parse("oIl2-3456").unwrap().as_str(), "01123456");
        assert!(LinkCode::parse("K7MQ").is_err());
        assert!(!format!("{c:?}").contains(c.as_str()));
    }

    #[test]
    fn both_ends_get_the_same_digits_and_nobody_else_does() {
        let server = Identity::generate().unwrap().public();
        let d = device().public();
        let (sn, dn) = (new_nonce().unwrap(), new_nonce().unwrap());
        let code = match_code(&server, &d, &sn, &dn);
        assert_eq!(code.len(), 7);
        assert_eq!(code, match_code(&server, &d, &sn, &dn));
        // Every input matters. Six digits can collide, so look at a few.
        let differs = |f: &dyn Fn() -> String| (0..3).any(|_| f() != code);
        assert!(differs(&|| match_code(
            &Identity::generate().unwrap().public(),
            &d,
            &sn,
            &dn
        )));
        assert!(differs(&|| match_code(
            &server,
            &device().public(),
            &sn,
            &dn
        )));
        assert!(differs(&|| match_code(
            &server,
            &d,
            &new_nonce().unwrap(),
            &dn
        )));
        assert_ne!(commitment(&d, &dn), commitment(&d, &sn));
        assert_ne!(commitment(&d, &dn), commitment(&device().public(), &dn));
    }

    #[test]
    fn approvals_hold_for_one_device_on_one_server() {
        let server = Identity::generate().unwrap();
        let root = RootKey::generate().unwrap();
        let d = device().public();
        let mut s = Statement {
            device: d.id(),
            server: server.public().fingerprint(),
            permission: Permission::Sync,
            approved_at: 1,
            approver: Approver::Root,
        };
        let a = Approval::by_root(&root, &s).unwrap();
        let (sp, rp) = (server.public(), root.public());
        assert_eq!(a.verify(&d, &sp, Some(&rp)).unwrap(), s);
        assert!(a.verify(&d, &sp, None).is_err(), "no root known");
        assert!(a.verify(&device().public(), &sp, Some(&rp)).is_err());
        let other = Identity::generate().unwrap().public();
        assert!(a.verify(&d, &other, Some(&rp)).is_err(), "other server");

        // Raising the permission afterwards breaks the signature.
        let mut raised = a.clone();
        s.permission = Permission::Full;
        raised.statement = b64(&serde_json::to_vec(&s).unwrap());
        assert!(raised.verify(&d, &sp, Some(&rp)).is_err());

        // The server can't pass its own approval off as the root key's.
        let fake = Approval::by_server(&server, &s).unwrap();
        assert!(fake.verify(&d, &sp, Some(&rp)).is_err());
        s.approver = Approver::Server;
        let real = Approval::by_server(&server, &s).unwrap();
        assert!(real.verify(&d, &sp, Some(&rp)).is_ok());
    }

    #[test]
    fn invites_round_trip() {
        let i = Invite {
            addresses: vec![
                "http://192.168.1.20:8920".into(),
                "https://music-api.example.com".into(),
            ],
            server: Identity::generate().unwrap().public().fingerprint(),
            code: LinkCode::generate().unwrap(),
        };
        assert_eq!(Invite::parse(&i.to_text()).unwrap(), i);
        assert!(Invite::parse("https://example.com/link?v=1").is_err());
        assert!(Invite::parse(&i.to_text().replace("v=1", "v=9")).is_err());
    }
}
