import { describe, expect, it } from 'vitest';
import type { DownloadJob } from './api';
import { DOWNLOADABLE, jobLine, looksLikeLink } from './siteDownloads';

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
    expect(jobLine(job({ state: 'done', duplicate: true }))).toBe('Already in your library');
    expect(jobLine(job({ state: 'failed', error: 'nope' }))).toBe('nope');
  });

  it('never offers Spotify downloads', () => {
    expect(DOWNLOADABLE.has('spotify')).toBe(false);
    expect(DOWNLOADABLE.has('youtube')).toBe(true);
  });
});
