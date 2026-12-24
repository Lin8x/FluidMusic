//! How well a song, album or artist matches what was typed in search.
//!
//! People search with half-typed words, typos, words run together, missing
//! accents and apostrophes, and with a title and an artist in one go. The
//! same rules are in the apps (`matchScore.ts`, `MatchScore.kt`), for results
//! that don't come from the server; keep them the same.

use unicode_normalization::UnicodeNormalization;

/// At or above this a result is a close match; the apps fold away the rest.
pub const CLOSE: f64 = 0.6;

/// Versions that usually aren't what you mean, unless you typed the word.
const VARIANTS: [&str; 16] = [
    "cover",
    "karaoke",
    "remix",
    "instrumental",
    "nightcore",
    "slowed",
    "reverb",
    "sped",
    "8d",
    "tribute",
    "acapella",
    "mashup",
    "parody",
    "reaction",
    "tutorial",
    "lesson",
];

/// Words that don't decide a match.
const FILLER: [&str; 19] = [
    "the",
    "a",
    "an",
    "and",
    "by",
    "feat",
    "ft",
    "official",
    "video",
    "audio",
    "lyrics",
    "lyric",
    "hd",
    "hq",
    "music",
    "mv",
    "version",
    "remastered",
    "remaster",
];

type Word = Vec<char>;

/// Lower case, no accents, apostrophes or punctuation, split into words.
pub fn words(s: &str) -> Vec<String> {
    if s.is_ascii() && !s.contains(['&', '\'', '`']) {
        // Most names, and much quicker: a search looks at the whole library.
        return s
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|w| !w.is_empty())
            .map(str::to_ascii_lowercase)
            .collect();
    }
    let mut out = vec![String::new()];
    for c in s.nfkd() {
        match c {
            '\'' | '’' | '‘' | '`' | 'ʼ' => continue,
            '&' => {
                out.push("and".into());
                out.push(String::new());
                continue;
            }
            _ => {}
        }
        if unicode_normalization::char::is_combining_mark(c) {
            continue;
        }
        if !c.is_alphanumeric() {
            out.push(String::new());
            continue;
        }
        let Some(w) = out.last_mut() else { continue };
        for l in c.to_lowercase() {
            match l {
                'ø' => w.push('o'),
                'ł' => w.push('l'),
                'đ' => w.push('d'),
                'æ' => w.push_str("ae"),
                'œ' => w.push_str("oe"),
                'ß' => w.push_str("ss"),
                l if unicode_normalization::char::is_combining_mark(l) => {}
                l => w.push(l),
            }
        }
    }
    out.retain(|w| !w.is_empty());
    out
}

fn split(s: &str) -> Vec<Word> {
    words(s).iter().map(|w| w.chars().collect()).collect()
}

fn is_one_of(w: &Word, list: &[&str]) -> bool {
    list.iter().any(|f| f.chars().eq(w.iter().copied()))
}

/// How many letters are wrong, missing, extra or swapped with their
/// neighbour, or `None` when it's more than `max`.
fn typos(a: &[char], b: &[char], max: usize) -> Option<usize> {
    if a.len().abs_diff(b.len()) > max {
        return None;
    }
    let mut before: Vec<usize> = Vec::new();
    let mut above: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut row = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            let same = usize::from(a[i - 1] != b[j - 1]);
            row[j] = (above[j] + 1).min(row[j - 1] + 1).min(above[j - 1] + same);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                row[j] = row[j].min(before[j - 2] + 1);
            }
        }
        if row.iter().min().is_some_and(|m| *m > max) {
            return None;
        }
        before = std::mem::replace(&mut above, row);
    }
    above.last().copied().filter(|n| *n <= max)
}

/// How sure it is that the typed word `w` means `h`, from 0 to 1. `last` is
/// the word still being typed, so its beginning is enough.
fn near(w: &[char], h: &[char], last: bool, fuzzy: bool) -> f64 {
    if w == h {
        return 1.0;
    }
    if h.starts_with(w) && (last || w.len() >= 4) {
        return if w.len() >= 2 { 0.9 } else { 0.8 };
    }
    if h.len() >= 4 && w.starts_with(h) {
        return 0.85;
    }
    // A different number is a different song: "1999" isn't a slip for "1989".
    if !fuzzy || w.len() < 4 || h.len() < 3 || w.iter().any(char::is_ascii_digit) {
        return 0.0;
    }
    let max = if w.len() >= 8 { 2 } else { 1 };
    match typos(w, h, max) {
        Some(1) if w.len() > 4 => return 0.85,
        Some(_) => return 0.75,
        None => {}
    }
    if last && w.len() >= 5 && h.len() > w.len() && typos(w, &h[..w.len()], 1).is_some() {
        return 0.75;
    }
    0.0
}

