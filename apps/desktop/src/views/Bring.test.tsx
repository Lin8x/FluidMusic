import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { Bring } from './Bring';
import { PlaylistPage } from './Playlists';
import { Toast } from '../components/Overlays';
import { createProfile } from '../lib/profiles';
import { conn, go, route, settings } from '../lib/store';
import { initVault } from '../lib/vault';

beforeAll(() => initVault(readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'))));

let root: HTMLElement;
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.textContent?.includes(text))!;
const press = (text: string) => act(async () => button(text).click());
const page = 'https://music.youtube.com/playlist?list=PL1';
const v = (id: string) => `https://www.youtube.com/watch?v=${id}`;
let asked: unknown[] = [];

function Page() {
  const r = route.value;
  return r.name === 'playlist' ? <PlaylistPage id={r.id} /> : <Bring key={r.name === 'bring' ? r.from : ''} from={r.name === 'bring' ? r.from : undefined} />;
}

beforeEach(() => {
  asked = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('/api/plugins/import')) {
      asked.push(JSON.parse(String(init?.body)).url);
      const items = [
        { title: 'Glass', artist: 'Mira', album: null, track_id: null, how: null, url: v('abc_DEF-123') },
        { title: 'Tide', artist: 'Mira', album: null, track_id: null, how: null },
        { title: 'Nowhere', artist: 'Mira', album: null, track_id: null, how: null },
      ];
      return json({ format: 'YouTube', playlists: [{ name: 'Road', items }], likes: [], lookups: [] });
    }
    if (url.endsWith('/api/external/find')) {
      const songs = JSON.parse(String(init?.body)).songs as { title: string }[];
      return json({ songs: songs.map((s) => (s.title === 'Tide' ? { service: 'youtube', id: 'tide_-tide1', title: 'Tide', artist: 'Mira', duration_ms: 1000, image: null, url: v('tide_-tide1'), embed: null } : null)), lookups: [] });
    }
    return new Response('{}', { status: 404 });
  });
  conn.value = { url: 'http://127.0.0.1:9', token: 'fm_x', local: true };
  createProfile({ name: 'Me', color: '#5E5CE6', photo: null, lock: null });
  act(() => go({ name: 'bring' }));
  document.body.innerHTML = '<div></div>';
  root = document.body.firstElementChild as HTMLElement;
  act(() => render(<><Page /><Toast /></>, root));
});

describe('Bring', () => {
  it('asks once to accept the risks, then a link becomes a playlist that plays', async () => {
    expect(root.textContent).toContain('your responsibility');
    expect(root.querySelector('input')).toBeNull();
    await press('I understand and accept');
    expect(settings.value.importAccepted?.v).toBe(1);
    await press('YouTube Music');
    const input = root.querySelector<HTMLInputElement>('input[type=url]')!;
    await act(async () => {
      input.value = page;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Bring my music');
    // The page opens, then its songs are looked for.
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
    expect(asked).toEqual([page]);
    expect(route.value.name).toBe('playlist');
    const rows = [...root.querySelectorAll('.tr.row .tn')].map((x) => x.textContent);
    expect(rows).toEqual(['Glass', 'Tide']);
    // The one that wasn't found has a list of its own.
    await press('Not found 1');
    const missing = () => [...root.querySelectorAll('.miss-row .tn')].map((x) => x.textContent);
    expect(missing()).toEqual(['Nowhere']);
    const find = root.querySelector<HTMLInputElement>('.missing input')!;
    await act(async () => {
      find.value = 'glass';
      find.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(missing()).toEqual([]);
    await press('Clear search');
    await act(async () => root.querySelector<HTMLElement>('[aria-label="Remove Nowhere"]')!.click());
    expect(root.querySelector('.missing')).toBeNull();
    await press('Undo');
    await press('Not found 1');
    expect(missing()).toEqual(['Nowhere']);
    await press('Songs 2');
    expect(root.querySelectorAll('.tr.row')).toHaveLength(2);
  });

  it('says so when it isn’t a link', async () => {
    if (button('I understand')) await press('I understand and accept');
    await press('SoundCloud');
    const input = root.querySelector<HTMLInputElement>('input[type=url]')!;
    await act(async () => {
      input.value = 'my music';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => void root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(root.querySelector('[role=alert]')!.textContent).toContain('playlist link');
    expect(asked).toHaveLength(0);
  });
});
