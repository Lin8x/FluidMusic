// Artists you like, and Home's "New from artists you like": now and then
// (daily by default, never each time the app opens) your server asks Deezer
// what those artists released lately, and FluidMusic finds each new song on
// the services you pick (YouTube, SoundCloud, Spotify). Songs you have are
// left out. An artist Deezer doesn't know is looked up by name on those
// services and on free music instead. Artists you like are added to the list
// on their own unless you turn that off, and one you hide stays hidden. Only
// artist names and song titles are sent, through your server, and each lookup
// is listed in the Privacy log. The same rules as Android's Following.kt.
import { computed, signal } from '@preact/signals';
import { ApiError, suggestionTrack, type Api, type ExternalHit, type NewSong, type Track } from './api';
import { isBy } from './artistSongs';
import { artistNames } from './credits';
import { discoveryAllowed, logLookups, playsOf } from './discovery';
import { visibleTracks } from './library';
import { internet } from './net';
import { artistKey, ownedCopy, ownedIndex, songKey, songOf, sourceKey } from './owned';
import { active, inDecoy, isLiked } from './profiles';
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
  /** Whose new songs to show: added by you, or on their own (`auto`). */
  artists: string[];
  /** Artists you took off the list, so they aren't added on their own again. */
  hidden: string[];
  /** Add artists you like to the list on their own. */
  auto: boolean;
  every: FollowEvery;
  /** Services to look on; one that's off in Settings › Sources is skipped. */
  sources: FollowSource[];
}

export const DEFAULT_FOLLOW: FollowPrefs = { artists: [], hidden: [], auto: true, every: 'Daily', sources: ['youtube', 'soundcloud', 'spotify', 'free'] };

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

const without = (list: string[], name: string) => list.filter((a) => artistKey(a) !== artistKey(name));

/** Puts an artist on the list (and brings back one you hid). */
export function withArtist(p: FollowPrefs, name: string): FollowPrefs {
  return { ...p, artists: [...without(p.artists, name), name.trim()], hidden: without(p.hidden, name) };
}

/** Takes an artist off the list, and keeps them off. */
export function withoutArtist(p: FollowPrefs, name: string): FollowPrefs {
  return { ...p, artists: without(p.artists, name), hidden: [...without(p.hidden, name), name.trim()] };
}

export const followArtist = (name: string) => setFollow((p) => withArtist(p, name));
export const hideArtist = (name: string) => setFollow((p) => withoutArtist(p, name));
export const toggleFollow = (name: string) => (isFollowing(name) ? hideArtist(name) : followArtist(name));

/** Plays, or songs, that make an artist one you like when you haven't liked a song of theirs. */
const LIKE_AT = 3;
/** The list stops growing on its own here; you can still add more yourself. */
export const MAX_AUTO = 50;

/** Artists you like, most first: you liked a song of theirs, played them a few times, or have a few of their songs. */
export function likedArtists<T extends Pick<Track, 'artist' | 'album_artist' | 'artists'>>(tracks: T[], plays: (t: T) => number, liked: (t: T) => boolean): string[] {
  const by = new Map<string, { name: string; likes: number; plays: number; songs: number }>();
  for (const t of tracks) {
    for (const name of artistNames(t)) {
      const k = artistKey(name);
      if (!k || k === 'unknown artist' || k === 'various artists') continue;
      const x = by.get(k) ?? { name, likes: 0, plays: 0, songs: 0 };
      x.songs++;
      x.plays += plays(t);
      if (liked(t)) x.likes++;
      by.set(k, x);
    }
  }
  const score = (x: { likes: number; plays: number; songs: number }) => x.likes * 5 + x.plays + x.songs;
  return [...by.values()]
    .filter((x) => x.likes > 0 || x.plays >= LIKE_AT || x.songs >= LIKE_AT)
    .sort((a, b) => score(b) - score(a))
    .map((x) => x.name);
}

