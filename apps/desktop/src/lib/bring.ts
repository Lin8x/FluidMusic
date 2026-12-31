// Bringing playlists over from other apps: a link or an export file becomes
// playlists of yours straight away. Songs you own play from your library, and
// the rest are found on YouTube a few at a time while you listen. Nothing is
// downloaded or saved by importing. The same rules as Android's Bring.kt and
// the iPhone's Bring.swift.
import { signal } from '@preact/signals';
import type { Api, ExternalHit, ImportItem, ImportResult, SongToGet, Track } from './api';
import { listKey, moreSongs } from './playlistDownload';
import { sourceKey } from './owned';
import { newId, trackKey, updateData, viewData, type OnlineSong, type Playlist, type ProfileData } from './profiles';
import { prefs, usable } from './services';
import { importKeys } from './plugins';
import { fold } from './searchFilters';
import { logLookups } from './discovery';
import { api, settings, updateSettings } from './store';

// ---------- the risks people accept once ----------

/** Goes up when the text changes in a way people need to see again. */
export const RISKS_VERSION = 1;
export const risksAccepted = () => (settings.value.importAccepted?.v ?? 0) >= RISKS_VERSION;
export const acceptRisks = () => updateSettings({ importAccepted: { v: RISKS_VERSION, at: Date.now() } });

// ---------- songs that aren't found yet ----------

/** A song that only has a name so far, or that YouTube doesn't have. */
const nameOf = (s: { title?: string | null; artist?: string | null }) => encodeURIComponent([s.artist, s.title].filter(Boolean).join(' - '));
export const isWaiting = (s: OnlineSong) => !s.key && (s.url.startsWith('find:') || (!s.title && !!videoId(s.url)));
export const isMissing = (s: OnlineSong) => !s.key && s.url.startsWith('none:');

/** The YouTube video a song plays from. */
export function videoId(url: string): string | null {
  const k = sourceKey(url);
  return k?.startsWith('youtube:') ? k.slice(8) : null;
}

export function onlineSong(i: ImportItem, server: string): OnlineSong {
  const url = i.url ?? `find:${nameOf(i)}`;
  if (i.track_id != null) return { url, key: `${server}|${i.track_id}` };
  return { url, title: i.title || undefined, artist: i.artist ?? undefined, ms: i.ms ?? undefined };
}

// ---------- the services' own players ----------

/** Where a playlist's own page is, from the player the server gave for it. */
export function pageOf(player: string): string {
  const u = new URL(player);
  return u.hostname === 'w.soundcloud.com' ? (u.searchParams.get('url') ?? player) : `https://open.spotify.com${u.pathname.replace('/embed', '')}`;
}

