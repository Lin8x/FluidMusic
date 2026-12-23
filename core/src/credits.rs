//! Who a song is by, when its artist tag names more than one artist.
//!
//! "Jamie Paige, Tobuscus" is two artists, and the song belongs on both
//! their pages. But "Tyler, The Creator" and "Simon & Garfunkel" are one
//! each. [`Splitter::split`] tells them apart:
//!
//! - Files that list their artists one by one (several artist tags, or
//!   MusicBrainz Picard's `ARTISTS`) are taken at their word.
//! - "feat.", "ft.", "vs.", ";", " / " and commas always separate artists,
//!   except in well-known names and names people gave an artist themselves.
//! - "&", "+" and "x" are as common inside a band's name as between two
//!   artists, so they only separate artists when the library has songs by one
//!   of them alone.
//!
//! The browser library follows the same rules (apps/desktop's
//! lib/browserlib/credits.ts).

use std::collections::HashSet;

/// Separates the names in a stored artist tag whose file lists its artists
/// one by one: the tag's text first, then each name.
pub(crate) const LISTED: char = '\u{1f}';

/// Names with a comma, "&", "+" or "/" in them that are one artist.
const ONE_ARTIST: &[&str] = &[
    "blood, sweat & tears",
    "bob marley & the wailers",
    "crosby, stills & nash",
    "crosby, stills, nash & young",
    "dave dee, dozy, beaky, mick & tich",
    "derek & the dominos",
    "earth, wind & fire",
    "emerson, lake & palmer",
    "florence + the machine",
    "hootie & the blowfish",
    "invisible, inc.",
    "iron & wine",
    "kc & the sunshine band",
    "lambert, hendricks & ross",
    "medeski, martin & wood",
    "mumford & sons",
    "now, now",
    "oh, sleeper",
    "peter, bjorn & john",
    "peter, paul & mary",
    "portugal, the man",
    "simon & garfunkel",
    "sly & the family stone",
    "the good, the bad & the queen",
    "the mamas & the papas",
    "tyler, the creator",
    "up, bustle & out",
];

/// What can follow a comma without being another artist.
const SUFFIXES: &[&str] = &[
    "jr", "jr.", "sr", "sr.", "ii", "iii", "iv", "inc", "inc.", "ltd", "ltd.", "llc",
];

/// What follows "&" in one band's name: "Mumford & Sons", "Someone & Friends".
const BACKING: &[&str] = &[
    "sons",
    "friends",
    "co",
    "co.",
    "company",
    "orchestra",
    "band",
    "family",
    "crew",
];
const BACKING_STARTS: &[&str] = &["the ", "his ", "her ", "their "];

/// One artist in a credit, with the text around the name, so the pieces put
/// together read exactly like the tag.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Piece {
    pub before: String,
    pub name: String,
    pub after: String,
}

/// Puts pieces back together: "Jamie Paige (feat. Tobuscus)".
pub(crate) fn render(pieces: &[Piece]) -> String {
    pieces
        .iter()
        .flat_map(|p| [p.before.as_str(), &p.name, &p.after])
        .collect()
}

fn lower(s: &str) -> String {
    s.to_lowercase()
}

/// A name for looking up in [`ONE_ARTIST`]: "and" and "&" are the same.
fn one_artist_key(s: &str) -> String {
    lower(s)
        .replace(", and ", " & ")
        .replace(", & ", " & ")
        .replace(" and ", " & ")
}

/// A separator found in a text: where it starts and ends (in bytes).
type Sep = (usize, usize);

/// Finds every one of `words` (ASCII, lower case) in `text`, in order.
fn find_words(text: &str, words: &[&str]) -> Vec<Sep> {
    let hay = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < hay.len() {
        let hit = words.iter().find(|w| {
            hay.get(i..i + w.len())
                .is_some_and(|h| h.eq_ignore_ascii_case(w.as_bytes()))
        });
        match hit {
            Some(w) => {
                out.push((i, i + w.len()));
                i += w.len();
            }
            None => i += 1,
        }
    }
    out
}

