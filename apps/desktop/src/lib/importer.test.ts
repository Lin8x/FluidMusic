import { describe, expect, it } from 'vitest';
import { applyImport } from './importer';
import { emptyData } from './profiles';
import type { ImportItem, ImportResult } from './api';

const hit = (title: string, id: number): ImportItem => ({ title, artist: 'Harbor Lights', album: 'Salt & Static', track_id: id, how: 'exact' });
const miss = (title: string): ImportItem => ({ title, artist: 'Nobody Known', album: null, track_id: null, how: null });

const result: ImportResult = {
  format: 'Spotify account data',
  playlists: [
    { name: 'Road trip', items: [hit('Low Tide Letters', 1), miss('Not Here'), hit('Static Bloom', 2), hit('Low Tide Letters', 1)] },
    { name: 'Nothing found', items: [miss('Also Missing')] },
    { name: 'Skipped', items: [hit('Glass Orchard', 3)] },
  ],
  likes: [hit('Static Bloom', 2), hit('Glass Orchard', 3), miss('Gone Song')],
};

let n = 0;
const ids = () => `pl${++n}`;

describe('import', () => {
  it('creates playlists with matched songs only, in order and without repeats', () => {
    const d = { ...emptyData(), playlists: [{ id: 'old', name: 'Mine', tracks: [] }] };
    const r = applyImport(d, result, 'srv', { playlists: [true, true, false], likes: false }, ids);
    expect(r.data.playlists.map((p) => p.name)).toEqual(['Mine', 'Road trip']);
    expect(r.data.playlists[1].tracks).toEqual(['srv|1', 'srv|2']);
    expect(r.summary).toMatchObject({ playlists: 1, songs: 2, likes: 0 });
    // What wasn't found is listed per playlist; the unchosen playlist isn't.
    expect(r.summary.missing.map((m) => [m.list, m.items.map((i) => i.title)])).toEqual([
      ['Road trip', ['Not Here']],
      ['Nothing found', ['Also Missing']],
    ]);
    expect(r.data.likes).toEqual([]);
  });

  it('adds likes newest first, skipping ones you already have', () => {
    const d = { ...emptyData(), likes: ['srv|3'] };
    const r = applyImport(d, result, 'srv', { playlists: [false, false, false], likes: true }, ids);
    expect(r.data.likes).toEqual(['srv|2', 'srv|3']);
    expect(r.summary.likes).toBe(1);
    expect(r.summary.missing).toEqual([{ list: 'Liked songs', items: [miss('Gone Song')] }]);
    expect(r.data.playlists).toEqual([]);
  });

  it("doesn't change the data it was given", () => {
    const d = emptyData();
    applyImport(d, result, 'srv', { playlists: [true, true, true], likes: true }, ids);
    expect(d.playlists).toEqual([]);
    expect(d.likes).toEqual([]);
  });
});
