import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, type Track } from './api';
import { download, downloaded, isDownloaded, keepLibrary, keptLibrary, removeAllDownloads, removeDownloads, songKey } from './downloads';

class FakeCache {
  m = new Map<string, Response>();
  async match(k: string) {
    return this.m.get(k)?.clone();
  }
  async put(k: string, r: Response) {
    this.m.set(k, r);
  }
  async delete(k: string) {
    return this.m.delete(k);
  }
}

const store = new Map<string, FakeCache>();
const song = (id: number, extra: Partial<Track> = {}) => ({ id, title: `Song ${id}`, duration_ms: 1000, ...extra }) as Track;
const a = new Api({ url: 'https://music.example', token: 'fm_' + '0'.repeat(64) });

beforeEach(() => {
  vi.stubGlobal('caches', {
    open: async (n: string) => store.get(n) ?? store.set(n, new FakeCache()).get(n)!,
    delete: async (n: string) => store.delete(n),
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => (url.includes('/tracks/3/') ? new Response('', { status: 404 }) : new Response('audio'))),
  );
});
afterEach(async () => {
  await removeAllDownloads();
  vi.unstubAllGlobals();
});

describe('downloads', () => {
  it('keeps songs without the token in the key, and skips what is not a library song', async () => {
    const failed = await download(a, [song(1), song(2), song(3), song(9, { radio: { id: 'r' } as Track['radio'] })]);
    expect(failed).toBe(1);
    expect(isDownloaded(a, song(1))).toBe(true);
    expect(isDownloaded(a, song(3))).toBe(false);
    const cache = store.get('fm-downloads')!;
    expect([...cache.m.keys()]).toEqual([songKey(a, 1), songKey(a, 2)]);
    expect([...cache.m.keys()].some((k) => k.includes('token'))).toBe(false);
  });

  it('removes downloads', async () => {
    await download(a, [song(1), song(2)]);
    await removeDownloads(a, [song(1)]);
    expect(isDownloaded(a, song(1))).toBe(false);
    expect(downloaded.value.size).toBe(1);
    expect(await store.get('fm-downloads')!.match(songKey(a, 1))).toBeUndefined();
  });

  it('keeps the library list only once something is downloaded', async () => {
    const snap = { albums: [], artists: [], tracks: [song(1)] };
    await keepLibrary(a, snap);
    expect(await keptLibrary(a)).toBeNull();
    await download(a, [song(1)]);
    await keepLibrary(a, snap);
    expect((await keptLibrary(a))?.tracks[0].id).toBe(1);
  });
});
