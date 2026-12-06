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
    fn as_str(self) -> &'static str {
        match self {
            Role::Admin => "admin",
            Role::Listener => "listener",
        }
    }
    fn parse(s: &str) -> Option<Self> {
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
}

const MIGRATIONS: &[&str] = &[r#"
    CREATE TABLE tokens (
        id           INTEGER PRIMARY KEY,
        name         TEXT NOT NULL,
        role         TEXT NOT NULL,
        hash         TEXT NOT NULL UNIQUE,
        created_at   INTEGER NOT NULL,
        last_used_at INTEGER
    );
"#];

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

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}

fn hash(token: &str) -> String {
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
    conn: Connection,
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
        };
        Ok((info, secret))
    }

    /// Returns the token's info if `secret` is a valid token, and records the use.
    pub fn check(&self, secret: &str) -> rusqlite::Result<Option<TokenInfo>> {
        let h = hash(secret);
        let found = self
            .conn
            .query_row(
                "SELECT id, name, role, created_at, last_used_at FROM tokens WHERE hash = ?1",
                [&h],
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
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, role, created_at, last_used_at FROM tokens ORDER BY id")?;
        let rows = stmt.query_map([], row_to_info)?;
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
