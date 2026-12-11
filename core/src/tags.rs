//! Read and write tags with lofty.

use std::fs::File;
use std::path::{Path, PathBuf};

use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::mp4::{Mp4Codec, Mp4File};
use lofty::picture::PictureType;
use lofty::tag::{Accessor, ItemKey, Tag, TagExt as _, items::Timestamp};

use crate::{Error, Result};

/// One audio file with its tags and technical properties.
///
/// When serialized (for APIs), the file path is left out so server paths are
/// never exposed to clients.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct Track {
    #[serde(skip_serializing)]
    pub path: PathBuf,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub track_no: Option<u32>,
    pub disc_no: Option<u32>,
    pub year: Option<u16>,
    pub genre: Option<String>,
    pub duration_ms: u64,
    /// Short codec name, for example `FLAC`, `ALAC`, `AAC`, `MP3`, `Opus`, `Vorbis`, `PCM`.
    pub codec: String,
    pub sample_rate: Option<u32>,
    pub bit_depth: Option<u8>,
    /// Audio bitrate in kbit/s.
    pub bitrate: Option<u32>,
    /// ReplayGain track gain in hundredths of a dB (for example -732 for -7.32 dB).
    pub gain_track: Option<i32>,
    /// ReplayGain album gain in hundredths of a dB.
    pub gain_album: Option<i32>,
}

/// Parses a ReplayGain value such as `-7.32 dB` into hundredths of a dB.
pub fn parse_gain(s: &str) -> Option<i32> {
    let n = s
        .trim()
        .trim_end_matches(|c: char| c.is_alphabetic() || c.is_whitespace());
    let v: f64 = n.trim().parse().ok()?;
    (v.is_finite() && v.abs() < 60.0).then(|| (v * 100.0).round() as i32)
}

/// Opus files store loudness as R128 gains: Q7.8 fixed point relative to
/// -23 LUFS. ReplayGain is relative to -18 LUFS, so add 5 dB.
fn parse_r128(s: &str) -> Option<i32> {
    let q: i32 = s.trim().parse().ok()?;
    Some((f64::from(q) / 256.0 * 100.0).round() as i32 + 500)
}

fn non_empty(s: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    s.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty())
}

fn codec_name(path: &Path, file_type: FileType) -> Result<String> {
    let name = match file_type {
        FileType::Flac => "FLAC",
        FileType::Mpeg => "MP3",
        FileType::Aac => "AAC",
        FileType::Opus => "Opus",
        FileType::Vorbis => "Vorbis",
        FileType::Speex => "Speex",
        FileType::Wav => "PCM",
        FileType::Aiff => "PCM",
        FileType::Mp4 => {
            let mp4 = Mp4File::read_from(&mut File::open(path)?, ParseOptions::new())?;
            match mp4.properties().codec() {
                Some(Mp4Codec::AAC) => "AAC",
                Some(Mp4Codec::ALAC) => "ALAC",
                Some(Mp4Codec::MP3) => "MP3",
                Some(Mp4Codec::FLAC) => "FLAC",
                _ => "MP4",
            }
        }
        other => {
            return Ok(format!("{other:?}"));
        }
    };
    Ok(name.to_owned())
}

/// Title and artist from a file name like "Artist - Title.mp3" (or just
/// "Title.mp3"), for songs whose file has no tags.
pub fn name_parts(path: &Path) -> (Option<String>, Option<String>) {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().replace('_', " "))
        .unwrap_or_default();
    let stem = stem.trim();
    // "01 Title", "01. Title", "01 - Title": drop a leading track number.
    let stem = {
        let digits = stem.chars().take_while(char::is_ascii_digit).count();
        let rest = stem[digits..].trim_start_matches(['.', ' ', '-']);
        if (1..=3).contains(&digits) && !rest.is_empty() && rest.len() < stem.len() {
            rest
        } else {
            stem
        }
    };
    let clean = |s: &str| Some(s.trim().to_owned()).filter(|s| !s.is_empty());
    match stem.split_once(" - ") {
        Some((a, t)) if clean(t).is_some() => (clean(t), clean(a)),
        _ => (clean(stem), None),
    }
}