/** The list with artists you like added: never one you hid, and only up to MAX_AUTO. The same object when nothing changes. */
export function withLiked(p: FollowPrefs, liked: string[]): FollowPrefs {
  if (!p.auto) return p;
  const have = new Set([...p.artists, ...p.hidden].map(artistKey));
  const add = liked.filter((a) => !have.has(artistKey(a))).slice(0, Math.max(0, MAX_AUTO - p.artists.length));
  return add.length ? { ...p, artists: [...p.artists, ...add] } : p;
}

/** Whether one of the chosen services is on, so new songs can be looked up and played. */
export const canLook = computed(() => {
  const s = settings.value;
  return followPrefs(s).sources.some((x) => x !== 'free' && inSearch(s, x));
});

/** Adds the artists you like to the list, when that's on. */
export function addLiked(): void {
  if (inDecoy.value || active.value?.preview || !canLook.value) return;
  const p = followPrefs(settings.value);
  const next = withLiked(p, likedArtists(visibleTracks.value, playsOf, isLiked));
  if (next !== p) setFollow(() => next);
}

/** One song found for an artist on the list. */
export interface FeedItem {
  key: string;
  artist: string;
  /** When it was first found (ms). */
  found: number;
  /** The new release it's from. Missing when the artist isn't on Deezer. */
  song?: NewSong;
  /** Where it plays. Missing when a new release isn't on your services yet. */
  ext?: ExternalHit;
  free?: Track;
}

interface Feed {
  /** When the last look finished (ms), 0 never. */
  checked: number;
  items: FeedItem[];
  /** Everything ever found by name, so a song shows up as new only once. */
  seen: string[];
  /** Artists looked up by name before: what the first look finds isn't new. */
  known?: string[];
  /** Artists asked about already; one just added is looked up right away. */
  asked?: string[];
  /** Image ids of artists' photos, by artistKey. Missing until a look by a version that asks for them. */
  pictures?: Record<string, string>;
}

const KEY = 'fm.followFeed';
/** How long a song found by name stays. */
const KEEP_DAYS = 45;
export const feed = signal<Feed>(loadJson<Feed>(KEY, { checked: 0, items: [], seen: [] }));
export const checking = signal(false);

function save(f: Feed): void {
  feed.value = f;
  saveJson(KEY, f);
}

const itemKey = (x: { ext?: ExternalHit; free?: Track }) =>
  x.ext ? (sourceKey(x.ext.url) ?? `${x.ext.service}:${x.ext.id}`) : `free:${artistKey(x.free?.artist)}:${artistKey(x.free?.title)}`;

/** How far back a release still counts as new. */
export const NEW_DAYS = 90;
const DAY = 24 * 3600_000;

/** The day a release came out, at noon here, so it's the same day in every time zone. */
const dayOf = (date: string) => new Date(`${date}T12:00:00`).getTime();

/** A title without its guests: "Low Tide (feat. Okon)" and "Low Tide" are one song. */
export const plainTitle = (title: string) =>
  title.replace(/\s*[([]\s*(feat|ft|featuring|with)\b[^)\]]*[)\]]/gi, '').replace(/\s+(feat|ft)\.?\s.*$/i, '').trim();

const releaseKey = (x: NewSong) => `new:${artistKey(x.artist)}:${songKey(plainTitle(x.title))}`;

/** The result that is this song: by the artist, with the same name, and about as long. */
export function matchHit(song: NewSong, hits: ExternalHit[]): ExternalHit | undefined {
  const want = songKey(plainTitle(song.title));
  return hits.find(
    (h) =>
      isBy(song.artist, h.artist, h.title) &&
      [h.title, songOf(h.title, h.artist).title].some((t) => songKey(plainTitle(t)) === want) &&
      (!h.duration_ms || !song.duration_ms || Math.abs(h.duration_ms - song.duration_ms) <= 45_000),
  );
}