/// Cuts `p` at `seps`. Text between names goes in front of the later name.
/// None when a cut would leave an empty name.
fn cut(p: &Piece, seps: &[Sep]) -> Option<Vec<Piece>> {
    let mut out: Vec<Piece> = Vec::new();
    let mut before = p.before.clone();
    let mut start = 0;
    let ends = seps.iter().copied().chain([(p.name.len(), p.name.len())]);
    for (s, e) in ends {
        let raw = &p.name[start..s];
        let name = raw.trim();
        if name.is_empty() {
            return None;
        }
        let lead = raw.len() - raw.trim_start().len();
        let trail = raw.trim_end().len();
        before.push_str(&raw[..lead]);
        out.push(Piece {
            before: std::mem::take(&mut before),
            name: name.to_owned(),
            after: String::new(),
        });
        before.push_str(&raw[trail..]);
        before.push_str(&p.name[s..e]);
        start = e;
    }
    if let Some(last) = out.last_mut() {
        last.after = before + &p.after;
    }
    Some(out)
}

/// "A feat. B", "A (ft. B)", "A; B", "A / B", "A vs. B".
fn cut_strong(raw: &str) -> Vec<Piece> {
    let whole = Piece {
        before: String::new(),
        name: raw.to_owned(),
        after: String::new(),
    };
    let seps = find_words(
        raw,
        &[
            " (feat. ",
            " (feat ",
            " (ft. ",
            " (ft ",
            " (featuring ",
            " (with ",
            " [feat. ",
            " [feat ",
            " [ft. ",
            " [ft ",
            " [featuring ",
            " feat. ",
            " feat ",
            " ft. ",
            " ft ",
            " featuring ",
            " vs. ",
            " vs ",
            ";",
            " / ",
        ],
    );
    if seps.is_empty() {
        return vec![whole];
    }
    let mut out = cut(&whole, &seps).unwrap_or_else(|| vec![whole]);
    // "(feat. B)": the bracket isn't part of B's name.
    let mut open = None;
    for p in &mut out {
        if let Some(b) = p.before.chars().find(|c| matches!(c, '(' | '[')) {
            open = Some(if b == '(' { ')' } else { ']' });
        }
        if let Some(name) = open.and_then(|c| p.name.strip_suffix(c))
            && !name.trim().is_empty()
        {
            p.after.insert_str(0, &p.name[name.trim_end().len()..]);
            p.name = name.trim_end().to_owned();
            open = None;
        }
    }
    out
}

/// Commas that can separate artists (not the one in "10,000 Maniacs").
fn commas(name: &str) -> Vec<Sep> {
    let b = name.as_bytes();
    find_words(name, &[","])
        .into_iter()
        .filter(|(s, e)| {
            let digit = |i: Option<usize>| i.and_then(|i| b.get(i)).is_some_and(u8::is_ascii_digit);
            !(digit(s.checked_sub(1)) && digit(Some(*e)))
        })
        .collect()
}

const WEAK: &[&str] = &[" & ", " + ", " x ", " \u{d7} "];

/// Tells the artists in a credit apart, knowing the whole library.
#[derive(Debug, Default)]
pub(crate) struct Splitter {
    /// Artists credited on their own somewhere (lower case).
    known: HashSet<String>,
    /// Names people gave an artist, which stay whole (lower case).
    named: HashSet<String>,
}

