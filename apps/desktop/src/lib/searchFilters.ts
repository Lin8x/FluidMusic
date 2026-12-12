// One search across your library, radio and free music, with filters for every
// factor the results have: kind, where it comes from, whether you can keep it,
// quality, length, year, genre and license. Filters only offer values that are
// in the results (with counts), so the panel stays short however many sources
// there are. Kept free of the UI so it can be tested.

export type Kind = 'Song' | 'Album' | 'Artist' | 'Station';
export const KIND_PLURAL: Record<Kind, string> = { Song: 'Songs', Album: 'Albums', Artist: 'Artists', Station: 'Stations' };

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
}

export type Facet = 'src' | 'keep' | 'quality' | 'decade' | 'genre' | 'license';
export const LENGTHS = ['Any length', 'Under 3 min', '3 to 6 min', 'Over 6 min'] as const;
export type Length = (typeof LENGTHS)[number];

export interface Filters {
  kind?: Kind | 'All';
  pick?: Partial<Record<Facet, string[]>>;
  length?: Length;
}

export const FACETS: { k: Facet; title: string; order?: string[] }[] = [
  { k: 'src', title: 'Where it comes from', order: ['Your library', 'Radio'] },
  { k: 'keep', title: 'Can I keep it', order: ['In your library', 'Free download', 'Stream only'] },
  { k: 'quality', title: 'Quality', order: ['Lossless', 'High', 'Standard'] },
  { k: 'decade', title: 'Year' },
  { k: 'genre', title: 'Genre' },
  { k: 'license', title: 'License' },
];

export const decade = (y?: number) => (y ? `${Math.floor(y / 10) * 10}s` : undefined);
const value = (h: Hit, k: Facet): string | undefined => (k === 'decade' ? decade(h.year) : k === 'src' ? h.src : k === 'keep' ? h.keep : k === 'quality' ? h.quality : k === 'genre' ? h.genre : h.license);

function fitsLength(d: number | undefined, l?: Length): boolean {
  if (!l || l === 'Any length') return true;
  if (!d) return false;
  return l === 'Under 3 min' ? d < 180 : l === '3 to 6 min' ? d >= 180 && d <= 360 : d > 360;
}

/** Whether a result passes the filters, optionally ignoring one of them (to count that facet's options). */
export function passes(h: Hit, f: Filters, skip?: Facet | 'kind' | 'length'): boolean {
  for (const { k } of FACETS) {
    if (k === skip) continue;
    const sel = f.pick?.[k] ?? [];
    if (sel.length && !sel.includes(value(h, k) ?? '')) return false;
  }
  if (skip !== 'length' && !fitsLength(h.dur, f.length)) return false;
  if (skip !== 'kind' && f.kind && f.kind !== 'All' && h.kind !== f.kind) return false;
  return true;
}

export function applyFilters<T>(hits: Hit<T>[], f: Filters): Hit<T>[] {
  return hits.filter((h) => passes(h, f));
}

/** The kinds there are (with counts), in a fixed order. */
export function kindCounts(hits: Hit[], f: Filters): [Kind, number][] {
  const base = hits.filter((h) => passes(h, f, 'kind'));
  return (['Song', 'Album', 'Artist', 'Station'] as Kind[]).map((k) => [k, base.filter((h) => h.kind === k).length] as [Kind, number]).filter(([, n]) => n > 0);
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

/** Quality from a codec name. */
export function qualityOf(codec?: string | null): string | undefined {
  if (!codec) return undefined;
  return /flac|alac|wav|aiff|ape|wv/i.test(codec) ? 'Lossless' : 'High';
}
