// Conflict-free merging of profile data between devices.
//
// Every like, playlist and the settings carry a timestamp in `clock`.
// Positive means "set at t", negative means "removed at |t|". When two
// devices changed the same thing, the later change wins; different things
// both survive. Nothing is lost when two devices edit while offline.
//
// Radio favourites and followed podcasts work like likes, keyed by the
// station's uuid and the podcast's feed URL:
//   - the clock entry with the larger |t| wins (on a tie, the removal wins);
//   - an item is kept unless its winning clock entry is negative (so a
//     removal sticks until someone adds it again later);
//   - when both devices have the item, the copy from the device whose clock
//     entry is newer is kept (on a tie, the one whose JSON sorts last);
//   - the list is ordered by added_at, newest first, then by key.
// Episode progress ("<feed>|<guid>" → {pos_s, done, at}) is a union where
// the entry with the larger `at` wins (on a tie: done beats not done, then the
// larger pos_s). Progress is never deleted.
// Listening history is a union by id; see history.ts.
import { mergeHistory, type HistoryEntry } from './history';
import type { EpisodeProgress, Playlist, PodcastSub, ProfileData, SavedStation } from './profiles';

export interface Clock {
  likes: Record<string, number>;
  playlists: Record<string, number>;
  settings: number;
  /** Favourite stations by uuid. Missing in data from older versions. */
  stations?: Record<string, number>;
  /** Followed podcasts by feed URL. Missing in data from older versions. */
  podcasts?: Record<string, number>;
}

export const emptyClock = (): Clock => ({ likes: {}, playlists: {}, settings: 0 });

/** The data that syncs between devices (no device-only parts). */
export interface SyncedData {
  v: 1;
  settings: ProfileData['settings'];
  likes: string[];
  playlists: Playlist[];
  clock: Clock;
  profile: { name: string; color: string; photo: string | null; t: number };
  stations?: SavedStation[];
  podcasts?: PodcastSub[];
  episodes?: Record<string, EpisodeProgress>;
  history?: HistoryEntry[];
  history_cleared_at?: number;
}

const newer = (a: number | undefined, b: number | undefined) => Math.abs(a ?? 0) >= Math.abs(b ?? 0);

/** Records what changed between `before` and `after` in the clock at time `t`. */
export function stamp(clock: Clock, before: ProfileData, after: ProfileData, t: number): Clock {
  const c: Clock = { likes: { ...clock.likes }, playlists: { ...clock.playlists }, settings: clock.settings };
  const was = new Set(before.likes);
  const now = new Set(after.likes);
  for (const k of now) if (!was.has(k)) c.likes[k] = t;
  for (const k of was) if (!now.has(k)) c.likes[k] = -t;
  const pb = new Map(before.playlists.map((p) => [p.id, JSON.stringify(p)]));
  const pa = new Map(after.playlists.map((p) => [p.id, JSON.stringify(p)]));
  for (const [id, json] of pa) if (pb.get(id) !== json) c.playlists[id] = t;
  for (const id of pb.keys()) if (!pa.has(id)) c.playlists[id] = -t;
  if (JSON.stringify(before.settings) !== JSON.stringify(after.settings)) c.settings = t;
  const keyed = <T>(was: T[] | undefined, now: T[] | undefined, key: (x: T) => string, into: Record<string, number> | undefined) => {
    const out = { ...(into ?? {}) };
    const mb = new Map((was ?? []).map((x) => [key(x), JSON.stringify(x)]));
    const ma = new Map((now ?? []).map((x) => [key(x), JSON.stringify(x)]));
    for (const [k, json] of ma) if (mb.get(k) !== json) out[k] = t;
    for (const k of mb.keys()) if (!ma.has(k)) out[k] = -t;
    return out;
  };
  if (before.stations !== after.stations || clock.stations) c.stations = keyed(before.stations, after.stations, (x) => x.uuid, clock.stations);
  if (before.podcasts !== after.podcasts || clock.podcasts) c.podcasts = keyed(before.podcasts, after.podcasts, (x) => x.feed, clock.podcasts);
  return c;
}

/** Picks the winning clock entry: larger |t|; on a tie, the removal. */
function winner(x: number | undefined, y: number | undefined): number | undefined {
  if (x === undefined) return y;
  if (y === undefined) return x;
  if (Math.abs(x) !== Math.abs(y)) return Math.abs(x) > Math.abs(y) ? x : y;
  return Math.min(x, y);
}

