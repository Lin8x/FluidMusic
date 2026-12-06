//! Serving audio files with HTTP range requests, and transcoding with ffmpeg.

use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use futures_core::Stream;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::error::{ApiError, ApiResult};

/// A parsed single byte range, inclusive.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

/// Result of parsing a `Range` header against a file of length `len`.
#[derive(Debug, PartialEq, Eq)]
pub enum RangeResult {
    /// No usable Range header: send the whole file.
    Full,
    Partial(ByteRange),
    /// The range can't be satisfied (416).
    Unsatisfiable,
}

/// Parses `bytes=a-b`, `bytes=a-` and `bytes=-n`. Multiple ranges are not
/// supported and fall back to the whole file, which RFC 9110 allows.
pub fn parse_range(header: Option<&str>, len: u64) -> RangeResult {
    let Some(spec) = header.and_then(|h| h.trim().strip_prefix("bytes=")) else {
        return RangeResult::Full;
    };
    if spec.contains(',') {
        return RangeResult::Full;
    }
    let Some((a, b)) = spec.split_once('-') else {
        return RangeResult::Full;
    };
    let (a, b) = (a.trim(), b.trim());
    let parsed = match (a.is_empty(), b.is_empty()) {
        (true, true) => return RangeResult::Full,
        // Suffix: last n bytes.
        (true, false) => match b.parse::<u64>() {
            Ok(0) => return RangeResult::Unsatisfiable,
            Ok(n) if len > 0 => Some((len.saturating_sub(n), len - 1)),
            Ok(_) => return RangeResult::Unsatisfiable,
            Err(_) => None,
        },
        (false, true) => a.parse::<u64>().ok().map(|s| (s, len.saturating_sub(1))),
        (false, false) => match (a.parse::<u64>(), b.parse::<u64>()) {
            (Ok(s), Ok(e)) if s <= e => Some((s, e.min(len.saturating_sub(1)))),
            (Ok(_), Ok(_)) => return RangeResult::Full, // invalid: ignore header
            _ => None,
        },
    };
    match parsed {
        None => RangeResult::Full,
        Some((start, _)) if start >= len => RangeResult::Unsatisfiable,
        Some((start, end)) => RangeResult::Partial(ByteRange { start, end }),
    }
}

/// MIME type for an audio file, by extension.
pub fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("flac") => "audio/flac",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("ogg") => "audio/ogg",
        Some("opus") => "audio/ogg; codecs=opus",
        Some("wav") => "audio/wav",
        Some("mp4" | "m4v") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        _ => "application/octet-stream",
    }
}

/// Sends the file at `path`, honouring a `Range` header.
pub async fn serve_file(path: &Path, headers: &HeaderMap) -> ApiResult<Response> {
    let mut file = match tokio::fs::File::open(path).await {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(ApiError::new(
                StatusCode::GONE,
                "file is no longer on the server; rescan the library",
            ));
        }
        Err(e) => return Err(e.into()),
    };
    let len = file.metadata().await?.len();
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let ctype = HeaderValue::from_static(content_type(path));

    let mut resp = match parse_range(range, len) {
        RangeResult::Unsatisfiable => {
            let mut r = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            r.headers_mut().insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes */{len}")).expect("ascii"),
            );
            return Ok(r);
        }
        RangeResult::Full => {
            let mut r = Response::new(Body::from_stream(ReaderStream::new(file)));
            r.headers_mut()
                .insert(header::CONTENT_LENGTH, HeaderValue::from(len));
            r
        }
        RangeResult::Partial(ByteRange { start, end }) => {
            file.seek(SeekFrom::Start(start)).await?;
            let n = end - start + 1;
            let mut r = Response::new(Body::from_stream(ReaderStream::new(file.take(n))));
            *r.status_mut() = StatusCode::PARTIAL_CONTENT;
            let h = r.headers_mut();
            h.insert(header::CONTENT_LENGTH, HeaderValue::from(n));
            h.insert(
                header::CONTENT_RANGE,
                HeaderValue::from_str(&format!("bytes {start}-{end}/{len}")).expect("ascii"),
            );
            r
        }
    };
    let h = resp.headers_mut();
    h.insert(header::CONTENT_TYPE, ctype);
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=3600"),
    );
    Ok(resp)
}

/// Formats the server can transcode to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TranscodeFormat {
    Opus,
    Mp3,
    Aac,
}

