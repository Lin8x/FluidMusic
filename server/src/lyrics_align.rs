//! Timing lyrics to a song: lines up the words of lyrics that have no times
//! with words heard in the song, each with its time (from Whisper, or from
//! YouTube's automatic captions), and gives each line the time of its first
//! word that matched.

use crate::lyrics::{Cue, clean_cue, lrc_time};

/// A heard word and when it starts, in milliseconds.
#[derive(Debug, Clone, PartialEq)]
pub struct Word {
    pub ms: u64,
    pub w: String,
}

/// A word as it's compared: lower case, letters and digits only.
fn norm(w: &str) -> String {
    w.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn words_in(text: &str) -> Vec<String> {
    text.split(|c: char| c.is_whitespace() || c == '-' || c == '—')
        .map(norm)
        .filter(|w| !w.is_empty())
        .collect()
}

/// The words of timed captions, each with a time: a caption's words share
/// out the time until the next one (at most 6 s), in step.
pub fn words_of(cues: &[Cue]) -> Vec<Word> {
    let mut out = Vec::new();
    for (i, c) in cues.iter().enumerate() {
        let ws = words_in(&clean_cue(&c.text));
        if ws.is_empty() {
            continue;
        }
        let next = cues.get(i + 1).map(|n| n.ms).unwrap_or(c.ms + 3000);
        let span = next.saturating_sub(c.ms).clamp(200, 6000);
        let step = span / ws.len() as u64;
        for (j, w) in ws.into_iter().enumerate() {
            out.push(Word {
                ms: c.ms + step * j as u64,
                w,
            });
        }
    }
    out
}

/// How alike two words are, from 0 to 1 (edit distance against length).
fn alike(a: &str, b: &str) -> f32 {
    if a == b {
        return 1.0;
    }
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let n = a.len().max(b.len());
    if n == 0 {
        return 0.0;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != cb))
                .min(prev[j + 1] + 1)
                .min(cur[j] + 1);
        }
        prev = cur;
    }
    1.0 - prev[b.len()] as f32 / n as f32
}

/// The time of each line of `lines`, from the heard `words`, or None for
/// a line nothing matched. Lines are kept in order: a line never gets a
/// time before the line above it.
pub fn line_times(lines: &[String], words: &[Word]) -> Vec<Option<u64>> {
    // The lyrics' words, each with the line it's on.
    let mut lw: Vec<(usize, String)> = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        lw.extend(words_in(l).into_iter().map(|w| (i, w)));
    }
    let (n, m) = (lw.len(), words.len());
    let mut times = vec![None; lines.len()];
    if n == 0 || m == 0 {
        return times;
    }
    // Global alignment. Heard words left out cost little (Whisper hears
    // extra sounds, captions repeat), lyric words left out a bit more.
    const SKIP_HEARD: f32 = -0.3;
    const SKIP_LYRIC: f32 = -0.6;
    let score = |a: &str, b: &str| {
        let s = alike(a, b);
        if s >= 0.8 {
            2.0
        } else if s >= 0.55 {
            0.8
        } else {
            -1.0
        }
    };
    let w = m + 1;
    let mut dp = vec![0f32; (n + 1) * w];
    // 0 diagonal, 1 skip a lyric word, 2 skip a heard word.
    let mut from = vec![0u8; (n + 1) * w];
    for i in 1..=n {
        dp[i * w] = dp[(i - 1) * w] + SKIP_LYRIC;
        from[i * w] = 1;
    }
    for j in 1..=m {
        dp[j] = dp[j - 1] + SKIP_HEARD;
        from[j] = 2;
    }
    for i in 1..=n {
        for j in 1..=m {
            let d = dp[(i - 1) * w + j - 1] + score(&lw[i - 1].1, &words[j - 1].w);
            let up = dp[(i - 1) * w + j] + SKIP_LYRIC;
            let left = dp[i * w + j - 1] + SKIP_HEARD;
            let (best, f) = if d >= up && d >= left {
                (d, 0)
            } else if up >= left {
                (up, 1)
            } else {
                (left, 2)
            };
            dp[i * w + j] = best;
            from[i * w + j] = f;
        }
    }
    // Walk back: for each lyric word, the heard word it matched (if alike).
    let mut matched: Vec<Option<usize>> = vec![None; n];
    let (mut i, mut j) = (n, m);
    while i > 0 || j > 0 {
        match from[i * w + j] {
            0 if i > 0 && j > 0 => {
                if alike(&lw[i - 1].1, &words[j - 1].w) >= 0.55 {
                    matched[i - 1] = Some(j - 1);
                }
                i -= 1;
                j -= 1;
            }
            1 if i > 0 => i -= 1,
            _ if j > 0 => j -= 1,
            _ => i -= 1,
        }
    }
    // A line's time: its first matched word, less a little for each word
    // before it that didn't match.
    let mut k = 0;
    for (line, t) in times.iter_mut().enumerate() {
        let start = k;
        while k < n && lw[k].0 == line {
            k += 1;
        }
        let hit = (start..k).find_map(|x| matched[x].map(|h| (x - start, words[h].ms)));
        // Lines with only one weak word matched are guesses: leave them.
        let strong = (start..k)
            .filter(|&x| matched[x].is_some_and(|h| alike(&lw[x].1, &words[h].w) >= 0.8))
            .count();
        if let Some((before, ms)) = hit
            && (strong >= 1 || k - start == 1)
        {
            *t = Some(ms.saturating_sub(before as u64 * 300));
        }
    }
    // In order: drop a time that's before an earlier line's.
    let mut last = 0;
    for t in times.iter_mut() {
        if let Some(v) = *t {
            if v < last {
                *t = None;
            } else {
                last = v;
            }
        }
    }
    times
}

