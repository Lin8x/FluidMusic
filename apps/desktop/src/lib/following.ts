// Artists you follow, and "New from artists you follow": now and then
// (daily by default, never each time the app opens) FluidMusic looks for
// songs by them on the services you pick (YouTube, SoundCloud, Spotify, free
// music), keeps the ones you don't have, and shows them on Home. Refresh looks
// right away. Only the artists' names are sent, through your server, and each
// lookup is listed in the Privacy log.
import { computed, signal } from '@preact/signals';
import { suggestionTrack, type Api, type ExternalHit, type Track } from './api';
import { isBy } from './artistSongs';
import { discoveryAllowed, logLookups } from './discovery';
import { visibleTracks } from './library';
import { internet } from './net';
import { artistKey, ownedCopy, ownedIndex, sourceKey } from './owned';
import { inDecoy } from './profiles';
import { externalRequest, inSearch } from './services';
import { loadJson, saveJson } from './storage';
import { api, settings, updateSettings, type Settings } from './store';

export const FOLLOW_EVERY = ['Every 6 hours', 'Daily', 'Every 3 days', 'Weekly', 'Only when I refresh'] as const;
export type FollowEvery = (typeof FOLLOW_EVERY)[number];
const EVERY_MS: Record<FollowEvery, number> = {
  'Every 6 hours': 6 * 3600_000,
  Daily: 24 * 3600_000,
  'Every 3 days': 3 * 24 * 3600_000,
  Weekly: 7 * 24 * 3600_000,
  'Only when I refresh': Infinity,
};

/** Where to look: the services that can search. */
export const FOLLOW_SOURCES = [
  ['youtube', 'YouTube'],
  ['soundcloud', 'SoundCloud'],
  ['spotify', 'Spotify'],
  ['free', 'Free music'],
] as const;
export type FollowSource = (typeof FOLLOW_SOURCES)[number][0];

export interface FollowPrefs {
  artists: string[];
  every: FollowEvery;
  /** Services to look on; one that's off in Settings › Sources is skipped. */
  sources: FollowSource[];
}

export const DEFAULT_FOLLOW: FollowPrefs = { artists: [], every: 'Daily', sources: ['youtube', 'soundcloud', 'spotify', 'free'] };

export function followPrefs(s: Settings): FollowPrefs {
  return { ...DEFAULT_FOLLOW, ...(s.follow ?? {}) };
}

export function setFollow(f: (p: FollowPrefs) => FollowPrefs): void {
  updateSettings({ follow: f(followPrefs(settings.value)) });
}

export const followed = computed(() => followPrefs(settings.value).artists);

export function isFollowing(name: string): boolean {
  const k = artistKey(name);
  return followed.value.some((a) => artistKey(a) === k);
}

export function toggleFollow(name: string): void {
  const k = artistKey(name);
  setFollow((p) => ({
    ...p,
    artists: p.artists.some((a) => artistKey(a) === k) ? p.artists.filter((a) => artistKey(a) !== k) : [...p.artists, name.trim()],
  }));
  // A newly followed artist is looked up the next time it's due, or now on Refresh.
}

/** One song found for an artist you follow. */
export interface FeedItem {
  key: string;
  artist: string;
  /** When it was first found (ms). */
  found: number;
  ext?: ExternalHit;
  free?: Track;
}

interface Feed {
  /** When the last look finished (ms), 0 never. */
  checked: number;
  items: FeedItem[];
  /** Everything ever found, so a song shows up as new only once. */
  seen: string[];
}

const KEY = 'fm.followFeed';
const KEEP_DAYS = 45;
export const feed = signal<Feed>(loadJson<Feed>(KEY, { checked: 0, items: [], seen: [] }));
export const checking = signal(false);

function save(f: Feed): void {
  feed.value = f;
  saveJson(KEY, f);
}

const itemKey = (x: { ext?: ExternalHit; free?: Track }) =>
  x.ext ? (sourceKey(x.ext.url) ?? `${x.ext.service}:${x.ext.id}`) : `free:${artistKey(x.free?.artist)}:${artistKey(x.free?.title)}`;

