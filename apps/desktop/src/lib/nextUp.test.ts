import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadJob, ExternalHit, Track } from './api';
import { goOnWith } from './nextUp';
import { nextTrack, nowPlaying, playTracks, prevTrack, queue, remote, toggleShuffle } from './player';
import { dlJobs, dlTool } from './siteDownloads';
import { DEFAULT_SETTINGS, api, conn, serverStatus, settings, tracks } from './store';

const song = (id: number, artist = 'Harbor Lights', genre: string | null = 'Indie'): Track => ({
  id,
  album_id: 1,
  artist_id: 1,
  title: `Song ${id}`,
  artist,
  album: null,
  album_artist: null,
  track_no: null,
  disc_no: null,
  year: null,
  genre,
  duration_ms: 200_000,
  codec: 'FLAC',
  sample_rate: null,
  bit_depth: null,
  bitrate: null,
});

const now = () => nowPlaying.value?.id;
const settle = () => vi.advanceTimersByTimeAsync(10);

describe('what goes on after a song', () => {
  it('starts with similar songs from its playlists, then the library, then anything', () => {
    const list = [song(1), song(2, 'Someone', 'Jazz'), song(3, 'Someone', 'Jazz'), song(4), song(5), song(6, 'Other', 'indie, rock')];
    const listed = new Set([1, 3, 5]);
    expect(goOnWith(list[0], list, (t) => listed.has(t.id), (l) => l).map((t) => t.id)).toEqual([5, 4, 6, 3, 2]);
  });
});

describe('Back and Next', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue(undefined);
    conn.value = { url: 'http://fluid.test', token: 'fm_test', local: true };
    settings.value = { ...DEFAULT_SETTINGS, discover: false, nextDownload: false };
    dlTool.value = null;
    dlJobs.value = [];
    remote.value = null;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    conn.value = null;
    tracks.value = [];
  });

  it('Back goes to the song you heard before, also from another list', () => {
    const lib = [1, 2, 3, 4, 5].map((i) => song(i));
    tracks.value = lib;
    playTracks([lib[0]]);
    playTracks(lib, 3); // picked song 4
    prevTrack();
    expect(now()).toBe(1);
    nextTrack();
    expect(now()).toBe(4);
    nextTrack();
    expect(now()).toBe(5);
    prevTrack();
    expect(now()).toBe(4);
  });

  it('Back goes to the previous song however far in, unless Settings says to start over', () => {
    const lib = [1, 2].map((i) => song(i));
    tracks.value = lib;
    playTracks(lib, 0);
    nextTrack();
    vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockReturnValue(90);
    settings.value = { ...settings.value, backRestarts: true };
    prevTrack();
    expect(now()).toBe(2);
    settings.value = { ...settings.value, backRestarts: false };
    prevTrack();
    expect(now()).toBe(1);
  });

  it('Back still works after turning shuffle on', () => {
    const lib = [1, 2, 3, 4].map((i) => song(i));
    tracks.value = lib;
    playTracks(lib, 0);
    nextTrack();
    toggleShuffle();
    prevTrack();
    expect(now()).toBe(1);
    toggleShuffle();
  });

  it('Back skips a song that was deleted', () => {
    const lib = [1, 2, 3].map((i) => song(i));
    tracks.value = lib;
    playTracks([lib[0]]);
    playTracks([lib[1]]);
    playTracks([lib[2]]);
    tracks.value = [lib[0], lib[2]];
    prevTrack();
    expect(now()).toBe(1);
  });

  it('Next on the last song goes on with a song like it', async () => {
    const lib = [song(1), song(2, 'Someone', 'Jazz'), song(3)];
    tracks.value = lib;
    playTracks([lib[0]]);
    nextTrack();
    await settle();
    expect(now()).toBe(3);
    nextTrack();
    expect(now()).toBe(2);
  });

  it('Next goes round when everything was played, even with it all turned off', async () => {
    const lib = [song(1), song(2)];
    tracks.value = lib;
    playTracks(lib, 1);
    nextTrack();
    await settle();
    expect(now()).toBe(1);
    prevTrack();
    expect(now()).toBe(2);
    settings.value = { ...settings.value, autoplay: false, nextLoop: false };
    nextTrack();
    expect(now()).toBe(1);
  });

  it('downloads a new song in the background and plays it next', async () => {
    settings.value = { ...settings.value, nextDownload: true };
    serverStatus.value = 'ok';
    dlTool.value = { supported: true, on: true, ready: true, installing: false, version: '1', checked: 0, error: null, ffmpeg: true };
    const lib = [song(1), song(2)];
    tracks.value = lib;
    const url = 'https://www.youtube.com/watch?v=abcdefghijk';
    const hit = { service: 'youtube', id: 'abcdefghijk', title: 'Brand New', artist: 'Harbor Lights', duration_ms: 200_000, url } as ExternalHit;
    const job: DownloadJob = { id: 'j1', url, video: false, state: 'queued', progress: 0, title: null, error: null, path: null, duplicate: false };
    const a = api.value!;
    a.externalSearch = vi.fn().mockResolvedValue({ results: [hit], sources: [], lookups: [] });
    a.startSiteDownload = vi.fn().mockResolvedValue(job);
    a.siteDownloads = vi.fn().mockResolvedValue({ tool: dlTool.value, jobs: [job] });
    playTracks(lib, 1);
    nextTrack();
    await settle();
    expect(now()).toBe(1); // something plays while it downloads
    expect(a.startSiteDownload).toHaveBeenCalledWith(url, false);
    tracks.value = [...lib, { ...song(9), source: url }];
    await settle();
    expect(queue.value.items.map((t) => t.id)).toContain(9);
    nextTrack();
    expect(now()).toBe(9);
  });

  it('downloads nothing when that is off', async () => {
    dlTool.value = { supported: true, on: true, ready: true, installing: false, version: '1', checked: 0, error: null, ffmpeg: true };
    const lib = [song(1)];
    tracks.value = lib;
    const a = api.value!;
    a.externalSearch = vi.fn();
    playTracks(lib);
    nextTrack();
    await settle();
    expect(now()).toBe(1);
    expect(a.externalSearch).not.toHaveBeenCalled();
  });
});
