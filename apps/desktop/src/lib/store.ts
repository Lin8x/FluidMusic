import { computed, effect, signal } from '@preact/signals';
import { Api, type Album, type Artist, type Health, type Me, type ServerConn, type StreamQuality, type Track } from './api';
import type { Appearance, ThemeColors } from './theme';
import { loadJson, saveJson } from './storage';

// ---------- settings ----------

export interface Settings {
  theme: string;
  themeCustom: Partial<ThemeColors>;
  appear: Appearance;
  streamQ: StreamQuality;
  volume: number;
  /** Lower volume of loud songs (ReplayGain-style). Applied in the player later. */
  normalize: boolean;
  /** Animated visual on Now playing. */
  visual: 'Off' | 'Waves' | 'Bars' | 'Pulse' | 'Orbit';
  /** Reduce motion regardless of OS setting. */
  calm: boolean;
  /** Suggest songs you don't have yet (sends only genre and artist names). */
  discover: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'fluid',
  themeCustom: {},
  appear: 'Dark',
  streamQ: 'Original',
  volume: 0.8,
  normalize: true,
  visual: 'Waves',
  calm: false,
  discover: true,
};

/**
 * The active profile's settings. They are saved encrypted with the profile
 * (see profiles.ts), never in plain storage. `fm.settings` is only read once,
 * to carry settings from before profiles existed into the first profile.
 */
export const settings = signal<Settings>(loadJson('fm.settings', DEFAULT_SETTINGS));
export function forgetLegacySettings(): void {
  saveJson('fm.settings', null);
}

export function updateSettings(patch: Partial<Settings>): void {
  settings.value = { ...settings.value, ...patch };
}

// ---------- server connection ----------

export const conn = signal<ServerConn | null>(loadJson<ServerConn | null>('fm.conn', null));
effect(() => saveJson('fm.conn', conn.value));

/** Other servers that mirror the main one; used when it can't be reached. */
export const backupServers = signal<ServerConn[]>(loadJson<ServerConn[]>('fm.servers', []));
effect(() => saveJson('fm.servers', backupServers.value));
/** The backup server in use while the main one is unreachable. */
export const usingBackup = signal<ServerConn | null>(null);

export const api = computed(() => {
  const c = usingBackup.value ?? conn.value;
  return c ? new Api(c) : null;
});
export const health = signal<Health | null>(null);
export const me = signal<Me | null>(null);
export type ServerStatus = 'none' | 'checking' | 'ok' | 'offline' | 'denied';
export const serverStatus = signal<ServerStatus>(conn.value ? 'checking' : 'none');

// ---------- library cache ----------

export const albums = signal<Album[]>([]);
export const artists = signal<Artist[]>([]);
export const tracks = signal<Track[]>([]);
export const libraryLoaded = signal(false);

async function reachable(c: ServerConn): Promise<boolean> {
  try {
    await new Api(c).me();
    return true;
  } catch {
    return false;
  }
}

export async function refreshLibrary(): Promise<void> {
  if (!conn.value) return;
  serverStatus.value = 'checking';
  // Prefer the main server; fall back to a mirror while it's away.
  if (await reachable(conn.value)) usingBackup.value = null;
  else {
    usingBackup.value = null;
    for (const b of backupServers.value) {
      if (await reachable(b)) {
        usingBackup.value = b;
        break;
      }
    }
  }
  const a = api.value;
  if (!a) return;
  try {
    const [h, m, al, ar, tr] = await Promise.all([a.health(), a.me(), a.albums(), a.artists(), a.tracks()]);
    health.value = h;
    me.value = m;
    albums.value = al;
    artists.value = ar;
    tracks.value = tr;
    libraryLoaded.value = true;
    serverStatus.value = 'ok';
  } catch (e) {
    const status = (e as { status?: number }).status;
    serverStatus.value = status === 401 || status === 403 ? 'denied' : 'offline';
  }
}

export function disconnect(): void {
  conn.value = null;
  usingBackup.value = null;
  health.value = null;
  me.value = null;
  albums.value = [];
  artists.value = [];
  tracks.value = [];
  libraryLoaded.value = false;
  serverStatus.value = 'none';
}

// ---------- navigation ----------

export type Route =
  | { name: 'home' }
  | { name: 'search'; q?: string }
  | { name: 'albums' }
  | { name: 'album'; id: number }
  | { name: 'artists' }
  | { name: 'artist'; id: number }
  | { name: 'songs' }
  | { name: 'queue' }
  | { name: 'liked' }
  | { name: 'playlist'; id: string }
  | { name: 'settings'; section?: string };

const nav = signal<{ stack: Route[]; at: number }>({ stack: [{ name: 'home' }], at: 0 });
export const route = computed(() => nav.value.stack[nav.value.at]);
export const canBack = computed(() => nav.value.at > 0);
export const canForward = computed(() => nav.value.at < nav.value.stack.length - 1);

export function go(r: Route): void {
  const { stack, at } = nav.value;
  if (JSON.stringify(stack[at]) === JSON.stringify(r)) return;
  nav.value = { stack: [...stack.slice(0, at + 1), r].slice(-50), at: Math.min(at + 1, 49) };
}

/** Replaces the current route without adding history (e.g. typing in search). */
export function replace(r: Route): void {
  const { stack, at } = nav.value;
  const s = [...stack];
  s[at] = r;
  nav.value = { stack: s, at };
}

export function back(): void {
  if (canBack.value) nav.value = { ...nav.value, at: nav.value.at - 1 };
}

export function forward(): void {
  if (canForward.value) nav.value = { ...nav.value, at: nav.value.at + 1 };
}

// ---------- overlays and toasts ----------

export type Overlay = null | 'palette' | 'playon' | 'profile' | 'nowplaying';
export const overlay = signal<Overlay>(null);

export const toast = signal<{ text: string; id: number } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(text: string): void {
  toast.value = { text, id: Date.now() };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), 3200);
}
