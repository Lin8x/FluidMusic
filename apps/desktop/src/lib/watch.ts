// Follows another device's player state ("Play on"). Newer servers answer
// `GET /api/players/{id}?after=<rev>&wait=25` as soon as the state changes,
// so controls update at once; older servers send no `rev`, and then the
// state is asked for every couple of seconds instead.
import type { Api, RemotePlayer } from './api';

export interface WatchOptions {
  onState: (p: RemotePlayer) => void;
  /** The player stopped answering (it's been forgotten, or the server is away). */
  onGone: () => void;
  /** Seconds the server may hold a request. */
  wait?: number;
  /** Milliseconds between requests when the server can't long-poll. */
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Starts following; returns a function that stops. */
export function watchPlayer(a: Pick<Api, 'player' | 'playerAfter'>, id: string, o: WatchOptions): () => void {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => Date.now());
  const pollMs = o.pollMs ?? 2000;
  let stopped = false;
  void (async () => {
    let rev: number | null = null;
    let failures = 0;
    while (!stopped) {
      const asked = now();
      try {
        const p: RemotePlayer = rev === null ? await a.player(id) : await a.playerAfter(id, rev, o.wait ?? 25);
        if (stopped) return;
        failures = 0;
        const changed = rev === null || typeof p.rev !== 'number' || p.rev > rev;
        if (changed) o.onState(p);
        if (typeof p.rev === 'number') {
          // Answered without waiting and nothing changed: don't spin.
          if (!changed && now() - asked < 1000) await sleep(1000);
          rev = p.rev;
        } else {
          rev = null;
          await sleep(pollMs);
        }
      } catch {
        if (stopped) return;
        if (++failures >= 2) {
          o.onGone();
          return;
        }
        await sleep(pollMs);
      }
    }
  })();
  return () => {
    stopped = true;
  };
}
