//! Whether a song from the internet is one the library already has, so a
//! download never files a second copy. The same rules as the apps'
//! `owned.ts` and `Owned.kt`, which use them to show "In your library"
//! instead of a Save button.
//!
//! A song is already there when one of the library's songs came from the same
//! page (the same YouTube video or SoundCloud track), or has the same name by
//! the same artist at about the same length. Words like "Official Video" or
//! "Remastered" don't make a different song; "Live", "Remix" or "Acoustic" do.

use fluidmusic_core::db::TrackRow;

/// Folds common accented letters and lower-cases.
fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars().flat_map(char::to_lowercase) {
        let r = match c {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' => "a",
            'ç' | 'ć' | 'č' => "c",
            'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ę' | 'ě' => "e",
            'ì' | 'í' | 'î' | 'ï' | 'ī' => "i",
            'ñ' | 'ń' | 'ň' => "n",
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ő' => "o",
            'ù' | 'ú' | 'û' | 'ü' | 'ū' | 'ů' | 'ű' => "u",
            'ý' | 'ÿ' => "y",
            'ś' | 'š' => "s",
            'ź' | 'ż' | 'ž' => "z",
            'ł' => "l",
            'ř' => "r",
            'ß' => "ss",
            'æ' => "ae",
            'œ' => "oe",
            _ => {
                out.push(c);
                continue;
            }
        };
        out.push_str(r);
    }
    out
}