/** The songs to show: ones you still don't have, newest first, from artists you still follow. */
export const feedItems = computed(() => {
  const idx = ownedIndex(visibleTracks.value);
  const follow = new Set(followed.value.map(artistKey));
  return feed.value.items.filter((x) => {
    if (!follow.has(artistKey(x.artist))) return false;
    const h = x.ext ?? { title: x.free?.title ?? '', artist: x.free?.artist, url: null, duration_ms: x.free?.duration_ms };
    return !ownedCopy(idx, h);
  });
});

/** Whether a look is due (never for "Only when I refresh"). */
export function due(now = Date.now(), f = feed.value, p = followPrefs(settings.value)): boolean {
  return p.artists.length > 0 && now - f.checked >= EVERY_MS[p.every];
}

/** Looks for new songs by the artists you follow. `force` looks even when it isn't due. */
export async function checkFollowed(force = false): Promise<void> {
  const a = api.value;
  const p = followPrefs(settings.value);
  if (!a || checking.value || inDecoy.value || !internet.value || !p.artists.length) return;
  if (!force && !due()) return;
  checking.value = true;
  try {
    const found = await lookFor(a, p, settings.value);
    const now = Date.now();
    const f = feed.value;
    const seen = new Set(f.seen);
    const fresh: FeedItem[] = [];
    for (const x of found) {
      const key = itemKey(x);
      if (seen.has(key)) continue;
      seen.add(key);
      fresh.push({ ...x, key, found: now });
    }
    const keepFrom = now - KEEP_DAYS * 24 * 3600_000;
    const items = [...fresh, ...f.items.filter((x) => x.found >= keepFrom)].slice(0, 300);
    save({ checked: now, items, seen: [...seen].slice(-5000) });
  } finally {
    checking.value = false;
  }
}

/** Songs by each artist on the chosen services (by them, by name, not by someone covering them). */
export async function lookFor(a: Api, p: FollowPrefs, s: Settings): Promise<Omit<FeedItem, 'key' | 'found'>[]> {
  const ext = p.sources.filter((x): x is 'youtube' | 'soundcloud' | 'spotify' => x !== 'free' && inSearch(s, x));
  const free = p.sources.includes('free') && discoveryAllowed.value;
  const out: Omit<FeedItem, 'key' | 'found'>[] = [];
  // A few artists at a time, so a long list doesn't flood the server.
  const list = [...p.artists];
  const one = async (name: string) => {
    const req = ext.length ? externalRequest(s, name, 20, ext) : null;
    if (req) {
      try {
        const r = await a.externalSearch(req);
        logLookups(r.lookups ?? [], 'your server');
        for (const h of r.results) if (isBy(name, h.artist, h.title)) out.push({ artist: name, ext: h });
      } catch {
        /* one service down doesn't stop the rest */
      }
    }
    if (free) {
      try {
        const r = await a.searchFree(name);
        logLookups(r.lookups ?? [], 'your server');
        for (const t of r.suggestions.map(suggestionTrack)) if (isBy(name, t.artist, t.title)) out.push({ artist: name, free: t });
      } catch {
        /* as above */
      }
    }
  };
  const workers = Array.from({ length: Math.min(3, list.length) }, async () => {
    for (let n = list.shift(); n !== undefined; n = list.shift()) await one(n);
  });
  await Promise.all(workers);
  return out;
}

/** "Checked 3 hours ago", or that it hasn't looked yet. */
export function checkedLine(now = Date.now(), checked = feed.value.checked): string {
  if (!checked) return 'Not checked yet';
  const m = Math.round((now - checked) / 60_000);
  if (m < 1) return 'Checked just now';
  if (m < 60) return `Checked ${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `Checked ${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `Checked ${d} day${d === 1 ? '' : 's'} ago`;
}

let timer: ReturnType<typeof setInterval> | null = null;
/** Looks when due, now and then every half hour while the app is open (never more often than the chosen interval). */
export function startFollowChecks(): void {
  if (timer || typeof window === 'undefined') return;
  setTimeout(() => void checkFollowed(), 20_000);
  timer = setInterval(() => void checkFollowed(), 30 * 60_000);
}
