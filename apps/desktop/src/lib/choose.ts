// What to bring from an import file: which playlists and songs, from when, in
// what order and how many. Leaving it all alone brings everything. The same
// rules as Android's ChooseMusic.kt and the iPhone's ChooseMusic.swift.
import type { ImportItem, ImportResult } from './api';
import { fold } from './searchFilters';

export const PERIODS = ['any', 'month', 'year', 'years5', 'between'] as const;
export type Period = (typeof PERIODS)[number];
export const ORDERS = ['same', 'newest', 'oldest'] as const;
export type Order = (typeof ORDERS)[number];
/** The most songs from each playlist; 0 is all of them. */
export const MOST = [0, 25, 50, 100, 250, 500, 1000] as const;

/** The most all songs take together once they're downloaded, in MB; 0 is no limit. */
export const SIZES = [0, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000] as const;

/** About what a song takes: sound from YouTube is around 128 kbit a second. One you already have takes nothing. */
export const sizeOf = (items: ImportItem[]) => items.reduce((n, s) => n + (s.track_id != null ? 0 : (s.ms || 210_000) * 16), 0);

export interface Choice {
  period: Period;
  /** The years of "between", both included. */
  from: number;
  to: number;
  order: Order;
  most: number;
  size: number;
  /** What's left out: lists by [listsOf] place ("2"), and songs in them ("2:15"). */
  off: ReadonlySet<string>;
}

export interface List {
  key: string;
  name: string;
  items: ImportItem[];
}

/** Every list in the file, liked songs first. */
export function listsOf(r: ImportResult, likesName: string): List[] {
  const all = r.playlists.map((p, i) => ({ key: `${i}`, name: p.name, items: p.items }));
  return r.likes.length ? [{ key: 'likes', name: likesName, items: r.likes }, ...all] : all;
}

/** The first and last year songs were added, or null when the file doesn't say. */
export function yearsOf(r: ImportResult): [number, number] | null {
  let from = Infinity;
  let to = -Infinity;
  for (const items of [r.likes, ...r.playlists.map((p) => p.items)])
    for (const i of items) {
      if (!i.added) continue;
      const y = +i.added.slice(0, 4);
      from = Math.min(from, y);
      to = Math.max(to, y);
    }
  return from <= to ? [from, to] : null;
}

export function everything(r: ImportResult): Choice {
  const [from, to] = yearsOf(r) ?? [0, 0];
  return { period: 'any', from, to, order: 'same', most: 0, size: 0, off: new Set() };
}

/** The first and last day of the period, or null for any time. */
export function daysOf(c: Choice, today = new Date()): [string, string] | null {
  if (c.period === 'any') return null;
  if (c.period === 'between') return [`${Math.min(c.from, c.to)}-01-01`, `${Math.max(c.from, c.to)}-12-31`];
  const d = new Date(today);
  if (c.period === 'month') d.setDate(d.getDate() - 30);
  else d.setFullYear(d.getFullYear() - (c.period === 'year' ? 1 : 5));
  const two = (n: number) => `${n}`.padStart(2, '0');
  return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, '9999-12-31'];
}

/** The songs of one list that come along. */
export function chosen(l: List, c: Choice, today?: Date): ImportItem[] {
  if (c.off.has(l.key)) return [];
  const days = daysOf(c, today);
  let out = l.items.filter((s, i) => !c.off.has(`${l.key}:${i}`) && (!days || (!!s.added && s.added >= days[0] && s.added <= days[1])));
  // Songs without a date go last, and songs from the same day keep their order.
  if (c.order !== 'same') {
    const way = c.order === 'newest' ? -1 : 1;
    out = out.sort((a, b) => Number(!a.added) - Number(!b.added) || (a.added === b.added ? 0 : (a.added ?? '') < (b.added ?? '') ? -way : way));
  }
  return c.most ? out.slice(0, c.most) : out;
}

/** The songs of every list that come along, by list, up to the size limit. */
export function chosenAll(lists: List[], c: Choice, today?: Date): ImportItem[][] {
  let left = c.size ? c.size * 1e6 : Infinity;
  return lists.map((l) => {
    const items = chosen(l, c, today);
    let n = 0;
    // The first that doesn't fit ends it.
    while (n < items.length && left >= 0 && (left -= sizeOf([items[n]])) >= 0) n++;
    return n < items.length ? items.slice(0, n) : items;
  });
}

/** The file with only what was chosen. */
export function choose(r: ImportResult, c: Choice, today?: Date): ImportResult {
  const lists = listsOf(r, '');
  const all = chosenAll(lists, c, today);
  const got = new Map(lists.map((l, i) => [l.key, all[i]]));
  return {
    ...r,
    likes: got.get('likes') ?? [],
    playlists: r.playlists.map((p, i) => ({ ...p, items: got.get(`${i}`)! })).filter((p) => p.items.length),
  };
}

export const countOf = (r: ImportResult) => r.likes.length + r.playlists.reduce((n, p) => n + p.items.length, 0);

/** The places in a list of songs with these words in their name or artist. */
export function searchItems(items: ImportItem[], words: string): number[] {
  const want = fold(words).split(/\s+/).filter(Boolean);
  return items.flatMap((s, i) => {
    const hay = want.length ? fold(`${s.title ?? ''} ${s.artist ?? ''}`) : '';
    return want.every((w) => hay.includes(w)) ? [i] : [];
  });
}

/** Switches songs or lists off, or back on. */
export function flip(off: ReadonlySet<string>, keys: string[], on: boolean): Set<string> {
  const next = new Set(off);
  for (const k of keys) {
    if (on) next.delete(k);
    else next.add(k);
  }
  return next;
}
