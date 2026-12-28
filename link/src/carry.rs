//! Turning a message stream (a WebSocket) into the byte stream the channel
//! runs in. WebSockets are what every tunnel and proxy passes through.

use bytes::Bytes;
use futures_util::{Sink, SinkExt, Stream, StreamExt};
use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};

/// The path every server answers the channel on.
pub const PATH: &str = "/api/link/channel";

const CHUNK: usize = 32 * 1024;

/// A byte stream over binary messages. It ends when either side does.
pub fn carry<R, W>(mut from: R, mut to: W) -> DuplexStream
where
    R: Stream<Item = Bytes> + Send + Unpin + 'static,
    W: Sink<Bytes> + Send + Unpin + 'static,
    W::Error: Send,
{
    let (ours, theirs) = tokio::io::duplex(4 * CHUNK);
    let (mut rd, mut wr) = tokio::io::split(theirs);
    tokio::spawn(async move {
        let incoming = async {
            while let Some(m) = from.next().await {
                if wr.write_all(&m).await.is_err() {
                    break;
                }
            }
        };
        let outgoing = async {
            let mut buf = vec![0; CHUNK];
            while let Ok(n) = rd.read(&mut buf).await {
                if n == 0 || to.send(Bytes::copy_from_slice(&buf[..n])).await.is_err() {
                    break;
                }
            }
            let _ = to.close().await;
        };
        tokio::select! {
            () = incoming => {}
            () = outgoing => {}
        }
    });
    ours
}
