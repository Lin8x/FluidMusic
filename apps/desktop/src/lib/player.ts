import { inDecoy } from './profiles';
import { computed, effect, signal } from '@preact/signals';
import type { PlayerState, RemoteCommand, Track } from './api';
import { suggestionTrack } from './api';
import * as Q from './queue';
import { api, health, settings, showToast, tracks as libraryTracks, updateSettings } from './store';
import { discoveryAllowed, loadSuggestions, recordPlay, suggestions } from './discovery';
import { trackArtist, trackTitle } from './format';
import { visibleAlbumIds } from './profiles';

/** An audio output the OS exposes (speakers, headphones, Bluetooth, HDMI...). */
export interface Output {
  id: string;
  label: string;
  kind: 'default' | 'bluetooth' | 'headphones' | 'speaker' | 'hdmi' | 'other';
}

export const queue = signal<Q.QueueState<Track>>(Q.emptyQueue());

/** Another FluidMusic device this one is controlling ("Play on"), if any. */
export const remote = signal<{ id: string; name: string } | null>(null);
/** What that device last reported. */
export const remoteState = signal<PlayerState | null>(null);

export const nowPlaying = computed<Track | null>(() => {
  if (remote.value) {
    const id = remoteState.value?.track_id;
    return id != null ? (libraryTracks.value.find((t) => t.id === id) ?? null) : null;
  }
  return Q.current(queue.value);
});

/** Shuffle has three states: off, on, and discovery shuffle (mixes in songs you don't have yet). */
export const shuffleMode = signal<'off' | 'on' | 'discovery'>('off');
export const playing = signal(false);
export const buffering = signal(false);
export const position = signal(0);
export const duration = signal(0);
export const muted = signal(false);
export const outputs = signal<Output[]>([]);
export const outputId = signal<string>('default');
export const outputsSupported = signal(false);

let audio: HTMLAudioElement | null = null;
/** Set when the current source is a transcoded fallback. */
let usingFallback = false;

function el(): HTMLAudioElement {
  if (audio) return audio;
  const a = new Audio();
  a.preload = 'auto';
  a.volume = settings.value.volume;
  a.addEventListener('timeupdate', () => (position.value = a.currentTime));
  // Transcoded streams have no known length; keep the length from the library.
  a.addEventListener('durationchange', () => {
    if (Number.isFinite(a.duration) && a.duration > 0) duration.value = a.duration;
  });
  a.addEventListener('playing', () => {
    playing.value = true;
    buffering.value = false;
  });
  a.addEventListener('pause', () => (playing.value = false));
  a.addEventListener('waiting', () => (buffering.value = true));
  a.addEventListener('ended', () => advance(true));
  a.addEventListener('error', onError);
  audio = a;
  outputsSupported.value = typeof (a as HTMLAudioElement & { setSinkId?: unknown }).setSinkId === 'function';
  return a;
}

function onError(): void {
  const t = nowPlaying.value;
  const a = api.value;
  if (!t || !a) return;
  // This browser can't play the original format (for example ALAC): ask the
  // server for a transcoded copy instead, once.
  if (!usingFallback && health.value?.transcoding && !t.external) {
    usingFallback = true;
    const at = audio?.currentTime ?? 0;
    el().src = a.streamUrl(t.id, 'High');
    el().currentTime = at;
    void el().play().catch(() => undefined);
    return;
  }
  playing.value = false;
  buffering.value = false;
  showToast(`Can't play ${trackTitle(t)}`);
}

function loadCurrent(autoplay = true): void {
  const t = nowPlaying.value;
  const a = api.value;
  const e = el();
  usingFallback = false;
  if (!t || !a) {
    e.removeAttribute('src');
    e.load();
    playing.value = false;
    position.value = 0;
    duration.value = 0;
    return;
  }
  e.src = a.streamUrl(t.id, settings.value.streamQ, health.value?.transcoding ?? false, t.external);
  position.value = 0;
  duration.value = t.duration_ms / 1000;
  updateMediaSession(t);
  recordPlay(t);
  keepForOffline(a, t);
  if (autoplay) {
    buffering.value = true;
    void e.play().catch(() => {
      buffering.value = false;
      playing.value = false;
    });
  }
}