/// Fills the lines nothing matched in between the ones that did, spread
/// evenly; lines before the first or after the last are spaced 3 s apart.
pub fn fill(times: &[Option<u64>]) -> Vec<u64> {
    let known: Vec<(usize, u64)> = times
        .iter()
        .enumerate()
        .filter_map(|(i, t)| t.map(|t| (i, t)))
        .collect();
    let mut out = vec![0; times.len()];
    let Some(&(first, t0)) = known.first() else {
        return out;
    };
    for (i, o) in out.iter_mut().enumerate().take(first) {
        *o = t0.saturating_sub((first - i) as u64 * 3000);
    }
    for pair in known.windows(2) {
        let ((a, ta), (b, tb)) = (pair[0], pair[1]);
        for (x, o) in out.iter_mut().enumerate().take(b).skip(a) {
            *o = ta + (tb - ta) * (x - a) as u64 / (b - a) as u64;
        }
    }
    let &(last, tl) = known.last().expect("one known");
    for (i, o) in out.iter_mut().enumerate().skip(last) {
        *o = tl + (i - last) as u64 * 3000;
    }
    out
}

/// Lyrics with no times, timed to the heard `words`, as LRC text. Blank
/// lines (stanza breaks) are left out. None when too few lines matched to
/// trust the result.
pub fn time_lyrics(text: &str, words: &[Word]) -> Option<String> {
    let lines: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_owned)
        .collect();
    if lines.is_empty() {
        return None;
    }
    let times = line_times(&lines, words);
    let hits = times.iter().filter(|t| t.is_some()).count();
    // Fewer than 4 in 10 lines heard: probably not the same song or words.
    if hits * 10 < lines.len() * 4 {
        return None;
    }
    let all = fill(&times);
    Some(
        lines
            .iter()
            .zip(all)
            .map(|(l, t)| format!("{}{l}", lrc_time(t)))
            .collect::<Vec<_>>()
            .join("\n"),
    )
}

/// How many of `text`'s distinct words are among the heard words, 0 to 1:
/// whether a comment holds the words that are sung.
pub fn overlap(text: &str, heard: &[Word]) -> f32 {
    use std::collections::HashSet;
    let heard: HashSet<&str> = heard.iter().map(|w| w.w.as_str()).collect();
    let mine: HashSet<String> = words_in(text).into_iter().filter(|w| w.len() > 2).collect();
    if mine.is_empty() {
        return 0.0;
    }
    mine.iter().filter(|w| heard.contains(w.as_str())).count() as f32 / mine.len() as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heard(s: &[(u64, &str)]) -> Vec<Word> {
        s.iter()
            .flat_map(|(ms, t)| {
                t.split_whitespace().enumerate().map(move |(i, w)| Word {
                    ms: ms + i as u64 * 400,
                    w: norm(w),
                })
            })
            .collect()
    }

    #[test]
    fn times_lines_to_what_was_heard() {
        let lyrics = "Paper boats along the pier\nSalt is in the radio\n\nStatic bloom and silver light\nWe drift along the made-up tide";
        // Heard with mistakes, extra sounds and a missed word.
        let words = heard(&[
            (1000, "oh yeah"),
            (4200, "paper boat along the peer"),
            (9000, "salt is in the radio"),
            (15000, "mm"),
            (16500, "static bloom and silver lights"),
            (22000, "we drift along made up tide"),
        ]);
        let lrc = time_lyrics(lyrics, &words).unwrap();
        assert_eq!(
            lrc,
            "[00:04.20]Paper boats along the pier\n[00:09.00]Salt is in the radio\n[00:16.50]Static bloom and silver light\n[00:22.00]We drift along the made-up tide"
        );
    }

    #[test]
    fn a_repeated_chorus_gets_each_time() {
        let lyrics = "Here comes the chorus\nVerse words go here\nHere comes the chorus";
        let words = heard(&[
            (2000, "here comes the chorus"),
            (8000, "verse words go here"),
            (14000, "here comes the chorus"),
        ]);
        let t = line_times(
            &lyrics.lines().map(str::to_owned).collect::<Vec<_>>(),
            &words,
        );
        assert_eq!(t, vec![Some(2000), Some(8000), Some(14000)]);
    }

    #[test]
    fn fills_lines_nothing_matched() {
        assert_eq!(
            fill(&[None, Some(10_000), None, None, Some(16_000), None]),
            vec![7000, 10_000, 12_000, 14_000, 16_000, 19_000]
        );
    }

    #[test]
    fn other_words_are_not_timed() {
        let words = heard(&[(1000, "completely different song about nothing at all")]);
        assert_eq!(
            time_lyrics("Paper boats along the pier\nSalt is in the radio", &words),
            None
        );
    }

    #[test]
    fn spreads_caption_words() {
        let cues = vec![
            Cue {
                ms: 1000,
                text: "one two".into(),
            },
            Cue {
                ms: 3000,
                text: "[Music]".into(),
            },
            Cue {
                ms: 5000,
                text: "three".into(),
            },
        ];
        let w = words_of(&cues);
        assert_eq!(
            w.iter().map(|w| (w.ms, w.w.as_str())).collect::<Vec<_>>(),
            vec![(1000, "one"), (2000, "two"), (5000, "three")]
        );
        assert!(overlap("Three two one, and done", &w) > 0.5);
        assert!(overlap("Nothing like it here", &w) < 0.1);
    }
}
