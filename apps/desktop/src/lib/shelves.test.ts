import { describe, expect, it } from 'vitest';
import type { Album, Artist, Track } from './api';
import type { HistoryEntry } from './history';
import {
  availableFilters,
  filterItems,
  homeTiles,
  jumpBackIn,
  libSize,
  libraryItems,
  sortItems,
  sortSongs,
  topArtists,
  type LibInput,
} from './shelves';

const tr = (id: number, album: number | null, artist: number, title: string, artistName: string): Track => ({
  id, album_id: album, artist_id: artist, title, artist: artistName, album: album ? `Album ${album}` : null, album_artist: artistName,
  track_no: 1, disc_no: 1, year: 2026, genre: 'Folk', duration_ms: 1000, codec: 'FLAC', sample_rate: 44100, bit_depth: 16, bitrate: 900,
});
const al = (id: number, title: string, artist: number, artistName: string, cover: number): Album => ({
  id, title, album_artist: artistName, album_artist_id: artist, year: 2026, track_count: 2, duration_ms: 2000, cover_track_id: cover,
});
const ar = (id: number, name: string, tracks: number): Artist => ({ id, name, album_count: 1, track_count: tracks });
const play = (track: number, at: number): HistoryEntry => ({ id: `h${track}-${at}`, track_id: track, title: null, artist: null, album: null, at, ms_played: 60_000 });

const tracks = [
  tr(1, 10, 100, 'Low Tide Letters', 'Harbor Lights'),
  tr(2, 10, 100, 'Static Bloom', 'Harbor Lights'),
  tr(3, 11, 101, 'Ember Road', 'Juniper Vale'),
  tr(4, null, 102, 'Voice memo', 'Ola Brandt'),
];
const base = (over: Partial<LibInput> = {}): LibInput => ({
  albums: [al(10, 'Salt & Static', 100, 'Harbor Lights', 1), al(11, 'Quiet Hours', 101, 'Juniper Vale', 3)],
  artists: [ar(100, 'Harbor Lights', 2), ar(101, 'Juniper Vale', 1), ar(102, 'Ola Brandt', 1)],
  tracks,
  playlists: [{ id: 'p1', name: 'Road trip', tracks: ['k|3'] }],
  liked: [],
  resolve: (keys) => keys.map((k) => tracks.find((t) => `k|${t.id}` === k)!).filter(Boolean),
  history: [],
  showLiked: true,
  ...over,
});

describe('libSize', () => {
  it('picks a layout for none, one, a few and many songs', () => {
    expect([0, 1, 2, 11, 12, 5000].map(libSize)).toEqual(['empty', 'one', 'few', 'few', 'many', 'many']);
  });
});

describe('libraryItems', () => {
  it('lists Liked songs, playlists, albums, artists and songs without an album', () => {
    const items = libraryItems(base());
    expect(items.map((x) => x.key)).toEqual(['liked', 'playlist:p1', 'album:10', 'album:11', 'artist:100', 'artist:101', 'artist:102', 'song:4']);
    expect(items.find((x) => x.key === 'playlist:p1')!.sub).toBe('Playlist · 1 song');
    expect(items.find((x) => x.key === 'artist:102')!.coverTrack).toBe(4);
  });

  it('labels a song with no album tag as a single', () => {
    const memo = tr(4, 12, 102, 'Voice memo', 'Ola Brandt');
    const items = libraryItems(base({ tracks: [...tracks.slice(0, 3), memo], albums: [...base().albums, { ...al(12, 'Voice memo', 102, 'Ola Brandt', 4), single: true }] }));
    expect(items.find((x) => x.key === 'album:12')!.sub).toBe('Single · Ola Brandt');
    expect(items.find((x) => x.key === 'album:10')!.sub).toBe('Album · Harbor Lights');
    expect(items.some((x) => x.kind === 'song')).toBe(false);
  });

  it('leaves out an empty Liked songs when it should not show', () => {
    expect(libraryItems(base({ showLiked: false }))[0].key).toBe('playlist:p1');
  });

  it('knows when each thing was last played', () => {
    const items = libraryItems(base({ history: [play(3, 500), play(1, 300), play(3, 100)] }));
    const at = (k: string) => items.find((x) => x.key === k)!.played;
    expect(at('album:11')).toBe(500);
    expect(at('album:10')).toBe(300);
    expect(at('playlist:p1')).toBe(500);
    expect(at('artist:102')).toBe(0);
  });
});

