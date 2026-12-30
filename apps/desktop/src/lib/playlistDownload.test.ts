import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadJob, ExternalHit } from './api';
import type { OnlineSong, Playlist } from './profiles';
import { fillPlaylist, listKey, moreSongs, songsToGet } from './playlistDownload';
import { startedLine } from './siteDownloads';

const page = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, '0')}`;
const list = (tracks: string[], songs: OnlineSong[]): Playlist => ({
  id: 'p',
  name: 'Road trip',
  tracks,
  online: { url: 'https://www.youtube.com/playlist?list=PLabc', server: 's', songs },
});

describe('downloading a whole playlist', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('knows a playlist by its id, not the page it is on', () => {
    expect(listKey('https://www.youtube.com/playlist?list=PLabc')).toBe(listKey('https://music.youtube.com/playlist?list=PLabc&si=x'));
    expect(listKey('https://www.youtube.com/playlist?list=PLabc')).not.toBe(listKey('https://www.youtube.com/playlist?list=PLxyz'));
    expect(listKey('https://soundcloud.com/someone/sets/road-trip?x=1')).toBe('soundcloud.com/someone/sets/road-trip');
    expect(listKey('nope')).toBeNull();
  });

  it('keeps the playlist order, whatever order the songs arrive in', () => {
    const songs = ['a', 'b', 'c'].map((x) => ({ url: page(x) }));
    const here = (...ids: string[]) => (s: { url: string }) => (ids.some((x) => page(x) === s.url) ? `s|${s.url.slice(-11, -10)}` : null);
    const one = fillPlaylist(list([], songs), here('b'));
    expect(one.tracks).toEqual(['s|b']);
    const two = fillPlaylist(one, here('b', 'c'));
    expect(two.tracks).toEqual(['s|b', 's|c']);
    const all = fillPlaylist(two, here('a', 'b', 'c'));
    expect(all.tracks).toEqual(['s|a', 's|b', 's|c']);
    expect(all.online!.songs.every((s) => s.key)).toBe(true);
    expect(fillPlaylist(all, here('a', 'b', 'c'))).toBe(all);
  });

  it('leaves out a song you took out, and keeps the ones you added', () => {
    const p = list(['s|mine', 's|b'], [{ url: page('a'), key: 's|a' }, { url: page('b'), key: 's|b' }, { url: page('c') }]);
    expect(fillPlaylist(p, () => 's|c').tracks).toEqual(['s|mine', 's|b', 's|c']);
  });

  it('looks for a song by its name too, when the name is known', () => {
    const hit: ExternalHit = { service: 'youtube', id: 'a0000000000', title: 'New Song', artist: 'Someone', duration_ms: 1000, image: null, url: page('a'), embed: null };
    expect(songsToGet([{ url: page('a') }, { url: page('b') }], [hit])).toEqual([{ url: page('a'), title: 'New Song', artist: 'Someone', ms: 1000 }, { url: page('b') }]);
  });

  it('adds only the new songs when it is downloaded again', () => {
    const old = [{ url: page('a'), key: 's|a' }];
    expect(moreSongs(old, [{ url: page('a') }, { url: page('b') }])).toEqual([...old, { url: page('b') }]);
  });

  it('says how much of the playlist it gets', () => {
    const r = { title: 'Road trip', count: 14, already: 0 };
    expect(startedLine(r)).toBe('Downloading 14 songs from “Road trip”…');
    expect(startedLine({ ...r, already: 13, total: 14 })).toBe('Downloading 1 song from “Road trip” (13 you already have are skipped)…');
    expect(startedLine({ ...r, count: 500, total: 812 })).toBe('Downloading 500 songs from “Road trip”, from its first 500…');
    expect(startedLine({ ...r, already: 14 })).toBe('You already have every song in “Road trip”');
  });
});

describe('the playlist in your library', () => {
  it('is made with one press, and fills in as songs arrive', async () => {
    const S = await import('./store');
    const P = await import('./profiles');
    const L = await import('./playlistDownload');
    const { dlJobs } = await import('./siteDownloads');
    P.data.value = { ...P.data.value, playlists: [] };
    P.active.value = { id: 'x', mode: 'normal', preview: false, session: 'none' } as unknown as typeof P.active.value;
    S.health.value = { id: 's' } as unknown as typeof S.health.value;
    const job = (id: string, over: Partial<DownloadJob> = {}): DownloadJob => ({
      id, url: page(id), video: false, state: 'queued', progress: 0, title: null, error: null, path: null, duplicate: false, ...over,
    });
    const a = {
      startPlaylistDownload: vi.fn(async () => ({ title: 'Road trip', count: 2, already: 0, jobs: [job('a'), job('b')] })),
      siteDownloads: async () => ({ tool: null, jobs: [] }),
    } as unknown as NonNullable<typeof S.api.value>;
    vi.spyOn(S.api, 'value', 'get').mockReturnValue(a);
    const url = 'https://www.youtube.com/playlist?list=PLabc';
    expect(await L.downloadPlaylist(a, { url })).toBe(true);
    const mine = L.downloadedList(url)!;
    expect(mine.name).toBe('Road trip');
    expect(L.listProgress(mine)).toEqual({ have: 0, total: 2, live: true });

    const track = (id: number, source: string) => ({ id, title: `Song ${id}`, artist: 'Someone', source, album_id: 1, duration_ms: 1 }) as unknown as (typeof S.tracks.value)[number];
    S.tracks.value = [track(7, page('b'))];
    expect(L.downloadedList(url)!.tracks).toEqual(['s|7']);
    S.tracks.value = [track(7, page('b')), track(8, page('a'))];
    expect(L.downloadedList(url)!.tracks).toEqual(['s|8', 's|7']);

    // Pressed again: the same playlist, not a second one.
    expect(await L.downloadPlaylist(a, { url })).toBe(true);
    expect(P.data.value.playlists).toHaveLength(1);
    dlJobs.value = [];
  });
});