function advance(auto: boolean): void {
  const n = Q.next(queue.value, auto);
  if (!n) {
    playing.value = false;
    el().currentTime = 0;
    el().pause();
    return;
  }
  const same = n.pos === queue.value.pos;
  queue.value = n;
  if (same) {
    el().currentTime = 0;
    void el().play();
  } else loadCurrent();
}

// ---------- public controls ----------

function send(c: RemoteCommand): void {
  const a = api.value;
  const r = remote.value;
  if (!a || !r) return;
  a.sendCommand(r.id, c).catch(() => showToast(`Can't reach ${r.name}`));
}

/** Library songs only: other devices can't play suggestions by id. */
const remoteIds = (list: Track[]) => list.filter((t) => !t.external).map((t) => t.id);

export function playTracks(list: Track[], start = 0): void {
  if (remote.value) {
    const ids = remoteIds(list);
    const at = Math.max(0, ids.indexOf(list[start]?.id));
    if (ids.length) send({ action: 'load', track_ids: ids, index: at, position_ms: 0, play: true });
    return;
  }
  queue.value = Q.load(queue.value, list, start);
  loadCurrent();
}

export function shufflePlay(list: Track[]): void {
  const q = Q.setShuffle({ ...queue.value, shuffle: false }, true);
  queue.value = Q.load({ ...q, shuffle: true }, list, Math.floor(Math.random() * list.length));
  loadCurrent();
}

export function toggle(): void {
  if (remote.value) {
    send({ action: remoteState.value?.playing ? 'pause' : 'play' });
    return;
  }
  if (!nowPlaying.value) return;
  const e = el();
  if (!e.src) loadCurrent();
  else if (e.paused) void e.play();
  else e.pause();
}

export function nextTrack(): void {
  if (remote.value) return send({ action: 'next' });
  advance(false);
}

export function prevTrack(): void {
  if (remote.value) return send({ action: 'previous' });
  // Like most players: restart the song if more than 3 s in.
  if (el().currentTime > 3) {
    el().currentTime = 0;
    return;
  }
  queue.value = Q.prev(queue.value);
  loadCurrent();
}

export function seek(seconds: number): void {
  if (remote.value) {
    send({ action: 'seek', position_ms: Math.round(seconds * 1000) });
    position.value = seconds;
    return;
  }
  const e = el();
  e.currentTime = Math.max(0, Math.min(seconds, duration.value || seconds));
  position.value = e.currentTime;
}

export function setVolume(v: number): void {
  const vol = Math.max(0, Math.min(1, v));
  el().volume = vol;
  muted.value = false;
  el().muted = false;
  updateSettings({ volume: vol });
}

export function toggleMute(): void {
  muted.value = !muted.value;
  el().muted = muted.value;
}

/** Off → on → discovery shuffle (when discovery is allowed) → off. */
export function toggleShuffle(): void {
  const mode = shuffleMode.value;
  if (mode === 'off') {
    shuffleMode.value = 'on';
    queue.value = Q.setShuffle(queue.value, true);
    if (discoveryAllowed.value) showToast('Shuffle on. Press again for discovery shuffle.');
  } else if (mode === 'on' && discoveryAllowed.value) {
    shuffleMode.value = 'discovery';
    void loadSuggestions().then(mixInSuggestions);
  } else {
    shuffleMode.value = 'off';
    const hadExternal = queue.value.items.some((t) => t.external);
    if (hadExternal) restrictQueueTo((t) => !t.external);
    queue.value = Q.setShuffle(queue.value, false);
    if (hadExternal) showToast('Shuffle off. Suggested songs left your queue.');
  }
}

