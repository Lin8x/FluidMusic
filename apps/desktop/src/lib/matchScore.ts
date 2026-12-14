// How well a search result matches what was typed, from 0 (nothing in
// common) to 1 (the title and artist are exactly the words typed). Search
// uses it to put the best match first across every source, and to fold away
// loose matches: free catalogues hold mostly Creative Commons music, so a
// search for a well-known song often returns only songs that share a word.

/** Versions that usually aren't what you mean, unless you typed the word. */
const VARIANTS = ['cover', 'karaoke', 'remix', 'instrumental', 'nightcore', 'slowed', 'reverb', 'sped', '8d', 'tribute', 'acapella', 'mashup', 'parody', 'reaction', 'tutorial', 'lesson'];

/** Lower case, no accents or punctuation, one space between words. */
export function words(s: string | null | undefined): string[] {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** Words that don't decide a match. */
const FILLER = new Set(['the', 'a', 'an', 'and', 'by', 'feat', 'ft', 'official', 'video', 'audio', 'lyrics', 'lyric', 'hd', 'hq', 'music', 'mv', 'version', 'remastered', 'remaster']);

export function matchScore(query: string, title: string | null | undefined, artist?: string | null): number {
  const q = words(query).filter((w) => !FILLER.has(w));
  if (!q.length) return 0;
  const tw = words(title);
  const aw = words(artist);
  const have = new Set([...tw, ...aw]);
  // How much of what was typed is in the result.
  const found = q.filter((w) => have.has(w) || [...have].some((h) => h.length > 3 && w.length > 3 && (h.startsWith(w) || w.startsWith(h)))).length;
  let score = found / q.length;
  // How much of the title is what was typed: "Midnight City" beats "Midnight City Lights Tour Vlog".
  const core = tw.filter((w) => !FILLER.has(w));
  if (core.length) {
    const qs = new Set(q);
    const titleCovered = core.filter((w) => qs.has(w)).length / core.length;
    score = score * 0.75 + titleCovered * 0.25;
  }
  // A cover, remix or karaoke version you didn't ask for drops well down.
  const typed = new Set(q);
  if (VARIANTS.some((v) => have.has(v) && !typed.has(v))) score *= 0.6;
  return Math.max(0, Math.min(1, score));
}

/** At or above this, a result is a close match; below, it's folded away. */
export const CLOSE = 0.6;
