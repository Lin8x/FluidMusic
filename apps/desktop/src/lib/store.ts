import { forgetLink } from './linking';
import { DEFAULT_REACT, type VisualReact } from './reactivity';
import { browserFetch } from './browserlib/storage';
import { batch, computed, effect, signal } from '@preact/signals';
import { Api, type Album, type Artist, type Health, type Me, type ServerConn, type StreamQuality, type Track } from './api';
import type { Appearance, ThemeColors } from './theme';
import { loadJson, saveJson } from './storage';
import { forgetLibrary, keepLibrary, keptLibrary, type KeptLibrary } from './keptLibrary';

// ---------- settings ----------

export interface Settings {
  theme: string;
  themeCustom: Partial<ThemeColors>;
  appear: Appearance;
  streamQ: StreamQuality;
  volume: number;
  /** Even out volume: apply each song's ReplayGain (track gain, else album gain). */
  normalize: boolean;
  /** Start the next song the moment this one ends, with no silence between. */
  gapless: boolean;
  /** Seconds to blend one song into the next (0 = off). */
  crossfade: Crossfade;
  /** Playback speed for podcast episodes only. */
  podcastSpeed: PodcastSpeed;
  /** When you accepted what importing from other apps can mean, and which text. */
  importAccepted?: { v: number; at: number };
  /** Look for lyrics on LRCLIB (through your server) when a song has none. */
  lyricsOnline: boolean;
  /** Animated visual on Now playing: Auto draws the instruments in each song. */
  visual: 'Auto' | 'Off' | 'Waves' | 'Bars' | 'Pulse' | 'Orbit';
  /** The visual was picked by hand (before Auto, everyone had Waves without picking it). */
  visualPicked?: boolean;
  /** How strongly the visual follows the music ('Steady' ignores it and keeps a steady beat). */
  visualReact: VisualReact;
  /** Reduce motion regardless of OS setting. */
  calm: boolean;
  /** Suggest songs you don't have yet (sends only genre and artist names). */
  discover: boolean;
  /** How often discovery shuffle mixes in songs you don't have yet. */
  discoverLevel: DiscoverLevel;
  /** ListenBrainz user token ('' = don't send listens). Sent only to your server, which passes it on. */
  listenbrainzToken: string;
  /** Settings › Sources, by service id (see services.ts). Missing ones use the defaults. */
  services: Record<string, Partial<import('./services').ServicePrefs>>;
  /** Artists whose new songs Home shows, and how often to look for them (see following.ts). */
  follow?: Partial<import('./following').FollowPrefs>;
  /** When the queue runs out, keep playing similar songs. On unless false. */
  autoplay?: boolean;
  /** Deleting a song keeps it from coming back, unless you say otherwise that time. */
  blockDeleted?: boolean;
  /** When the queue runs out, also download a song by the same or a similar artist and play it next (on unless false). */
  nextDownload?: boolean;
  /** When the queue runs out and nothing else is left, start it over (on unless false). */
  nextLoop?: boolean;
  /** Back starts the song over when it's more than 3 s in, instead of going to the previous one. */
  backRestarts?: boolean;
}

export const DISCOVER_LEVELS = ['Off', 'A little', 'Balanced', 'Lots'] as const;
export type DiscoverLevel = (typeof DISCOVER_LEVELS)[number];

export const CROSSFADES = [0, 3, 6, 12] as const;
export type Crossfade = (typeof CROSSFADES)[number];
export const PODCAST_SPEEDS = [1, 1.25, 1.5, 2] as const;
export type PodcastSpeed = (typeof PODCAST_SPEEDS)[number];

export const DEFAULT_SETTINGS: Settings = {
  theme: 'fluid',
  themeCustom: {},
  appear: 'Dark',
  streamQ: 'Original',
  volume: 0.8,
  normalize: true,
  gapless: true,
  crossfade: 0,
  podcastSpeed: 1,
  lyricsOnline: true,
  visual: 'Auto',
  visualReact: DEFAULT_REACT,
  calm: false,
  discover: true,
  discoverLevel: 'Balanced',
  listenbrainzToken: '',
  services: {},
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

/** The system's light or dark mode, for "Match system". */
export const prefersLight = signal(typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches);
if (typeof matchMedia === 'function') {
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => (prefersLight.value = e.matches));
}

/** The visual in effect: Waves that was never picked becomes Auto (as in the Android app). */
export function visualSetting(s: Settings): Settings['visual'] {
  return !s.visualPicked && s.visual === 'Waves' ? 'Auto' : s.visual;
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
  return c ? apiFor(c) : null;
});

/**
 * The server sync, server backups and Play on go through. When the music comes
 * from a server, that server; when it lives on this device, the one chosen in
 * Settings › Sync (or none, and those features stay off).
 */