fn codec_from_extension(path: &Path) -> String {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "mp3" => "MP3",
        "flac" => "FLAC",
        "m4a" => "AAC",
        "ogg" => "Vorbis",
        "opus" => "Opus",
        "wav" => "PCM",
        _ => "Unknown",
    }
    .to_owned()
}

/// Reads tags and properties from `path`.
///
/// Never gives up on a song because of its tags: the format is told from the
/// file's contents when its extension is wrong (an "mp3" that is really
/// AAC, as some download sites make), a file without a title is named from
/// its file name, and a file whose tags can't be read at all is still added
/// with its file name as the title.
pub fn read_track(path: &Path) -> Result<Track> {
    let tagged = match lofty::read_from_path(path) {
        Ok(t) => Ok(t),
        Err(first) => lofty::probe::Probe::open(path)
            .and_then(|p| Ok(p.guess_file_type()?))
            .and_then(lofty::probe::Probe::read)
            .map_err(|_| first),
    };
    let mut track = match tagged {
        Ok(tagged) => read_tagged(path, &tagged)?,
        Err(e) => {
            // Not a readable audio file at all (an empty or broken file).
            if std::fs::metadata(path).map(|m| m.len()).unwrap_or(0) < 1024 {
                return Err(e.into());
            }
            Track {
                path: path.to_path_buf(),
                codec: codec_from_extension(path),
                ..Track::default()
            }
        }
    };
    if track.title.is_none() {
        let (title, artist) = name_parts(path);
        track.title = title;
        if track.artist.is_none() {
            track.artist = artist;
        }
    }
    Ok(track)
}

fn read_tagged(path: &Path, tagged: &lofty::file::TaggedFile) -> Result<Track> {
    let props = tagged.properties();
    let codec = codec_name(path, tagged.file_type())?;

    let mut track = Track {
        path: path.to_path_buf(),
        duration_ms: u64::try_from(props.duration().as_millis()).unwrap_or(u64::MAX),
        codec,
        sample_rate: props.sample_rate(),
        bit_depth: props.bit_depth(),
        bitrate: props.audio_bitrate().or(props.overall_bitrate()),
        ..Track::default()
    };

    if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
        track.title = non_empty(tag.title());
        track.artist = non_empty(tag.artist());
        track.album = non_empty(tag.album());
        track.genre = non_empty(tag.genre());
        track.album_artist = tag
            .get_string(ItemKey::AlbumArtist)
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        track.track_no = tag.track();
        track.disc_no = tag.disk();
        track.year = tag.date().map(|d| d.year).or_else(|| {
            tag.get_string(ItemKey::Year)
                .and_then(|y| y.trim().get(..4))
                .and_then(|y| y.parse().ok())
        });
        track.gain_track = tag
            .get_string(ItemKey::ReplayGainTrackGain)
            .and_then(parse_gain)
            .or_else(|| tag.get_string(ItemKey::R128TrackGain).and_then(parse_r128));
        track.gain_album = tag
            .get_string(ItemKey::ReplayGainAlbumGain)
            .and_then(parse_gain)
            .or_else(|| tag.get_string(ItemKey::R128AlbumGain).and_then(parse_r128));
    }
    Ok(track)
}

/// Lyrics embedded in the file (plain or LRC-timed), if any.
pub fn read_lyrics(path: &Path) -> Result<Option<String>> {
    let tagged = lofty::read_from_path(path)?;
    Ok(tagged
        .tags()
        .iter()
        .find_map(|t| t.get_string(ItemKey::Lyrics).map(|s| s.trim().to_owned()))
        .filter(|s| !s.is_empty()))
}

fn set_or_remove(
    tag: &mut Tag,
    value: Option<&str>,
    set: fn(&mut Tag, String),
    remove: fn(&mut Tag),
) {
    match value {
        Some(v) if !v.is_empty() => set(tag, v.to_owned()),
        _ => remove(tag),
    }
}

