import { computed, effect, signal } from '@preact/signals';
import type { Track } from './api';
import * as Q from './queue';
import { api, health, settings, showToast, updateSettings } from './store';
import { trackArtist, trackTitle } from './format';
import { visibleAlbumIds } from './profiles';

/** An audio output the OS exposes (speakers, headphones, Bluetooth, HDMI...). */
export interface Output {
  id: string;
  label: string;
  kind: 'default' | 'bluetooth' | 'headphones' | 'speaker' | 'hdmi' | 'other';
}

export const queue = signal<Q.QueueState<Track>>(Q.emptyQueue());
export const nowPlaying = computed(() => Q.current(queue.value));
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
  if (!usingFallback && health.value?.transcoding) {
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
  e.src = a.streamUrl(t.id, settings.value.streamQ, health.value?.transcoding ?? false);
  position.value = 0;
  duration.value = t.duration_ms / 1000;
  updateMediaSession(t);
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

export function playTracks(list: Track[], start = 0): void {
  queue.value = Q.load(queue.value, list, start);
  loadCurrent();
}

export function shufflePlay(list: Track[]): void {
  const q = Q.setShuffle({ ...queue.value, shuffle: false }, true);
  queue.value = Q.load({ ...q, shuffle: true }, list, Math.floor(Math.random() * list.length));
  loadCurrent();
}

export function toggle(): void {
  if (!nowPlaying.value) return;
  const e = el();
  if (!e.src) loadCurrent();
  else if (e.paused) void e.play();
  else e.pause();
}

export function nextTrack(): void {
  advance(false);
}

export function prevTrack(): void {
  // Like most players: restart the song if more than 3 s in.
  if (el().currentTime > 3) {
    el().currentTime = 0;
    return;
  }
  queue.value = Q.prev(queue.value);
  loadCurrent();
}

export function seek(seconds: number): void {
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

export function toggleShuffle(): void {
  queue.value = Q.setShuffle(queue.value, !queue.value.shuffle);
}

export function cycleRepeat(): void {
  queue.value = Q.cycleRepeat(queue.value);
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