/** What was there and what a look just found, as one list, newest release first, each song once. */
export function mergeFeed(old: FeedItem[], fresh: FeedItem[], now: number): FeedItem[] {
  const by = new Map<string, FeedItem>();
  for (const x of [...old, ...fresh]) {
    const was = by.get(x.key);
    by.set(x.key, was ? { ...x, found: was.found, ext: x.ext ?? was.ext } : x);
  }
  const when = (x: FeedItem) => (x.song ? dayOf(x.song.date) : x.found);
  const once = new Set<string>();
  return [...by.values()]
    .filter((x) => now - when(x) <= (x.song ? NEW_DAYS : KEEP_DAYS) * DAY)
    // Releases first: the others are only new to FluidMusic.
    .sort((a, b) => Number(!!b.song) - Number(!!a.song) || when(b) - when(a))
    .filter((x) => {
      // One song by two artists on the list.
      const k = x.song ? `${x.song.url}|${songKey(plainTitle(x.song.title))}` : x.key;
      return !once.has(k) && !!once.add(k);
    })
    .slice(0, 300);
}

/** "Today", "3 days ago", "2 weeks ago" or "Oct 3". */
export function releasedLine(date: string, now = Date.now()): string {
  const noon = new Date(now).setHours(12, 0, 0, 0);
  const d = Math.round((noon - dayOf(date)) / DAY);
  if (d <= 0) return 'Today';
  if (d === 1) return 'Yesterday';
  if (d < 7) return `${d} days ago`;
  if (d < 35) return `${Math.floor(d / 7)} week${d < 14 ? '' : 's'} ago`;
  return new Date(dayOf(date)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** The songs to show: ones you still don't have, newest first, from artists still on the list. */
export const feedItems = computed(() => {
  const idx = ownedIndex(visibleTracks.value);
  const follow = new Set(followed.value.map(artistKey));
  return feed.value.items.filter((x) => {
    if (!follow.has(artistKey(x.artist))) return false;
    if (x.song && ownedCopy(idx, { ...x.song, title: plainTitle(x.song.title), url: null })) return false;
    if (x.song && !x.ext) return true;
    const h = x.ext ?? { title: x.free?.title ?? '', artist: x.free?.artist, url: null, duration_ms: x.free?.duration_ms };
    return !ownedCopy(idx, h);
  });
});

/**
 * The pictures to try for a new song, best first: the release's cover, then
 * the one from where it plays. Lists saved by older versions can hold ids the
 * server has forgotten, and a YouTube video's picture is found by its id.
 */
export function pictureIds(x: FeedItem): string[] {
  const ids = [x.song?.image, x.ext?.image, x.ext?.service === 'youtube' ? `yt-${x.ext.id}` : null];
  return [...new Set(ids.filter((i): i is string => !!i))];
}

/** The photo Deezer has of an artist on the list. */
export function artistPhoto(name: string): string | null {
  return inDecoy.value ? null : (feed.value.pictures?.[artistKey(name)] ?? null);
}

/** Pictures for an artist on the list who isn't in your library: their photo, or one of their new songs. */
export function artistPictureIds(name: string): string[] {
  const photo = artistPhoto(name);
  const x = feed.value.items.find((i) => artistKey(i.artist) === artistKey(name) && pictureIds(i).length);
  return [...(photo ? [photo] : []), ...(x ? pictureIds(x) : [])];
}

/** Whether a look is due (never for "Only when I refresh"). */
export function due(now = Date.now(), f = feed.value, p = followPrefs(settings.value)): boolean {
  if (!p.artists.length || EVERY_MS[p.every] === Infinity) return false;
  // A list from an older version has no photos yet: look once to get them.
  return !f.pictures || now - f.checked >= EVERY_MS[p.every];
}

/** Artists on the list that were never asked about (none for "Only when I refresh"). */
export function justAdded(p: FollowPrefs, f = feed.value): string[] {
  if (EVERY_MS[p.every] === Infinity) return [];
  const asked = new Set(f.asked ?? []);
  return p.artists.filter((a) => !asked.has(artistKey(a)));
}

/** Looks for new songs by the artists on the list, or only the ones just added when it isn't due. `force` looks even when it isn't due. */
export async function checkFollowed(force = false): Promise<void> {
  const a = api.value;
  if (!a || checking.value || inDecoy.value || !internet.value) return;
  addLiked();
  const all = followPrefs(settings.value);
  const whole = force || due();
  const list = whole ? all.artists : justAdded(all);
  if (!list.length) return;
  const p = { ...all, artists: list };
  checking.value = true;
  try {
    const now = Date.now();
    const f = feed.value;
    const rel = canLook.value ? await newReleases(a, p.artists) : { songs: [], unknown: p.artists, failed: [], pictures: {} };
    // No answer at all (offline, or a busy server): keep what's there and try again later.
    if (rel.failed.length === p.artists.length) return;

    // Artists Deezer doesn't know: whatever their name finds that wasn't there last time.
    const byName = rel.unknown.length ? await lookFor(a, { ...p, artists: rel.unknown }, settings.value) : [];
    const seen = new Set(f.seen);
    const known = new Set(f.known ?? []);
    const fresh: FeedItem[] = [];
    for (const x of byName) {
      const key = itemKey(x);
      if (seen.has(key)) continue;
      seen.add(key);
      if (known.has(artistKey(x.artist))) fresh.push({ ...x, key, found: now });
    }
    for (const n of rel.unknown) known.add(artistKey(n));

    // Songs found by name for an artist Deezer does know are old ones, from before it was asked.
    const failed = new Set(rel.failed.map(artistKey));
    const noDates = new Set(rel.unknown.map(artistKey));
    const answered = p.artists.map(artistKey).filter((k) => !failed.has(k));
    const dated = new Set(answered.filter((k) => !noDates.has(k)));
    const kept = f.items.filter((x) => x.song || !dated.has(artistKey(x.artist)));
    const released = rel.songs.map((song): FeedItem => ({ key: releaseKey(song), artist: song.artist, found: now, song }));
    const items = await findPlayable(a, mergeFeed(kept, [...released, ...fresh], now), p);
    const asked = [...new Set([...(f.asked ?? []), ...answered])].slice(-500);
    save({ checked: whole ? now : f.checked, items, seen: [...seen].slice(-5000), known: [...known].slice(-500), asked, pictures: { ...f.pictures, ...rel.pictures } });
  } finally {
    checking.value = false;
  }
}

/** What the artists released lately. An older server can't say, so then they're all unknown. */
async function newReleases(a: Api, artists: string[]): Promise<{ songs: NewSong[]; unknown: string[]; failed: string[]; pictures: Record<string, string> }> {
  const out = { songs: [] as NewSong[], unknown: [] as string[], failed: [] as string[], pictures: {} as Record<string, string> };
  for (let i = 0; i < artists.length; i += 10) {
    const some = artists.slice(i, i + 10);
    try {
      const r = await a.externalReleases(some, NEW_DAYS);
      logLookups(r.lookups ?? [], 'your server');
      out.songs.push(...r.songs);
      out.unknown.push(...r.unknown);
      out.failed.push(...r.failed);
      for (const [name, id] of Object.entries(r.pictures ?? {})) out.pictures[artistKey(name)] = id;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return { songs: [], unknown: artists, failed: [], pictures: {} };
      out.failed.push(...some);
    }
  }
  return out;
}

/** The most new releases looked up on the services in one go; the rest wait for the next look. */
const FIND_AT_ONCE = 40;

/** Finds where the new releases play. One that isn't there yet is looked up again next time. */
async function findPlayable(a: Api, items: FeedItem[], p: FollowPrefs): Promise<FeedItem[]> {
  const s = settings.value;
  const only = p.sources.filter((x) => x !== 'free' && inSearch(s, x));
  if (!only.length) return items;
  const idx = ownedIndex(visibleTracks.value);
  const out = [...items];
  const queue = out.flatMap((x, i) => (x.song && !x.ext && !ownedCopy(idx, { ...x.song, title: plainTitle(x.song.title), url: null }) ? [i] : [])).slice(0, FIND_AT_ONCE);
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      const x = out[i];
      const req = externalRequest(s, `${x.song!.artist} ${plainTitle(x.song!.title)}`, 8, only);
      if (!req) continue;
      try {
        const r = await a.externalSearch(req);
        logLookups(r.lookups ?? [], 'your server');
        out[i] = { ...x, ext: matchHit(x.song!, r.results) };
      } catch {
        /* the next look tries again */
      }
    }
  });
  await Promise.all(workers);
  return out;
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