/** Puts a suggested song after every three of yours in what's coming up. */
function mixInSuggestions(): void {
  if (shuffleMode.value !== 'discovery') return;
  const fresh = suggestions.value.map(suggestionTrack).filter((s) => !queue.value.items.some((t) => t.id === s.id));
  if (!fresh.length) {
    showToast('Discovery shuffle is on, but no services you turned on have suggestions');
    return;
  }
  let q = queue.value;
  const upcoming = Q.upNext(q).length;
  fresh.slice(0, Math.max(1, Math.floor(upcoming / 3))).forEach((s, i) => {
    q = Q.playNext(q, [s]);
    // playNext puts it right after the current song; move it further along.
    const at = q.pos + 1;
    const target = Math.min(q.order.length - 1, q.pos + 1 + (i + 1) * 3);
    const order = [...q.order];
    const [x] = order.splice(at, 1);
    order.splice(target, 0, x);
    q = { ...q, order };
  });
  queue.value = q;
  showToast(`Discovery shuffle: ${Math.min(fresh.length, Math.max(1, Math.floor(upcoming / 3)))} songs you don't have yet joined the mix`);
}

function restrictQueueTo(keep: (t: Track) => boolean): void {
  const q = queue.value;
  const cur = Q.current(q);
  const items = q.items.filter(keep);
  if (cur && !keep(cur)) {
    queue.value = Q.load({ ...q, shuffle: false }, items, 0);
    loadCurrent(false);
    return;
  }
  queue.value = Q.load({ ...q, shuffle: false }, items, Math.max(0, cur ? items.indexOf(cur) : 0));
}

export function cycleRepeat(): void {
  queue.value = Q.cycleRepeat(queue.value);
}

// ---------- remote playback ("Play on" another FluidMusic device) ----------

let remotePoll: ReturnType<typeof setInterval> | undefined;

async function pollRemote(): Promise<void> {
  const a = api.value;
  const r = remote.value;
  if (!a || !r) return;
  try {
    const p = await a.player(r.id);
    remoteState.value = p.state;
    playing.value = p.state.playing;
    position.value = p.state.position_ms / 1000;
    duration.value = p.state.duration_ms / 1000;
  } catch {
    showToast(`${r.name} isn't answering`);
    void selectRemote(null);
  }
}

/**
 * Moves playback to another FluidMusic device (or back to this one with
 * null). Switching keeps your place in the song.
 */
export async function selectRemote(target: { id: string; name: string } | null): Promise<void> {
  const a = api.value;
  if (!a) return;
  clearInterval(remotePoll);
  const prev = remote.value;
  if (target) {
    // Hand over what's playing here.
    const q = queue.value;
    const list = q.order.map((i) => q.items[i]).slice(Math.max(0, q.pos));
    const ids = remoteIds(list);
    remote.value = target;
    remoteState.value = null;
    if (ids.length) {
      await a
        .sendCommand(target.id, { action: 'load', track_ids: ids, index: 0, position_ms: Math.round(el().currentTime * 1000), play: playing.value })
        .catch(() => showToast(`Can't reach ${target.name}`));
    }
    el().pause();
    remotePoll = setInterval(() => void pollRemote(), 2000);
    void pollRemote();
    showToast(`Now playing on ${target.name}`);
    return;
  }
  // Back to this device: carry on where the other one was.
  remote.value = null;
  const st = remoteState.value;
  remoteState.value = null;
  if (prev && st?.track_id != null) {
    const t = libraryTracks.value.find((x) => x.id === st.track_id);
    if (t) {
      a.sendCommand(prev.id, { action: 'pause' }).catch(() => undefined);
      queue.value = Q.load(queue.value, [t], 0);
      loadCurrent(st.playing);
      el().currentTime = st.position_ms / 1000;
    }
  }
}

export function addNext(list: Track[]): void {
  const had = !!nowPlaying.value;
  queue.value = Q.playNext(queue.value, list);
  if (!had) loadCurrent();
  showToast(list.length === 1 ? `${trackTitle(list[0])} plays next` : `${list.length} songs play next`);
}

