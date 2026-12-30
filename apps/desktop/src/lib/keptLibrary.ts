// The library as it was last seen, kept on this device so the app opens with
// your music at once and refreshes it when the server answers. It holds no
// token. IndexedDB, unlike Cache Storage, also works on plain http, which is
// how many home servers are reached.
import { artistsOf } from './credits';
import { connKey } from './api';
import type { Album, AlbumDetail, Artist, ArtistDetail, Health, Me, ServerConn, Track } from './api';

export interface KeptLibrary {
  health: Health;
  me: Me;
  albums: Album[];
  artists: Artist[];
  tracks: Track[];
}

const DB = 'fm-library';
const KEY = 'library';

/** What a server's library is filed under: this device's own has a new address each run. */
export const keptKey = (c: ServerConn): string => (c.local ? 'this-device' : connKey(c));

/** Music in this browser is already here, so it isn't kept twice. */
const keeps = (c: ServerConn) => !c.browser && typeof indexedDB !== 'undefined';

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  try {
    return await new Promise<T>((ok, no) => {
      const r = f(d.transaction('kv', mode).objectStore('kv'));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  } finally {
    d.close();
  }
}

/** Keeps this server's library in place of the last one. */
export async function keepLibrary(c: ServerConn, lib: KeptLibrary): Promise<void> {
  if (keeps(c)) await run('readwrite', (s) => s.put({ ...lib, server: keptKey(c) }, KEY));
}

/** The library kept for this server, if any. */
export async function keptLibrary(c: ServerConn): Promise<KeptLibrary | null> {
  if (!keeps(c)) return null;
  const k = await run<(KeptLibrary & { server: string }) | undefined>('readonly', (s) => s.get(KEY));
  return k?.server === keptKey(c) ? k : null;
}

export async function forgetLibrary(): Promise<void> {
  if (typeof indexedDB !== 'undefined') await run('readwrite', (s) => s.delete(KEY));
}

/** An album's page from the library already here, or null when it isn't in it. */
export function albumIn(id: number, albums: Album[], tracks: Track[]): AlbumDetail | null {
  const album = albums.find((a) => a.id === id);
  const songs = tracks
    .filter((t) => t.album_id === id)
    .sort((a, b) => (a.disc_no ?? 1) - (b.disc_no ?? 1) || (a.track_no ?? 0) - (b.track_no ?? 0) || a.id - b.id);
  return album && songs.length ? { album, tracks: songs } : null;
}

/** An artist's page from the library already here, or null when they aren't in it. */
export function artistIn(id: number, artists: Artist[], albums: Album[], tracks: Track[]): ArtistDetail | null {
  const artist = artists.find((a) => a.id === id);
  const songs = tracks.filter((t) => artistsOf(t).some((a) => a.id === id));
  const theirs = albums.filter((a) => a.album_artist_id === id).sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
  return artist && (songs.length || theirs.length) ? { artist, albums: theirs, tracks: songs } : null;
}
