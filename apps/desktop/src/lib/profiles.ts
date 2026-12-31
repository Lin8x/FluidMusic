// Profiles on this device: who's listening, their lock, decoy mode and their
// encrypted data (settings, likes, playlists). Crypto lives in the Rust vault.
import { batch, computed, effect, signal } from '@preact/signals';
import type { Track } from './api';
import { loadJson, saveJson } from './storage';
import * as V from './vault';
import { emptyClock, stamp, type Clock } from './merge';
import type { HistoryEntry } from './history';
import type { SearchEntry } from './searchHistory';
import { DEFAULT_SETTINGS, conn, forgetLegacySettings, health, settings, type Settings } from './store';

export interface Playlist {
  id: string;
  name: string;
  /** Track keys (`server|id`), in order. */
  tracks: string[];
  /** The online playlist it was downloaded from (see playlistDownload.ts). */
  online?: OnlineList;
}

export interface OnlineList {
  url: string;
  /** The server its songs are saved on (see serverKey). */
  server: string;
  /** Its songs, in order. */
  songs: OnlineSong[];
  /** You stopped looking for its songs. */
  paused?: boolean;
}

/** A song of an online playlist: what to look for until it's in the library, then its track key. */
export interface OnlineSong {
  url: string;
  title?: string;
  artist?: string;
  ms?: number;
  key?: string;
}

/**
 * A favourite radio station. Keyed by Radio Browser's `uuid`, which never
 * changes (the server's stream ids expire, so play it via /api/radio/station/{uuid}).
 */
export interface SavedStation {
  uuid: string;
  name: string;
  tags: string[];
  country: string | null;
  codec: string | null;
  bitrate: number | null;
  homepage: string | null;
  /** When it was added, in milliseconds since 1970. */
  added_at: number;
}

/** A podcast you follow. Keyed by its RSS feed URL. */
export interface PodcastSub {
  feed: string;
  title: string;
  author: string | null;
  /** When you followed it, in milliseconds since 1970. */
  added_at: number;
}

/** How far you got in one episode. */
export interface EpisodeProgress {
  /** Position in seconds. */
  pos_s: number;
  /** Played to the end, or marked as played. */
  done: boolean;
  /** When this changed, in milliseconds since 1970. The newest wins when merging. */
  at: number;
}

/** Key for an episode in `episodes`: the feed URL, a "|", then the episode's guid. */
export const episodeKey = (feed: string, guid: string) => `${feed}|${guid}`;

/**
 * What a profile stores (encrypted) in each mode. Decoy mode has its own copy,
 * so nothing here leaks between the two.
 *
 * Radio, podcasts and episode progress (synced; the phone apps use the same JSON):
 *
 *   "stations": [{ "uuid", "name", "tags": [..], "country", "codec", "bitrate", "homepage", "added_at" }],
 *   "podcasts": [{ "feed", "title", "author", "added_at" }],
 *   "episodes": { "<feed>|<guid>": { "pos_s", "done", "at" } },
 *   "clock": { ..., "stations": { "<uuid>": t }, "podcasts": { "<feed>": t } }
 *
 * Listening history (synced; see history.ts for the rules):
 *
 *   "history": [{ "id", "track_id", "title", "artist", "album", "at", "ms_played" }],
 *   "history_cleared_at": ms
 *
 * Merge rules are in merge.ts and history.ts.
 */
export interface ProfileData {
  v: 1;
  settings: Settings;
  likes: string[];
  playlists: Playlist[];
  /** Favourite radio stations, newest first. */
  stations?: SavedStation[];
  /** Podcasts you follow, newest first. */
  podcasts?: PodcastSub[];
  /** Episode progress by `episodeKey(feed, guid)`. */
  episodes?: Record<string, EpisodeProgress>;
  /** Plays that counted, newest first (at most 5000). Never in decoy mode. */
  history?: HistoryEntry[];
  /** "Delete history everywhere": plays at or before this time (ms) are dropped on every device. */
  history_cleared_at?: number;
  /** This device only: what you searched for, newest first (see searchHistory.ts). Never in decoy mode. */
  searches?: SearchEntry[];
  /** This device only: ids of history entries still to send to ListenBrainz. */
  listenbrainz_queue?: string[];
  /** Decoy mode only: album ids it shows, per server address. */
  show?: Record<string, number[]>;
  /** When each like, playlist and the settings last changed (for sync). */
  clock?: Clock;
  /** When the name, colour or photo last changed. */
  profileT?: number;
  /** Sync with the server (normal mode only). */
  sync?: SyncInfo;
  /** Backup settings and password (normal mode only). */
  backups?: BackupConf;
  /** How often each song was played (track key → count). */
  plays?: Record<string, number>;
  /** What a file is when it isn't a song (podcast, audiobook, voice memo, sound), by track key. Those stay out of the music library. */
  kinds?: Record<string, string>;
  /** Every request that left this device or your server for this profile. */
  log?: { at: number; to: string; what: string }[];
}

