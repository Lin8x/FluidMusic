// Downloading a whole playlist found online with one press: the server saves
// its songs (siteDownloads.ts), and they become a playlist of yours with the
// same name. Songs join it as they arrive, in the online playlist's order,
// also when the app was closed meanwhile, because the playlist itself
// remembers which songs it's waiting for. The same rules as Android's
// PlaylistDownload.kt and the iPhone's PlaylistDownload.swift.
import { effect, untracked } from '@preact/signals';
import type { Api, ExternalHit } from './api';
import { visibleTracks } from './library';
import { ownedCopy, ownedIndex, sourceKey } from './owned';
import { active, inDecoy, newId, serverKey, trackKey, updateData, viewData, type OnlineSong, type Playlist } from './profiles';
import { dlJobs, startPlaylistDownload } from './siteDownloads';
import { go, refreshLibrary } from './store';

/** The same playlist however its address is written: a YouTube playlist's id, or the address without query. */
export function listKey(url: string): string | null {
  try {
    const u = new URL(url.trim());
    const id = /(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname.toLowerCase()) ? u.searchParams.get('list') : null;
    return id ? `youtube:list:${id}` : sourceKey(url);
  } catch {
    return null;
  }
}

/** What to look for once the songs arrive: the pages being saved, with the names when they're known. */
export function songsToGet(jobs: { url: string; title?: string | null }[], hits: ExternalHit[]): OnlineSong[] {
  const named = new Map(hits.map((h) => [sourceKey(h.url), h]));
  return jobs.map((j) => {
    const h = named.get(sourceKey(j.url));
    return h ? { url: j.url, title: h.title, artist: h.artist ?? undefined, ms: h.duration_ms ?? undefined } : { url: j.url };
  });
}

/**
 * Puts the songs that have arrived into the playlist, each after the one
 * before it online. A song that was already put in isn't put back when you
 * take it out. The same object when nothing changed.
 */
export function fillPlaylist(p: Playlist, find: (s: OnlineSong) => string | null): Playlist {
  if (!p.online) return p;
  const tracks = [...p.tracks];
  const songs = [...p.online.songs];
  let changed = false;
  for (let i = 0; i < songs.length; i++) {
    if (songs[i].key) continue;
    const key = find(songs[i]);
    if (!key) continue;
    changed = true;
    songs[i] = { url: songs[i].url, key };
    if (tracks.includes(key)) continue;
    let at = 0;
    for (let j = i - 1; j >= 0 && !at; j--) if (songs[j].key) at = tracks.indexOf(songs[j].key!) + 1;
    tracks.splice(at, 0, key);
  }
  return changed ? { ...p, tracks, online: { ...p.online, songs } } : p;
}

/** Adds songs an online playlist got since it was first downloaded. */
export function moreSongs(old: OnlineSong[], now: OnlineSong[]): OnlineSong[] {
  const have = new Set(old.map((s) => sourceKey(s.url)));
  return [...old, ...now.filter((s) => !have.has(sourceKey(s.url)))];
}

/** Your playlist made from this online one, if you downloaded it here. */
export function downloadedList(url: string): Playlist | undefined {
  const k = listKey(url);
  return k ? viewData.value.playlists.find((p) => p.online?.server === serverKey.value && listKey(p.online.url) === k) : undefined;
}

export interface ListProgress {
  have: number;
  total: number;
  /** Songs of it are downloading or waiting their turn. */
  live: boolean;
}

export function listProgress(p: Playlist): ListProgress | null {
  if (!p.online || p.online.server !== serverKey.value) return null;
  const waiting = new Set(p.online.songs.filter((s) => !s.key).map((s) => sourceKey(s.url)));
  return {
    have: p.online.songs.length - waiting.size,
    total: p.online.songs.length,
    // One that just finished shows up in the library in a moment.
    live: dlJobs.value.some((j) => j.state !== 'failed' && !j.video && !j.duplicate && waiting.has(sourceKey(j.url))),
  };
}

/** Puts every song that has arrived into the playlists waiting for it. */
export function fillPlaylists(): void {
  if (!active.value || active.value.preview || inDecoy.value) return;
  const waits = (p: Playlist) => p.online?.server === serverKey.value && p.online.songs.some((s) => !s.key);
  if (!viewData.value.playlists.some(waits)) return;
  const idx = ownedIndex(visibleTracks.value);
  const find = (s: OnlineSong) => {
    const t = ownedCopy(idx, { url: s.url, title: s.title ?? null, artist: s.artist, duration_ms: s.ms });
    return t ? trackKey(t) : null;
  };
  const next = viewData.value.playlists.map((p) => (waits(p) ? fillPlaylist(p, find) : p));
  if (next.some((p, i) => p !== viewData.value.playlists[i])) updateData((d) => ({ ...d, playlists: next }));
}

effect(() => {
  void visibleTracks.value;
  void active.value;
  untracked(fillPlaylists);
});

/**
 * Downloads every song of a playlist, and makes it a playlist of yours. One you
 * turned into an album gets its new songs there instead. False when it didn't start.
 */
export async function downloadPlaylist(a: Api, list: { url: string; title?: string }, hits: ExternalHit[] = []): Promise<boolean> {
  let id: string | null = null;
  let album: number | null = null;
  return startPlaylistDownload(a, list.url, false, {
    started: (r) => {
      if (r.album) {
        album = r.album.album_id;
        // Songs you already had may have joined it.
        void refreshLibrary(true);
        return;
      }
      const songs = songsToGet(r.jobs, hits);
      const mine = downloadedList(list.url);
      id = mine?.id ?? newId();
      updateData((d) => ({
        ...d,
        playlists: mine
          ? d.playlists.map((p) => (p.id === mine.id && p.online ? { ...p, online: { ...p.online, songs: moreSongs(p.online.songs, songs) } } : p))
          : [
              ...d.playlists,
              { id: id!, name: (list.title || r.title || 'New playlist').trim().slice(0, 80), tracks: [], online: { url: list.url.trim(), server: serverKey.value, songs } },
            ],
      }));
      fillPlaylists();
    },
    open: (r) =>
      r.album
        ? album != null
          ? { label: 'Open album', run: () => go({ name: 'album', id: album! }) }
          : undefined
        : { label: 'Open playlist', run: () => id && go({ name: 'playlist', id }) },
  });
}
