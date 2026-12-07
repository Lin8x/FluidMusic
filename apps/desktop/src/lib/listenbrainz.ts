// Sends your listens to ListenBrainz, through your server (this device never
// contacts ListenBrainz itself). Each device sends the plays it counted, so
// nothing is sent twice. Never in a private session or decoy mode.
import type { Api, Track } from './api';
import type { HistoryEntry } from './history';

export interface Listen {
  /** Seconds since 1970. */
  listened_at: number;
  track: string;
  artist: string;
  album?: string;
  duration_ms?: number;
}

/** The server accepts 1 to 500 per request; smaller batches fail less. */
export const LISTEN_BATCH = 100;

export function toListen(e: HistoryEntry, durationMs?: number | null): Listen | null {
  const track = e.title?.trim();
  const artist = e.artist?.trim();
  if (!track || !artist) return null;
  const l: Listen = { listened_at: Math.floor(e.at / 1000), track, artist };
  if (e.album?.trim()) l.album = e.album.trim();
  if (durationMs && durationMs > 0) l.duration_ms = Math.round(durationMs);
  return l;
}

/**
 * Works out what to send for the ids waiting in the queue: batches of at most
 * `size` (oldest first), and ids to forget (deleted plays, or ones without a
 * title or artist, which ListenBrainz can't take).
 */
export function planListenBatches(
  queue: string[],
  history: HistoryEntry[],
  durationOf: (trackId: number) => number | null = () => null,
  size = LISTEN_BATCH,
): { batches: { ids: string[]; listens: Listen[] }[]; drop: string[] } {
  const byId = new Map(history.map((e) => [e.id, e]));
  const drop: string[] = [];
  const ready: { id: string; at: number; listen: Listen }[] = [];
  for (const id of new Set(queue)) {
    const e = byId.get(id);
    const l = e ? toListen(e, e.track_id != null ? durationOf(e.track_id) : null) : null;
    if (!e || !l) drop.push(id);
    else ready.push({ id, at: e.at, listen: l });
  }
  ready.sort((x, y) => x.at - y.at);
  const batches: { ids: string[]; listens: Listen[] }[] = [];
  for (let i = 0; i < ready.length; i += size) {
    const part = ready.slice(i, i + size);
    batches.push({ ids: part.map((x) => x.id), listens: part.map((x) => x.listen) });
  }
  return { batches, drop };
}

/** A ListenBrainz user token: letters, digits and dashes (what the server accepts). */
export function looksLikeToken(t: string): boolean {
  const s = t.trim();
  return s.length >= 8 && s.length <= 100 && /^[A-Za-z0-9-]+$/.test(s);
}

/**
 * Sends the queued listens. Returns the ids that were sent or dropped (to
 * take off the queue); stops at the first failure so the rest wait.
 */
export async function sendListens(
  a: Pick<Api, 'listenbrainzSubmit'>,
  token: string,
  queue: string[],
  history: HistoryEntry[],
  library: Pick<Track, 'id' | 'duration_ms'>[],
  onLookups: (l: { at: number; to: string; what: string }[]) => void = () => undefined,
): Promise<{ done: string[]; sent: number; error: string | null }> {
  const dur = new Map(library.map((t) => [t.id, t.duration_ms]));
  const plan = planListenBatches(queue, history, (id) => dur.get(id) ?? null);
  const done = [...plan.drop];
  let sent = 0;
  for (const b of plan.batches) {
    try {
      const r = await a.listenbrainzSubmit({ token, listens: b.listens });
      onLookups(r.lookups ?? []);
      done.push(...b.ids);
      sent += b.listens.length;
    } catch (e) {
      return { done, sent, error: (e as Error).message || 'ListenBrainz didn’t answer' };
    }
  }
  return { done, sent, error: null };
}
