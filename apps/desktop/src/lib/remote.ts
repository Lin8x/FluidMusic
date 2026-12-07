// This device as a "Play on" target for your other FluidMusic devices: it
// registers with the server while open, reports what it's playing, and
// follows commands (play these songs, pause, next, seek).
import { effect, signal, untracked } from '@preact/signals';
import { isLibraryTrack, type RemotePlayer, type Track } from './api';
import { filterTracks } from './library';
import { duration, nextTrack, nowPlaying, playTracks, playing, position, prevTrack, remote, seek, toggle } from './player';
import { active } from './profiles';
import { settings, syncApi, syncConn, tracks } from './store';
import { loadJson, saveJson } from './storage';

function newId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export const playerId: string = loadJson<string | null>('fm.playerId', null) ?? newId();
saveJson('fm.playerId', playerId);

export function playerName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'computer';
  return '__TAURI_INTERNALS__' in window ? `FluidMusic on ${os}` : `Browser on ${os}`;
}

const kind: RemotePlayer['kind'] = '__TAURI_INTERNALS__' in window ? 'computer' : 'web';

/** Other FluidMusic devices on the server (for the Play on menu). */
export const otherPlayers = signal<RemotePlayer[]>([]);

export async function refreshPlayers(): Promise<void> {
  const a = syncApi.value;
  if (!a) return;
  try {
    otherPlayers.value = (await a.players()).filter((p) => p.id !== playerId);
  } catch {
    otherPlayers.value = [];
  }
}

let lastSeq = 0;
let running = false;
let generation = 0;

function report(): void {
  const a = syncApi.value;
  if (!a || remote.value) return;
  const t = nowPlaying.value;
  void a
    .reportPlayer(playerId, {
      track_id: t && isLibraryTrack(t) ? t.id : null,
      title: t?.title ?? null,
      artist: t?.artist ?? null,
      position_ms: Math.round(position.value * 1000),
      duration_ms: Math.round(duration.value * 1000),
      playing: playing.value,
      volume: settings.value.volume,
    })
    .catch(() => undefined);
}

async function apply(c: { action: string; track_ids?: number[]; index?: number; position_ms?: number; play?: boolean }): Promise<void> {
  switch (c.action) {
    case 'load': {
      const byId = new Map(tracks.value.map((t) => [t.id, t]));
      // In decoy mode, only songs in the decoy can be played here.
      const wanted = (c.track_ids ?? []).map((id) => byId.get(id)).filter((t): t is Track => !!t);
      const list = filterTracks(wanted);
      if (!list.length) return;
      const first = wanted[c.index ?? 0];
      const start = Math.max(0, list.indexOf(first));
      playTracks(list, start);
      if (c.position_ms) setTimeout(() => seek((c.position_ms ?? 0) / 1000), 300);
      if (c.play === false) setTimeout(() => playing.value && toggle(), 350);
      return;
    }
    case 'play':
      if (!playing.value) toggle();
      return;
    case 'pause':
      if (playing.value) toggle();
      return;
    case 'next':
      return nextTrack();
    case 'previous':
      return prevTrack();
    case 'seek':
      return seek((c.position_ms ?? 0) / 1000);
  }
}

async function loop(gen: number): Promise<void> {
  while (gen === generation) {
    const a = syncApi.value;
    if (!a) return;
    try {
      const cmds = await a.takeCommands(playerId, lastSeq, 25);
      for (const c of cmds) {
        lastSeq = Math.max(lastSeq, c.seq);
        await apply(c);
      }
      report();
    } catch {
      // Server away or this player forgotten: register again shortly.
      await new Promise((r) => setTimeout(r, 5000));
      await register();
    }
  }
}

async function register(): Promise<boolean> {
  const a = syncApi.value;
  if (!a) return false;
  try {
    await a.registerPlayer(playerId, playerName(), kind);
    return true;
  } catch {
    return false;
  }
}

/** Starts or stops being a target as the connection and profile change. */
export function startRemoteTarget(): void {
  if (running) return;
  running = true;
  effect(() => {
    const ready = !!syncConn.value && !!active.value;
    generation++;
    const gen = generation;
    if (!ready) return;
    void (async () => {
      if (!(await register())) return;
      // Commands sent while this app was closed aren't replayed.
      try {
        const old = await syncApi.value?.takeCommands(playerId, 0, 0);
        lastSeq = Math.max(0, ...(old ?? []).map((c) => c.seq));
      } catch {
        /* nothing queued */
      }
      void loop(gen);
    })();
  });
  setInterval(() => {
    if (syncConn.value && active.value) {
      void register();
      report();
    }
  }, 15_000);
  effect(() => {
    // Report promptly when play/pause or the song changes.
    void playing.value;
    void nowPlaying.value;
    // Only those two: reading the position here would report on every tick.
    untracked(report);
  });
}
