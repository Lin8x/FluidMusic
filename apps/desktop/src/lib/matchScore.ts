// How well a search result matches what was typed, from 0 (nothing in
// common) to 1 (the title and artist are exactly the words typed). Search
// uses it to put the best match first across every source, and to fold away
// loose matches: free catalogues hold mostly Creative Commons music, so a
// search for a well-known song often returns only songs that share a word.
// Half-typed words, typos and words run together still match. The same rules
// as the server's core/src/matching.rs and Android's MatchScore.kt.

/** Versions that usually aren't what you mean, unless you typed the word. */
const VARIANTS = ['cover', 'karaoke', 'remix', 'instrumental', 'nightcore', 'slowed', 'reverb', 'sped', '8d', 'tribute', 'acapella', 'mashup', 'parody', 'reaction', 'tutorial', 'lesson'];

const LETTERS: Record<string, string> = { ø: 'o', ł: 'l', đ: 'd', æ: 'ae', œ: 'oe', ß: 'ss' };

const seen = new Map<string, string[]>();

/** Lower case, no accents, apostrophes or punctuation, split into words. */
export function words(s: string | null | undefined): string[] {
  if (!s) return [];
  const had = seen.get(s);
  if (had) return had;
  const out = s
    .normalize('NFKD')
    .replace(/[\p{M}'’‘`ʼ]/gu, '')
    .toLowerCase()
    .replace(/[øłđæœß]/g, (c) => LETTERS[c])
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  // The whole library is looked through on every key press in the browser-only app.
  if (seen.size > 50_000) seen.clear();
  seen.set(s, out);
  return out;
}

/** Words that don't decide a match. */
const FILLER = new Set(['the', 'a', 'an', 'and', 'by', 'feat', 'ft', 'official', 'video', 'audio', 'lyrics', 'lyric', 'hd', 'hq', 'music', 'mv', 'version', 'remastered', 'remaster']);

const typedWords = (q: string) => words(q).filter((w) => !FILLER.has(w));

/** How many letters are wrong, missing, extra or swapped with their neighbour; more than `max` gives Infinity. */
function typos(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return Infinity;
  let before: number[] = [];
  let above = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(above[j] + 1, row[j - 1] + 1, above[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return Infinity;
    before = above;
    above = row;
  }
  return above[b.length] <= max ? above[b.length] : Infinity;
}

/** How sure it is that the typed word `w` means `h`, from 0 to 1. `last` is the word still being typed, so its beginning is enough. */
function near(w: string, h: string, last: boolean, fuzzy: boolean): number {
  if (w === h) return 1;
  if (h.startsWith(w) && (last || w.length >= 4)) return w.length >= 2 ? 0.9 : 0.8;
  if (h.length >= 4 && w.startsWith(h)) return 0.85;
  // A different number is a different song: "1999" isn't a slip for "1989".
  if (!fuzzy || w.length < 4 || h.length < 3 || /[0-9]/.test(w)) return 0;
  const n = typos(w, h, w.length >= 8 ? 2 : 1);
  if (n === 1 && w.length > 4) return 0.85;
  if (n < Infinity) return 0.75;
  if (last && w.length >= 5 && h.length > w.length && typos(w, h.slice(0, w.length), 1) <= 1) return 0.75;
  return 0;
}

/** Words run together or split up: "daftpunk", "mid night". */
function nearJoined(w: string, h: string, last: boolean, fuzzy: boolean): number {
  if (w.length < 4 || h.length < 4) return 0;
  if (w === h) return 0.95;
  if (w.length < 6) return 0;
  return (last && h.startsWith(w)) || (fuzzy && typos(w, h, 1) <= 1) ? 0.8 : 0;
}

/** How well each typed word is found in `have`, and each of `have` in what was typed. */
function coverage(q: string[], have: string[], fuzzy: boolean): [number[], number[]] {
  const found = q.map(() => 0);
  const covered = have.map(() => 0);
  const end = q.length - 1;
  q.forEach((w, i) => {
    // One letter on its own says too little to be the start of a word.
    const open = i === end && (w.length > 1 || q.length > 1);
    have.forEach((h, j) => {
      const s = near(w, h, open, fuzzy);
      found[i] = Math.max(found[i], s);
      covered[j] = Math.max(covered[j], s);
      if (j + 1 === have.length) return;
      const two = nearJoined(w, h + have[j + 1], i === end, fuzzy);
      found[i] = Math.max(found[i], two);
      covered[j] = Math.max(covered[j], two);
      covered[j + 1] = Math.max(covered[j + 1], two);
    });
    if (i === end) return;
    have.forEach((h, j) => {
      const s = nearJoined(w + q[i + 1], h, i + 1 === end, fuzzy);
      found[i] = Math.max(found[i], s);
      found[i + 1] = Math.max(found[i + 1], s);
      covered[j] = Math.max(covered[j], s);
    });
  });
  return [found, covered];
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);

export function matchScore(query: string, title: string | null | undefined, artist?: string | null, fuzzy = true): number {
  const q = typedWords(query);
  if (!q.length) return 0;
  const tw = words(title);
  const aw = words(artist);
  const [inTitle, titleCovered] = coverage(q, tw, fuzzy);
  const [inArtist, artistCovered] = coverage(q, aw, fuzzy);
  // How much of what was typed is in the result.
  let score = mean(q.map((_, i) => Math.max(inTitle[i], inArtist[i]))) ?? 0;
  // How much of the title is what was typed: "Midnight City" beats "Midnight
  // City Lights Tour Vlog". The artist's name in the title ("Mira Vale -
  // Harbor Lights") doesn't count against it.
  const core = (skipArtist: boolean) => mean(titleCovered.filter((_, i) => !FILLER.has(tw[i]) && !(skipArtist && aw.includes(tw[i]))));
  const c = core(true) ?? core(false);
  if (c != null) score = score * 0.75 + c * 0.25;
  // Only an artist was typed: every song by them is what you mean.
  if (inArtist.every((s) => s > 0)) {
    const whole = mean(artistCovered.filter((_, i) => !FILLER.has(aw[i]))) ?? 0;
    score = Math.max(score, (mean(inArtist) ?? 0) * (0.6 + 0.3 * whole));
  }
  // A cover, remix or karaoke version you didn't ask for drops well down.
  if (VARIANTS.some((v) => (tw.includes(v) || aw.includes(v)) && !q.includes(v))) score *= 0.6;
  return Math.max(0, Math.min(1, score));
}

/** Whether what was typed is this whole name, give or take a typo ("mira vael" is Mira Vale, "mira" isn't). */
export function isName(query: string, name: string | null | undefined): boolean {
  const q = typedWords(query);
  const n = words(name).filter((w) => !FILLER.has(w));
  if (!q.length || !n.length) return false;
  return coverage(q, n, true).every((side) => side.every((s) => s > 0));
}

/** Whether every typed word is somewhere in `text`, give or take a typo. */
export function hasWords(query: string, text: string | null | undefined): boolean {
  const q = typedWords(query);
  return q.length > 0 && coverage(q, words(text), true)[0].every((s) => s > 0);
}

/**
 * The rows that match what was typed, best first, as the server's library
 * search finds them: everything typed is in the title, artist or `more` (the
 * album). `fuzzy` allows typos, and one wrong word out of four or more.
 */
export function findRows<T>(rows: T[], query: string, of: (row: T) => { title: string | null; artist?: string | null; more?: string | null }, fuzzy: boolean): T[] {
  const typed = query.trim().toLowerCase();
  if (!typed) return [];
  const q = typedWords(typed);
  const out: { row: T; n: number }[] = [];
  for (const row of rows) {
    const { title, artist, more } = of(row);
    const fields = [title, artist, more];
    // Exactly what was typed always counts, even inside a word.
    let n = fields.some((f) => f?.toLowerCase().includes(typed)) ? 0.5 : 0;
    if (q.length) {
      const sides = fields.map((f) => coverage(q, words(f), fuzzy)[0]);
      const found = q.map((_, i) => Math.max(...sides.map((s) => s[i])));
      if (found.filter((s) => s === 0).length <= (fuzzy && q.length >= 4 ? 1 : 0)) {
        n = Math.max(n, matchScore(typed, title, artist, fuzzy), (mean(found) ?? 0) * 0.5);
      }
    }
    if (n > 0) out.push({ row, n: Math.round(n * 50) });
  }
  return out.sort((a, b) => b.n - a.n).map((x) => x.row);
}

/** At or above this, a result is a close match; below, it's folded away. */
export const CLOSE = 0.6;
