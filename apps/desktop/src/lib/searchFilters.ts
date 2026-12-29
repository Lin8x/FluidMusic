// One search across your library, radio and free music, with filters for every
// factor the results have: kind, what the words match (song name, artist or
// album), whether it's an instrumental, where it comes from, whether you can keep it, artist, album,
// quality, file type, length, year, genre and license. Filters only offer values that are
// in the results (with counts), so the panel stays short however many sources
// there are. Kept free of the UI so it can be tested.

import { VOCALS } from './instrumental';
import { hasWords } from './matchScore';

export type Kind = 'Song' | 'Album' | 'Artist' | 'Playlist' | 'Station';
export const KIND_PLURAL: Record<Kind, string> = { Song: 'Songs', Album: 'Albums', Artist: 'Artists', Playlist: 'Playlists', Station: 'Stations' };

/** One result, described by every factor that can be filtered. */
export interface Hit<T = unknown> {
  ref: T;
  kind: Kind;
  src: string;
  keep?: string;
  quality?: string;
  /** Seconds. */
  dur?: number;
  year?: number;
  genre?: string;
  license?: string;
  /** What "Search in" looks at: the song, album or artist name. */
  title?: string;
  artist?: string;
  album?: string;
  /** File type, such as FLAC or MP3 (songs in your library). */
  format?: string;
  /** Whether a song is an instrumental (see instrumental.ts). */
  instrumental?: boolean;
}

export type Facet = 'vocals' | 'src' | 'keep' | 'artist' | 'album' | 'quality' | 'format' | 'decade' | 'genre' | 'license';
/** Which part of a result the search words must be in. */
export const WITHIN = ['Everything', 'Song names', 'Artists', 'Albums', 'Playlists'] as const;
export type Within = (typeof WITHIN)[number];
export const LENGTHS = ['Any length', 'Under 3 min', '3 to 6 min', 'Over 6 min'] as const;
export type Length = (typeof LENGTHS)[number];

export interface Filters {
  kind?: Kind | 'All';
  pick?: Partial<Record<Facet, string[]>>;
  length?: Length;
  within?: Within;
  /** The search words, for `within`. */
  q?: string;
}

export const FACETS: { k: Facet; title: string; order?: string[] }[] = [
  { k: 'vocals', title: 'Instrumentals', order: [...VOCALS] },
  { k: 'src', title: 'Where it comes from', order: ['Your library', 'Radio'] },
  { k: 'keep', title: 'Can I keep it', order: ['In your library', 'Free download', 'Stream only'] },
  { k: 'artist', title: 'Artist' },
  { k: 'album', title: 'Album' },
  { k: 'quality', title: 'Quality', order: ['Lossless', 'High', 'Standard'] },
  { k: 'format', title: 'File type' },
  { k: 'decade', title: 'Year' },
  { k: 'genre', title: 'Genre' },
  { k: 'license', title: 'License' },
];

export const decade = (y?: number) => (y ? `${Math.floor(y / 10) * 10}s` : undefined);
const value = (h: Hit, k: Facet): string | undefined => {
  switch (k) {
    case 'vocals':
      return h.kind === 'Song' ? VOCALS[h.instrumental ? 0 : 1] : undefined;
    case 'decade':
      return decade(h.year);
    case 'artist':
      // An album or artist result doesn't narrow by artist unless it has one.
      return h.artist?.trim() || undefined;
    case 'album':
      return h.kind === 'Song' ? h.album?.trim() || undefined : undefined;
    default:
      return h[k];
  }
};

/** Lower case, without accents, for matching typed words. */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Whether every word of `q` is in the part of the result `within` names. `typos` also takes misspelled words. */
export function matchesWithin(h: Pick<Hit, 'title' | 'artist' | 'album'> & { kind?: Kind }, within: Within | undefined, q: string | undefined, typos = true): boolean {
  if (!within || within === 'Everything') return true;
  // Playlists were already found by name, yours here and the others by their service.
  if (within === 'Playlists') return h.kind === 'Playlist';
  const words = fold(q ?? '').split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const field = fold((within === 'Song names' ? h.title : within === 'Artists' ? h.artist : h.album) ?? '');
  return words.every((w) => field.includes(w)) || (typos && hasWords(q ?? '', field));
}