impl TranscodeFormat {
    pub fn parse(s: &str) -> Option<Self> {
        match s.to_ascii_lowercase().as_str() {
            "opus" => Some(Self::Opus),
            "mp3" => Some(Self::Mp3),
            "aac" => Some(Self::Aac),
            _ => None,
        }
    }

    fn ffmpeg_args(self, kbps: u32) -> Vec<String> {
        let (codec, container) = match self {
            Self::Opus => ("libopus", "ogg"),
            Self::Mp3 => ("libmp3lame", "mp3"),
            Self::Aac => ("aac", "adts"),
        };
        vec![
            "-c:a".into(),
            codec.into(),
            "-b:a".into(),
            format!("{kbps}k"),
            "-f".into(),
            container.into(),
        ]
    }

    pub fn content_type(self) -> &'static str {
        match self {
            Self::Opus => "audio/ogg; codecs=opus",
            Self::Mp3 => "audio/mpeg",
            Self::Aac => "audio/aac",
        }
    }
}

/// Clamps a requested bitrate to 32..=320 kbit/s (default 160).
pub fn clamp_bitrate(kbps: Option<u32>) -> u32 {
    kbps.unwrap_or(160).clamp(32, 320)
}

/// Finds ffmpeg: the configured path if it exists, otherwise `ffmpeg` on PATH.
pub fn find_ffmpeg(configured: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = configured {
        return p.is_file().then(|| p.to_path_buf());
    }
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|dir| dir.join("ffmpeg"))
        .find(|p| p.is_file())
}

/// Streams `path` transcoded by ffmpeg. The ffmpeg process is killed if the
/// client goes away.
pub async fn transcode(
    ffmpeg: &Path,
    path: &Path,
    format: TranscodeFormat,
    kbps: u32,
) -> ApiResult<Response> {
    let mut child = tokio::process::Command::new(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-nostdin", "-i"])
        .arg(path)
        .args(["-map", "0:a:0", "-vn", "-map_metadata", "-1"])
        .args(format.ffmpeg_args(kbps))
        .arg("pipe:1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| ApiError::internal("no ffmpeg stdout"))?;
    // Keep the child alive as long as the body stream; dropping it kills ffmpeg.
    let stream = GuardedStream {
        inner: ReaderStream::new(stdout),
        _guard: child,
    };
    let mut r = Response::new(Body::from_stream(stream));
    let h = r.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static(format.content_type()),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(r)
}

/// A stream that owns `_guard` (here the ffmpeg child) until it is dropped.
pub struct GuardedStream<S, G> {
    inner: S,
    _guard: G,
}

impl<S: Stream + Unpin, G: Unpin> Stream for GuardedStream<S, G> {
    type Item = S::Item;
    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        std::pin::Pin::new(&mut self.inner).poll_next(cx)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        use RangeResult::*;
        let p = |h: &str| parse_range(Some(h), 1000);
        assert_eq!(parse_range(None, 1000), Full);
        assert_eq!(p("bytes=0-99"), Partial(ByteRange { start: 0, end: 99 }));
        assert_eq!(
            p("bytes=900-"),
            Partial(ByteRange {
                start: 900,
                end: 999
            })
        );
        assert_eq!(
            p("bytes=-100"),
            Partial(ByteRange {
                start: 900,
                end: 999
            })
        );
        assert_eq!(p("bytes=-5000"), Partial(ByteRange { start: 0, end: 999 }));
        assert_eq!(
            p("bytes=500-5000"),
            Partial(ByteRange {
                start: 500,
                end: 999
            })
        );
        assert_eq!(p("bytes=1000-"), Unsatisfiable);
        assert_eq!(p("bytes=-0"), Unsatisfiable);
        assert_eq!(p("bytes=5-1"), Full);
        assert_eq!(p("bytes=0-1,5-6"), Full);
        assert_eq!(p("items=0-1"), Full);
        assert_eq!(p("bytes=x-y"), Full);
        assert_eq!(parse_range(Some("bytes=0-"), 0), Unsatisfiable);
    }

    #[test]
    fn bitrates_and_formats() {
        assert_eq!(clamp_bitrate(None), 160);
        assert_eq!(clamp_bitrate(Some(8)), 32);
        assert_eq!(clamp_bitrate(Some(9999)), 320);
        assert_eq!(TranscodeFormat::parse("OPUS"), Some(TranscodeFormat::Opus));
        assert_eq!(TranscodeFormat::parse("wav"), None);
        assert_eq!(content_type(Path::new("a/b.FLAC")), "audio/flac");
    }
}
