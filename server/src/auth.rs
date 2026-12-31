//! API tokens. Tokens are random 32-byte values shown once when created; the
//! server stores only their SHA-256 hash.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use sha2::{Digest, Sha256};

/// What a token may do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Everything, including scans and managing tokens.
    Admin,
    /// Browse and play.
    Listener,
}

impl Role {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Role::Admin => "admin",
            Role::Listener => "listener",
        }
    }
    pub(crate) fn parse(s: &str) -> Option<Self> {
        match s {
            "admin" => Some(Role::Admin),
            "listener" => Some(Role::Listener),
            _ => None,
        }
    }
}

/// A stored token (without its secret).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TokenInfo {
    pub id: i64,
    pub name: String,
    pub role: Role,
    pub created_at: i64,
    pub last_used_at: Option<i64>,
    /// Set for a browser someone signed in to with a password and a code: when
    /// it has to sign in again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<i64>,
    /// When that person last proved it's them.
    #[serde(skip)]
    pub proved_at: Option<i64>,
}

impl TokenInfo {
    /// A signed-in browser, not a device's own token.
    pub fn is_browser(&self) -> bool {
        self.expires_at.is_some()
    }
}

const MIGRATIONS: &[&str] = &[
    r#"
    CREATE TABLE tokens (
        id           INTEGER PRIMARY KEY,
        name         TEXT NOT NULL,
        role         TEXT NOT NULL,
        hash         TEXT NOT NULL UNIQUE,
        created_at   INTEGER NOT NULL,
        last_used_at INTEGER
    );
"#,
    // People who sign in from a browser (see `signin.rs`), and the tokens
    // their browsers hold.
    r#"
    CREATE TABLE people (
        id         INTEGER PRIMARY KEY,
        name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
        role       TEXT NOT NULL,
        password   TEXT NOT NULL,
        secret     TEXT NOT NULL,
        ready      INTEGER NOT NULL DEFAULT 0,
        used_step  INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    );
    ALTER TABLE tokens ADD COLUMN person INTEGER REFERENCES people(id);
    ALTER TABLE tokens ADD COLUMN expires_at INTEGER;
    ALTER TABLE tokens ADD COLUMN proved_at INTEGER;
"#,
];

const COLUMNS: &str = "id, name, role, created_at, last_used_at, expires_at, proved_at";

pub(crate) fn migrate(conn: &mut Connection, migrations: &[&str]) -> rusqlite::Result<()> {
    let current: u32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    for (i, sql) in migrations.iter().enumerate().skip(current as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(
            None,
            "user_version",
            u32::try_from(i + 1).unwrap_or(u32::MAX),
        )?;
        tx.commit()?;
    }
    Ok(())
}

pub(crate) fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

pub(crate) fn hash(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

/// Generates a new random token string (`fm_` + 64 hex characters).
pub fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("operating system random source failed");
    format!("fm_{}", hex::encode(bytes))
}

/// The token store, in the server database.
pub struct Tokens {
    pub(crate) conn: Connection,
}

impl Tokens {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> rusqlite::Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> rusqlite::Result<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        migrate(&mut conn, MIGRATIONS)?;
        Ok(Self { conn })
    }

    /// Creates a token and returns `(info, secret)`. The secret is not stored.
    pub fn create(&self, name: &str, role: Role) -> rusqlite::Result<(TokenInfo, String)> {
        let secret = generate_token();
        let created_at = now();
        self.conn.execute(
            "INSERT INTO tokens(name, role, hash, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![name, role.as_str(), hash(&secret), created_at],
        )?;
        let info = TokenInfo {
            id: self.conn.last_insert_rowid(),
            name: name.to_owned(),
            role,
            created_at,
            last_used_at: None,
            expires_at: None,
            proved_at: None,
        };
        Ok((info, secret))
    }

    /// Returns the token's info if `secret` is a valid token, and records the use.
    pub fn check(&self, secret: &str) -> rusqlite::Result<Option<TokenInfo>> {
        let h = hash(secret);
        let found = self
            .conn
            .query_row(
                &format!(
                    "SELECT {COLUMNS} FROM tokens
                     WHERE hash = ?1 AND (expires_at IS NULL OR expires_at > ?2)"
                ),
                params![h, now()],
                row_to_info,
            )
            .optional()?
            .flatten();
        if let Some(info) = &found {
            self.conn.execute(
                "UPDATE tokens SET last_used_at = ?2 WHERE id = ?1",
                params![info.id, now()],
            )?;
        }
        Ok(found)
    }

    pub fn list(&self) -> rusqlite::Result<Vec<TokenInfo>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {COLUMNS} FROM tokens
                 WHERE expires_at IS NULL OR expires_at > ?1 ORDER BY id"
        ))?;
        let rows = stmt.query_map([now()], row_to_info)?;
        rows.filter_map(|r| r.transpose()).collect()
    }

    /// Deletes a token. Returns false if it did not exist.
    pub fn revoke(&self, id: i64) -> rusqlite::Result<bool> {
        Ok(self
            .conn
            .execute("DELETE FROM tokens WHERE id = ?1", [id])?
            > 0)
    }

    pub fn count(&self) -> rusqlite::Result<u64> {
        let n: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM tokens", [], |r| r.get(0))?;
        Ok(n.try_into().unwrap_or(0))
    }
}

fn row_to_info(r: &rusqlite::Row<'_>) -> rusqlite::Result<Option<TokenInfo>> {
    let role: String = r.get(2)?;
    let Some(role) = Role::parse(&role) else {
        return Ok(None);
    };
    Ok(Some(TokenInfo {
        id: r.get(0)?,
        name: r.get(1)?,
        role,
        created_at: r.get(3)?,
        last_used_at: r.get(4)?,
        expires_at: r.get(5)?,
        proved_at: r.get(6)?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_check_revoke() {
        let t = Tokens::open_in_memory().unwrap();
        let (info, secret) = t.create("phone", Role::Listener).unwrap();
        assert!(secret.starts_with("fm_") && secret.len() == 67);
        let checked = t.check(&secret).unwrap().unwrap();
        assert_eq!(checked.id, info.id);
        assert_eq!(checked.role, Role::Listener);
        assert!(t.check("fm_wrong").unwrap().is_none());
        assert!(t.list().unwrap()[0].last_used_at.is_some());
        assert!(t.revoke(info.id).unwrap());
        assert!(!t.revoke(info.id).unwrap());
        assert!(t.check(&secret).unwrap().is_none());
    }

    #[test]
    fn secrets_are_not_stored() {
        let t = Tokens::open_in_memory().unwrap();
        let (_, secret) = t.create("x", Role::Admin).unwrap();
        let stored: String = t
            .conn
            .query_row("SELECT hash FROM tokens", [], |r| r.get(0))
            .unwrap();
        assert_ne!(stored, secret);
        assert!(!stored.contains(&secret[3..]));
        assert_ne!(generate_token(), generate_token());
    }
}
