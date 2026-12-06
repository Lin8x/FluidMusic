use std::path::PathBuf;

/// Errors from the FluidMusic core.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("could not walk folder: {0}")]
    Walk(#[from] walkdir::Error),

    #[error("could not read tags: {0}")]
    TagRead(#[from] lofty::error::FileParseError),

    #[error("could not write tags: {0}")]
    TagWrite(#[from] lofty::error::FileEncodingError),

    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("decode error: {0}")]
    Decode(#[from] symphonia::core::errors::Error),

    #[error("{path}: {reason}")]
    Unsupported { path: PathBuf, reason: String },

    #[error("path is not valid UTF-8: {0}")]
    NonUtf8Path(PathBuf),
}

pub type Result<T> = std::result::Result<T, Error>;
