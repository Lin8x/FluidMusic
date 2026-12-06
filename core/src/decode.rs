//! Decode the start of a file with symphonia to prove it plays.
//! There is no audio output yet.

use std::fs::File;
use std::path::Path;

use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::errors::Error as SymError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

use crate::{Error, Result};

/// What [`decode_first_second`] found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodeReport {
    /// Symphonia's short codec name (for example `flac`, `alac`, `aac`, `mp3`).
    pub codec: String,
    pub sample_rate: u32,
    pub channels: usize,
    /// Number of sample frames decoded (at least one second's worth, unless
    /// the file is shorter).
    pub frames: u64,
}

fn unsupported(path: &Path, reason: impl Into<String>) -> Error {
    Error::Unsupported {
        path: path.to_path_buf(),
        reason: reason.into(),
    }
}

/// Decodes up to the first second of audio in `path`.
///
/// Fails if the container or codec is unsupported or no audio could be decoded.
pub fn decode_first_second(path: &Path) -> Result<DecodeReport> {
    let mss = MediaSourceStream::new(Box::new(File::open(path)?), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mut format = symphonia::default::get_probe().probe(
        &hint,
        mss,
        FormatOptions::default(),
        MetadataOptions::default(),
    )?;

    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| unsupported(path, "no audio track"))?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or_else(|| unsupported(path, "no audio codec parameters"))?
        .clone();

    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(&params, &AudioDecoderOptions::default())?;
    let codec = decoder.codec_info().short_name.to_owned();

    let mut frames: u64 = 0;
    let mut sample_rate = params.sample_rate.unwrap_or(0);
    let mut channels = 0usize;

    loop {
        // Stop once at least one second has been decoded.
        if sample_rate > 0 && frames >= u64::from(sample_rate) {
            break;
        }
        let packet = match format.next_packet() {
            Ok(Some(p)) => p,
            Ok(None) | Err(SymError::ResetRequired) => break,
            Err(e) => return Err(e.into()),
        };
        if packet.track_id != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(buf) => {
                let spec = buf.spec();
                sample_rate = spec.rate();
                channels = spec.channels().count();
                frames += buf.frames() as u64;
            }
            // A corrupt packet is skipped, like a player would.
            Err(SymError::DecodeError(_)) | Err(SymError::IoError(_)) => continue,
            Err(e) => return Err(e.into()),
        }
    }

    if frames == 0 {
        return Err(unsupported(path, "no audio frames could be decoded"));
    }
    Ok(DecodeReport {
        codec,
        sample_rate,
        channels,
        frames,
    })
}