export interface SyncInfo {
  id: string;
  /** Base64 sync key. */
  key: string;
  epoch: number;
  /** This device's id and private keys. */
  device: string;
  deviceKeys: string;
  version: number;
  lastSynced?: number;
  lastError?: string;
}

export interface BackupConf {
  /** Random namespace on the server. */
  ns: string;
  /** Backup password, or null when backups aren't encrypted. */
  password: string | null;
  schedule: 'Off' | 'Daily' | 'Weekly';
  keep: number;
  lastBackup?: number;
  lastError?: string;
}

export const emptyData = (s: Settings = DEFAULT_SETTINGS): ProfileData => ({
  v: 1,
  settings: { ...s },
  likes: [],
  playlists: [],
});

export const PROFILE_COLORS = ['#5E5CE6', '#C2385A', '#1FA88F', '#E0582B', '#0A84FF', '#BF5AF2', '#D4A62A', '#3A3A44'];

// ---------- stored records ----------

const records = signal<string[]>(loadJson<string[]>('fm.profiles', []));
effect(() => saveJson('fm.profiles', records.value));

export const profiles = computed(() => records.value.map(V.publicPart));
export const lastProfileId = signal<string | null>(loadJson<string | null>('fm.lastProfile', null));
effect(() => saveJson('fm.lastProfile', lastProfileId.value));

/** From OS secure storage when available (desktop app); null on the web. */
export const deviceSecret = signal<string | null>(null);

function recordOf(id: string): string {
  const r = records.value.find((x) => V.publicPart(x).id === id);
  if (!r) throw new Error('no such profile');
  return r;
}

function putRecord(json: string): void {
  const id = V.publicPart(json).id;
  const i = records.value.findIndex((x) => V.publicPart(x).id === id);
  records.value = i < 0 ? [...records.value, json] : records.value.map((x, j) => (j === i ? json : x));
}

// ---------- the active profile ----------

export interface Active {
  id: string;
  session: number;
  /** The slot the session opened. */
  mode: V.Mode;
  /** Normal mode showing decoy mode ("Preview decoy mode"). */
  preview: boolean;
}

export const active = signal<Active | null>(null);
export const data = signal<ProfileData>(emptyData());
/** Decoy data while previewing (read-only). */
const previewData = signal<ProfileData | null>(null);

export const activeProfile = computed(() => (active.value ? profiles.value.find((p) => p.id === active.value!.id) ?? null : null));
/** True whenever the app should look like decoy mode (real or preview). */
export const inDecoy = computed(() => !!active.value && (active.value.mode === 'decoy' || active.value.preview));
/** The data the UI shows: the decoy's while previewing. */
export const viewData = computed(() => previewData.value ?? data.value);

/** Profile chosen on the picker whose lock screen is showing. */
export const unlocking = signal<string | null>(null);

function parseData(json: string): ProfileData {
  try {
    const d = JSON.parse(json);
    return { ...emptyData(), ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings ?? {}) } };
  } catch {
    return emptyData();
  }
}

function activate(id: string, session: number, mode: V.Mode): void {
  const d = parseData(V.readData(recordOf(id), session));
  batch(() => {
    active.value = { id, session, mode, preview: false };
    data.value = d;
    previewData.value = null;
    settings.value = d.settings;
    unlocking.value = null;
    lastProfileId.value = id;
  });
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** Saves the active profile's data (debounced). */
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 250);
}

export function saveNow(): void {
  clearTimeout(saveTimer);
  const a = active.value;
  if (!a || a.preview) return;
  putRecord(V.writeData(recordOf(a.id), a.session, JSON.stringify(data.value)));
}

