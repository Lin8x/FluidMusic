import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, type Track } from './api';
import { download, downloaded, downloading, isDownloaded, keepLibrary, keptLibrary, removeAllDownloads, removeDownloads, songKey, songProgress } from './downloads';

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

  it('says how much of each song is here', async () => {
    const seen: (number | null)[][] = [];
    const stop = downloading.subscribe(() => seen.push([1, 2, 8].map((id) => songProgress(song(id)))));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const half = new Uint8Array(500);
        const body = new ReadableStream({
          start(c) {
            c.enqueue(half);
            c.enqueue(half);
            c.close();
          },
        });
        return new Response(body, { headers: { 'content-length': '1000' } });
      }),
    );
    // The stand-in cache reads the whole song, as the real one does.
    const put = FakeCache.prototype.put;
    FakeCache.prototype.put = async function (k, r) {
      this.m.set(k, new Response(await r.arrayBuffer()));
    };
    await download(a, [song(1), song(2)]);
    FakeCache.prototype.put = put;
    stop();
    // The first fills while the second waits; a song nobody asked for has no bar.
    expect(seen).toContainEqual([0.5, 0, null]);
    expect(seen).toContainEqual([null, 0.5, null]);
    expect(seen.at(-1)).toEqual([null, null, null]);
    expect((await (await store.get('fm-downloads')!.match(songKey(a, 1)))!.arrayBuffer()).byteLength).toBe(1000);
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
