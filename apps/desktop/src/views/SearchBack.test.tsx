// Going back to a search finds it as it was left, and a playlist found online
// opens to its songs.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { TopBar } from '../components/Shell';
import { Api, ApiError, type ExternalHit, type ExternalPlaylist } from '../lib/api';
import { lastSearch, openSearch } from '../lib/searchKeep';
import { active } from '../lib/profiles';
import { queue } from '../lib/player';
import { back, conn, forgetHistory, go, route, type Route } from '../lib/store';
import { OnlinePlaylistPage, whyNot } from './OnlinePlaylist';
import { Search } from './Search';

const hit = (id: string, title: string): ExternalHit => ({ service: 'youtube', id, title, artist: 'Harbor Lights', duration_ms: 200_000, image: null, url: `https://www.youtube.com/watch?v=${id}`, embed: null });
const list = (id: string): ExternalPlaylist => ({ service: 'youtube', id, title: 'Harbor Lights Essentials', owner: 'Robot Fan', count: 2, image: null, url: `https://www.youtube.com/playlist?list=${id}`, embed: null });

const search = vi.fn(async (_: { q: string }) => ({ results: [hit('aaaaaaaaaaa', 'Low Tide')], playlists: [list('PL1')], sources: [], lookups: [] }));
const songs = vi.fn();

const Pages = () => {
  const r = route.value;
  return (
    <>
      <TopBar onMenu={() => undefined} />
      {r.name === 'search' ? <Search r={r} /> : r.name === 'onlinePlaylist' ? <OnlinePlaylistPage p={r.list} /> : <p>{r.name}</p>}
    </>
  );
};
const box = () => document.querySelector<HTMLInputElement>('.searchbox input')!;
const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const press = (label: string) => act(() => [...document.querySelectorAll<HTMLElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === label)!.click());
const type = (v: string) =>
  act(() => {
    box().value = v;
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(Api.prototype as unknown as { req: (...a: unknown[]) => unknown }, 'req').mockImplementation((async (_m: string, path: string, body: { q: string }) => {
    if (path.startsWith('/api/external/search')) return search(body);
    if (path.startsWith('/api/external/playlist')) return songs(body);
    if (path.startsWith('/api/search')) return { tracks: [], albums: [], artists: [] };
    throw new ApiError(404, 'no');
  }) as never);
  conn.value = { url: 'http://a.example', token: 't', name: 'A' } as never;
  forgetHistory();
  lastSearch.value = null;
  search.mockClear();
  songs.mockReset();
  document.body.innerHTML = '<div id="r"></div>';
  act(() => render(<Pages />, document.getElementById('r')!));
});
afterEach(() => {
  act(() => render(null, document.getElementById('r')!));
  vi.useRealTimers();
  vi.restoreAllMocks();
  conn.value = null;
  active.value = null;
});

async function searchFor(q: string) {
  type(q);
  await wait(5000);
}

describe('going back to a search', () => {
  it('keeps the words, the choice and the results', async () => {
    await searchFor('harbor lights');
    expect(document.body.textContent).toContain('Low Tide');
    act(() => [...document.querySelectorAll<HTMLElement>('.search-in button')].find((b) => b.textContent!.startsWith('Playlists'))!.click());
    expect(document.body.textContent).not.toContain('Low Tide');
    act(() => go({ name: 'albums' }));
    expect(box().value).toBe('harbor lights');
    act(() => back());
    expect(box().value).toBe('harbor lights');
    // At once, without asking anyone again.
    expect(document.body.textContent).toContain('Harbor Lights Essentials');
    expect(document.querySelector('.search-in .on')!.textContent).toMatch(/^Playlists/);
    await wait(5000);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('finds answers that came while another page was open', async () => {
    type('harbor lights');
    act(() => go({ name: 'albums' }));
    await wait(5000);
    act(() => back());
    expect(document.body.textContent).toContain('Low Tide');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('comes back from the Search button and the box, until it is cleared', async () => {
    await searchFor('harbor lights');
    act(() => go({ name: 'home' }));
    act(() => openSearch());
    expect(route.value).toMatchObject({ name: 'search', q: 'harbor lights' });
    act(() => go({ name: 'home' }));
    act(() => box().focus());
    expect(route.value).toMatchObject({ name: 'search', q: 'harbor lights' });
    press('Clear search');
    act(() => go({ name: 'home' }));
    expect(box().value).toBe('');
  });

  it('tells two searches apart', async () => {
    await searchFor('harbor lights');
    act(() => go({ name: 'search', q: 'okon' }));
    await wait(5000);
    expect(box().value).toBe('okon');
    act(() => back());
    expect(box().value).toBe('harbor lights');
    expect(document.querySelector('h1')!.textContent).toContain('harbor lights');
    expect(search.mock.calls.map((c) => c[0].q)).toEqual(['harbor lights', 'okon']);
  });

  it('is gone in another profile', async () => {
    // Previews, because those never save.
    const as = (id: string | null) =>
      act(() => {
        active.value = id ? { id, session: 1, mode: 'normal', preview: true } : null;
      });
    as('a');
    await searchFor('harbor lights');
    as(null);
    as('a');
    expect(box().value).toBe('harbor lights');
    as('b');
    expect(box().value).toBe('');
    expect((route.value as Route).name).toBe('home');
    act(() => back());
    expect(route.value.name).toBe('home');
  });
});

describe('a playlist found online', () => {
  it('opens to its songs, plays from the one pressed, and is there when you come back', async () => {
    songs.mockResolvedValue({ title: 'Harbor Lights Essentials', owner: 'Robot Fan', count: 3, songs: [hit('aaaaaaaaaaa', 'Low Tide'), hit('bbbbbbbbbbb', 'Night Drive'), hit('aaaaaaaaaaa', 'Low Tide')], more: true, lookups: [] });
    await searchFor('harbor lights');
    press('Open the playlist Harbor Lights Essentials from YouTube');
    await wait(10);
    expect(songs).toHaveBeenCalledWith({ service: 'youtube', id: 'PL1', key: null });
    expect(document.querySelectorAll('.found-row').length).toBe(3);
    expect(document.body.textContent).toContain('These are the first 3 songs');
    press('Play Night Drive from YouTube');
    expect(queue.value.items.map((t: { title: string | null }) => t.title)).toEqual(['Low Tide', 'Night Drive', 'Low Tide']);
    act(() => back());
    expect(document.body.textContent).toContain('Low Tide');
    press('Open the playlist Harbor Lights Essentials from YouTube');
    await wait(10);
    expect(songs).toHaveBeenCalledTimes(1);
  });

  it('says why when the songs do not come', async () => {
    songs.mockRejectedValue(new ApiError(404, 'x'));
    act(() => go({ name: 'onlinePlaylist', list: list('PL2') }));
    await wait(10);
    expect(document.body.textContent).toContain('Your server needs an update');
    expect(whyNot(new ApiError(502, 'YouTube didn’t answer'))).toBe('YouTube didn’t answer');
  });
});