export function addToQueue(list: Track[]): void {
  const had = !!nowPlaying.value;
  queue.value = Q.enqueue(queue.value, list);
  if (!had) loadCurrent();
  showToast(list.length === 1 ? `Added ${trackTitle(list[0])} to the queue` : `Added ${list.length} songs to the queue`);
}

export function jumpTo(ahead: number): void {
  queue.value = Q.jump(queue.value, ahead);
  loadCurrent();
}

export function removeFromQueue(ahead: number): void {
  queue.value = Q.removeUpcoming(queue.value, ahead);
}

// ---------- outputs (Play on: this device) ----------

export function classifyOutput(label: string): Output['kind'] {
  const l = label.toLowerCase();
  if (/bluetooth|airpods|buds|bt\b|a2dp/.test(l)) return 'bluetooth';
  if (/headphone|headset|earphone/.test(l)) return 'headphones';
  if (/hdmi|displayport|tv/.test(l)) return 'hdmi';
  if (/speaker/.test(l)) return 'speaker';
  return 'other';
}

/** Lists the OS audio outputs. Labels need media permission in some browsers. */
export async function refreshOutputs(): Promise<void> {
  el();
  if (!navigator.mediaDevices?.enumerateDevices) {
    outputs.value = [];
    return;
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  const outs = devices.filter((d) => d.kind === 'audiooutput');
  outputs.value = outs.map((d, i) => ({
    id: d.deviceId,
    label: d.deviceId === 'default' ? 'System default' : d.label || `Output ${i + 1}`,
    kind: d.deviceId === 'default' ? 'default' : classifyOutput(d.label),
  }));
}

export async function setOutput(id: string): Promise<void> {
  const e = el() as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (!e.setSinkId) return;
  try {
    await e.setSinkId(id === 'default' ? '' : id);
    outputId.value = id;
  } catch {
    showToast("Couldn't switch to that output");
  }
}

// ---------- media session (OS media keys, lock screen) ----------

/**
 * In the web app, asks the service worker to keep songs played at original
 * quality for offline listening (not in decoy mode, and not suggestions).
 */
function keepForOffline(a: NonNullable<typeof api.value>, t: Track): void {
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker?.controller : null;
  if (!sw || t.external || inDecoy.value || settings.value.streamQ !== 'Original') return;
  sw.postMessage({ type: 'keep-song', url: a.streamUrl(t.id, 'Original') });
}

function updateMediaSession(t: Track): void {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const a = api.value;
  ms.metadata = new MediaMetadata({
    title: trackTitle(t),
    artist: trackArtist(t),
    album: t.album ?? '',
    artwork: a ? [{ src: a.coverUrl(t.id), sizes: '512x512' }] : [],
  });
}

export function initMediaSession(): void {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const h: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => toggle()],
    ['pause', () => toggle()],
    ['nexttrack', () => nextTrack()],
    ['previoustrack', () => prevTrack()],
    ['seekto', (d) => d.seekTime != null && seek(d.seekTime)],
  ];
  for (const [action, handler] of h) {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* unsupported action */
    }
  }
}

// ---------- decoy mode ----------

/**
 * Keeps the queue inside what the current mode may see. When someone unlocks
 * into decoy mode (or previews it), songs from outside the decoy disappear
 * from the queue, and a song that isn't in the decoy stops.
 */
export function restrictQueue(visible: Set<number> | null): void {
  if (visible === null) return;
  const q = queue.value;
  const ok = (t: Track) => t.album_id != null && visible.has(t.album_id);
  if (q.items.every(ok)) return;
  const cur = Q.current(q);
  const items = q.items.filter(ok);
  if (cur && !ok(cur)) {
    queue.value = { ...Q.emptyQueue<Track>(), shuffle: q.shuffle, repeat: q.repeat };
    loadCurrent(false);
    return;
  }
  const start = cur ? items.indexOf(cur) : 0;
  queue.value = Q.load({ ...q, shuffle: false }, items, Math.max(0, start));
  if (q.shuffle) queue.value = Q.setShuffle(queue.value, true);
}

effect(() => restrictQueue(visibleAlbumIds.value));