impl Splitter {
    /// Learns which artists there are from every credit in the library.
    /// `named` are the names people gave artists (merging or renaming them).
    pub fn new<'a>(
        credits: impl Iterator<Item = &'a str>,
        named: impl Iterator<Item = &'a str>,
    ) -> Self {
        let mut s = Self {
            known: HashSet::new(),
            named: named.map(lower).collect(),
        };
        let mut known = HashSet::new();
        for c in credits {
            // Nothing is known yet, so names joined by "&" stay together
            // here and say nothing about their halves.
            known.extend(s.split(c).into_iter().map(|p| lower(&p.name)));
        }
        known.extend(s.named.iter().cloned());
        s.known = known;
        s
    }

    fn is_one(&self, name: &str) -> bool {
        self.named.contains(&lower(name)) || ONE_ARTIST.contains(&one_artist_key(name).as_str())
    }

    /// The artists in a stored tag, in order. Never empty for a tag with text.
    pub fn split(&self, raw: &str) -> Vec<Piece> {
        if let Some((text, names)) = raw.split_once(LISTED) {
            return listed(text, &names.split(LISTED).collect::<Vec<_>>());
        }
        if self.is_one(raw) {
            return vec![Piece {
                before: String::new(),
                name: raw.to_owned(),
                after: String::new(),
            }];
        }
        cut_strong(raw)
            .into_iter()
            .flat_map(|p| self.cut_commas(p))
            .collect()
    }

    fn cut_commas(&self, p: Piece) -> Vec<Piece> {
        if self.is_one(&p.name) {
            return vec![p];
        }
        let seps = commas(&p.name);
        // Leave out commas inside one artist's name: from each start, the
        // longest run of parts that is one artist.
        let mut starts = vec![0];
        starts.extend(seps.iter().map(|s| s.1));
        let mut ends: Vec<usize> = seps.iter().map(|s| s.0).collect();
        ends.push(p.name.len());
        let mut keep = Vec::new();
        let mut i = 0;
        while i < starts.len() {
            let mut j = (i + 1..ends.len())
                .rev()
                .find(|&j| self.is_one(p.name[starts[i]..ends[j]].trim()))
                .unwrap_or(i);
            while j + 1 < ends.len()
                && SUFFIXES.contains(&lower(p.name[starts[j + 1]..ends[j + 1]].trim()).as_str())
            {
                j += 1;
            }
            if j < seps.len() {
                keep.push(seps[j]);
            }
            i = j + 1;
        }
        if keep.is_empty() {
            return self.cut_weak(p);
        }
        let Some(mut parts) = cut(&p, &keep) else {
            return vec![p];
        };
        let last = parts.pop();
        let mut parts: Vec<Piece> = parts.into_iter().flat_map(|p| self.cut_weak(p)).collect();
        // The end of a list: "A, B & C", "A, B and C", "A, B, and C".
        if let Some(last) = last {
            let lead = ["& ", "and "].iter().find(|w| {
                find_words(&last.name, &[w])
                    .first()
                    .is_some_and(|s| s.0 == 0)
            });
            let last = match lead {
                Some(w) => Piece {
                    before: format!("{}{}", last.before, &last.name[..w.len()]),
                    name: last.name[w.len()..].trim().to_owned(),
                    after: last.after,
                },
                None => last,
            };
            let and = find_words(&last.name, &[" & ", " and "]);
            let halves = match and.as_slice() {
                [_] if !self.is_one(&last.name) => cut(&last, &and),
                _ => None,
            };
            match halves {
                Some(h) if !BACKING.contains(&lower(&h[1].name).as_str()) => parts.extend(h),
                _ => parts.push(last),
            }
        }
        parts
    }

    fn cut_weak(&self, p: Piece) -> Vec<Piece> {
        let seps = find_words(&p.name, WEAK);
        if seps.is_empty() {
            return vec![p];
        }
        let Some(parts) = cut(&p, &seps) else {
            return vec![p];
        };
        let known = |x: &Piece| self.known.contains(&lower(&x.name));
        let backing = |x: &Piece| {
            let n = lower(&x.name);
            BACKING.contains(&n.as_str()) || BACKING_STARTS.iter().any(|s| n.starts_with(s))
        };
        if parts.iter().any(known) && parts.iter().skip(1).all(|x| known(x) || !backing(x)) {
            parts
        } else {
            vec![p]
        }
    }
}

/// The names a file lists one by one, found in its artist text when they're
/// all there in order, or joined with commas.
fn listed(text: &str, names: &[&str]) -> Vec<Piece> {
    let mut out: Vec<Piece> = Vec::new();
    let mut at = 0;
    for n in names {
        match text[at..].find(n) {
            Some(i) => {
                out.push(Piece {
                    before: text[at..at + i].to_owned(),
                    name: (*n).to_owned(),
                    after: String::new(),
                });
                at += i + n.len();
            }
            None => {
                return names
                    .iter()
                    .enumerate()
                    .map(|(i, n)| Piece {
                        before: if i > 0 { ", ".into() } else { String::new() },
                        name: (*n).to_owned(),
                        after: String::new(),
                    })
                    .collect();
            }
        }
    }
    if let Some(last) = out.last_mut() {
        text[at..].clone_into(&mut last.after);
    }
    out
}

