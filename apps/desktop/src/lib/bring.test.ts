import { describe, expect, it } from 'vitest';
import type { ExternalHit, ImportItem, Track } from './api';
import { addImport, changeSongs, dropSongs, isMissing, isWaiting, lookAgain, missingSongs, onlineSong, toSave, pageOf, playerOf, rowsOf, settle } from './bring';
import { active, data, viewData, type Playlist, type ProfileData } from './profiles';
import { conn } from './store';

const item = (title: string, more: Partial<ImportItem> = {}): ImportItem => ({ title, artist: 'Mira', album: null, track_id: null, how: null, ...more });
const empty = { playlists: [], likes: [] } as unknown as ProfileData;
const yt = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const hit = (id: string): ExternalHit => ({ service: 'youtube', id, title: 'Found', artist: 'Them', duration_ms: 1000, image: null, url: yt(id), embed: null });

describe('addImport', () => {
  const r = { format: 'CSV', likes: [], playlists: [{ name: 'Road', items: [item('Glass', { track_id: 7 }), item('Tide'), item('Neon', { url: yt('abc_DEF-123') })] }] };

  it('keeps every song: yours, ones to find and ones with a video', () => {
    const { data, brought } = addImport(empty, r, 's', null, 'Liked');
    const p = data.playlists[0];
    expect(brought).toMatchObject({ playlists: 1, songs: 3, open: p.id });
    expect(p.tracks).toEqual(['s|7']);
    expect(p.online!.songs.map(isWaiting)).toEqual([false, true, false]);
  });

  it('adds only what’s new when the same playlist comes again', () => {
    const once = addImport(empty, r, 's', null, 'Liked').data;
    // Its songs were found meanwhile.
    once.playlists[0].online!.songs[1].url = yt('tide_-tide1');
    const more = { ...r, playlists: [{ name: 'Road', items: [...r.playlists[0].items, item('Extra')] }] };
    const twice = addImport(once, more, 's', null, 'Liked').data;
    expect(twice.playlists).toHaveLength(1);
    expect(twice.playlists[0].online!.songs.map((s) => s.title)).toEqual([undefined, 'Tide', 'Neon', 'Extra']);
    expect(twice.playlists[0].tracks).toEqual(['s|7']);
  });

  it('likes the liked songs you have, and keeps them all as a playlist', () => {
    const { data } = addImport(empty, { format: 'Spotify', playlists: [], likes: [item('Glass', { track_id: 7 }), item('Tide')] }, 's', null, 'Liked');
    expect(data.likes).toEqual(['s|7']);
    expect(data.playlists[0]).toMatchObject({ name: 'Liked' });
    expect(data.playlists[0].online!.songs).toHaveLength(2);
  });

  it('plays a Spotify or SoundCloud playlist in its own player', () => {
    const sc = `https://w.soundcloud.com/player/?url=${encodeURIComponent('https://soundcloud.com/a/sets/b')}`;
    expect(pageOf(sc)).toBe('https://soundcloud.com/a/sets/b');
    const { data } = addImport(empty, { format: 'Spotify', likes: [], playlists: [{ name: 'Mix', items: [], player: 'https://open.spotify.com/embed/playlist/37i9' }] }, 's', 'https://open.spotify.com/playlist/37i9?si=x', 'Liked');
    expect(playerOf(data.playlists[0])).toEqual({ service: 'spotify', src: 'https://open.spotify.com/embed/playlist/37i9' });
    expect(playerOf({ id: 'x', name: 'x', tracks: [], online: { url: 'https://evil.example/playlist/1', server: 's', songs: [] } })).toBeNull();
  });
});

