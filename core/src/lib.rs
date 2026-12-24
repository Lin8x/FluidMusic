//! Shared core for FluidMusic.
//!
//! - [`scan`]: find audio files in a folder.
//! - [`tags`]: read and write tags into a [`tags::Track`].
//! - [`db`]: the SQLite library database and rescans.
//! - [`portable`]: the library file that keeps what FluidMusic knows about
//!   each song outside the app, so it survives a reinstall or a lost file.
//! - [`matching`]: how well a song matches what was typed in search.
//! - [`decode`]: decode the start of a file to prove it plays.
//! - [`lock`]: profile lock secrets (PIN or password) hashed with Argon2id.

mod credits;
pub mod db;
pub mod decode;
pub mod error;
pub mod import;
pub mod matching;
pub mod portable;
pub use fluidmusic_vault::lock;
pub mod scan;
pub mod tags;

pub use error::{Error, Result};
