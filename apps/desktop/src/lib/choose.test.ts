import { describe, expect, it } from 'vitest';
import type { ImportItem, ImportResult } from './api';
import { choose, countOf, daysOf, everything, flip, searchItems, sizeOf, yearsOf } from './choose';

const song = (title: string, added: string | null = null): ImportItem => ({ title, artist: 'Mira', album: null, track_id: null, how: null, added });
const r: ImportResult = {
  format: 'CSV',
  likes: [song('Heart', '2020-02-02')],
  playlists: [
    { name: 'Road', items: [song('Glass', '2019-05-01'), song('Tide', '2024-06-01'), song('Neon'), song('Café', '2022-01-01')] },
    { name: 'Rain', items: [song('Fog', '2024-12-01')] },
  ],
};
const all = everything(r);
const today = new Date(2025, 0, 1);
const road = (c: Partial<typeof all>) => choose(r, { ...all, ...c }, today).playlists.find((p) => p.name === 'Road')?.items.map((i) => i.title);

describe('choosing what to bring', () => {
  it('brings everything when nothing is touched', () => {
    expect(choose(r, all)).toEqual(r);
    expect(countOf(r)).toBe(6);
    expect(yearsOf(r)).toEqual([2019, 2024]);
  });

  it('sorts by when songs were added, then keeps the first ones', () => {
    expect(road({ order: 'newest' })).toEqual(['Tide', 'Café', 'Glass', 'Neon']);
    expect(road({ order: 'oldest' })).toEqual(['Glass', 'Café', 'Tide', 'Neon']);
    expect(road({ order: 'newest', most: 2 })).toEqual(['Tide', 'Café']);
  });

  it('keeps a period, and drops playlists with nothing left', () => {
    expect(daysOf({ ...all, period: 'year' }, today)![0]).toBe('2024-01-01');
    expect(road({ period: 'year' })).toEqual(['Tide']);
    // Years the wrong way round still work.
    expect(road({ period: 'between', from: 2022, to: 2019 })).toEqual(['Glass', 'Café']);
    expect(choose(r, { ...all, period: 'between', from: 2022, to: 2019 }).playlists.map((p) => p.name)).toEqual(['Road']);
  });

  it('stops at the size limit', () => {
    // About 3.4 MB a song when its length isn't known.
    const c = choose(r, { ...all, size: 12 });
    expect(c.likes).toHaveLength(1);
    expect(c.playlists.map((p) => p.items.map((i) => i.title))).toEqual([['Glass', 'Tide']]);
    expect(sizeOf([{ ...song('A'), ms: 60_000 }, { ...song('B'), track_id: 1 }])).toBe(960_000);
  });

  it('leaves out lists and songs', () => {
    const c = choose(r, { ...all, off: flip(flip(new Set(), ['likes', '1'], false), ['0:1'], false) });
    expect(c.likes).toEqual([]);
    expect(c.playlists.map((p) => p.items.map((i) => i.title))).toEqual([['Glass', 'Neon', 'Café']]);
    expect(flip(new Set(['1']), ['1'], true).size).toBe(0);
    expect(searchItems(r.playlists[0].items, 'cafe mira')).toEqual([3]);
  });
});