describe('songs from YouTube', () => {
  it('are waiting, then found or missing', () => {
    const s = onlineSong(item('Tide'), 's');
    expect(settle(s, hit('abc_DEF-123'))).toMatchObject({ url: yt('abc_DEF-123'), title: 'Tide', artist: 'Mira', ms: 1000 });
    const none = settle(s, null);
    expect(isMissing(none) && !isWaiting(none)).toBe(true);
    // Google Takeout knows only the video.
    const bare = onlineSong(item('', { artist: null, url: yt('abc_DEF-123') }), 's');
    expect(isWaiting(bare)).toBe(true);
    expect(settle(bare, hit('abc_DEF-123')).title).toBe('Found');
  });

  it('stand between your own songs, in the playlist’s order', () => {
    const p: Playlist = {
      id: 'p',
      name: 'Road',
      tracks: ['s|1', 's|2', 's|mine'],
      online: { url: 'import:road', server: 's', songs: [{ url: yt('aaaaaaaaaaa'), title: 'A' }, { url: 'x:1', key: 's|1' }, { url: yt('bbbbbbbbbbb'), title: 'B' }, { url: 'find:C', title: 'C' }, { url: 'x:2', key: 's|2' }] },
    };
    conn.value = { url: 's', token: 't' };
    const mine = [1, 2].map((id) => ({ id, title: `T${id}` }) as Track);
    const rows = rowsOf(p, mine, (s) => ({ id: -1, title: s.title }) as Track);
    expect(rows.map((r) => r.t.title)).toEqual(['A', 'T1', 'B', 'T2']);
    expect(rows.map((r) => r.at)).toEqual([undefined, 0, undefined, 1]);
  });
});

describe('songs that weren’t found', () => {
  const songs = [
    { url: 'none:x', title: 'Tide', artist: 'Mira' },
    { url: yt('abc_DEF-123'), title: 'Glass', artist: 'Mira' },
    { url: 'none:y', title: 'Café', artist: 'Okon' },
    { url: 'none:abc_DEF-123' },
  ];
  const names = (...x: Parameters<typeof missingSongs> extends [unknown, ...infer R] ? R : never) => missingSongs(songs, ...x).map((s) => s.title);

  it('searches and sorts them, and looks for them again', () => {
    expect(names()).toEqual(['Tide', 'Café', undefined]);
    expect(names('cafe ok')).toEqual(['Café']);
    expect(names('', 'A to Z')).toEqual([undefined, 'Café', 'Tide']);
    expect(names('', 'Artist')).toEqual(['Tide', 'Café', undefined]);
    expect(songs.map((s) => lookAgain(s).url)).toEqual(['find:Mira%20-%20Tide', yt('abc_DEF-123'), 'find:Okon%20-%20Caf%C3%A9', yt('abc_DEF-123')]);
  });
});

it('saves the found songs that aren’t in the library yet', () => {
  const songs = [
    { url: yt('abc_DEF-123'), title: 'Glass', artist: 'Mira' },
    { url: yt('abc_DEF-124') },
    { url: 'none:x', title: 'Tide' },
    { url: yt('abc_DEF-125'), key: 's|7' },
  ];
  expect(toSave({ id: 'p', name: 'Road', tracks: [], online: { url: 'import:x', server: 's', songs } })).toEqual([
    { title: 'Glass', artist: 'Mira', ms: null, url: yt('abc_DEF-123') },
  ]);
});

it('removes the ones that weren’t found, and puts them back in place', () => {
  const songs = ['a', 'b', 'c', 'd'].map((x) => ({ url: `${x < 'c' ? 'none' : 'find'}:${x}`, title: x }));
  active.value = { id: 'me', mode: 'real', preview: false } as never;
  data.value = { ...data.value, playlists: [{ id: 'p', name: 'Road', tracks: [], online: { url: 'import:x', server: 's', songs: [songs[2], songs[0], songs[3], songs[1]] } }] };
  const now = () => viewData.value.playlists[0].online!.songs.map((s) => s.url);
  const undo = dropSongs('p', missingSongs(viewData.value.playlists[0].online!.songs));
  expect(now()).toEqual(['find:c', 'find:d']);
  changeSongs('p', (s) => ({ ...s, url: s.url.replace('find', 'found') }));
  undo();
  active.value = null;
  expect(now()).toEqual(['found:c', 'none:a', 'found:d', 'none:b']);
});