/** Changes the active profile's data and saves it. Ignored while previewing. */
export function updateData(f: (d: ProfileData) => ProfileData): void {
  if (!active.value || active.value.preview) return;
  const before = data.value;
  const after = f(before);
  data.value = { ...after, clock: stamp(before.clock ?? emptyClock(), before, after, Date.now()) };
  scheduleSave();
  onChange.forEach((h) => h());
}

/** Called after the profile's data changes (sync listens). */
export const onChange = new Set<() => void>();

/** Replaces data without stamping (used when merging synced data). */
export function replaceData(d: ProfileData): void {
  if (!active.value || active.value.preview) return;
  data.value = d;
  if (active.value.mode === 'normal' || active.value.mode === 'decoy') settings.value = d.settings;
  scheduleSave();
}

// Settings changes made anywhere in the app belong to the active profile.
effect(() => {
  const s = settings.value;
  const a = active.value;
  if (!a || a.preview) return;
  if (JSON.stringify(s) !== JSON.stringify(data.value.settings)) {
    const before = data.value;
    const after = { ...before, settings: s };
    data.value = { ...after, clock: stamp(before.clock ?? emptyClock(), before, after, Date.now()) };
    scheduleSave();
    onChange.forEach((h) => h());
  }
});

// ---------- actions ----------

export function createProfile(opts: {
  name: string;
  color: string;
  photo: string | null;
  lock: { kind: V.LockKind; secret: string } | null;
}): void {
  // The first profile on a device keeps the settings already in use.
  const first = records.value.length === 0;
  const initial = emptyData(first ? settings.value : DEFAULT_SETTINGS);
  const r = V.createProfile({ ...opts, data: JSON.stringify(initial), deviceSecret: deviceSecret.value });
  putRecord(r.profile);
  if (first) forgetLegacySettings();
  const id = V.publicPart(r.profile).id;
  if (active.value) V.closeSession(active.value.session);
  activate(id, r.session, 'normal');
}

/** Picks a profile on "Who's listening?". Opens it or shows its lock screen. */
export function choose(id: string): void {
  const p = profiles.value.find((x) => x.id === id);
  if (!p) return;
  if (active.value?.id === id && !active.value.preview) return;
  lockNow();
  if (p.lock) {
    unlocking.value = id;
    return;
  }
  activate(id, V.openProfile(recordOf(id), deviceSecret.value), 'normal');
}

/** Tries a PIN or password for the profile on the lock screen. */
export function unlock(id: string, secret: string): V.VaultError | null {
  const r = V.unlockProfile(recordOf(id), secret, deviceSecret.value);
  putRecord(r.profile);
  if (r.error || r.session == null || !r.mode) return r.error ?? { code: 'other', wait_secs: 0, message: '' };
  activate(id, r.session, r.mode);
  return null;
}

/**
 * Checks the open profile's PIN or password again, without changing anything.
 * null when it's right; otherwise the seconds to wait before the next try.
 */
export function confirmSecret(secret: string): number | null {
  const a = active.value;
  if (!a) return 0;
  const r = V.unlockProfile(recordOf(a.id), secret, deviceSecret.value);
  putRecord(r.profile);
  if (r.session != null) V.closeSession(r.session);
  // The decoy PIN opens the decoy, and never confirms anything.
  if (r.error || r.session == null || r.mode !== 'normal') return r.error?.wait_secs ?? 0;
  return null;
}

/** Locks FluidMusic: forgets the session. Playback keeps going. */
export function lockNow(): void {
  const a = active.value;
  if (!a) return;
  saveNow();
  V.closeSession(a.session);
  batch(() => {
    active.value = null;
    previewData.value = null;
    data.value = emptyData();
    if (activeLockKind(a.id)) unlocking.value = a.id;
  });
}

/** After how many minutes out of sight it asks for the PIN or password again; 0 is never. On this device only. */
export const lockAfter = signal<number>(loadJson<number>('fm.lockAfter', 5));
export function setLockAfter(minutes: number): void {
  lockAfter.value = minutes;
  saveJson('fm.lockAfter', minutes);
}

