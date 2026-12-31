// Downloading several songs at once: the ones picked in Search, and
// everything by an artist.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { ArtistOnline } from '../components/ArtistOnline';
import { LibDownloads } from '../components/LibDownloads';
import { Toast } from '../components/Overlays';
import { Api, ApiError, type ExternalHit, type SongToGet } from '../lib/api';
import { dlJobs, dlTool } from '../lib/siteDownloads';
import { conn, forgetHistory, go, route } from '../lib/store';
import { Search } from './Search';

const hit = (id: string, title: string, artist = 'Harbor Lights'): ExternalHit => ({ service: 'youtube', id, title, artist, duration_ms: 200_000, image: null, url: `https://www.youtube.com/watch?v=${id}`, embed: null });
const song = (title: string, n: number) => ({ title, artist: 'Harbor Lights', release: 'Coast', date: `2026-01-0${n}`, duration_ms: 200_000, rank: 1, image: null, url: `https://www.deezer.com/track/${n}` });
let sent: SongToGet[][] = [];
let removed: string[] = [];
let old = false;

const Pages = () => {
  const r = route.value;
  return (
    <>
      {r.name === 'search' ? <Search r={r} /> : r.name === 'library' ? <LibDownloads /> : <ArtistOnline name="Harbor Lights" />}
      <Toast />
    </>
  );
};
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const find = (label: string) => [...document.querySelectorAll<HTMLElement>('button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label);
const press = async (label: string) => {
  expect(find(label), label).not.toHaveLength(0);
  await act(async () => find(label).at(-1)!.click());
};

beforeEach(async () => {
  vi.useFakeTimers();
  sent = [];
  removed = [];
  old = false;
  vi.spyOn(Api.prototype as unknown as { req: (...a: unknown[]) => unknown }, 'req').mockImplementation((async (m: string, path: string, body: { songs: SongToGet[]; from: number }) => {
    if (path === '/api/external/search') return { results: [hit('aaaaaaaaaaa', 'Low Tide'), hit('bbbbbbbbbbb', 'Lanterns'), hit('ccccccccccc', 'Undertow')], playlists: [], sources: [], lookups: [] };
    if (path === '/api/external/artist/songs') return body.from ? { songs: [song('Harbour Wall (Live)', 3)], next: null, lookups: [] } : { songs: [song('Low Tide', 1), song('Breakwater', 2)], next: 2, lookups: [] };
    if (path.startsWith('/api/search')) return { tracks: [], albums: [], artists: [] };
    if (path === '/api/downloads' && m === 'GET') return { tool: { supported: true, on: true, ready: true }, jobs: dlJobs.value };
    if (path === '/api/downloads/songs' && !old) {
      sent.push(body.songs);
      const jobs = body.songs.map((s, i) => ({ id: `j${i}`, url: s.url ?? '', video: false, state: 'queued', progress: 0, title: s.title, error: null, path: null, duplicate: false }));
      return { count: jobs.length, already: 0, jobs, lookups: [] };
    }
    if (m === 'DELETE') return removed.push(path), { removed: 1 };
    throw new ApiError(404, 'no');
  }) as never);
  conn.value = { url: 'http://a.example', token: 't', name: 'A', local: true } as never;
  dlTool.value = { supported: true, on: true, ready: true } as never;
  dlJobs.value = [];
  forgetHistory();
  document.body.innerHTML = '<div id="r"></div>';
});
afterEach(() => {
  act(() => render(null, document.getElementById('r')!));
  vi.useRealTimers();
  vi.restoreAllMocks();
  conn.value = null;
});
async function open(r: Parameters<typeof go>[0]) {
  act(() => {
    go(r);
    render(<Pages />, document.getElementById('r')!);
  });
  await wait(5000);
}

describe('downloading several songs', () => {
  it('downloads the songs picked in a search, and stops them all', async () => {
    await open({ name: 'search', q: 'harbor lights' });
    await press('Select songs');
    await press('Select Low Tide');
    await press('Select Undertow');
    await press('Select Lanterns');
    await press('Select Lanterns');
    expect(document.querySelector('.pick-count')!.textContent).toBe('2 songs selected');
    await press('Select all 3');
    expect(document.querySelector('.pick-count')!.textContent).toBe('3 songs selected');
    await press('Select Lanterns');
    await press('Download');
    expect(sent.map((l) => l.map((s) => s.url))).toEqual([[hit('aaaaaaaaaaa', '').url, hit('ccccccccccc', '').url]]);
    expect(document.querySelector('.pick-bar')).toBeNull();
    expect(document.body.textContent).toContain('Downloading 2 songs…');
    await open({ name: 'library' });
    await press('Stop all');
    expect(removed).toEqual(['/api/downloads?failed=false']);
    expect(dlJobs.value).toEqual([]);
  });

  it('downloads everything by an artist, by name where the page isn’t known', async () => {
    await open({ name: 'artist', id: 1 });
    await press('Download all songs');
    await wait(5000);
    await press('Download 5 songs');
    const by = new Map(sent[0].map((s) => [s.title, s]));
    expect([...by.keys()].sort()).toEqual(['Breakwater', 'Harbour Wall (Live)', 'Lanterns', 'Low Tide', 'Undertow']);
    expect(by.get('Low Tide')!.url).toContain('aaaaaaaaaaa');
    expect(by.get('Breakwater')).toMatchObject({ page: 'https://www.deezer.com/track/2', artist: 'Harbor Lights', ms: 200_000 });
    expect(by.get('Breakwater')!.url).toBeUndefined();
  });

  it('can leave out live versions, and says when the server is too old', async () => {
    old = true;
    await open({ name: 'artist', id: 1 });
    await press('Download all songs');
    await wait(5000);
    await act(async () => document.querySelector<HTMLInputElement>('.del-dialog input')!.click());
    await press('Download 4 songs');
    expect(document.body.textContent).toContain('Your server needs an update');
    expect(document.querySelector('.del-dialog')).not.toBeNull();
  });
});