/// Words alone (letters and digits), one space between.
fn words(s: &str) -> String {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

const NOISE: &[&str] = &[
    "official",
    "music",
    "video",
    "audio",
    "lyric",
    "lyrics",
    "visualizer",
    "visualiser",
    "hd",
    "hq",
    "4k",
    "1080p",
    "720p",
    "explicit",
    "clean",
    "mv",
    "m",
    "v",
    "remaster",
    "remastered",
    "full",
    "song",
    "single",
    "topic",
    "vevo",
    "color",
    "coded",
    "with",
    "ft",
    "feat",
    "prod",
    "by",
    "from",
];

/// Whether brackets holding these words can be dropped.
fn only_noise(inner: &str) -> bool {
    words(inner)
        .split(' ')
        .filter(|w| !w.is_empty())
        .all(|w| NOISE.contains(&w) || w.chars().all(|c| c.is_ascii_digit()))
}

/// A title without its guests: "Low Tide (feat. Okon)" and "Low Tide" are one song.
pub fn plain_title(title: &str) -> String {
    let guests = |inner: &str, words: &[&str]| {
        let first = inner.trim_start().split([' ', '.']).next();
        first.is_some_and(|w| words.contains(&w))
    };
    let mut t = title.to_owned();
    let mut from = 0;
    // "(feat. Okon)" or "[with Okon]", wherever it is.
    while let Some(i) = t[from..].find(['(', '[']).map(|i| from + i) {
        let close = if t[i..].starts_with('(') { ')' } else { ']' };
        let Some(j) = t[i..].find(close).map(|j| i + j) else {
            break;
        };
        let inner = t[i + 1..j].to_ascii_lowercase();
        if guests(&inner, &["feat", "ft", "featuring", "with"]) {
            let start = t[..i].trim_end().len();
            t.replace_range(start..=j, "");
            from = start;
        } else {
            from = j;
        }
    }
    // "Low Tide ft. Okon" without brackets.
    let low = t.to_ascii_lowercase();
    if let Some(i) = [" feat ", " feat. ", " ft ", " ft. "]
        .iter()
        .filter_map(|w| low.find(w))
        .min()
    {
        t.truncate(i);
    }
    t.trim().to_owned()
}

/// A song's name for comparing.
pub fn song_key(title: &str) -> String {
    let t = fold(title);
    // Drops "(Official Video)" or "[HD]", keeps "(Live)".
    let mut out = String::with_capacity(t.len());
    let mut rest = t.as_str();
    while let Some(i) = rest.find(['(', '[']) {
        out.push_str(&rest[..i]);
        let close = if rest[i..].starts_with('(') { ')' } else { ']' };
        match rest[i + 1..].find(close) {
            Some(j) => {
                let inner = &rest[i + 1..i + 1 + j];
                if !only_noise(inner) {
                    out.push(' ');
                    out.push_str(inner);
                }
                out.push(' ');
                rest = &rest[i + 2 + j..];
            }
            None => {
                out.push_str(&rest[i..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    // "- 2011 Remaster", "- Official Video" at the end.
    if let Some(i) = out.rfind(" - ")
        && only_noise(&out[i + 3..])
    {
        out.truncate(i);
    }
    words(&out)
}

/// An artist's name for comparing, without " - Topic" and "VEVO".
pub fn artist_key(artist: &str) -> String {
    let mut a = fold(artist).replace('&', " and ");
    let trimmed = a.trim_end().to_owned();
    a = trimmed;
    for end in [" - topic", "-topic", "vevo"] {
        if let Some(s) = a.strip_suffix(end) {
            a = s.trim_end().to_owned();
        }
    }
    words(&a)
}

/// The same page however its address is written: a YouTube video's id, or
/// the host and path.
pub fn source_key(url: &str) -> Option<String> {
    if let Some(id) = crate::source::youtube_id_of(url) {
        return Some(format!("youtube:{id}"));
    }
    let u = reqwest::Url::parse(url.trim()).ok()?;
    let host = u.host_str()?.to_ascii_lowercase();
    let host = ["www.", "m.", "music."]
        .iter()
        .find_map(|p| host.strip_prefix(p))
        .unwrap_or(&host)
        .to_owned();
    Some(format!(
        "{host}{}",
        u.path().trim_end_matches('/').to_lowercase()
    ))
}

/// Whether two artist names are the same artist ("Björk" and "Björk & Thom Yorke" count).
pub fn same_artist(a: &str, b: &str) -> bool {
    let (x, y) = (artist_key(a), artist_key(b));
    if x.is_empty() || y.is_empty() {
        return false;
    }
    x == y
        || format!(" {x} ").contains(&format!(" {y} "))
        || format!(" {y} ").contains(&format!(" {x} "))
}

/// The library's copy of a song: from the same page, or the same name by the
/// same artist at about the same length (0 when not known).
pub fn find<'a>(
    library: &'a [TrackRow],
    source: Option<&str>,
    title: &str,
    artist: &str,
    duration_ms: u64,
) -> Option<&'a TrackRow> {
    if let Some(key) = source.and_then(source_key)
        && let Some(t) = library.iter().find(|t| {
            t.track
                .source
                .as_deref()
                .and_then(source_key)
                .is_some_and(|k| k == key)
        })
    {
        return Some(t);
    }
    let name = song_key(title);
    if name.is_empty() || artist.trim().is_empty() {
        return None;
    }
    library.iter().find(|t| {
        let theirs = t
            .track
            .artist
            .as_deref()
            .or(t.track.album_artist.as_deref())
            .unwrap_or_default();
        t.track
            .title
            .as_deref()
            .is_some_and(|x| song_key(x) == name)
            && same_artist(theirs, artist)
            && (duration_ms == 0
                || t.track.duration_ms == 0
                || t.track.duration_ms.abs_diff(duration_ms) <= 45_000)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: i64, title: &str, artist: &str, ms: u64, source: Option<&str>) -> TrackRow {
        TrackRow {
            id,
            album_id: None,
            artist_id: None,
            artists: Vec::new(),
            track: fluidmusic_core::tags::Track {
                title: Some(title.into()),
                artist: Some(artist.into()),
                duration_ms: ms,
                source: source.map(Into::into),
                ..Default::default()
            },
        }
    }

    #[test]
    fn names_without_the_noise() {
        assert_eq!(
            song_key("Midnight Bloom (Official Video)"),
            "midnight bloom"
        );
        assert_eq!(
            song_key("Midnight Bloom [HD] - 2011 Remaster"),
            "midnight bloom"
        );
        assert_eq!(song_key("Midnight Bloom (Live)"), "midnight bloom live");
        assert_eq!(song_key("Jóga"), "joga");
        assert_eq!(artist_key("Paper Lanterns - Topic"), "paper lanterns");
        assert_eq!(artist_key("PaperLanternsVEVO"), "paperlanterns");
    }

    #[test]
    fn titles_without_the_guests() {
        assert_eq!(
            plain_title("Low Tide (feat. Okon) [Live]"),
            "Low Tide [Live]"
        );
        assert_eq!(plain_title("Low Tide ft. Okon"), "Low Tide");
        assert_eq!(plain_title("Gifted"), "Gifted");
        assert_eq!(plain_title("With You"), "With You");
    }

    #[test]
    fn same_page_any_address() {
        assert_eq!(
            source_key("https://youtu.be/abcdefghijk"),
            source_key("https://www.youtube.com/watch?v=abcdefghijk&t=3")
        );
        assert_eq!(
            source_key("https://m.soundcloud.com/a/b/"),
            source_key("https://soundcloud.com/a/b?in=x")
        );
    }

    #[test]
    fn finds_the_copy_you_have() {
        let lib = vec![
            row(1, "Midnight Bloom", "Paper Lanterns", 200_000, None),
            row(
                2,
                "Other",
                "Someone",
                100_000,
                Some("https://www.youtube.com/watch?v=abcdefghijk"),
            ),
        ];
        let by_page = find(&lib, Some("https://youtu.be/abcdefghijk"), "x", "y", 0);
        assert_eq!(by_page.map(|t| t.id), Some(2));
        let by_name = find(
            &lib,
            None,
            "Midnight Bloom (Official Audio)",
            "Paper Lanterns - Topic",
            205_000,
        );
        assert_eq!(by_name.map(|t| t.id), Some(1));
        // A live version, another artist or a much longer recording is another song.
        assert!(
            find(
                &lib,
                None,
                "Midnight Bloom (Live)",
                "Paper Lanterns",
                200_000
            )
            .is_none()
        );
        assert!(find(&lib, None, "Midnight Bloom", "Other Band", 200_000).is_none());
        assert!(find(&lib, None, "Midnight Bloom", "Paper Lanterns", 600_000).is_none());
    }
}