function fitsLength(d: number | undefined, l?: Length): boolean {
  if (!l || l === 'Any length') return true;
  if (!d) return false;
  return l === 'Under 3 min' ? d < 180 : l === '3 to 6 min' ? d >= 180 && d <= 360 : d > 360;
}

/** Whether a result passes the filters, optionally ignoring one of them (to count that facet's options). */
export function passes(h: Hit, f: Filters, skip?: Facet | 'kind' | 'length' | 'within'): boolean {
  for (const { k } of FACETS) {
    if (k === skip) continue;
    const sel = f.pick?.[k] ?? [];
    // Leaving instrumentals out keeps the albums, artists and playlists.
    if (k === 'vocals' && h.kind !== 'Song' && !sel.includes(VOCALS[0])) continue;
    if (sel.length && !sel.includes(value(h, k) ?? '')) return false;
  }
  if (skip !== 'length' && !fitsLength(h.dur, f.length)) return false;
  if (skip !== 'within' && !matchesWithin(h, f.within, f.q)) return false;
  if (skip !== 'kind' && f.kind && f.kind !== 'All' && h.kind !== f.kind) return false;
  return true;
}

export function applyFilters<T>(hits: Hit<T>[], f: Filters): Hit<T>[] {
  return hits.filter((h) => passes(h, f));
}

/** The kinds there are (with counts), in a fixed order. */
export function kindCounts(hits: Hit[], f: Filters): [Kind, number][] {
  const base = hits.filter((h) => passes(h, f, 'kind'));
  return (['Song', 'Album', 'Artist', 'Playlist', 'Station'] as Kind[]).map((k) => [k, base.filter((h) => h.kind === k).length] as [Kind, number]).filter(([, n]) => n > 0);
}

/** A facet's options: only values in the results that match the other filters, with counts. */
export function facetOptions(hits: Hit[], f: Filters, k: Facet): { v: string; n: number; on: boolean }[] {
  const base = hits.filter((h) => passes(h, f, k));
  const counts = new Map<string, number>();
  for (const h of base) {
    const v = value(h, k);
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const order = FACETS.find((x) => x.k === k)?.order ?? [];
  const sel = f.pick?.[k] ?? [];
  for (const v of sel) if (!counts.has(v)) counts.set(v, 0);
  // Without an instrumental in the results there is nothing to tell apart.
  if (k === 'vocals' && !sel.length && !counts.has(VOCALS[0])) return [];
  return [...counts.entries()]
    .sort((a, b) => ((order.indexOf(a[0]) + 1 || 99) - (order.indexOf(b[0]) + 1 || 99)) || a[0].localeCompare(b[0]))
    .map(([v, n]) => ({ v, n, on: sel.includes(v) }));
}

export function toggle(f: Filters, k: Facet, v: string): Filters {
  const cur = f.pick?.[k] ?? [];
  return { ...f, pick: { ...f.pick, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] } };
}

/** The filters in use, as removable chips. */
export function activeChips(f: Filters): { label: string; clear: (f: Filters) => Filters }[] {
  const out: { label: string; clear: (f: Filters) => Filters }[] = [];
  for (const { k } of FACETS) for (const v of f.pick?.[k] ?? []) out.push({ label: v, clear: (x) => toggle(x, k, v) });
  if (f.length && f.length !== 'Any length') out.push({ label: f.length, clear: (x) => ({ ...x, length: 'Any length' }) });
  return out;
}

/** How many results each "Search in" choice leaves, with the other filters as they are. */
export function withinCounts(hits: Hit[], f: Filters): [Within, number][] {
  const base = hits.filter((h) => passes(h, f, 'within'));
  return WITHIN.map((w) => [w, base.filter((h) => matchesWithin(h, w, f.q)).length] as [Within, number]);
}

/** Whether every typed word is in a name (any case, accents ignored). */
export function nameMatches(name: string, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const n = fold(name);
  return words.length > 0 && words.every((w) => n.includes(w));
}

/** Quality from a codec name. */
export function qualityOf(codec?: string | null): string | undefined {
  if (!codec) return undefined;
  return /flac|alac|wav|aiff|ape|wv/i.test(codec) ? 'Lossless' : 'High';
}

/** File type from a codec name: FLAC, MP3, AAC… (PCM reads as WAV). */
export function formatOf(codec?: string | null): string | undefined {
  const c = codec?.trim().toUpperCase();
  if (!c) return undefined;
  return c === 'PCM' ? 'WAV' : c;
}
