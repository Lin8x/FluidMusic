// Conflict-free merging of profile data between devices.
//
// Every like, playlist and the settings carry a timestamp in `clock`.
// Positive means "set at t", negative means "removed at |t|". When two
// devices changed the same thing, the later change wins; different things
// both survive. Nothing is lost when two devices edit while offline.
import type { Playlist, ProfileData } from './profiles';

export interface Clock {
  likes: Record<string, number>;
  playlists: Record<string, number>;
  settings: number;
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
  return c;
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
  return {
    v: 1,
    settings: settingsA ? a.settings : b.settings,
    likes,
    playlists,
    clock: { likes: likeClock, playlists: plClock, settings: Math.max(a.clock.settings, b.clock.settings) },
    profile: profileA ? a.profile : b.profile,
  };
}