/// Writes the editable fields of `track` (title, artist, album, album artist,
/// track and disc number, year, genre) to the file at `track.path`.
///
/// `None` removes the field from the file. Technical fields (duration, codec,
/// sample rate, ...) are ignored.
pub fn write_track(track: &Track) -> Result<()> {
    let path = &track.path;
    let mut tagged = lofty::read_from_path(path)?;
    let tag_type = tagged.primary_tag_type();
    if tagged.primary_tag().is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged.primary_tag_mut().ok_or_else(|| Error::Unsupported {
        path: path.clone(),
        reason: "file format does not support tags".into(),
    })?;

    set_or_remove(
        tag,
        track.title.as_deref(),
        Tag::set_title,
        Tag::remove_title,
    );
    set_or_remove(
        tag,
        track.artist.as_deref(),
        Tag::set_artist,
        Tag::remove_artist,
    );
    set_or_remove(
        tag,
        track.album.as_deref(),
        Tag::set_album,
        Tag::remove_album,
    );
    set_or_remove(
        tag,
        track.genre.as_deref(),
        Tag::set_genre,
        Tag::remove_genre,
    );
    match track.album_artist.as_deref() {
        Some(v) if !v.is_empty() => {
            tag.insert_text(ItemKey::AlbumArtist, v.to_owned());
        }
        _ => tag.remove_key(ItemKey::AlbumArtist),
    }
    match track.track_no {
        Some(n) => tag.set_track(n),
        None => tag.remove_track(),
    }
    match track.disc_no {
        Some(n) => tag.set_disk(n),
        None => tag.remove_disk(),
    }
    match track.year {
        Some(year) => tag.set_date(Timestamp {
            year,
            month: None,
            day: None,
            hour: None,
            minute: None,
            second: None,
        }),
        None => tag.remove_date(),
    }

    tag.save_to_path(path, WriteOptions::default())?;
    Ok(())
}

/// Cover art for a track.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cover {
    /// MIME type, for example `image/jpeg`.
    pub mime: String,
    pub data: Vec<u8>,
}

/// Image file names checked next to a track when it has no embedded cover.
pub const FOLDER_COVERS: &[&str] = &[
    "cover.jpg",
    "cover.jpeg",
    "cover.png",
    "folder.jpg",
    "folder.png",
    "front.jpg",
    "front.png",
];

fn mime_for(name: &str) -> &'static str {
    if name.ends_with(".png") {
        "image/png"
    } else {
        "image/jpeg"
    }
}

/// Returns the track's cover: the embedded front cover (or first picture),
/// otherwise a `cover.jpg`/`folder.jpg`-style image in the same folder.
pub fn read_cover(path: &Path) -> Result<Option<Cover>> {
    let tagged = lofty::read_from_path(path)?;
    for tag in tagged.tags() {
        let pics = tag.pictures();
        let pic = pics
            .iter()
            .find(|p| p.pic_type() == PictureType::CoverFront)
            .or_else(|| pics.first());
        if let Some(pic) = pic {
            let mime = pic
                .mime_type()
                .map_or("image/jpeg", |m| m.as_str())
                .to_owned();
            return Ok(Some(Cover {
                mime,
                data: pic.data().to_vec(),
            }));
        }
    }
    if let Some(dir) = path.parent() {
        for name in FOLDER_COVERS {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Ok(Some(Cover {
                    mime: mime_for(name).to_owned(),
                    data: std::fs::read(candidate)?,
                }));
            }
        }
    }
    Ok(None)
}

#[cfg(test)]
mod gain_tests {
    #[test]
    fn parses_gains() {
        assert_eq!(super::parse_gain("-7.32 dB"), Some(-732));
        assert_eq!(super::parse_gain("+1.5 dB"), Some(150));
        assert_eq!(super::parse_gain("0.00"), Some(0));
        assert_eq!(super::parse_gain("loud"), None);
        assert_eq!(super::parse_gain("-99 dB"), None);
        // R128: -2048 / 256 = -8 dB relative to -23 LUFS = -3 dB ReplayGain.
        assert_eq!(super::parse_r128("-2048"), Some(-300));
    }
}
