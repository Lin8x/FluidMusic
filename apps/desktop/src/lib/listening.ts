// Records plays into the active profile's history, sends them on to
// ListenBrainz when that's on, and deletes history everywhere on request.
import { computed, effect } from '@preact/signals';
import type { Track } from './api';
import { addEntry, entryFor, setPlayed, type HistoryEntry } from './history';
import { sendListens } from './listenbrainz';
import { active, data, inDecoy, replaceData, updateData, viewData } from './profiles';
import { api, privateSession, settings, tracks } from './store';
import { logLookups, logNote, recordPlay } from './discovery';

/** History may be written: a profile is open in normal mode, not previewing, and no private session. */
export function historyAllowed(tr: Track): boolean {
  const a = active.value;
  return !!a && a.mode === 'normal' && !a.preview && !inDecoy.value && !privateSession.value && !tr.radio;
}

/** The plays the UI shows (none in decoy mode). */
export const history = computed<HistoryEntry[]>(() => (inDecoy.value ? [] : (viewData.value.history ?? [])));

/** Called once when a play counts. Returns the history entry id, or null. */
export function playCounted(tr: Track, at: number, msPlayed: number): string | null {
  if (privateSession.value) return null;
  recordPlay(tr);
  if (!historyAllowed(tr)) return null;
  const e = entryFor(tr, at, msPlayed);
  const lb = !!settings.value.listenbrainzToken;
  updateData((d) => ({
    ...d,
    history: addEntry(d.history, e, d.history_cleared_at ?? 0),
    listenbrainz_queue: lb ? [...(d.listenbrainz_queue ?? []), e.id].slice(-5000) : d.listenbrainz_queue,
  }));
  if (lb) scheduleListenFlush();
  return e.id;
}

/** The play goes on: keep how long it's been listened to (saved quietly; syncs with the next change). */
export function playContinued(id: string, msPlayed: number): void {
  if (!id || !active.value || active.value.mode !== 'normal' || active.value.preview) return;
  const h = setPlayed(data.value.history, id, msPlayed);
  if (h) replaceData({ ...data.value, history: h });
}

/** "Delete history everywhere": clears it here, and every synced device drops plays up to now. */
export function deleteHistoryEverywhere(now = Date.now()): void {
  updateData((d) => ({ ...d, history: [], history_cleared_at: Math.max(now, d.history_cleared_at ?? 0), plays: {}, listenbrainz_queue: [] }));
  // Sync picks the change up straight away (it listens to every change).
}

// ---------- ListenBrainz ----------

let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing = false;

export function scheduleListenFlush(delay = 15_000): void {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flushListens(), delay);
}

/** Sends waiting listens now. Never in a private session or decoy mode. */
export async function flushListens(): Promise<{ sent: number; error: string | null }> {
  const a = api.value;
  const token = settings.value.listenbrainzToken;
  const act = active.value;
  const queue = data.value.listenbrainz_queue ?? [];
  if (!a || !token || !act || act.mode !== 'normal' || act.preview || inDecoy.value || privateSession.value || !queue.length || flushing) {
    return { sent: 0, error: null };
  }
  flushing = true;
  try {
    const r = await sendListens(a, token, queue, data.value.history ?? [], tracks.value, (l) => logLookups(l, 'your server'));
    if (r.done.length) {
      const gone = new Set(r.done);
      replaceData({ ...data.value, listenbrainz_queue: (data.value.listenbrainz_queue ?? []).filter((id) => !gone.has(id)) });
    }
    if (r.error) scheduleListenFlush(5 * 60_000);
    return { sent: r.sent, error: r.error };
  } finally {
    flushing = false;
  }
}

/** Saves a checked token (or '' to stop). Plays from before aren't sent. */
export function setListenBrainzToken(token: string): void {
  settings.value = { ...settings.value, listenbrainzToken: token.trim() };
  if (!token) replaceData({ ...data.value, listenbrainz_queue: [] });
  else logNote('your server', 'Turned on sending listens to ListenBrainz');
}

// Send what's waiting once a profile opens (and again when a private session ends).
effect(() => {
  const a = active.value;
  if (!a || a.mode !== 'normal' || privateSession.value || !settings.value.listenbrainzToken) return;
  if ((data.peek().listenbrainz_queue ?? []).length) scheduleListenFlush(5_000);
});