export const syncServer = signal<ServerConn | null>(loadJson<ServerConn | null>('fm.syncServer', null));
effect(() => saveJson('fm.syncServer', syncServer.value));
export const isOnDevice = (c: ServerConn | null | undefined): boolean => !!c && (!!c.local || !!c.browser);
export const syncConn = computed<ServerConn | null>(() => {
  const c = conn.value;
  if (c && !isOnDevice(c)) return usingBackup.value ?? c;
  // Other devices sync through the library in this app.
  return syncServer.value?.self ? (c?.local ? c : null) : syncServer.value;
});
export const syncApi = computed(() => (syncConn.value ? apiFor(syncConn.value) : null));

/** The music in this browser answers through browserFetch; servers over the network. */
export function apiFor(c: ServerConn): Api {
  return c.browser ? new Api(c, browserFetch) : new Api(c);
}
export const health = signal<Health | null>(null);
export const me = signal<Me | null>(null);
export type ServerStatus = 'none' | 'checking' | 'ok' | 'offline' | 'denied';
export const serverStatus = signal<ServerStatus>(conn.value ? 'checking' : 'none');

// ---------- library cache ----------

export const albums = signal<Album[]>([]);
export const artists = signal<Artist[]>([]);
export const tracks = signal<Track[]>([]);
export const libraryLoaded = signal(false);
/** The lists came from the server since the app started, not only from the copy kept here. */
export const synced = signal(false);

async function reachable(c: ServerConn): Promise<boolean> {
  try {
    await apiFor(c).me();
    return true;
  } catch {
    return false;
  }
}

/** Called after the library loads (videos listen, so there's no import cycle). */
export const onLibraryLoaded = new Set<() => void>();

/** Private session: nothing you play is saved to history, Rewind or ListenBrainz. Ends when the app closes. */
export const privateSession = signal(false);

/** Bumped after a cover is saved on the server, so cached covers reload. */
export const coverVersion = signal(0);

/** Gets the library from the server again. `quiet`: a try on its own, so it says nothing until it works. */
export async function refreshLibrary(quiet = false): Promise<void> {
  if (!conn.value) return;
  // Keep the page where it was: lists redraw with the new songs, and for a
  // moment can be shorter than where you had scrolled to.
  const box = typeof document !== 'undefined' ? document.querySelector<HTMLElement>('.content') : null;
  const top = box?.scrollTop ?? 0;
  const page = route.value;
  try {
    await refreshLibraryNow(quiet);
  } finally {
    if (box && top > 0 && route.value === page) {
      const keep = () => {
        if (box.isConnected && route.value === page && box.scrollTop < top - 1) box.scrollTop = top;
      };
      keep();
      requestAnimationFrame(() => {
        keep();
        setTimeout(keep, 120);
      });
    }
  }
}

function showLibrary(l: KeptLibrary): void {
  batch(() => {
    health.value = l.health;
    me.value = l.me;
    albums.value = l.albums;
    artists.value = l.artists;
    tracks.value = l.tracks;
    libraryLoaded.value = true;
  });
}

/** Opens the library as it was last seen, while the server is still being asked. */
async function openKept(main: ServerConn): Promise<void> {
  const kept = await keptLibrary(main).catch(() => null);
  // The server was quicker, or you signed out meanwhile.
  if (!kept || libraryLoaded.value || conn.value !== main) return;
  showLibrary(kept);
  onLibraryLoaded.forEach((f) => f());
}

async function refreshLibraryNow(quiet: boolean): Promise<void> {
  const main = conn.value;
  if (!main) return;
  if (!quiet) serverStatus.value = 'checking';
  if (!libraryLoaded.value) void openKept(main);
  // Prefer the main server; fall back to a mirror while it's away.
  let backup: ServerConn | null = null;
  if (!(await reachable(main))) {
    for (const b of backupServers.value) {
      if (await reachable(b)) {
        backup = b;
        break;
      }
    }
  }
  if (conn.value !== main) return;
  usingBackup.value = backup;
  const a = api.value;
  if (!a) return;
  try {
    const [h, m, al, ar, tr] = await Promise.all([a.health(), a.me(), a.albums(), a.artists(), a.tracks()]);
    if (conn.value !== main) return;
    const lib = { health: h, me: m, albums: al, artists: ar, tracks: tr };
    showLibrary(lib);
    synced.value = true;
    serverStatus.value = 'ok';
    onLibraryLoaded.forEach((f) => f());
    // A backup server has its own id, so only the main one's list is kept.
    if (!backup) await keepLibrary(main, lib).catch(() => undefined);
    if (!conn.value) await forgetLibrary().catch(() => undefined);
  } catch (e) {
    if (conn.value !== main) return;
    const status = (e as { status?: number }).status;
    serverStatus.value = status === 401 || status === 403 ? 'denied' : 'offline';
    // This device was signed out on the server: don't open with its library again.
    if (serverStatus.value === 'denied') void forgetLibrary().catch(() => undefined);
  }
}