/** Merges two keyed lists (stations or podcasts) with their clocks. See the rules at the top. */
export function mergeKeyed<T extends { added_at: number }>(
  a: T[],
  b: T[],
  ca: Record<string, number>,
  cb: Record<string, number>,
  key: (x: T) => string,
): { list: T[]; clock: Record<string, number> } {
  const clock: Record<string, number> = {};
  for (const k of new Set([...Object.keys(ca), ...Object.keys(cb)])) clock[k] = winner(ca[k], cb[k])!;
  const ma = new Map(a.map((x) => [key(x), x]));
  const mb = new Map(b.map((x) => [key(x), x]));
  const out: T[] = [];
  for (const k of new Set([...ma.keys(), ...mb.keys()])) {
    const t = clock[k];
    if (t !== undefined && t < 0) continue;
    const xa = ma.get(k);
    const xb = mb.get(k);
    let pick: T;
    if (xa && xb) {
      const ta = Math.abs(ca[k] ?? 0);
      const tb = Math.abs(cb[k] ?? 0);
      pick = ta !== tb ? (ta > tb ? xa : xb) : JSON.stringify(xa) >= JSON.stringify(xb) ? xa : xb;
    } else pick = (xa ?? xb)!;
    out.push(pick);
  }
  out.sort((x, y) => y.added_at - x.added_at || (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
  return { list: out, clock };
}

/** Merges episode progress: the newest `at` wins; on a tie, done, then the larger position. */
export function mergeEpisodes(
  a: Record<string, EpisodeProgress> = {},
  b: Record<string, EpisodeProgress> = {},
): Record<string, EpisodeProgress> {
  const out: Record<string, EpisodeProgress> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k];
    const y = b[k];
    if (!x || !y) {
      out[k] = (x ?? y)!;
      continue;
    }
    if (x.at !== y.at) out[k] = x.at > y.at ? x : y;
    else if (x.done !== y.done) out[k] = x.done ? x : y;
    else out[k] = x.pos_s >= y.pos_s ? x : y;
  }
  return out;
}

/** Merges two copies. Order of likes: newest first. */
export function merge(a: SyncedData, b: SyncedData): SyncedData {
  // Likes
  const likeClock: Record<string, number> = {};
  for (const k of new Set([...Object.keys(a.clock.likes), ...Object.keys(b.clock.likes)])) {
    likeClock[k] = newer(a.clock.likes[k], b.clock.likes[k]) ? a.clock.likes[k] : b.clock.likes[k];
  }
  const liked = new Set<string>();
  for (const k of [...a.likes, ...b.likes]) {
    const t = likeClock[k];
    if (t === undefined || t > 0) liked.add(k);
  }
  for (const [k, t] of Object.entries(likeClock)) if (t > 0) liked.add(k);
  const likes = [...liked].sort((x, y) => Math.abs(likeClock[y] ?? 0) - Math.abs(likeClock[x] ?? 0));

  // Playlists
  const plClock: Record<string, number> = {};
  for (const id of new Set([...Object.keys(a.clock.playlists), ...Object.keys(b.clock.playlists)])) {
    plClock[id] = newer(a.clock.playlists[id], b.clock.playlists[id]) ? a.clock.playlists[id] : b.clock.playlists[id];
  }
  const byId = new Map<string, Playlist>();
  const order: string[] = [];
  for (const [src, other] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const p of src.playlists) {
      if (byId.has(p.id)) continue;
      const t = plClock[p.id];
      if (t !== undefined && t < 0) continue;
      const inOther = other.playlists.find((x) => x.id === p.id);
      const pick = inOther && !newer(src.clock.playlists[p.id], other.clock.playlists[p.id]) ? inOther : p;
      byId.set(p.id, pick);
      order.push(p.id);
    }
  }
  const playlists = order.map((id) => byId.get(id)!);

  const settingsA = a.clock.settings >= b.clock.settings;
  const profileA = a.profile.t >= b.profile.t;
  const st = mergeKeyed(a.stations ?? [], b.stations ?? [], a.clock.stations ?? {}, b.clock.stations ?? {}, (x) => x.uuid);
  const pc = mergeKeyed(a.podcasts ?? [], b.podcasts ?? [], a.clock.podcasts ?? {}, b.clock.podcasts ?? {}, (x) => x.feed);
  const hi = mergeHistory(a.history, b.history, a.history_cleared_at, b.history_cleared_at);
  return {
    v: 1,
    settings: settingsA ? a.settings : b.settings,
    likes,
    playlists,
    clock: {
      likes: likeClock,
      playlists: plClock,
      settings: Math.max(a.clock.settings, b.clock.settings),
      stations: st.clock,
      podcasts: pc.clock,
    },
    profile: profileA ? a.profile : b.profile,
    stations: st.list,
    podcasts: pc.list,
    episodes: mergeEpisodes(a.episodes, b.episodes),
    history: hi.history,
    history_cleared_at: hi.cleared,
  };
}
