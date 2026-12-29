import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from './api';
import { albumIn, artistIn, keptLibrary } from './keptLibrary';
import { retryWait, startReconnecting } from './net';
import { albums, artists, conn, disconnect, health, libraryLoaded, me, refreshLibrary, route, serverStatus, synced, tracks } from './store';

/** Just enough of IndexedDB: one store of one database. */
function fakeIdb(data: Map<string, unknown>) {
  const req = <T,>(result: () => T) => {
    const r = { result: undefined as T, onsuccess: null as null | (() => void) };
    queueMicrotask(() => {
      r.result = result();
      r.onsuccess?.();
    });
    return r;
  };
  const s = {
    get: (k: string) => req(() => structuredClone(data.get(k))),
    put: (v: unknown, k: string) => req(() => void data.set(k, structuredClone(v))),
    delete: (k: string) => req(() => void data.delete(k)),
  };
  return { open: () => req(() => ({ transaction: () => ({ objectStore: () => s }), close: () => undefined })) };
}

const song = (id: number, extra: Partial<Track> = {}) => ({ id, title: `Song ${id}`, duration_ms: 1000, artist: 'Harbor Lights', artist_id: 7, album_id: 1, ...extra }) as Track;
const lib: Record<string, unknown> = {
  '/api/health': { ok: true, id: 'srv', name: 'Home', version: '1', onion_address: null, transcoding: false },
  '/api/me': { id: 1, name: 'sam', role: 'admin' },
  '/api/albums': [{ id: 1, title: 'Low Tide', album_artist: 'Harbor Lights', album_artist_id: 7, year: 2026, track_count: 2, duration_ms: 2000, cover_track_id: 1 }],
  '/api/artists': [{ id: 7, name: 'Harbor Lights', album_count: 1, track_count: 2 }],
  '/api/tracks': [song(2, { track_no: 2 }), song(1, { track_no: 1 })],
};
let data: Map<string, unknown>;
/** 'up', 'down', 'denied', or a server that never answers. */
let server: 'up' | 'down' | 'denied' | 'silent';
const server1 = { url: 'http://music.example', token: 'fm_x', name: 'Home' };

/** Closes the app and opens it again: only what's stored is left. */
function reopen(c = server1) {
  conn.value = null;
  health.value = null;
  me.value = null;
  albums.value = [];
  artists.value = [];
  tracks.value = [];
  libraryLoaded.value = false;
  synced.value = false;
  serverStatus.value = 'none';
  conn.value = c;
}

beforeEach(() => {
  data = new Map();
  server = 'up';
  vi.stubGlobal('indexedDB', fakeIdb(data));
  vi.stubGlobal('fetch', (url: string) => {
    if (server === 'silent') return new Promise(() => undefined);
    if (server === 'down') return Promise.reject(new TypeError('Failed to fetch'));
    const body = lib[new URL(url).pathname];
    return Promise.resolve(server === 'denied' ? new Response('{"error":"no"}', { status: 401 }) : new Response(JSON.stringify(body ?? []), { headers: { 'content-type': 'application/json' } }));
  });
  reopen();
});
afterEach(() => {
  disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('opening with the library as last seen', () => {
  it('shows your music while the server has not answered yet', async () => {
    await refreshLibrary();
    expect(synced.value).toBe(true);
    reopen();
    server = 'silent';
    void refreshLibrary();
    await vi.waitFor(() => expect(libraryLoaded.value).toBe(true));
    expect(tracks.value.map((t) => t.id)).toEqual([2, 1]);
    // Likes and playlists are filed under the server's id, so it has to be there too.
    expect(health.value?.id).toBe('srv');
    expect(serverStatus.value).toBe('checking');
    expect(synced.value).toBe(false);
    expect(route.value.name).toBe('home');
  });

  it('stays open offline, with nothing downloaded', async () => {
    await refreshLibrary();
    reopen();
    server = 'down';
    await refreshLibrary();
    await vi.waitFor(() => expect(libraryLoaded.value).toBe(true));
    expect(serverStatus.value).toBe('offline');
    expect(albums.value).toHaveLength(1);
  });

  it('never shows one server’s library for another', async () => {
    await refreshLibrary();
    reopen({ ...server1, url: 'http://other.example' });
    server = 'down';
    await refreshLibrary();
    await new Promise((r) => setTimeout(r, 20));
    expect(libraryLoaded.value).toBe(false);
  });

  it('forgets it when you sign out, or the server signs you out', async () => {
    await refreshLibrary();
    expect(await keptLibrary(server1)).not.toBeNull();
    expect(JSON.stringify([...data.values()])).not.toContain('fm_x');
    disconnect();
    await vi.waitFor(() => expect(data.size).toBe(0));
    reopen();
    await refreshLibrary();
    expect(data.size).toBe(1);
    server = 'denied';
    await refreshLibrary();
    expect(serverStatus.value).toBe('denied');
    await vi.waitFor(() => expect(data.size).toBe(0));
  });
});

describe('coming back', () => {
  it('waits longer between tries, up to a minute', () => {
    expect([0, 1, 9].map(retryWait)).toEqual([3000, 6000, 60_000]);
  });

  it('gets the library again on its own once the server answers', async () => {
    server = 'down';
    await refreshLibrary();
    expect(serverStatus.value).toBe('offline');
    vi.useFakeTimers();
    const stop = startReconnecting();
    await vi.advanceTimersByTimeAsync(3100);
    // Still away: it says so, instead of flickering to "connecting".
    expect(serverStatus.value).toBe('offline');
    server = 'up';
    await vi.advanceTimersByTimeAsync(6100);
    expect(serverStatus.value).toBe('ok');
    expect(tracks.value).toHaveLength(2);
    stop();
  });
});

describe('pages from the library here', () => {
  it('has an album in order, and an artist with their albums', async () => {
    await refreshLibrary();
    expect(albumIn(1, albums.value, tracks.value)?.tracks.map((t) => t.id)).toEqual([1, 2]);
    expect(albumIn(5, albums.value, tracks.value)).toBeNull();
    const a = artistIn(7, artists.value, albums.value, tracks.value);
    expect([a?.albums.length, a?.tracks.length]).toEqual([1, 2]);
    expect(artistIn(9, artists.value, albums.value, tracks.value)).toBeNull();
  });
});