/// Words run together or split up: "daftpunk", "mid night".
fn near_joined(w: &[char], h: &[char], last: bool, fuzzy: bool) -> f64 {
    if w.len() < 4 || h.len() < 4 {
        0.0
    } else if w == h {
        0.95
    } else if w.len() < 6 {
        0.0
    } else if (last && h.starts_with(w)) || (fuzzy && typos(w, h, 1).is_some()) {
        0.8
    } else {
        0.0
    }
}

/// How well each typed word is found in `have`, and each of `have` in what
/// was typed.
fn coverage(q: &[Word], have: &[Word], fuzzy: bool) -> (Vec<f64>, Vec<f64>) {
    let (mut found, mut covered) = (vec![0f64; q.len()], vec![0f64; have.len()]);
    let last = |i: usize| i + 1 == q.len();
    for (i, w) in q.iter().enumerate() {
        // One letter on its own says too little to be the start of a word.
        let open = last(i) && (w.len() > 1 || q.len() > 1);
        for (j, h) in have.iter().enumerate() {
            let s = near(w, h, open, fuzzy);
            found[i] = found[i].max(s);
            covered[j] = covered[j].max(s);
        }
        for (j, pair) in have.windows(2).enumerate() {
            let s = near_joined(w, &pair.concat(), last(i), fuzzy);
            found[i] = found[i].max(s);
            covered[j] = covered[j].max(s);
            covered[j + 1] = covered[j + 1].max(s);
        }
    }
    for (i, pair) in q.windows(2).enumerate() {
        let w = pair.concat();
        for (j, h) in have.iter().enumerate() {
            let s = near_joined(&w, h, last(i + 1), fuzzy);
            found[i] = found[i].max(s);
            found[i + 1] = found[i + 1].max(s);
            covered[j] = covered[j].max(s);
        }
    }
    (found, covered)
}

fn mean(v: impl Iterator<Item = f64>) -> Option<f64> {
    let (mut sum, mut n) = (0.0, 0.0);
    for x in v {
        sum += x;
        n += 1.0;
    }
    (n > 0.0).then_some(sum / n)
}

/// What was typed, ready to be compared with many songs.
#[derive(Debug, Clone)]
pub struct Query {
    words: Vec<Word>,
}

impl Query {
    pub fn new(typed: &str) -> Self {
        let mut words = split(typed);
        words.retain(|w| !is_one_of(w, &FILLER));
        Self { words }
    }

    /// From 0 (nothing in common) to 1 (exactly the title and artist typed).
    pub fn score(&self, title: &str, artist: &str) -> f64 {
        self.score_with(title, artist, true)
    }

    fn score_with(&self, title: &str, artist: &str, fuzzy: bool) -> f64 {
        let q = &self.words;
        if q.is_empty() {
            return 0.0;
        }
        let (title, artist) = (split(title), split(artist));
        let (in_title, title_covered) = coverage(q, &title, fuzzy);
        let (in_artist, artist_covered) = coverage(q, &artist, fuzzy);
        // How much of what was typed is in the result.
        let found = mean(in_title.iter().zip(&in_artist).map(|(a, b)| a.max(*b)));
        let mut score = found.unwrap_or(0.0);
        // How much of the title is what was typed: "Midnight City" beats
        // "Midnight City Lights Tour Vlog". The artist's name in the title
        // ("Mira Vale - Harbor Lights") doesn't count against it.
        let core = |skip_artist: bool| {
            mean(
                title
                    .iter()
                    .zip(&title_covered)
                    .filter(|(w, _)| !is_one_of(w, &FILLER) && !(skip_artist && artist.contains(w)))
                    .map(|(_, c)| *c),
            )
        };
        if let Some(c) = core(true).or_else(|| core(false)) {
            score = score * 0.75 + c * 0.25;
        }
        // Only an artist was typed: every song by them is what you mean.
        if in_artist.iter().all(|s| *s > 0.0) {
            let whole = mean(
                artist
                    .iter()
                    .zip(&artist_covered)
                    .filter(|(w, _)| !is_one_of(w, &FILLER))
                    .map(|(_, c)| *c),
            );
            let sure = mean(in_artist.iter().copied()).unwrap_or(0.0);
            score = score.max(sure * (0.6 + 0.3 * whole.unwrap_or(0.0)));
        }
        // A cover, remix or karaoke version you didn't ask for drops well down.
        let other = |w: &Word| is_one_of(w, &VARIANTS) && !q.contains(w);
        if title.iter().chain(&artist).any(other) {
            score *= 0.6;
        }
        score.clamp(0.0, 1.0)
    }

