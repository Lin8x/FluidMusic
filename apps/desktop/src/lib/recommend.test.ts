import { describe, expect, it } from 'vitest';
import type { ExternalHit } from './api';
import { due, interleave, pickFor, seedArtists, songLike } from './recommend';

const hit = (id: string, title: string, artist: string | null, duration_ms: number | null = 200_000): ExternalHit => ({
  service: 'youtube',
  id,
  title,
  artist,
  duration_ms,
  image: null,
  url: `https://www.youtube.com/watch?v=${id.padStart(11, 'x')}`,
  embed: null,
});

describe('recommended from YouTube', () => {
  it('starts from the artists you play, have and follow most', () => {
    const t = (artist: string, plays = 0) => ({ artist, album_artist: null, plays });
    const tracks = [t('Okon'), t('Okon'), t('Harbor Lights', 9), t('Tide Pool feat. Okon'), t('Salt Flats')];
    const seeds = seedArtists(tracks, (x) => x.plays, ['Mirror Lake'], 3);
    expect(seeds).toEqual(['Harbor Lights', 'Mirror Lake', 'Okon']);
    expect(seedArtists([], () => 0, [])).toEqual([]);
  });

  it('keeps songs, not mixes, albums or reactions', () => {
    expect(songLike(hit('a', 'Okon - Low Tide', 'Okon'))).toBe(true);
    expect(songLike(hit('a', 'Okon - Full Album', 'Okon', 3_000_000))).toBe(false);
    expect(songLike(hit('a', 'Reacting to Okon (reaction)', 'Someone'))).toBe(false);
    expect(songLike(hit('a', 'Okon - intro', 'Okon', 20_000))).toBe(false);
  });

  it('picks songs by the artist that you do not have, each once', () => {
    const seen = new Set<string>();
    const hits = [hit('1', 'Low Tide', 'Okon'), hit('2', 'Okon cover', 'Fan Channel'), hit('3', 'Okon - Salt', 'Records Ltd'), hit('4', 'Owned', 'Okon'), hit('5', 'More', 'Okon')];
    const got = pickFor('Okon', hits, (h) => h.title === 'Owned', seen, 2);
    expect(got.map((h) => h.id)).toEqual(['1', '3']);
    expect(pickFor('Okon', hits, () => false, seen, 5).map((h) => h.id)).toEqual(['4', '5']);
  });

  it('takes turns between artists', () => {
    expect(interleave([[1, 2, 3], [4], [5, 6]])).toEqual([1, 4, 5, 2, 6, 3]);
  });

  it('looks daily, or sooner when your top artists change', () => {
    const now = 10 * 24 * 3600_000;
    const r = (checked: number, seeds: string[]) => ({ checked, seeds, items: [] });
    expect(due(now, r(0, []), ['Okon'])).toBe(true);
    expect(due(now, r(now - 3600_000, ['Okon']), ['Okon'])).toBe(false);
    expect(due(now, r(now - 3600_000, ['Okon']), ['Harbor Lights', 'Okon'])).toBe(true);
    expect(due(now, r(now - 25 * 3600_000, ['Okon']), ['Okon'])).toBe(true);
    expect(due(now, r(0, []), [])).toBe(false);
  });
});