/// How an artist tag is stored: its text, and the names when the file lists
/// them one by one.
pub(crate) fn stored(text: Option<&str>, names: &[String]) -> Option<String> {
    let text = text?.replace(LISTED, " ");
    if names.is_empty() {
        return Some(text);
    }
    Some(names.iter().fold(text, |mut s, n| {
        s.push(LISTED);
        s.push_str(n);
        s
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(library: &[&str], credit: &str) -> Vec<String> {
        let s = Splitter::new(library.iter().copied().chain([credit]), std::iter::empty());
        let p = s.split(credit);
        assert_eq!(
            render(&p),
            credit.split(LISTED).next().unwrap(),
            "reads like the tag"
        );
        p.into_iter().map(|p| p.name).collect()
    }

    #[test]
    fn separates_artists() {
        let two = ["Jamie Paige", "Tobuscus"];
        for c in [
            "Jamie Paige, Tobuscus",
            "Jamie Paige,Tobuscus",
            "Jamie Paige; Tobuscus",
            "Jamie Paige / Tobuscus",
            "Jamie Paige feat. Tobuscus",
            "Jamie Paige Ft. Tobuscus",
            "Jamie Paige (feat. Tobuscus)",
            "Jamie Paige [ft Tobuscus]",
            "Jamie Paige featuring Tobuscus",
            "Jamie Paige vs. Tobuscus",
        ] {
            assert_eq!(names(&[], c), two, "{c}");
        }
        for c in [
            "Ana, Björk & Çelik",
            "Ana, Björk and Çelik",
            "Ana, Björk, and Çelik",
            "Ana feat. Björk & Çelik, Ana",
        ] {
            let n = names(&["Björk"], c);
            assert_eq!(&n[..3], ["Ana", "Björk", "Çelik"], "{c}");
        }
        assert_eq!(names(&[], "Ana, The Weeknd"), ["Ana", "The Weeknd"]);
    }

    #[test]
    fn keeps_one_artist_whole() {
        for c in [
            "Jamie Paige",
            "Tyler, The Creator",
            "Earth, Wind & Fire",
            "Earth, Wind and Fire",
            "Peter, Paul and Mary",
            "Simon & Garfunkel",
            "10,000 Maniacs",
            "AC/DC",
            "Sammy Davis, Jr.",
            "Little Feat",
            "Okon & Vale",
            "Okon x Vale",
            ", ",
            "feat. Someone",
        ] {
            assert_eq!(names(&[], c), [c], "{c}");
        }
        assert_eq!(
            names(&[], "Ana, Tyler, The Creator, Earth, Wind & Fire"),
            ["Ana", "Tyler, The Creator", "Earth, Wind & Fire"]
        );
        assert_eq!(names(&["Okon"], "Okon & The Vales"), ["Okon & The Vales"]);
        assert_eq!(names(&["Okon"], "Okon & Friends"), ["Okon & Friends"]);
    }

    #[test]
    fn and_needs_an_artist_you_have() {
        assert_eq!(names(&["Okon"], "Okon & Vale"), ["Okon", "Vale"]);
        assert_eq!(names(&["Vale, Someone"], "Okon x Vale"), ["Okon", "Vale"]);
        assert_eq!(
            names(&["Okon", "The Vales"], "Okon & The Vales"),
            ["Okon", "The Vales"]
        );
    }

    #[test]
    fn names_people_gave_stay_whole() {
        let s = Splitter::new(["Foo, Bar"].into_iter(), ["Foo, Bar"].into_iter());
        assert_eq!(s.split("Foo, Bar").len(), 1);
        assert_eq!(s.split("Foo, Bar, Baz").len(), 2);
    }

    #[test]
    fn listed_names_are_taken_as_they_are() {
        let tag = |text: &str, names: &[&str]| {
            stored(
                Some(text),
                &names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>(),
            )
            .unwrap()
        };
        assert_eq!(
            names(&[], &tag("Foo, Bar with Baz", &["Foo, Bar", "Baz"])),
            ["Foo, Bar", "Baz"]
        );
        assert_eq!(names(&[], &tag("Foo, Bar", &["Foo, Bar"])), ["Foo, Bar"]);
        let p = listed("Foo and B.", &["Foo", "Baz"]);
        assert_eq!(render(&p), "Foo, Baz");
    }
}