/** Locks when the window comes back after being hidden for too long. Until then sync goes on. */
export function startAutoLock(): () => void {
  let left: number | null = null;
  const look = () => {
    if (document.hidden) return void (left ??= Date.now());
    const away = left === null ? 0 : Date.now() - left;
    left = null;
    const a = active.value;
    if (a && activeLockKind(a.id) && lockAfter.value > 0 && away >= lockAfter.value * 60_000) lockNow();
  };
  document.addEventListener('visibilitychange', look);
  return () => document.removeEventListener('visibilitychange', look);
}

function activeLockKind(id: string): V.LockKind | null {
  return profiles.value.find((p) => p.id === id)?.lock ?? null;
}

/** Shows the picker without locking first (e.g. "Switch profile"). */
export function switchProfile(): void {
  lockNow();
  unlocking.value = null;
}

function requireNormal(): Active {
  const a = active.value;
  if (!a || a.mode !== 'normal') throw new Error('Only the normal mode can do this');
  return a;
}

export function setPublic(name: string, color: string, photo: string | null): void {
  const a = active.value;
  if (!a) return;
  putRecord(V.setPublic(recordOf(a.id), name, color, photo));
  if (a.mode === 'normal') {
    data.value = { ...data.value, profileT: Date.now() };
    scheduleSave();
    onChange.forEach((h) => h());
  }
}

/** Creates a profile from data that came from another device or a backup. */
export function importProfile(opts: {
  name: string;
  color: string;
  photo: string | null;
  data: ProfileData;
}): void {
  const r = V.createProfile({
    name: opts.name,
    color: opts.color,
    photo: opts.photo,
    lock: null,
    data: JSON.stringify(opts.data),
    deviceSecret: deviceSecret.value,
  });
  putRecord(r.profile);
  if (active.value) V.closeSession(active.value.session);
  activate(V.publicPart(r.profile).id, r.session, 'normal');
}

/** Sets, changes or removes the lock. Changing PIN↔password turns decoy mode off. */
export function setLock(lock: { kind: V.LockKind; secret: string } | null): void {
  saveNow();
  const a = requireNormal();
  const r = V.setLock(recordOf(a.id), a.session, lock, deviceSecret.value);
  putRecord(r.profile);
  active.value = { ...a, session: r.session };
}

export function decoyOn(): boolean {
  const a = active.value;
  if (!a || a.mode !== 'normal') return false;
  return V.decoyEnabled(recordOf(a.id), a.session);
}

/** Turns decoy mode on with a decoy PIN/password, or off with null. */
export function setDecoy(secret: string | null): void {
  saveNow();
  const a = requireNormal();
  // The decoy starts with your look and sound, but never your ListenBrainz token.
  const initial: ProfileData = { ...emptyData({ ...data.value.settings, listenbrainzToken: '' }), show: {} };
  putRecord(V.setDecoy(recordOf(a.id), a.session, secret, JSON.stringify(initial), deviceSecret.value));
}

export function readDecoyData(): ProfileData | null {
  const a = active.value;
  if (!a || a.mode !== 'normal') return null;
  const d = V.readDecoy(recordOf(a.id), a.session);
  return d == null ? null : parseData(d);
}

export function writeDecoyData(d: ProfileData): void {
  const a = requireNormal();
  putRecord(V.writeDecoy(recordOf(a.id), a.session, JSON.stringify(d)));
}

export function startPreview(): void {
  const a = requireNormal();
  const d = readDecoyData();
  if (!d) return;
  saveNow();
  batch(() => {
    previewData.value = d;
    active.value = { ...a, preview: true };
    settings.value = d.settings;
  });
}

export function exitPreview(): void {
  const a = active.value;
  if (!a?.preview) return;
  batch(() => {
    previewData.value = null;
    active.value = { ...a, preview: false };
    settings.value = data.value.settings;
  });
}

/** Removes the active profile from this device (normal mode only). */
export function removeActiveProfile(): void {
  const a = requireNormal();
  V.closeSession(a.session);
  batch(() => {
    records.value = records.value.filter((r) => V.publicPart(r).id !== a.id);
    active.value = null;
    data.value = emptyData();
    previewData.value = null;
    if (lastProfileId.value === a.id) lastProfileId.value = null;
  });
}

// ---------- likes and playlists ----------

/**
 * Which server tracks belong to: its stable id (the same whatever address you
 * reach it by), or its address for servers too old to report one.
 */
export const serverKey = computed(() => health.value?.id ?? conn.value?.url ?? '');

export const trackKey = (t: Pick<Track, 'id'>) => `${serverKey.value}|${t.id}`;