export function disconnect(): void {
  // The device's key goes too; the server's list still has it until it's removed there.
  if (conn.value?.linked) void forgetLink().catch(() => undefined);
  // A signed-in browser's token ends on the server too.
  if (me.value?.expires_at) void api.value?.signOut().catch(() => undefined);
  conn.value = null;
  usingBackup.value = null;
  health.value = null;
  me.value = null;
  albums.value = [];
  artists.value = [];
  tracks.value = [];
  libraryLoaded.value = false;
  synced.value = false;
  void forgetLibrary().catch(() => undefined);
  serverStatus.value = 'none';
}

// ---------- navigation ----------

export type Route =
  | { name: 'home' }
  | { name: 'library'; filter?: 'playlists' | 'albums' | 'artists' | 'songs' }
  | { name: 'search'; q?: string; within?: import('./searchFilters').Within }
  | { name: 'albums' }
  | { name: 'album'; id: number }
  | { name: 'artists' }
  | { name: 'artist'; id: number }
  /** An artist by name: one you have no songs by (see artistPages.ts). */
  | { name: 'artistNamed'; artist: string }
  | { name: 'songs' }
  | { name: 'hidden' }
  | { name: 'queue' }
  /** Songs on their way into the library. */
  | { name: 'downloads' }
  | { name: 'liked' }
  /** Bringing music over from other apps. */
  | { name: 'bring'; from?: 'spotify' | 'youtube' | 'soundcloud' | 'other' }
  | { name: 'playlist'; id: string }
  /** A playlist found online: its songs. */
  | { name: 'onlinePlaylist'; list: import('./api').ExternalPlaylist }
  | { name: 'radio' }
  | { name: 'podcasts' }
  | { name: 'podcast'; feed: string }
  | { name: 'videos' }
  | { name: 'settings'; section?: string };

const nav = signal<{ stack: Route[]; at: number }>({ stack: [{ name: 'home' }], at: 0 });
export const route = computed(() => nav.value.stack[nav.value.at]);
/** Every page in the history. */
export const pages = (): Route[] => nav.peek().stack;
export const canBack = computed(() => nav.value.at > 0);
export const canForward = computed(() => nav.value.at < nav.value.stack.length - 1);

/**
 * How far down each visited page was scrolled, for going back to it. Pages are
 * told apart by their place in the history, not by their name, so opening the
 * same page anew starts at the top.
 */
const scrolls = new WeakMap<Route, number>();
const contentBox = () => (typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.content'));
const leave = () => {
  const box = contentBox();
  if (box) scrolls.set(route.value, box.scrollTop);
};
/** Where a page was scrolled to when it was left: 0 for one that wasn't open before. */
export const scrollOf = (r: Route): number => scrolls.get(r) ?? 0;

/** Opens a page. With `again`, `r` is a page from the history, opened as it was left. */
export function go(r: Route, again = false): void {
  const { stack, at } = nav.value;
  if (JSON.stringify(stack[at]) === JSON.stringify(r)) return;
  leave();
  nav.value = { stack: [...stack.slice(0, at + 1), again ? r : { ...r }].slice(-50), at: Math.min(at + 1, 49) };
}

/** Replaces the current route without adding history (e.g. typing in search). */
export function replace(r: Route): void {
  const { stack, at } = nav.value;
  const s = [...stack];
  s[at] = r;
  nav.value = { stack: s, at };
}

export function back(): void {
  if (!canBack.value) return;
  leave();
  nav.value = { ...nav.value, at: nav.value.at - 1 };
}

export function forward(): void {
  if (!canForward.value) return;
  leave();
  nav.value = { ...nav.value, at: nav.value.at + 1 };
}

/** Forgets the pages visited, and leaves the one open if it shows what was searched for. */
export function forgetHistory(): void {
  const r = route.value;
  nav.value = { stack: [r.name === 'search' || r.name === 'onlinePlaylist' ? { name: 'home' } : r], at: 0 };
}

// ---------- overlays and toasts ----------

export type Overlay = null | 'palette' | 'playon' | 'profile' | 'nowplaying' | 'rewind' | 'addmusic';
export const overlay = signal<Overlay>(null);

/** Something to do about what a toast says, such as undoing it. */
export interface ToastAction {
  label: string;
  run: () => unknown;
}
export const toast = signal<{ text: string; id: number; action?: ToastAction } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(text: string, action?: ToastAction): void {
  toast.value = { text, id: Date.now(), action };
  clearTimeout(toastTimer);
  // Longer when there is something to press.
  toastTimer = setTimeout(() => (toast.value = null), action ? 8000 : 3200);
}