/** The service's own player for a playlist that only plays there, or null. */
export function playerOf(p: Playlist): { service: 'spotify' | 'soundcloud'; src: string } | null {
  if (!p.online || p.online.songs.length) return null;
  let u: URL;
  try {
    u = new URL(p.online.url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.hostname === 'open.spotify.com' && /^\/(playlist|album)\/[A-Za-z0-9]+$/.test(u.pathname)) return { service: 'spotify', src: `https://open.spotify.com/embed${u.pathname}` };
  if (u.hostname === 'soundcloud.com') return { service: 'soundcloud', src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(u.href)}&show_comments=false` };
  return null;
}

// ---------- adding what was read ----------

export interface Brought {
  playlists: number;
  songs: number;
  /** The one to open, when there's just one. */
  open: string | null;
}

/** Puts what was read into the profile. A playlist brought over before gets its new songs instead of a second copy. */
export function addImport(d: ProfileData, r: ImportResult, server: string, from: string | null, likesName: string): { data: ProfileData; brought: Brought } {
  const playlists = [...d.playlists];
  const lists = [...r.playlists];
  if (r.likes.length) lists.unshift({ name: likesName, items: r.likes });
  const touched: string[] = [];
  let count = 0;
  for (const l of lists) {
    if (!l.items.length && !l.player) continue;
    const url = l.player ? pageOf(l.player) : (from ?? `import:${encodeURIComponent(l.name.trim().toLowerCase())}`);
    const songs = l.items.map((i) => onlineSong(i, server));
    count += songs.length;
    const at = playlists.findIndex((p) => p.online?.server === server && listKey(p.online.url) === listKey(url));
    if (at >= 0) {
      const old = playlists[at];
      const known = new Set(old.online!.songs.map((s) => nameKey(s)).filter(Boolean));
      const now = moreSongs(old.online!.songs, songs.filter((s) => !known.has(nameKey(s))));
      const add = now.slice(old.online!.songs.length).flatMap((s) => (s.key ? [s.key] : []));
      playlists[at] = { ...old, tracks: [...new Set([...old.tracks, ...add])], online: { ...old.online!, songs: now } };
      touched.push(old.id);
    } else {
      const id = newId();
      playlists.push({
        id,
        name: (l.name.trim() || 'Imported playlist').slice(0, 80),
        tracks: [...new Set(songs.flatMap((s) => (s.key ? [s.key] : [])))],
        online: { url, server, songs },
      });
      touched.push(id);
    }
  }
  const likes = r.likes.flatMap((i) => (i.track_id != null ? [`${server}|${i.track_id}`] : []));
  return {
    data: { ...d, playlists, likes: [...new Set([...likes, ...d.likes])] },
    brought: { playlists: touched.length, songs: count, open: touched.length === 1 ? touched[0] : null },
  };
}
const nameKey = (s: OnlineSong) => (s.title ? nameOf(s) : null);

export async function readLink(a: Api, url: string): Promise<ImportResult> {
  const r = await a.pluginImport({ url: url.trim(), ...importKeys(settings.value) });
  logLookups(r.lookups ?? [], 'your server');
  return r;
}

// ---------- finding the songs on YouTube ----------

/** Songs asked for at once. */
const BATCH = 6;
/** The playlist whose songs are being looked for, and why it stopped. */
export const finding = signal<{ id: string; error: string | null } | null>(null);

/** What a found song (or nothing) makes of the one that was looked for. */
export function settle(s: OnlineSong, hit: ExternalHit | null): OnlineSong {
  if (!hit) return { ...s, url: `none:${videoId(s.url) ?? nameOf(s)}` };
  return { ...s, url: hit.url, title: s.title ?? hit.title, artist: s.artist ?? hit.artist ?? undefined, ms: s.ms ?? hit.duration_ms ?? undefined };
}

// ---------- the ones that weren't found ----------

export const MISSING_SORTS = ['Playlist order', 'A to Z', 'Artist'] as const;
export type MissingSort = (typeof MISSING_SORTS)[number];

/** The songs that weren't found with these words in their name or artist, sorted. */
export function missingSongs(songs: OnlineSong[], words = '', sort: MissingSort = 'Playlist order'): OnlineSong[] {
  const want = fold(words).split(/\s+/).filter(Boolean);
  const out = songs.filter((s) => {
    if (!isMissing(s)) return false;
    const hay = want.length ? fold(`${s.title ?? ''} ${s.artist ?? ''}`) : '';
    return want.every((w) => hay.includes(w));
  });
  if (sort === 'Playlist order') return out;
  const { compare } = new Intl.Collator();
  const title = (a: OnlineSong, b: OnlineSong) => compare(a.title ?? '', b.title ?? '');
  // Songs without an artist go last.
  return out.sort(sort === 'A to Z' ? title : (a, b) => Number(!a.artist) - Number(!b.artist) || compare(a.artist ?? '', b.artist ?? '') || title(a, b));
}

/** Makes one that wasn't found be looked for again. */
export function lookAgain(s: OnlineSong): OnlineSong {
  if (!isMissing(s)) return s;
  return { ...s, url: s.title ? `find:${nameOf(s)}` : `https://www.youtube.com/watch?v=${s.url.slice(5)}` };
}

/** Takes one song out of a playlist, and returns what puts it back in its place. */
export function dropSong(id: string, song: OnlineSong): () => void {
  const at = viewData.value.playlists.find((p) => p.id === id)?.online?.songs.indexOf(song) ?? -1;
  if (at < 0) return () => undefined;
  changeSongs(id, (s) => (s === song ? null : s));
  return () =>
    updateData((d) => ({
      ...d,
      playlists: d.playlists.map((p) => (p.id === id && p.online ? { ...p, online: { ...p.online, songs: p.online.songs.toSpliced(at, 0, song) } } : p)),
    }));
}

/** Takes these songs out of a playlist, and returns what puts them back. */
export function dropSongs(id: string, songs: OnlineSong[]): () => void {
  const gone = new Set(songs);
  const old = viewData.value.playlists.find((p) => p.id === id)?.online?.songs ?? [];
  changeSongs(id, (s) => (gone.has(s) ? null : s));
  return () =>
    updateData((d) => ({
      ...d,
      playlists: d.playlists.map((p) => {
        if (p.id !== id || !p.online) return p;
        // The others may have changed meanwhile.
        const now = [...p.online.songs];
        const back = old.flatMap((s) => (gone.has(s) ? [s] : now.splice(0, 1)));
        return { ...p, online: { ...p.online, songs: [...back, ...now] } };
      }),
    }));
}

/** Changes songs of a playlist, wherever they are in it by now. */
export function changeSongs(id: string, f: (s: OnlineSong) => OnlineSong | null): void {
  updateData((d) => ({
    ...d,
    playlists: d.playlists.map((p) => (p.id === id && p.online ? { ...p, online: { ...p.online, songs: p.online.songs.flatMap((s) => f(s) ?? []) } } : p)),
  }));
}

/** Stops looking for a playlist's songs, or goes on. The playlist remembers it. */
export function pauseFinding(id: string, paused: boolean): void {
  updateData((d) => ({ ...d, playlists: d.playlists.map((p) => (p.id === id && p.online ? { ...p, online: { ...p.online, paused: paused || undefined } } : p)) }));
}

/** Its songs that play from YouTube, to save in your library. */
export const toSave = (p: Playlist): SongToGet[] =>
  (p.online?.songs ?? []).flatMap((s) => (!s.key && s.title && videoId(s.url) ? { title: s.title, artist: s.artist ?? null, ms: s.ms ?? null, url: s.url } : []));

export const canFind = () => usable(settings.value, 'youtube') && prefs(settings.value, 'youtube').on;

/** Only the newest search goes on. */
let run = 0;
export const stopFinding = () => void run++;

/** Finds this playlist's songs, the first ones first, until [stopFinding]. */
export async function findSongs(id: string): Promise<void> {
  const mine = ++run;
  const live = () => run === mine;
  finding.value = { id, error: null };
  try {
    for (;;) {
      const a = api.value;
      const list = viewData.value.playlists.find((p) => p.id === id)?.online;
      const todo = list?.paused ? [] : (list?.songs.filter(isWaiting).slice(0, BATCH) ?? []);
      if (!a || !todo.length || !live() || !canFind()) break;
      const r = await a.findOnline(todo.map((s) => ({ title: s.title ?? '', artist: s.artist ?? null, ms: s.ms ?? null, url: videoId(s.url) ? s.url : null })));
      logLookups(r.lookups ?? [], 'your server');
      if (api.value !== a || !live()) break;
      const got = new Map(todo.map((s, i) => [s.url, r.songs[i] ?? null]));
      changeSongs(id, (s) => (isWaiting(s) && got.has(s.url) ? settle(s, got.get(s.url)!) : s));
    }
    if (live()) finding.value = null;
  } catch (e) {
    if (live()) finding.value = { id, error: e instanceof Error ? e.message : 'YouTube didn’t answer' };
  }
}

// ---------- the rows of a playlist ----------

/** One song to show: yours (its place in the playlist), or one that plays from YouTube. */
export interface Row {
  t: Track;
  at?: number;
  song?: OnlineSong;
}

/** Your songs and the ones from YouTube, in the online playlist's order. */
export function rowsOf(p: Playlist, mine: Track[], asTrack: (s: OnlineSong, id: string) => Track): Row[] {
  const byKey = new Map(mine.map((t) => [trackKey(t), t]));
  const after = new Map<string, Row[]>();
  let last = '';
  for (const s of p.online?.songs ?? []) {
    if (s.key) {
      if (p.tracks.includes(s.key) && byKey.has(s.key)) last = s.key;
      continue;
    }
    const id = s.title ? videoId(s.url) : null;
    if (!id) continue;
    const row = { t: asTrack(s, id), song: s };
    const rest = after.get(last);
    if (rest) rest.push(row);
    else after.set(last, [row]);
  }
  const rows: Row[] = [...(after.get('') ?? [])];
  p.tracks.forEach((k, at) => {
    const t = byKey.get(k);
    if (t) rows.push({ t, at });
    // A song that's in it twice brings what follows it once.
    rows.push(...(after.get(k) ?? []));
    after.delete(k);
  });
  return rows;
}
