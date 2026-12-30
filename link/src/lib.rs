//! How FluidMusic devices and servers link and talk to each other.
//!
//! One shared component for every connection: app and server, server and
//! server, command line and server. Whatever carries the traffic (the home
//! network, a VPN, a tunnel, a proxy) only sees an encrypted stream.
//!
//! - [`keys`]: who everyone is. Hybrid identity keys, so a signature holds
//!   unless a classic and a post-quantum algorithm both break.
//! - [`approve`]: how a new device is linked. A code only starts linking; both
//!   screens compare six digits, and a linked device or the server's own
//!   screen approves.
//! - [`channel`]: a TLS 1.3 channel run inside any byte stream, with both ends
//!   proving their pinned identity.
//! - [`carry`]: turning messages (a WebSocket) into the byte stream the channel
//!   runs in.
//! - `client`: the connecting side, for apps, servers and the command line.
//! - [`gate`]: a pass for providers that turn strangers away at the door.
//! - [`request`]: signed requests (RFC 9421), refused when old, changed or
//!   replayed.
//! - [`routes`]: trying the home network, a VPN and a public address almost
//!   together, and using the first that proves it is the right server.
//!
//! No algorithm or protocol here is homemade: TLS comes from rustls, the
//! signatures from RustCrypto and dalek. The post-quantum crates haven't had
//! an independent audit, which is one reason they're always paired with
//! Ed25519.

pub mod approve;
pub mod carry;
pub mod channel;
#[cfg(feature = "client")]
pub mod client;
pub mod gate;
pub mod keys;
pub mod request;
pub mod routes;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("this isn't the server this device was linked to")]
    WrongServer,
    #[error("the server refused this device")]
    Refused,
    #[error("a signature didn't check out")]
    Signature,
    #[error("a request was too old, or this device's clock is wrong")]
    Stale,
    #[error("a request was sent twice")]
    Replayed,
    #[error("unsupported or damaged data")]
    Format,
    #[error("the system random source failed")]
    Random,
    #[error("the gate in front of the server stopped this device")]
    Gate,
    #[error("no way to reach the server")]
    Unreachable,
    #[error("the other side took too long")]
    Timeout,
    #[error("the code is wrong, used or more than 10 minutes old")]
    BadCode,
    #[error("the request to link was turned down")]
    Denied,
    #[error("the server answered: {0}")]
    Answer(String),
    #[error("secure channel: {0}")]
    Tls(#[from] rustls::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

pub(crate) fn b64(data: &[u8]) -> String {
    B64.encode(data)
}

pub(crate) fn unb64(s: &str) -> Result<Vec<u8>> {
    B64.decode(s).map_err(|_| Error::Format)
}

pub(crate) fn random<const N: usize>() -> Result<[u8; N]> {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).map_err(|_| Error::Random)?;
    Ok(b)
}

/// Seconds since 1970.
pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}
