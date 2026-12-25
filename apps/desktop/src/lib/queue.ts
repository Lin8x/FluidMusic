// The play queue, independent of any audio element so it can be tested and
// shared with remote playback.

export type Repeat = 'off' | 'all' | 'one';

export interface QueueState<T> {
  items: T[];
  /** Play order: indexes into items. Identity unless shuffled. */
  order: number[];
  /** Position in `order`, or -1 when nothing is loaded. */
  pos: number;
  shuffle: boolean;
  repeat: Repeat;
  /** Position of the song you picked: what comes before it wasn't played from this queue. */
  from?: number;
  /** The queue went round from its end to its start, so Back from the first song goes to the last. */
  looped?: boolean;
}

export function emptyQueue<T>(): QueueState<T> {
  return { items: [], order: [], pos: -1, shuffle: false, repeat: 'off' };
}

/** Fisher–Yates with an injectable random source. */
export function shuffled(n: number, first: number | null, rand: () => number = Math.random): number[] {
  const idx = Array.from({ length: n }, (_, i) => i).filter((i) => i !== first);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return first === null ? idx : [first, ...idx];
}

export function load<T>(q: QueueState<T>, items: T[], start = 0, rand?: () => number): QueueState<T> {
  if (!items.length) return { ...emptyQueue<T>(), shuffle: q.shuffle, repeat: q.repeat };
  const s = Math.min(Math.max(0, start), items.length - 1);
  const order = q.shuffle ? shuffled(items.length, s, rand) : items.map((_, i) => i);
  const pos = q.shuffle ? 0 : s;
  return { ...q, items, order, pos, from: pos, looped: false };
}

export function current<T>(q: QueueState<T>): T | null {
  return q.pos >= 0 && q.pos < q.order.length ? q.items[q.order[q.pos]] : null;
}

/**
 * Advances. `auto` is true when a song ended by itself: repeat-one then
 * replays it; a manual "next" always moves on.
 */
export function next<T>(q: QueueState<T>, auto = false): QueueState<T> | null {
  if (q.pos < 0) return null;
  if (auto && q.repeat === 'one') return { ...q };
  if (q.pos + 1 < q.order.length) return { ...q, pos: q.pos + 1 };
  if (q.repeat !== 'off') return loopRound(q);
  return null;
}

/** Starts the queue over from its first song. */
export function loopRound<T>(q: QueueState<T>): QueueState<T> {
  return q.order.length ? { ...q, pos: 0, looped: true } : q;
}

export function prev<T>(q: QueueState<T>): QueueState<T> {
  if (q.pos > 0) return { ...q, pos: q.pos - 1 };
  if ((q.repeat !== 'off' || q.looped) && q.order.length) return { ...q, pos: q.order.length - 1 };
  return { ...q };
}

/** The songs played from this queue before the current one, oldest first. */
export function playedBefore<T>(q: QueueState<T>): T[] {
  return q.order.slice(Math.min(q.from ?? 0, Math.max(0, q.pos)), Math.max(0, q.pos)).map((i) => q.items[i]);
}

/** Whether Back leaves this queue for what played before it: you're at the song you picked. */
export function atStart<T>(q: QueueState<T>): boolean {
  return q.pos >= 0 && q.pos <= (q.from ?? 0) && !q.looped;
}

/** Puts `t` right before the current song and moves to it, so Next comes back to where you were. */
export function stepBackTo<T>(q: QueueState<T>, t: T): QueueState<T> {
  if (q.pos < 0) return load(q, [t], 0);
  const at = q.order[q.pos];
  const items = [...q.items.slice(0, at), t, ...q.items.slice(at)];
  const order = q.order.map((i) => (i >= at ? i + 1 : i));
  order.splice(q.pos, 0, at);
  return { ...q, items, order };
}

export function setShuffle<T>(q: QueueState<T>, on: boolean, rand?: () => number): QueueState<T> {
  if (on === q.shuffle) return q;
  const cur = q.pos >= 0 ? q.order[q.pos] : null;
  if (on) return { ...q, shuffle: true, order: shuffled(q.items.length, cur, rand), pos: cur === null ? -1 : 0, from: 0, looped: false };
  return { ...q, shuffle: false, order: q.items.map((_, i) => i), pos: cur ?? -1, from: cur ?? 0, looped: false };
}

export function cycleRepeat<T>(q: QueueState<T>): QueueState<T> {
  const nextMode: Record<Repeat, Repeat> = { off: 'all', all: 'one', one: 'off' };
  return { ...q, repeat: nextMode[q.repeat] };
}

/** Inserts items right after the current song ("Play next"). */
export function playNext<T>(q: QueueState<T>, add: T[]): QueueState<T> {
  if (q.pos < 0) return load(q, add, 0);
  const base = q.items.length;
  const items = [...q.items, ...add];
  const newIdx = add.map((_, i) => base + i);
  const order = [...q.order.slice(0, q.pos + 1), ...newIdx, ...q.order.slice(q.pos + 1)];
  return { ...q, items, order };
}

/** Appends to the end ("Add to queue"). */
export function enqueue<T>(q: QueueState<T>, add: T[]): QueueState<T> {
  if (q.pos < 0) return load(q, add, 0);
  const base = q.items.length;
  return { ...q, items: [...q.items, ...add], order: [...q.order, ...add.map((_, i) => base + i)] };
}

/**
 * The queue without the songs `gone` picks. When the current song is one of
 * them, the next one that stays becomes current; with none after it, the
 * queue is empty.
 */
export function without<T>(q: QueueState<T>, gone: (t: T) => boolean): QueueState<T> {
  const stays = (i: number) => !gone(q.items[i]);
  const at = q.order.findIndex((i, n) => n >= q.pos && stays(i));
  if (q.pos >= 0 && at < 0) return { ...emptyQueue<T>(), shuffle: q.shuffle, repeat: q.repeat };
  const place = new Map(q.items.map((_, i) => i).filter(stays).map((i, n) => [i, n]));
  const pos = q.pos < 0 ? -1 : q.order.slice(0, at).filter(stays).length;
  const from = q.order.slice(0, q.from ?? 0).filter(stays).length;
  return { ...q, items: q.items.filter((_, i) => stays(i)), order: q.order.filter(stays).map((i) => place.get(i)!), pos, from };
}

/** Songs after the current one, in play order. */
export function upNext<T>(q: QueueState<T>): T[] {
  return q.order.slice(q.pos + 1).map((i) => q.items[i]);
}

/** Jumps to the n-th upcoming song. */
export function jump<T>(q: QueueState<T>, ahead: number): QueueState<T> {
  const pos = q.pos + 1 + ahead;
  return pos < q.order.length ? { ...q, pos } : q;
}

/** Removes the n-th upcoming song. */
export function removeUpcoming<T>(q: QueueState<T>, ahead: number): QueueState<T> {
  const at = q.pos + 1 + ahead;
  if (at >= q.order.length) return q;
  return { ...q, order: [...q.order.slice(0, at), ...q.order.slice(at + 1)] };
}

/**
 * Autoplay: songs to keep going with when the queue runs out. Leaves out what
 * was already in the queue (by `key`), and keeps at most `max`.
 */
export function autoplayPicks<T>(q: QueueState<T>, mix: T[], key: (t: T) => unknown, max = 20): T[] {
  const had = new Set(q.items.map(key));
  const out: T[] = [];
  for (const t of mix) {
    const k = key(t);
    if (had.has(k)) continue;
    had.add(k);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}
