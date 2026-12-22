// Offline downloads: songs you choose are kept whole on this device (in the
// browser's Cache Storage, which the service worker also reads), so they play
// with no connection. The library list is kept too, so the app opens offline.
// Nothing here holds a token: cache keys are URLs without one.

import { signal } from '@preact/signals';
import type { Album, Artist, Track } from './api';
import { isLibraryTrack, type Api } from './api';
import { loadJson, saveJson } from './storage';

const CACHE = 'fm-downloads';

/** Keys (`server|trackId`) of the songs kept on this device. */
export const downloaded = signal<Set<string>>(new Set(loadJson<string[]>('fm.downloads', [])));
export interface Downloading {
  done: number;
  total: number;
  /** Songs still to come, the one arriving now included. */
  waiting: Set<number>;
  /** The song arriving now, and how much of it is here (0 to 1). */
  current: number;
  part: number;
}

/** Progress of the download running now, if any. */
export const downloading = signal<Downloading | null>(null);

/** How much of this song is here (0 to 1) while it's being kept or waiting its turn, else null. */
export function songProgress(t: Track): number | null {
  const d = downloading.value;
  if (!d || !isLibraryTrack(t) || !d.waiting.has(t.id)) return null;
  return d.current === t.id ? d.part : 0;
}

/** The same response, telling `onPart` how much of it has arrived. */
function counted(r: Response, onPart: (part: number) => void): Response {
  const size = Number(r.headers.get('content-length'));
  if (!r.body || !(size > 0) || typeof TransformStream === 'undefined') return r;
  let got = 0;
  let told = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      got += chunk.byteLength;
      const part = Math.min(1, got / size);
      // Every hundredth is enough for a bar.
      if (part - told >= 0.01) onPart((told = part));
      out.enqueue(chunk);
    },
  });
  return new Response(r.body.pipeThrough(count), { status: r.status, headers: r.headers });
}

const idKey = (a: Api, id: number) => `${a.conn.url}|${id}`;
/** The cache key the service worker looks up for a song (no token, no format). */
export const songKey = (a: Api, id: number) => `${a.conn.url}/api/tracks/${id}/stream`;
const libraryKey = (a: Api) => `${a.conn.url}/offline/library.json`;

const hasCaches = () => typeof caches !== 'undefined';

function save(next: Set<string>): void {
  downloaded.value = next;
  saveJson('fm.downloads', [...next]);
}

export function isDownloaded(a: Api | null | undefined, t: Track): boolean {
  return !!a && isLibraryTrack(t) && downloaded.value.has(idKey(a, t.id));
}

/** Of these tracks, the ones that can be downloaded (songs from your library). */
export const downloadable = (list: Track[]) => list.filter((t) => isLibraryTrack(t) && !t.external);

/** Keeps these songs on this device at original quality. Returns how many failed. */
export async function download(a: Api, list: Track[]): Promise<number> {
  if (!hasCaches() || downloading.value) return 0;
  const todo = downloadable(list).filter((t) => !isDownloaded(a, t));
  if (!todo.length) return 0;
  const cache = await caches.open(CACHE);
  let failed = 0;
  const waiting = new Set(todo.map((t) => t.id));
  downloading.value = { done: 0, total: todo.length, waiting, current: todo[0].id, part: 0 };
  for (const [i, t] of todo.entries()) {
    downloading.value = { ...downloading.value, current: t.id, part: 0 };
    try {
      const r = await fetch(a.streamUrl(t.id, 'Original', false));
      if (!r.ok || r.status !== 200) throw new Error(String(r.status));
      await cache.put(songKey(a, t.id), counted(r, (part) => (downloading.value = { ...downloading.value!, part })));
      save(new Set(downloaded.value).add(idKey(a, t.id)));
    } catch {
      failed++;
    }
    waiting.delete(t.id);
    downloading.value = { ...downloading.value, done: i + 1, waiting: new Set(waiting) };
  }
  downloading.value = null;
  return failed;
}

/** Removes these songs from this device (they stay on the server). */
export async function removeDownloads(a: Api, list: Track[]): Promise<void> {
  const cache = hasCaches() ? await caches.open(CACHE) : null;
  const next = new Set(downloaded.value);
  for (const t of list) {
    if (!next.delete(idKey(a, t.id))) continue;
    await cache?.delete(songKey(a, t.id));
  }
  save(next);
}

/** Removes every download. */
export async function removeAllDownloads(): Promise<void> {
  if (hasCaches()) await caches.delete(CACHE);
  save(new Set());
}

/** A playable URL for a downloaded song (for apps without a service worker). */
export async function offlineUrl(a: Api, t: Track): Promise<string | null> {
  if (!hasCaches() || !isDownloaded(a, t)) return null;
  const hit = await (await caches.open(CACHE)).match(songKey(a, t.id));
  return hit ? URL.createObjectURL(await hit.blob()) : null;
}

export interface LibrarySnapshot {
  albums: Album[];
  artists: Artist[];
  tracks: Track[];
}

/** Keeps the library list so the app can open offline (only once something is downloaded). */
export async function keepLibrary(a: Api, snap: LibrarySnapshot): Promise<void> {
  if (!hasCaches() || !downloaded.value.size) return;
  const body = JSON.stringify(snap);
  await (await caches.open(CACHE)).put(libraryKey(a), new Response(body, { headers: { 'content-type': 'application/json' } }));
}

/** The kept library list, if any. */
export async function keptLibrary(a: Api): Promise<LibrarySnapshot | null> {
  if (!hasCaches() || !downloaded.value.size) return null;
  const hit = await (await caches.open(CACHE)).match(libraryKey(a));
  return hit ? ((await hit.json()) as LibrarySnapshot) : null;
}
