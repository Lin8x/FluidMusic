//! Test fixtures generated at test time. No audio is committed to the repo.
#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

/// A format the tests try to generate with ffmpeg.
pub struct Format {
    pub name: &'static str,
    pub ext: &'static str,
    pub ffmpeg_args: &'static [&'static str],
    /// Codec name expected from `tags::read_track`.
    pub codec: &'static str,
    /// Substring expected in symphonia's codec short name, or `None` if
    /// symphonia cannot decode this format.
    pub decoder: Option<&'static str>,
    /// Whether ffmpeg writes every tag field we set (album artist, track,
    /// disc, year, genre) in a way we expect to read back.
    pub full_tags: bool,
}

pub const FORMATS: &[Format] = &[
    Format {
        name: "FLAC",
        ext: "flac",
        ffmpeg_args: &["-c:a", "flac", "-sample_fmt", "s16"],
        codec: "FLAC",
        decoder: Some("flac"),
        full_tags: true,
    },
    Format {
        name: "ALAC (m4a)",
        ext: "m4a",
        ffmpeg_args: &["-c:a", "alac", "-sample_fmt", "s16p"],
        codec: "ALAC",
        decoder: Some("alac"),
        full_tags: true,
    },
    Format {
        name: "AAC (m4a)",
        ext: "m4a",
        ffmpeg_args: &["-c:a", "aac", "-b:a", "128k"],
        codec: "AAC",
        decoder: Some("aac"),
        full_tags: true,
    },
    Format {
        name: "MP3",
        ext: "mp3",
        ffmpeg_args: &["-c:a", "libmp3lame", "-b:a", "192k", "-id3v2_version", "3"],
        codec: "MP3",
        decoder: Some("mp3"),
        full_tags: true,
    },
    Format {
        name: "Ogg Vorbis",
        ext: "ogg",
        ffmpeg_args: &["-c:a", "libvorbis", "-q:a", "4"],
        codec: "Vorbis",
        decoder: Some("vorbis"),
        full_tags: true,
    },
    Format {
        name: "Opus",
        ext: "opus",
        ffmpeg_args: &["-c:a", "libopus", "-b:a", "96k"],
        codec: "Opus",
        // symphonia 0.6 ships no Opus decoder.
        decoder: None,
        full_tags: true,
    },
    Format {
        name: "WAV (PCM)",
        ext: "wav",
        ffmpeg_args: &["-c:a", "pcm_s16le"],
        codec: "PCM",
        decoder: Some("pcm"),
        // RIFF INFO has no album artist or disc number.
        full_tags: false,
    },
];

pub const TITLE: &str = "Test Tone";
pub const ARTIST: &str = "Test Artist";
pub const ALBUM: &str = "Test Album";
pub const ALBUM_ARTIST: &str = "Test Album Artist";
pub const GENRE: &str = "Test Genre";
pub const YEAR: u16 = 2024;
pub const TRACK: u32 = 3;
pub const DISC: u32 = 1;
pub const SECONDS: u32 = 2;

pub fn ffmpeg_available() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(|| {
        Command::new("ffmpeg")
            .arg("-version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    })
}

/// Generates a 2-second 44.1 kHz stereo sine-wave file in `fmt` under `dir`.
/// Returns `None` (after printing why) if it can't be generated.
pub fn generate(dir: &Path, fmt: &Format, stem: &str) -> Option<PathBuf> {
    if !ffmpeg_available() {
        println!("SKIP {}: ffmpeg is not installed", fmt.name);
        return None;
    }
    let out = dir.join(format!("{stem}.{}", fmt.ext));
    let src = format!("sine=frequency=440:duration={SECONDS}:sample_rate=44100");
    let meta = [
        format!("title={TITLE}"),
        format!("artist={ARTIST}"),
        format!("album={ALBUM}"),
        format!("album_artist={ALBUM_ARTIST}"),
        format!("genre={GENRE}"),
        format!("date={YEAR}"),
        format!("track={TRACK}"),
        format!("disc={DISC}"),
    ];
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y"])
        .args(["-f", "lavfi", "-i", &src, "-ac", "2"]);
    for m in &meta {
        cmd.args(["-metadata", m]);
    }
    cmd.args(fmt.ffmpeg_args).arg(&out);
    match cmd.output() {
        Ok(o) if o.status.success() && out.exists() => Some(out),
        Ok(o) => {
            println!(
                "SKIP {}: ffmpeg could not encode it: {}",
                fmt.name,
                String::from_utf8_lossy(&o.stderr).trim()
            );
            None
        }
        Err(e) => {
            println!("SKIP {}: could not run ffmpeg: {e}", fmt.name);
            None
        }
    }
}

/// Writes a short 16-bit PCM WAV of silence without any external tool, so
/// library tests run even where ffmpeg is missing.
pub fn write_plain_wav(path: &Path, seconds: u32) {
    let rate: u32 = 44_100;
    let channels: u16 = 2;
    let bits: u16 = 16;
    let block = channels * bits / 8;
    let data_len = rate * seconds * u32::from(block);
    let mut b = Vec::with_capacity(44 + data_len as usize);
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + data_len).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&channels.to_le_bytes());
    b.extend_from_slice(&rate.to_le_bytes());
    b.extend_from_slice(&(rate * u32::from(block)).to_le_bytes());
    b.extend_from_slice(&block.to_le_bytes());
    b.extend_from_slice(&bits.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&data_len.to_le_bytes());
    b.resize(44 + data_len as usize, 0);
    std::fs::write(path, b).unwrap();
}