describe('filters and sorting', () => {
  const items = libraryItems(base({ history: [play(1, 900)] }));

  it('offers only the chips the library has', () => {
    expect(availableFilters(items, 4)).toEqual(['playlists', 'albums', 'artists', 'songs']);
    const onlySongs = libraryItems(base({ albums: [], artists: [], playlists: [], showLiked: false, tracks: [tracks[3]] }));
    expect(availableFilters(onlySongs, 1)).toEqual(['songs']);
    expect(availableFilters([], 0)).toEqual([]);
  });

  it('filters by kind and by text, ignoring case and accents', () => {
    expect(filterItems(items, 'albums').map((x) => x.key)).toEqual(['album:10', 'album:11']);
    expect(filterItems(items, 'playlists').map((x) => x.key)).toEqual(['liked', 'playlist:p1']);
    expect(filterItems(items, 'all', 'JUNÍPER').map((x) => x.key)).toEqual(['album:11', 'artist:101']);
  });

  it('keeps Liked songs on top and sorts the rest', () => {
    expect(sortItems(items, 'recents').slice(0, 3).map((x) => x.key)).toEqual(['liked', 'album:10', 'artist:100']);
    expect(sortItems(items, 'alpha').map((x) => x.title)).toEqual([
      'Liked songs', 'Harbor Lights', 'Juniper Vale', 'Ola Brandt', 'Quiet Hours', 'Road trip', 'Salt & Static', 'Voice memo',
    ]);
    expect(sortItems(items, 'added')[1].key).toBe('playlist:p1');
    // Playlists have no creator, so they go last in the Creator sort.
    expect(sortItems(items, 'creator').at(-1)!.key).toBe('playlist:p1');
  });

  it('sorts and searches songs for the Songs chip', () => {
    expect(sortSongs(tracks, 'alpha', []).map((t) => t.id)).toEqual([3, 1, 2, 4]);
    expect(sortSongs(tracks, 'added', []).map((t) => t.id)).toEqual([4, 3, 2, 1]);
    expect(sortSongs(tracks, 'recents', [play(2, 50)])[0].id).toBe(2);
    expect(sortSongs(tracks, 'alpha', [], 'salt').map((t) => t.id)).toEqual([]);
    expect(sortSongs(tracks, 'alpha', [], 'album 10').map((t) => t.id)).toEqual([1, 2]);
  });
});

describe('Home', () => {
  it('fills the tiles with recent plays first, then the newest things', () => {
    const items = libraryItems(base({ history: [play(3, 900)], liked: [tracks[0]] }));
    expect(homeTiles(items).map((x) => x.key)).toEqual(['album:11', 'playlist:p1', 'liked', 'song:4', 'album:10']);
    expect(homeTiles(items, 2)).toHaveLength(2);
  });

  it('skips an empty Liked songs tile', () => {
    expect(homeTiles(libraryItems(base())).some((x) => x.kind === 'liked')).toBe(false);
  });

  it('jumps back into what was played, and ranks artists by plays', () => {
    const history = [play(4, 900), play(3, 800), play(3, 700)];
    const items = libraryItems(base({ history }));
    expect(jumpBackIn(items).map((x) => x.key)).toEqual(['song:4', 'album:11', 'playlist:p1']);
    expect(topArtists(items, history, tracks).map((x) => x.id)).toEqual([101, 102, 100]);
    expect(jumpBackIn(libraryItems(base()))).toEqual([]);
  });
});
