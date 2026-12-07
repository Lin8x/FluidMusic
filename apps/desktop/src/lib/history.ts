// Listening history: one entry per play that counted (30 seconds, or half the
// song if that's sooner). It is saved encrypted with the profile, syncs
// between your devices and feeds Rewind and ListenBrainz.
//
// Sync rules (the phone apps use the same JSON):
//   "history": [{ "id", "track_id", "title", "artist", "album", "at", "ms_played" }],
//   "history_cleared_at": ms
//   - union by `id` (a random hex string made when the play counted);
//   - the same id on both sides: the larger ms_played wins (a play keeps
//     growing while it's listened to); on a tie, the copy whose JSON sorts last;
//   - history_cleared_at: the larger of the two; every entry with
//     `at <= history_cleared_at` is dropped ("Delete history everywhere");
//   - ordered newest first (by `at`, then `id`), at most the newest 5000.
import type { Track } from './api';

export interface HistoryEntry {
  /** Random, made when the play counted. */
  id: string;
  /** The library song, or null for things that aren't (suggestions, podcast episodes). */
  track_id: number | null;
  title: string | null;
  artist: string | null;
  album: string | null;
  /** When the play started, in milliseconds since 1970. */
  at: number;
  /** How long it was listened to, in milliseconds. */
  ms_played: number;
}

export const HISTORY_MAX = 5000;
/** A play counts after this many seconds, or half the song if that's sooner. */
export const COUNT_AFTER_S = 30;

export function countsAsPlay(playedS: number, durationS: number): boolean {
  return playedS >= COUNT_AFTER_S || (durationS > 0 && playedS >= durationS / 2);
}

const order = (x: HistoryEntry, y: HistoryEntry) => y.at - x.at || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

/** Newest first, nothing at or before `clearedAt`, at most HISTORY_MAX. */
export function tidyHistory(list: HistoryEntry[], clearedAt = 0): HistoryEntry[] {
  return list.filter((e) => e.at > clearedAt).sort(order).slice(0, HISTORY_MAX);
}

/** Merges two devices' history. See the rules at the top. */
export function mergeHistory(
  a: HistoryEntry[] = [],
  b: HistoryEntry[] = [],
  clearedA = 0,
  clearedB = 0,
): { history: HistoryEntry[]; cleared: number } {
  const cleared = Math.max(clearedA || 0, clearedB || 0);
  const byId = new Map<string, HistoryEntry>();
  for (const e of [...a, ...b]) {
    const have = byId.get(e.id);
    if (!have) {
      byId.set(e.id, e);
      continue;
    }
    if (e.ms_played !== have.ms_played) {
      if (e.ms_played > have.ms_played) byId.set(e.id, e);
    } else if (JSON.stringify(e) > JSON.stringify(have)) byId.set(e.id, e);
  }
  return { history: tidyHistory([...byId.values()], cleared), cleared };
}

export function newHistoryId(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function entryFor(tr: Track, at: number, msPlayed: number, id = newHistoryId()): HistoryEntry {
  const library = !tr.external && !tr.radio && !tr.podcast;
  return {
    id,
    track_id: library ? tr.id : null,
    title: tr.title,
    artist: tr.podcast ? tr.podcast.show : (tr.artist ?? tr.album_artist),
    album: tr.album,
    at,
    ms_played: Math.max(0, Math.round(msPlayed)),
  };
}

/** Adds a play (newest first), keeping the newest HISTORY_MAX. */
export function addEntry(list: HistoryEntry[] | undefined, e: HistoryEntry, clearedAt = 0): HistoryEntry[] {
  if (e.at <= clearedAt) return list ?? [];
  return tidyHistory([e, ...(list ?? []).filter((x) => x.id !== e.id)], clearedAt);
}

/** Updates how long a play was listened to (only ever upwards). */
export function setPlayed(list: HistoryEntry[] | undefined, id: string, ms: number): HistoryEntry[] | null {
  const l = list ?? [];
  const i = l.findIndex((e) => e.id === id);
  if (i < 0 || l[i].ms_played >= Math.round(ms)) return null;
  const out = [...l];
  out[i] = { ...l[i], ms_played: Math.round(ms) };
  return out;
}

export interface TrackerHooks {
  /** Called once when the current play counts; returns the entry id, or null when it wasn't saved. */
  counted(tr: Track, at: number, msPlayed: number): string | null;
  /** The play goes on: save how long it's been listened to. */
  played(id: string, msPlayed: number): void;
  now(): number;
}

/**
 * Follows what plays and decides when a play counts. Only time actually
 * listened counts: seeking ahead doesn't.
 */
export class ListenTracker {
  private cur: { tr: Track; at: number; played: number; last: number | null; id: string | null } | null = null;

  constructor(private hooks: TrackerHooks) {}

  /** A new item became the current one (or nothing, with null). */
  start(tr: Track | null): void {
    this.end();
    this.cur = tr ? { tr, at: this.hooks.now(), played: 0, last: null, id: null } : null;
  }

  /** The play position moved to `pos` seconds. */
  progress(pos: number, durationS: number): void {
    const c = this.cur;
    if (!c) return;
    if (c.last !== null) {
      const d = pos - c.last;
      // Ordinary playback moves a fraction of a second at a time; bigger jumps are seeks.
      if (d > 0 && d < 3) c.played += d;
    }
    c.last = pos;
    if (c.id === null && countsAsPlay(c.played, durationS)) {
      c.id = this.hooks.counted(c.tr, c.at, c.played * 1000) ?? '';
    }
  }

  /** Paused: save the time so far, and don't count the gap when it resumes. */
  pause(): void {
    const c = this.cur;
    if (!c) return;
    c.last = null;
    if (c.id) this.hooks.played(c.id, c.played * 1000);
  }

  /** The current play ended. */
  end(): void {
    const c = this.cur;
    if (c?.id) this.hooks.played(c.id, c.played * 1000);
    this.cur = null;
  }

  /** Seconds listened in the current play (for tests). */
  get playedS(): number {
    return this.cur?.played ?? 0;
  }
}
