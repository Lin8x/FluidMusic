import { describe, expect, it } from 'vitest';
import { answer, buildIndex, stableId, type Scanned } from './model';
import type { Tags } from './tags';

const tags = (p: Partial<Tags>): Tags => ({
  title: null, artist: null, album: null, album_artist: null, track_no: null, disc_no: null, year: null, genre: null,
  duration_ms: 1000, codec: 'FLAC', sample_rate: 44100, bit_depth: 16, bitrate: 900, gain_track: null, gain_album: null,
  lyrics: null, picture: null, ...p,
});
const item = (path: string, p: Partial<Tags>): Scanned => ({ file: { source: 's1', path: path.split('/') }, tags: tags(p) });

describe('browser library index', () => {
  const items = [
    item('Harbor Lights/Salt/02.flac', { title: 'Static Bloom', artist: 'Harbor Lights', album: 'Salt & Static', track_no: 2 }),
    item('Harbor Lights/Salt/01.flac', { title: 'Low Tide Letters', artist: 'Harbor Lights', album: 'Salt & Static', track_no: 1, picture: { mime: 'image/jpeg', data: new Uint8Array(3) } }),
    item('Loose/odd.mp3', { title: 'Loose Song', artist: 'Juniper Vale' }),
  ];
  const ix = buildIndex(items, 'lib1', 0);

  it('groups albums and artists with stable ids', () => {
    expect(ix.tracks.map((t) => t.title)).toEqual(['Loose Song', 'Low Tide Letters', 'Static Bloom']);
    // A song with no album tag gets a single of its own, named after it.
    expect(ix.albums.map((a) => [a.title, a.single, a.track_count])).toEqual([['Loose Song', true, 1], ['Salt & Static', false, 2]]);
    expect(ix.tracks.find((t) => t.title === 'Loose Song')).toMatchObject({ album: null, album_id: ix.albums[0].id });
    const salt = ix.albums[1];
    expect(salt).toMatchObject({ title: 'Salt & Static', track_count: 2, album_artist: 'Harbor Lights' });
    expect(ix.artists.map((a) => [a.name, a.album_count, a.track_count])).toEqual([['Harbor Lights', 1, 2], ['Juniper Vale', 1, 1]]);
    // Ids don't change when scanned again in another order.
    const again = buildIndex([...items].reverse(), 'lib1', 0);
    expect(again.tracks.map((t) => t.id)).toEqual(ix.tracks.map((t) => t.id));
    expect(stableId('a')).toBeGreaterThan(0);
    const low = ix.tracks.find((t) => t.title === 'Low Tide Letters')!;
    expect(salt.cover_track_id).toBe(low.id);
  });

  it('answers like a server', async () => {
    expect(await answer(ix, 'GET', '/local/api/stats').json()).toMatchObject({ tracks: 3, albums: 2, artists: 2 });
    const album = await answer(ix, 'GET', `/local/api/albums/${ix.albums[1].id}`).json();
    expect(album.tracks.map((t: { title: string }) => t.title)).toEqual(['Low Tide Letters', 'Static Bloom']);
    const s = await answer(ix, 'GET', '/local/api/search?q=tide&limit=5').json();
    expect(s.tracks).toHaveLength(1);
    expect((await answer(ix, 'GET', '/local/api/health').json()).id).toBe('lib1');
    expect(answer(ix, 'GET', '/local/api/radio/search').status).toBe(404);
    expect(answer(ix, 'POST', '/local/api/scan').status).toBe(404);
  });
});