/** Moves likes, playlists and decoy choices keyed by the address to the server id. */
export function migrateServerKeys(d: ProfileData, url: string, id: string): ProfileData | null {
  const from = `${url}|`;
  const to = `${id}|`;
  const fix = (k: string) => (k.startsWith(from) ? to + k.slice(from.length) : k);
  const changed =
    d.likes.some((k) => k.startsWith(from)) ||
    d.playlists.some((p) => p.tracks.some((k) => k.startsWith(from))) ||
    !!d.show?.[url];
  if (!changed) return null;
  const show = d.show ? { ...d.show } : undefined;
  if (show && show[url]) {
    show[id] = [...new Set([...(show[id] ?? []), ...show[url]])];
    delete show[url];
  }
  let clock = d.clock;
  if (clock) {
    const likes: Record<string, number> = {};
    for (const [k, t] of Object.entries(clock.likes)) {
      const nk = fix(k);
      if (Math.abs(t) >= Math.abs(likes[nk] ?? 0)) likes[nk] = t;
    }
    clock = { ...clock, likes };
  }
  return {
    ...d,
    likes: [...new Set(d.likes.map(fix))],
    playlists: d.playlists.map((p) => ({ ...p, tracks: p.tracks.map(fix) })),
    show,
    clock,
  };
}

effect(() => {
  const id = health.value?.id;
  const url = conn.value?.url;
  if (!id || !url || !active.value || active.value.preview) return;
  const m = migrateServerKeys(data.value, url, id);
  if (m) {
    data.value = m;
    scheduleSave();
  }
});

export const likedKeys = computed(() => new Set(viewData.value.likes));

export function isLiked(t: Pick<Track, 'id'>): boolean {
  return likedKeys.value.has(trackKey(t));
}

export function toggleLike(t: Pick<Track, 'id'>): void {
  const k = trackKey(t);
  updateData((d) => ({ ...d, likes: d.likes.includes(k) ? d.likes.filter((x) => x !== k) : [k, ...d.likes] }));
}

export function newId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function createPlaylist(name: string, tracks: Track[] = []): string {
  const id = newId();
  updateData((d) => ({ ...d, playlists: [...d.playlists, { id, name: name.trim() || 'New playlist', tracks: tracks.map(trackKey) }] }));
  return id;
}

export function addToPlaylist(id: string, tracks: Track[]): void {
  updateData((d) => ({
    ...d,
    playlists: d.playlists.map((p) => (p.id === id ? { ...p, tracks: [...p.tracks, ...tracks.map(trackKey)] } : p)),
  }));
}

export function removeFromPlaylist(id: string, index: number): void {
  updateData((d) => ({
    ...d,
    playlists: d.playlists.map((p) => (p.id === id ? { ...p, tracks: p.tracks.filter((_, i) => i !== index) } : p)),
  }));
}

export function renamePlaylist(id: string, name: string): void {
  updateData((d) => ({ ...d, playlists: d.playlists.map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p)) }));
}

/** Deletes a playlist, and returns what puts it back in its place. */
export function deletePlaylist(id: string): () => void {
  const at = viewData.value.playlists.findIndex((p) => p.id === id);
  const old = viewData.value.playlists[at];
  updateData((d) => ({ ...d, playlists: d.playlists.filter((p) => p.id !== id) }));
  return () => {
    if (old) updateData((d) => (d.playlists.some((p) => p.id === id) ? d : { ...d, playlists: d.playlists.toSpliced(at, 0, old) }));
  };
}

/** Resolves track keys for the connected server to tracks in the library. */
export function resolveKeys(keys: string[], library: Track[]): Track[] {
  const prefix = `${serverKey.value}|`;
  const byId = new Map(library.map((t) => [t.id, t]));
  const out: Track[] = [];
  for (const k of keys) {
    if (!k.startsWith(prefix)) continue;
    const t = byId.get(Number(k.slice(prefix.length)));
    if (t) out.push(t);
  }
  return out;
}

// ---------- what decoy mode shows ----------

/** Album ids visible right now, or null when everything is visible. */
export const visibleAlbumIds = computed<Set<number> | null>(() => {
  if (!inDecoy.value) return null;
  const show = viewData.value.show?.[serverKey.value] ?? [];
  return new Set(show);
});