    /// For the library: the score when everything typed is somewhere in the
    /// title, the artist or `more` (the album), `None` when it isn't.
    /// `fuzzy` allows typos, and one wrong word out of four or more.
    pub fn find(&self, title: &str, artist: &str, more: &str, fuzzy: bool) -> Option<f64> {
        let q = &self.words;
        if q.is_empty() {
            return None;
        }
        let mut found = vec![0f64; q.len()];
        for field in [title, artist, more] {
            for (f, s) in found.iter_mut().zip(coverage(q, &split(field), fuzzy).0) {
                *f = f.max(s);
            }
        }
        let missing = found.iter().filter(|s| **s == 0.0).count();
        if missing > usize::from(fuzzy && q.len() >= 4) {
            return None;
        }
        let anywhere = mean(found.into_iter()).unwrap_or(0.0);
        Some(self.score_with(title, artist, fuzzy).max(anywhere * 0.5))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn score(q: &str, title: &str, artist: &str) -> f64 {
        Query::new(q).score(title, artist)
    }

    #[test]
    fn splits_words() {
        assert_eq!(
            words("Béla’s Söng — Live! & Løud"),
            ["belas", "song", "live", "and", "loud"]
        );
        assert!(words(" -- ").is_empty());
    }

    #[test]
    fn typos_and_half_typed_words_are_close() {
        for q in [
            "harbor lights",
            "harbr lights",
            "habror ligths",
            "harbor lig",
            "harborlights",
            "harbor lights mira vael",
            "mira vale harbor",
            "harbour lights",
        ] {
            let s = score(q, "Harbor Lights", "Mira Vale");
            assert!(s >= CLOSE, "{q}: {s}");
        }
        assert!(score("dont look down", "Don't Look Down", "Okon") > 0.95);
        assert!(score("mid night train", "Midnight Train", "Okon") > 0.9);
        assert!(score("bela", "Quiet", "Béla") > 0.85);
    }

    #[test]
    fn other_songs_are_not() {
        assert!(score("harbor lights mira vale", "Harbor Rain", "Someone") < CLOSE);
        assert_eq!(score("harbor lights", "Sunrise", "Nobody"), 0.0);
        // Short words and numbers have to be right.
        assert_eq!(score("1999", "1989", "Okon"), 0.0);
        assert_eq!(score("sun", "Son", "Okon"), 0.0);
        assert_eq!(score("the", "The", ""), 0.0);
    }

    #[test]
    fn better_matches_score_higher() {
        let right = score("harbor lights", "Harbor Lights", "Mira Vale");
        assert!(right > score("harbr lights", "Harbor Lights", "Mira Vale"));
        assert!(
            right
                > score(
                    "harbor lights",
                    "Harbor Lights Tour Diary Part 3",
                    "Mira Vale"
                )
        );
        assert!(right > score("harbor lights", "Harbor Lights (Karaoke)", "Mira Vale"));
        // The artist's name in a video's title doesn't count against it.
        assert_eq!(
            right,
            score("harbor lights", "Mira Vale - Harbor Lights", "Mira Vale")
        );
        // An artist's own songs beat ones that only mention them.
        assert!(
            score("mira vale", "Harbor Lights", "Mira Vale")
                > score("mira vale", "Songs like Mira Vale and more", "Someone")
        );
    }

    #[test]
    fn finds_in_the_library_only_when_everything_typed_is_there() {
        let find = |q: &str, fuzzy| Query::new(q).find("Harbor Lights", "Mira Vale", "Salt", fuzzy);
        assert!(find("mira harbor salt", false).is_some());
        assert!(find("harbr", false).is_none());
        assert!(find("harbr", true).is_some());
        assert!(find("harbor sunrise", true).is_none());
        assert!(find("mira vale harbor lights xyzzy", true).is_some());
        assert!(find("", true).is_none());
    }
}
