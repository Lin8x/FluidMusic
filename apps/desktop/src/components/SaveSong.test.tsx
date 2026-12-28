import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { suggestionTrack, type DownloadJob, type DownloadTool, type ExternalHit, type Track } from '../lib/api';
import { hitTrack } from '../lib/info';
import { freeSaves, onlineFrom, saveLabel, saveSong, saveState, saveWay } from '../lib/saveSong';
import { dlJobs, dlTool } from '../lib/siteDownloads';
import { api, conn, me, tracks } from '../lib/store';
import { youtubeTrack } from './EmbedPlayer';
import { SavePill } from './SaveSong';

const URL = 'https://www.youtube.com/watch?v=abcdefghijk';
const hit = (service: string, url = URL): ExternalHit => ({ service, id: 'abcdefghijk', title: 'Low Tide', artist: 'Harbor Lights', duration_ms: 200_000, image: null, url, embed: null }) as ExternalHit;
const yt = youtubeTrack(hit('youtube'));
const free = suggestionTrack({ id: 'f1', title: 'Paper Boat', artist: 'Mira Okafor', source: 'ccMixter', license: 'CC BY', duration_ms: 1000, page: null, genres: [], because: '', has_cover: false });
const mine = { id: 7, title: 'Low Tide', artist: 'Harbor Lights', duration_ms: 200_000 } as Track;
const job = (x: Partial<DownloadJob>): DownloadJob => ({ id: 'a', url: URL, video: false, state: 'queued', progress: 0, title: null, error: null, path: null, duplicate: false, ...x });
const tool = (ready: boolean) => ({ ready, on: ready, supported: true }) as DownloadTool;

describe('saving a song you see that is not in your library', () => {
  beforeEach(() => {
    conn.value = { url: 'http://x', token: 'fm_x', local: true } as typeof conn.value;
    dlTool.value = tool(true);
    dlJobs.value = [];
    tracks.value = [];
    freeSaves.value = new Map();
  });

  it('knows how each kind is saved', () => {
    expect(saveWay(yt)).toEqual({ by: 'site', service: 'youtube', url: URL });
    expect(saveWay(hitTrack(hit('soundcloud', 'https://soundcloud.com/a/b')))).toEqual({ by: 'site', service: 'soundcloud', url: 'https://soundcloud.com/a/b' });
    expect(saveWay(free)).toEqual({ by: 'free', id: 'f1' });
    // Spotify can't be saved, and your own songs already are.
    expect(saveWay(hitTrack(hit('spotify')))).toBeNull();
    expect(saveState(mine)).toBeNull();
  });

  it('follows the download, and leaves the video out of it', () => {
    expect(saveState(yt)).toEqual({ is: 'new' });
    dlJobs.value = [job({ video: true, state: 'done' })];
    expect(saveState(yt)).toEqual({ is: 'new' });
    dlJobs.value = [job({ state: 'running', progress: 41.6 })];
    expect(saveLabel(saveState(yt)!)).toBe('Saving 42%');
    dlJobs.value = [job({ state: 'failed' })];
    expect(saveState(yt)).toEqual({ is: 'failed' });
    dlJobs.value = [job({ state: 'done' })];
    expect(saveState(yt)).toEqual({ is: 'saved' });
    expect(onlineFrom(yt)).toBe('YouTube');
    dlJobs.value = [];
    expect(onlineFrom(yt)).toBe('YouTube · Not saved');
  });

  it('says when you already have the song', () => {
    tracks.value = [mine];
    expect(saveState(yt)).toEqual({ is: 'have' });
  });

  it('is only for whoever manages the library', () => {
    conn.value = { url: 'http://x', token: 'fm_x' } as typeof conn.value;
    me.value = { role: 'member' } as unknown as typeof me.value;
    expect(saveState(yt)).toBeNull();
    expect(saveState(free)).toBeNull();
    me.value = { role: 'admin' } as unknown as typeof me.value;
    expect(saveState(yt)).toEqual({ is: 'new' });
  });

  it('points to Settings while the downloader is off, but still saves free songs', () => {
    dlTool.value = tool(false);
    expect(saveState(yt)).toEqual({ is: 'off' });
    expect(saveState(free)).toEqual({ is: 'new' });
  });

  it('saves a free song once, and can be tried again when it fails', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValue({ track: null, path: '', duplicate: false });
    api.value!.saveFound = save as never;
    expect(await saveSong(free)).toBe(false);
    expect(saveState(free)).toEqual({ is: 'new' });
    const going = saveSong(free);
    expect(saveState(free)).toEqual({ is: 'saving', pct: 0 });
    void saveSong(free);
    await going;
    expect(saveState(free)).toEqual({ is: 'saved' });
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('downloads the sound of a YouTube song from the button', async () => {
    const start = vi.fn().mockResolvedValue(job({}));
    api.value!.startSiteDownload = start as never;
    const root = document.createElement('div');
    act(() => render(<SavePill t={yt} />, root));
    const button = root.querySelector('button')!;
    expect(button.textContent).toContain('Save song');
    await act(async () => button.click());
    expect(start).toHaveBeenCalledWith(URL, false);
    expect(button.textContent).toContain('Saving…');
    expect(button.disabled).toBe(true);
    render(null, root);
  });
});
