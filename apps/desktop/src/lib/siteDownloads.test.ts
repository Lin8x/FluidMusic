import { describe, expect, it } from 'vitest';
import type { DownloadJob } from './api';
import { DOWNLOADABLE, dlPaused, jobLine, looksLikeLink, pendingJobs } from './siteDownloads';

const job = (x: Partial<DownloadJob>): DownloadJob => ({
  id: 'a',
  url: 'https://youtube.com/watch?v=x',
  video: false,
  state: 'queued',
  progress: 0,
  title: null,
  error: null,
  path: null,
  duplicate: false,
  ...x,
});

describe('site downloads', () => {
  it('knows a pasted link', () => {
    expect(looksLikeLink(' https://soundcloud.com/a/b ')).toBe(true);
    expect(looksLikeLink('daft punk')).toBe(false);
    expect(looksLikeLink('file:///etc/passwd')).toBe(false);
  });

  it('says how each download is going', () => {
    expect(jobLine(job({}))).toBe('Waiting…');
    expect(jobLine(job({ state: 'running', progress: 41.6 }))).toBe('42%');
    expect(jobLine(job({ state: 'done', path: 'A/B/C.m4a' }))).toBe('Saved to A/B/C.m4a');
    expect(jobLine(job({ state: 'done', duplicate: true }))).toBe('Already in your library, so it wasn’t downloaded again');
    expect(jobLine(job({ state: 'failed', error: 'nope' }))).toBe('nope');
    dlPaused.value = true;
    expect(jobLine(job({}))).toBe('Stopped');
    dlPaused.value = false;
  });

  it('lists what is on its way: running, then waiting in turn, then what failed', () => {
    // As the server sends them: newest first.
    const jobs = [
      job({ id: 'third' }),
      job({ id: 'second' }),
      job({ id: 'bad', state: 'failed' }),
      job({ id: 'now', state: 'running' }),
      job({ id: 'old', state: 'done' }),
    ];
    expect(pendingJobs(jobs).map((j) => j.id)).toEqual(['now', 'second', 'third', 'bad']);
  });

  it('never offers Spotify downloads', () => {
    expect(DOWNLOADABLE.has('spotify')).toBe(false);
    expect(DOWNLOADABLE.has('youtube')).toBe(true);
  });
});

describe('playlist links', () => {
  it('knows a playlist from a single song', async () => {
    const { looksLikePlaylist } = await import('./siteDownloads');
    expect(looksLikePlaylist('https://www.youtube.com/playlist?list=PLabc')).toBe(true);
    expect(looksLikePlaylist('https://www.youtube.com/watch?v=abcdefghijk&list=PLabc')).toBe(true);
    expect(looksLikePlaylist('https://www.youtube.com/watch?v=abcdefghijk')).toBe(false);
    expect(looksLikePlaylist('https://soundcloud.com/someone/sets/road-trip')).toBe(true);
    expect(looksLikePlaylist('https://someone.bandcamp.com/album/first')).toBe(true);
    expect(looksLikePlaylist('not a link')).toBe(false);
  });
});
