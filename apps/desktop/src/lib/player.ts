import { active as profileActive, data, episodeKey, inDecoy, replaceData, updateData, viewData, type ProfileData } from './profiles';
import { computed, effect, signal } from '@preact/signals';
import type { PlayerState, RemoteCommand, Track } from './api';
import { isLibraryTrack, suggestionTrack } from './api';
import { deckVolume, fadeGains, gainFactor, pickFade, planTransition } from './playback';
import { t } from './i18n';
import * as Q from './queue';
import { api, health, settings, showToast, tracks as libraryTracks, updateSettings } from './store';
import { discoveryAllowed, loadSuggestions, logLookups, songMix, suggestions } from './discovery';
import { downloadNext, ownNext } from './nextUp';
import { ListenTracker } from './history';
import { playContinued, playCounted } from './listening';
import { suggestionSlots } from './discoveryLevel';
import { watchPlayer } from './watch';
import { trackArtist, trackTitle } from './format';
import { visibleAlbumIds } from './profiles';
import { visibleTracks } from './library';
import { isDownloaded, offlineUrl } from './downloads';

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

// ---------- the two players ----------
//
// Two audio elements ("decks"): one plays, the other loads the next song
// ahead of time so it can start with no gap, or fade in over the end of the
// current one (crossfade). After a switch they swap roles. Only the playing
// deck updates position, duration and play state.

interface Deck {
  el: HTMLAudioElement;
  /** What's loaded (playing, or preloaded on the spare deck). */
  track: Track | null;
  /** Set when the source is a transcoded fallback. */
  fallback: boolean;
  /** Set when the source is the downloaded copy (the network one failed). */
  offline?: boolean;
  /** Set once a failed podcast episode or online song was tried again. */
  retried?: boolean;
  /** Fade multiplier, 0..1. */
  fade: number;
}

let decks: [Deck, Deck] | null = null;
let cur = 0;
let fading: { from: Deck; to: Deck; timer: ReturnType<typeof setInterval> } | null = null;
/** iPhone and iPad browsers ignore volume, so two songs there would play over each other at full volume. */
let canSetVolume = true;
let gapTimer: ReturnType<typeof setTimeout> | undefined;

/** Decides when a play counts for history, Rewind and ListenBrainz. */
const listens = new ListenTracker({ counted: playCounted, played: playContinued, now: () => Date.now() });

/** True while the current item is live radio (no seeking, no next/previous). */
export const isLive = computed(() => !!nowPlaying.value?.radio);
/** True while the current item is a podcast episode (speed and skip buttons). */
export const isPodcast = computed(() => !!nowPlaying.value?.podcast);

function makeDeck(): Deck {
  const a = new Audio();
  a.preload = 'auto';
  // Lets Web Audio read levels for the visualiser; the server allows any origin.
  a.crossOrigin = 'anonymous';
  const d: Deck = { el: a, track: null, fallback: false, fade: 1 };
  const isCur = () => decks?.[cur] === d;
  a.addEventListener('timeupdate', () => {
    if (!isCur()) return;
    position.value = a.currentTime;
    listens.progress(a.currentTime, duration.value);
    saveProgressSoon(d);
    plan();
  });
  // Transcoded streams have no known length; keep the length from the library.
  a.addEventListener('durationchange', () => {
    if (isCur() && Number.isFinite(a.duration) && a.duration > 0 && !d.track?.radio) duration.value = a.duration;
  });
  a.addEventListener('playing', () => {
    if (!isCur()) return;
    playing.value = true;
    buffering.value = false;
  });
  a.addEventListener('pause', () => {
    if (!isCur()) return;
    playing.value = false;
    listens.pause();
    saveProgress(d, false, true);
  });
  a.addEventListener('waiting', () => isCur() && (buffering.value = true));
  a.addEventListener('seeking', () => isCur() && clearTimeout(gapTimer));
  a.addEventListener('ended', () => {
    if (fading?.from === d) return finishFade();
    if (!isCur()) return;
    if (d.track?.podcast) saveProgress(d, true, true);
    if (d.track?.radio) {
      playing.value = false;
      showToast(t('radio.stopped', { name: trackTitle(d.track) }));
      return;
    }
    advance(true);
  });
  a.addEventListener('error', () => onError(d));
  return d;
}

function allDecks(): [Deck, Deck] {
  if (!decks) {
    decks = [makeDeck(), makeDeck()];
    decks[0].el.volume = 0.5;
    canSetVolume = decks[0].el.volume === 0.5;
    outputsSupported.value = typeof (decks[0].el as HTMLAudioElement & { setSinkId?: unknown }).setSinkId === 'function';
    applyVolumes();
  }
  return decks;
}
const curDeck = (): Deck => allDecks()[cur];
const spare = (): Deck => allDecks()[1 - cur];
/** The playing audio element. */
function el(): HTMLAudioElement {
  return curDeck().el;
}

/** Applies your volume, ReplayGain and any fade to both decks. */
function applyVolumes(): void {
  if (!decks) return;
  const s = settings.value;
  for (const d of decks) {
    d.el.volume = deckVolume(s.volume, gainFactor(d.track, s.normalize), d.fade);
    d.el.muted = muted.value;
  }
}
effect(() => {
  void settings.value.volume;
  void settings.value.normalize;
  void muted.value;
  applyVolumes();
});

const rateFor = (tr: Track | null) => (tr?.podcast ? settings.value.podcastSpeed : 1);
effect(() => {
  void settings.value.podcastSpeed;
  if (!decks) return;
  for (const d of decks) {
    const r = rateFor(d.track);
    d.el.defaultPlaybackRate = r;
    d.el.playbackRate = r;
  }
});

function setSource(d: Deck, tr: Track, a: NonNullable<typeof api.value>): void {
  d.track = tr;
  d.fallback = false;
  d.offline = false;
  d.retried = false;
  d.fade = 1;
  d.el.src = a.playUrl(tr, settings.value.streamQ, health.value?.transcoding ?? false);
  const r = rateFor(tr);
  d.el.defaultPlaybackRate = r;
  d.el.playbackRate = r;
  // Podcasts carry on where you left off.
  const at = resumeAt(tr);
  if (at > 0) d.el.addEventListener('loadedmetadata', () => d.el.src && d.track === tr && (d.el.currentTime = at), { once: true });
  applyVolumes();
}

function stopDeck(d: Deck): void {
  d.el.pause();
  d.el.removeAttribute('src');
  d.el.load();
  d.track = null;
  d.fallback = false;
  d.fade = 1;
}

const same = (x: Track | null | undefined, y: Track | null | undefined) => !!x && !!y && x.id === y.id;

function onError(d: Deck): void {
  const tr = d.track;
  const a = api.value;
  if (!tr || !a) return;
  if (decks?.[cur] !== d) {
    // A preload failed: forget it; the song loads normally when its turn comes.
    if (fading?.from === d) finishFade();
    else d.track = null;
    return;
  }
  // No connection, but the song is downloaded: play the copy on this device.
  if (!d.offline && isDownloaded(a, tr)) {
    d.offline = true;
    const at = d.el.currentTime;
    void offlineUrl(a, tr).then((u) => {
      if (!u || d.track !== tr) return;
      d.el.src = u;
      d.el.currentTime = at;
      void d.el.play().catch(() => undefined);
    });
    return;
  }
  // This browser can't play the original format (for example ALAC): ask the
  // server for a transcoded copy instead, once.
  if (!d.fallback && health.value?.transcoding && isLibraryTrack(tr)) {
    d.fallback = true;
    const at = d.el.currentTime;
    d.el.src = a.streamUrl(tr.id, 'High');
    d.el.currentTime = at;
    void d.el.play().catch(() => undefined);
    return;
  }
  // A podcast episode's link comes from your server's list of the feed, which
  // it forgets when it restarts (or after a day), and the host may have cut
  // the connection: read the feed again and carry on from the same spot, once.
  if (tr.podcast && !d.retried) {
    d.retried = true;
    const at = d.el.currentTime || resumeAt(tr);
    const ep = tr.podcast;
    buffering.value = true;
    void freshEpisodeId(a, ep.feed, ep.guid).then((id) => {
      if (d.track !== tr) return;
      if (!id) return cantPlay(tr);
      d.track = { ...tr, podcast: { ...ep, id } };
      d.el.src = a.playUrl(d.track, settings.value.streamQ, false);
      if (at > 0) d.el.addEventListener('loadedmetadata', () => d.track?.podcast?.id === id && (d.el.currentTime = at), { once: true });
      void d.el.play().catch(() => undefined);
    });
    return;
  }
  // A song found online: your server says why it can't play it. If it can
  // after all (the player gave up while the server was still getting it),
  // try again, once.
  if (tr.external && !d.retried) {
    d.retried = true;
    const at = d.el.currentTime;
    buffering.value = true;
    void a.whyNotPlaying(tr.external.id).then((why) => {
      if (d.track !== tr || decks?.[cur] !== d) return;
      if (why) return cantPlay(tr, why);
      d.el.src = a.playUrl(tr, settings.value.streamQ, false);
      if (at > 0) d.el.addEventListener('loadedmetadata', () => d.track === tr && (d.el.currentTime = at), { once: true });
      void d.el.play().catch(() => undefined);
    });
    return;
  }
  cantPlay(tr);
}

/** The episode's current id on your server, from a fresh read of its feed. */
async function freshEpisodeId(a: NonNullable<typeof api.value>, feed: string, guid: string): Promise<string | null> {
  try {
    const r = await a.podcastFeed(feed);
    logLookups(r.lookups, 'your server');
    return r.feed.episodes.find((e) => e.guid === guid)?.id ?? null;
  } catch {
    return null;
  }
}

function cantPlay(tr: Track, why?: string): void {
  playing.value = false;
  buffering.value = false;
  showToast(tr.radio ? t('radio.cantPlay', { name: trackTitle(tr) }) : `Can't play ${trackTitle(tr)}${why ? `: ${why}` : ''}`);
}

/** Things to do whenever a new item becomes the current one. */
function started(tr: Track, a: NonNullable<typeof api.value>): void {
  position.value = resumeAt(tr);
  duration.value = tr.radio ? 0 : tr.duration_ms / 1000;
  updateMediaSession(tr);
  listens.start(tr);
  keepForOffline(a, tr);
}

/** Ends any crossfade at once: the outgoing song stops, the new one is at full volume. */
function finishFade(): void {
  if (!fading) return;
  const f = fading;
  fading = null;
  clearInterval(f.timer);
  if (f.from.track?.podcast) saveProgress(f.from, true, true);
  stopDeck(f.from);
  f.to.fade = 1;
  applyVolumes();
}

/** Stops transitions in progress and anything preloaded. */
function cancelTransitions(keepPreload = false): void {
  clearTimeout(gapTimer);
  gapTimer = undefined;
  finishFade();
  if (!keepPreload && decks && spare().track) stopDeck(spare());
}

function loadCurrent(autoplay = true): void {
  const tr = nowPlaying.value;
  const a = api.value;
  allDecks();
  const old = curDeck();
  if (old.track?.podcast) saveProgress(old, false, true);
  const leaving = autoplay && tr && a ? fadesOutOf(tr) : null;
  if (tr && a && leaving) return blendInto(tr, a, leaving);
  const preloaded = spare();
  cancelTransitions(true);
  if (!tr || !a) {
    listens.start(null);
    stopDeck(old);
    if (preloaded.track) stopDeck(preloaded);
    playing.value = false;
    position.value = 0;
    duration.value = 0;
    return;
  }
  if (same(preloaded.track, tr) && preloaded.el.getAttribute('src')) {
    // Already loaded on the spare deck (you pressed Next near the end): use it.
    cur = 1 - cur;
    stopDeck(old);
    preloaded.fade = 1;
    preloaded.el.currentTime = resumeAt(tr);
    applyVolumes();
  } else {
    if (preloaded.track) stopDeck(preloaded);
    setSource(old, tr, a);
  }
  started(tr, a);
  const e = curDeck().el;
  if (autoplay) {
    buffering.value = true;
    void e.play().catch(() => {
      buffering.value = false;
      playing.value = false;
    });
  }
}

/**
 * The deck to fade out when `tr` is picked while something else plays, or null
 * to cut to it: crossfade is off, nothing is sounding, or either isn't a song.
 */
function fadesOutOf(tr: Track): Deck | null {
  if (settings.value.crossfade <= 0 || !canSetVolume || tr.radio || tr.podcast) return null;
  const now = curDeck();
  if (!fading && same(now.track, tr)) return null;
  // Picked again during a fade: go on from whichever song is louder.
  const d = fading && fading.from.fade > fading.to.fade ? fading.from : now;
  if (!d.track || d.track.radio || d.track.podcast) return null;
  return d.el.paused || d.el.ended || d.el.readyState < 3 ? null : d;
}

/** Plays `tr` on the other deck and fades `from` out under it. */
function blendInto(tr: Track, a: NonNullable<typeof api.value>, from: Deck): void {
  clearTimeout(gapTimer);
  gapTimer = undefined;
  const to = allDecks()[0] === from ? allDecks()[1] : allDecks()[0];
  // Already loaded there (you pressed Next near the end): use it.
  const preloaded = !fading && same(to.track, tr) && !!to.el.getAttribute('src');
  if (fading) clearInterval(fading.timer);
  fading = null;
  if (preloaded) to.el.currentTime = 0;
  else setSource(to, tr, a);
  cur = allDecks()[0] === to ? 0 : 1;
  started(tr, a);
  startFade(from, to, pickFade(settings.value.crossfade, tr.duration_ms / 1000));
  playDeck(to);
}

/** Fades `from` out from where its volume is, and `to` in from when it's first heard. */
function startFade(from: Deck, to: Deck, len: number): void {
  const level = from.fade;
  const start = performance.now();
  let heard = 0;
  to.fade = 0;
  fading = {
    from,
    to,
    timer: setInterval(() => {
      const now = performance.now();
      if (!heard && !to.el.paused && to.el.readyState >= 3) heard = now;
      const out = (now - start) / (len * 1000);
      const into = heard ? (now - heard) / (len * 1000) : 0;
      // The new one is still loading and the old one is silent: nothing left to blend.
      if (into >= 1 || (out >= 1 && !heard)) return finishFade();
      from.fade = level * fadeGains(out).out;
      to.fade = fadeGains(into).in;
      applyVolumes();
    }, 50),
  };
  applyVolumes();
}

function playDeck(d: Deck): void {
  buffering.value = d.el.readyState < 3;
  void d.el.play().catch(() => {
    // Another song was picked meanwhile: that one decides.
    if (decks?.[cur] !== d || !d.el.paused) return;
    buffering.value = false;
    playing.value = false;
  });
}

/** The item that plays after the current one ends by itself, if it can be loaded ahead. */
function upcoming(): Track | null {
  const q = queue.value;
  const n = Q.next(q, true);
  if (!n || n.pos === q.pos) return null;
  const tr = Q.current(n);
  return tr && !tr.radio ? tr : null;
}

/** Called on every position update: preloads, schedules or starts the next item. */
function plan(): void {
  const d = curDeck();
  const tr = d.track;
  if (!tr || tr.radio || remote.value || fading || d.el.paused) return;
  const next = upcoming();
  const s = settings.value;
  const p = planTransition({
    position: d.el.currentTime,
    duration: duration.value,
    rate: d.el.playbackRate || 1,
    crossfade: canSetVolume ? s.crossfade : 0,
    gapless: s.gapless,
    hasNext: !!next,
    canFade: !tr.podcast && !next?.podcast,
  });
  if (p.action === 'none' || !next) return;
  preload(next);
  if (p.action === 'fade') switchTo(next, p.fade);
  else if (p.action === 'schedule' && !gapTimer) {
    gapTimer = setTimeout(() => {
      gapTimer = undefined;
      if (same(upcoming(), next) && !curDeck().el.paused) switchTo(next, 0);
    }, p.wait * 1000);
  }
}

function preload(tr: Track): void {
  const a = api.value;
  const s = spare();
  if (!a || same(s.track, tr)) return;
  setSource(s, tr, a);
  s.el.load();
}

/** Starts `next` on the spare deck and makes it current, fading over `fade` seconds (0 = cut). */
function switchTo(next: Track, fade: number): void {
  const a = api.value;
  const n = Q.next(queue.value, true);
  if (!a || !n) return;
  clearTimeout(gapTimer);
  gapTimer = undefined;
  const from = curDeck();
  const to = spare();
  if (!same(to.track, next)) setSource(to, next, a);
  queue.value = n;
  cur = 1 - cur;
  started(next, a);
  if (from.track?.podcast) saveProgress(from, fade === 0 || from.el.ended, true);
  if (fade > 0) startFade(from, to, fade);
  else {
    to.fade = 1;
    stopDeck(from);
    applyVolumes();
  }
  playDeck(to);
}

// Drop a preload that's no longer next (queue edited, shuffle, repeat).
effect(() => {
  void queue.value;
  if (!decks || fading) return;
  const s = spare();
  // (While switching, the spare deck holds what just became current: keep it.)
  if (s.track && !same(s.track, upcoming()) && !same(s.track, nowPlaying.value)) {
    clearTimeout(gapTimer);
    gapTimer = undefined;
    stopDeck(s);
  }
});

function advance(auto: boolean): void {
  const n = Q.next(queue.value, auto);
  if (!n) return runOut(auto);
  const again = n.pos === queue.value.pos;
  queue.value = n;
  if (again) {
    finishFade();
    el().currentTime = 0;
    // Repeat one: each time round is a new play.
    listens.start(Q.current(n));
    void el().play();
  } else loadCurrent();
}

/** Playing stops at the end of the queue. */
function stopAtEnd(): void {
  cancelTransitions();
  playing.value = false;
  el().currentTime = 0;
  el().pause();
}

/** Counts the queues played, so a download asked for in one doesn't land in another. */
let session = 0;
/** Similar songs are being picked: more presses of Next wait for them. */
let picking = false;

/**
 * The queue has no next song: the last one ended (`auto`), or you pressed
 * Next on it. Plays similar songs you have, else starts over, and downloads
 * a new song to play after that (Settings › Playback › When the songs run
 * out). Next always plays something, whatever is turned off there.
 */
function runOut(auto: boolean): void {
  const last = nowPlaying.value;
  if (!last || picking) return;
  // Episodes don't run into music by themselves.
  if (last.podcast) return auto ? stopAtEnd() : startOver();
  const s = settings.value;
  const at = session;
  let stopped = false;
  const coming = downloadNext(
    last,
    (title) => showToast(t('player.downloadingNext', { name: title })),
    (tr) => {
      if (!tr || at !== session || remote.value || !nowPlaying.value) return;
      queue.value = Q.playNext(queue.value, [tr]);
      // Nothing else to play meanwhile, and you haven't started it again: go on.
      if (stopped && !playing.value && nowPlaying.value === last) advance(false);
    },
  );
  const otherwise = () => {
    if (!auto || s.nextLoop !== false) return startOver();
    stopped = coming;
    stopAtEnd();
  };
  if (s.autoplay === false) return otherwise();
  picking = true;
  void similarAfter(last, auto).then((picks) => {
    picking = false;
    // Something else started while the songs were picked: leave it.
    if (nowPlaying.value !== last || at !== session || remote.value) return;
    // A download arrived meanwhile: that's next.
    if (Q.next(queue.value)) return advance(false);
    if (!picks.length) return otherwise();
    queue.value = Q.enqueue(queue.value, picks);
    advance(false);
    showToast(t('player.autoplay'));
  });
}

/** The queue again, from its first song. */
function startOver(): void {
  queue.value = Q.loopRound(queue.value);
  loadCurrent();
}

/** Songs like the last one that weren't in the queue: from your library, plus suggestions when they're on. */
async function similarAfter(last: Track, auto: boolean): Promise<Track[]> {
  const pick = (mix: Track[]) => Q.autoplayPicks(queue.value, mix, (x) => x.id);
  const own = pick(ownNext(last));
  // You pressed Next: your own songs start right away, without asking a server.
  if (own.length && !auto) return own;
  let mix: Track[] = [];
  try {
    // A slow server doesn't hold the music up.
    mix = await Promise.race([songMix(last), new Promise<Track[]>((done) => setTimeout(() => done([]), 6000))]);
  } catch {
    /* offline: your own songs */
  }
  const fresh = pick(mix.filter((x) => x.external));
  if (!own.length) return fresh;
  fresh.forEach((f, i) => own.splice(Math.min(own.length, 2 + i * 4), 0, f));
  return own.slice(0, 20);
}

// ---------- what played before this queue ----------

/** Songs played before the current queue, oldest first, so Back can go to them. */
let earlier: Track[] = [];

/** The queue is about to be replaced or reshuffled: remember what played from it. */
function remember(withCurrent: boolean): void {
  const q = queue.value;
  const now = withCurrent ? Q.current(q) : null;
  earlier = [...earlier, ...Q.playedBefore(q), ...(now ? [now] : [])].filter((x) => !x.radio).slice(-100);
}

/** The song before the current queue, if it's still there to play. */
function takeEarlier(): Track | null {
  for (let x = earlier.pop(); x; x = earlier.pop()) {
    const id = x.id;
    // Deleted or hidden since: skip it. Otherwise with its details as they are now.
    const now = isLibraryTrack(x) ? visibleTracks.value.find((y) => y.id === id) : x;
    if (now && now.id !== nowPlaying.value?.id) return now;
  }
  return null;
}

// ---------- podcast progress ----------

function episodeKeyOf(tr: Track): string | null {
  return tr.podcast ? episodeKey(tr.podcast.feed, tr.podcast.guid) : null;
}

/** Where to start an episode: where you left off, unless you finished it. */
export function resumeAt(tr: Track): number {
  const k = episodeKeyOf(tr);
  if (!k) return 0;
  const p = viewData.value.episodes?.[k];
  if (!p || p.done) return 0;
  const len = tr.duration_ms / 1000;
  return p.pos_s > 5 && (!len || p.pos_s < len - 10) ? p.pos_s : 0;
}

let lastSaved = { key: '', at: 0 };

/**
 * Saves how far you got. Pauses, endings and switches save and sync right
 * away; while playing it saves every 30 s and syncs with the next regular sync.
 */
function saveProgress(d: Deck, done: boolean, now: boolean): void {
  const tr = d.track;
  const k = tr && episodeKeyOf(tr);
  if (!k || !tr || !profileActive.value) return;
  const len = Number.isFinite(d.el.duration) && d.el.duration > 0 ? d.el.duration : tr.duration_ms / 1000;
  const pos = d.el.currentTime || 0;
  if (pos < 1 && !done) return;
  // Within the last half minute counts as played.
  const finished = done || (len > 0 && pos >= len - 30 && len > 60);
  const entry = { pos_s: Math.round(finished ? len : pos), done: finished, at: Date.now() };
  const prev = viewData.value.episodes?.[k];
  if (prev && prev.done === entry.done && Math.abs(prev.pos_s - entry.pos_s) < 2) return;
  lastSaved = { key: k, at: Date.now() };
  const patch = (x: ProfileData): ProfileData => ({ ...x, episodes: { ...(x.episodes ?? {}), [k]: entry } });
  if (now) updateData(patch);
  else replaceData(patch(data.value));
}

function saveProgressSoon(d: Deck): void {
  const k = d.track && episodeKeyOf(d.track);
  if (!k || d.el.paused) return;
  if (lastSaved.key === k && Date.now() - lastSaved.at < 30_000) return;
  if (lastSaved.key !== k) lastSaved = { key: k, at: Date.now() };
  else saveProgress(d, false, false);
}

/** Marks an episode played or not played. */
export function markEpisode(feed: string, guid: string, done: boolean): void {
  const k = episodeKey(feed, guid);
  updateData((x) => ({ ...x, episodes: { ...(x.episodes ?? {}), [k]: { pos_s: done ? (x.episodes?.[k]?.pos_s ?? 0) : 0, done, at: Date.now() } } }));
}

// ---------- public controls ----------

function send(c: RemoteCommand): void {
  const a = api.value;
  const r = remote.value;
  if (!a || !r) return;
  a.sendCommand(r.id, c).catch(() => showToast(`Can't reach ${r.name}`));
}

/** Library songs only: other devices can't play suggestions, radio or podcasts by id. */
const remoteIds = (list: Track[]) => list.filter(isLibraryTrack).map((t) => t.id);

export function playTracks(list: Track[], start = 0): void {
  if (remote.value) {
    const ids = remoteIds(list);
    const at = Math.max(0, ids.indexOf(list[start]?.id));
    if (ids.length) send({ action: 'load', track_ids: ids, index: at, position_ms: 0, play: true });
    return;
  }
  newQueue();
  queue.value = Q.load(queue.value, list, start);
  loadCurrent();
}

/** Before another list starts playing here. */
function newQueue(): void {
  remember(true);
  session++;
}

export function shufflePlay(list: Track[]): void {
  newQueue();
  const q = Q.setShuffle({ ...queue.value, shuffle: false }, true);
  queue.value = Q.load({ ...q, shuffle: true }, list, Math.floor(Math.random() * list.length));
  loadCurrent();
}

export function toggle(): void {
  if (remote.value) {
    send({ action: remoteState.value?.playing ? 'pause' : 'play' });
    return;
  }
  const tr = nowPlaying.value;
  if (!tr) return;
  resumeGraph();
  const e = el();
  finishFade();
  // A live stream paused for a while is stale: rejoin it live.
  if (!e.getAttribute('src') || (tr.radio && e.paused)) loadCurrent();
  else if (e.paused) void e.play();
  else e.pause();
}

export function nextTrack(): void {
  if (remote.value) return send({ action: 'next' });
  if (isLive.value) return;
  advance(false);
}

export function prevTrack(): void {
  if (remote.value) return send({ action: 'previous' });
  if (isLive.value) return;
  // Turned on in Settings: the first press starts the song over.
  if (settings.value.backRestarts && el().currentTime > 3) {
    finishFade();
    el().currentTime = 0;
    return;
  }
  const q = queue.value;
  const before = Q.atStart(q) ? takeEarlier() : null;
  const to = before ? Q.stepBackTo(q, before) : Q.prev(q);
  // Nothing played before this one: start it over.
  if (!before && to.pos === q.pos) {
    seek(0);
    if (!playing.value) toggle();
    return;
  }
  queue.value = to;
  loadCurrent();
}

export function seek(seconds: number): void {
  if (remote.value) {
    send({ action: 'seek', position_ms: Math.round(seconds * 1000) });
    position.value = seconds;
    return;
  }
  if (isLive.value) return;
  finishFade();
  clearTimeout(gapTimer);
  gapTimer = undefined;
  const e = el();
  e.currentTime = Math.max(0, Math.min(seconds, duration.value || seconds));
  position.value = e.currentTime;
}

/** Skips back or forward by `delta` seconds (podcasts: −15 / +30). */
export function skipBy(delta: number): void {
  seek(Math.max(0, position.value + delta));
}

export function setVolume(v: number): void {
  const vol = Math.max(0, Math.min(1, v));
  muted.value = false;
  updateSettings({ volume: vol });
}

export function toggleMute(): void {
  muted.value = !muted.value;
}

/** Off → on → discovery shuffle (when discovery is allowed) → off. */
export function toggleShuffle(): void {
  const mode = shuffleMode.value;
  // Turning shuffle on or off makes a new order: Back still goes to what you heard.
  if (mode !== 'on' || !discoveryAllowed.value || settings.value.discoverLevel === 'Off') remember(false);
  if (mode === 'off') {
    shuffleMode.value = 'on';
    queue.value = Q.setShuffle(queue.value, true);
    if (discoveryAllowed.value && settings.value.discoverLevel !== 'Off') showToast('Shuffle on. Press again for discovery shuffle.');
  } else if (mode === 'on' && discoveryAllowed.value && settings.value.discoverLevel !== 'Off') {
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

/**
 * Mixes suggested songs into what's coming up: how often depends on the
 * discovery level (A little: one in six, Balanced: one in three, Lots: every other song).
 */
function mixInSuggestions(): void {
  if (shuffleMode.value !== 'discovery') return;
  const fresh = suggestions.value.map(suggestionTrack).filter((s) => !queue.value.items.some((t) => t.id === s.id));
  if (!fresh.length) {
    showToast('Discovery shuffle is on, but no services you turned on have suggestions');
    return;
  }
  let q = queue.value;
  const slots = suggestionSlots(Q.upNext(q).length, fresh.length, settings.value.discoverLevel);
  slots.forEach((offset, i) => {
    q = Q.playNext(q, [fresh[i]]);
    // playNext puts it right after the current song; move it further along.
    const at = q.pos + 1;
    const target = Math.min(q.order.length - 1, q.pos + offset);
    const order = [...q.order];
    const [x] = order.splice(at, 1);
    order.splice(target, 0, x);
    q = { ...q, order };
  });
  queue.value = q;
  showToast(`Discovery shuffle: ${slots.length} ${slots.length === 1 ? 'song' : 'songs'} you don't have yet joined the mix`);
}

/**
 * Takes deleted songs out of the queue. When one is playing, the next song
 * that stays takes over.
 */
export function dropFromQueue(ids: number[]): void {
  const all = new Set(ids);
  const gone = (t: Track) => isLibraryTrack(t) && all.has(t.id);
  if (!queue.value.items.some(gone)) return;
  const cur = Q.current(queue.value);
  const wasPlaying = playing.value;
  queue.value = Q.without(queue.value, gone);
  if (cur && gone(cur)) loadCurrent(wasPlaying && Q.current(queue.value) !== null);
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

/** Stops following the other device's state. */
let stopWatching: (() => void) | null = null;

function showRemote(p: { state: PlayerState }): void {
  remoteState.value = p.state;
  playing.value = p.state.playing;
  position.value = p.state.position_ms / 1000;
  duration.value = p.state.duration_ms / 1000;
}

/**
 * Follows the other device: the server answers the moment its state changes
 * (long polling with `rev`); older servers without `rev` are asked every 2 s.
 */
function watchRemote(target: { id: string; name: string }): void {
  stopWatching?.();
  const a = api.value;
  if (!a) return;
  stopWatching = watchPlayer(a, target.id, {
    onState: (p) => remote.value?.id === target.id && showRemote(p),
    onGone: () => {
      if (remote.value?.id !== target.id) return;
      showToast(`${target.name} isn't answering`);
      void selectRemote(null);
    },
  });
}

/**
 * Moves playback to another FluidMusic device (or back to this one with
 * null). Switching keeps your place in the song.
 */
export async function selectRemote(target: { id: string; name: string } | null): Promise<void> {
  const a = api.value;
  if (!a) return;
  stopWatching?.();
  stopWatching = null;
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
    cancelTransitions();
    el().pause();
    watchRemote(target);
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

type Sinkable = { setSinkId?: (id: string) => Promise<void> };

export async function setOutput(id: string): Promise<void> {
  const [d1, d2] = allDecks();
  const e = d1.el as HTMLAudioElement & Sinkable;
  if (!e.setSinkId) return;
  const sink = id === 'default' ? '' : id;
  try {
    await e.setSinkId(sink);
    await (d2.el as HTMLAudioElement & Sinkable).setSinkId?.(sink);
    // Once the visualiser routes audio through Web Audio, the output is chosen there.
    if (graph) await (graph.ctx as AudioContext & Sinkable).setSinkId?.(sink);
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
  if (!sw || !isLibraryTrack(t) || inDecoy.value || settings.value.streamQ !== 'Original') return;
  sw.postMessage({ type: 'keep-song', url: a.streamUrl(t.id, 'Original') });
}

function updateMediaSession(t: Track): void {
  const ms = navigator.mediaSession;
  if (!ms) return;
  const a = api.value;
  const art = a?.coverFor(t);
  ms.metadata = new MediaMetadata({
    title: trackTitle(t),
    artist: trackArtist(t),
    album: t.album ?? '',
    artwork: art ? [{ src: art, sizes: '512x512' }] : [],
  });
}

// ---------- levels for the visualiser (Web Audio) ----------

let graph: { ctx: AudioContext; analyser: AnalyserNode; ears: Ears } | null = null;
let graphFailed = false;

/** For the instrument visuals: `bands` hears each part of the sound finely, `wave` keeps its last moments. */
export interface Ears {
  bands: AnalyserNode;
  wave: AnalyserNode;
}

/** The [Ears] on the sound playing; null whenever [audioAnalyser] is. */
export function audioEars(): Ears | null {
  return audioAnalyser() && graph ? graph.ears : null;
}

/**
 * An AnalyserNode fed by both decks, created the first time the visualiser
 * asks (after a click, so the browser lets audio start). Null where it isn't
 * available, or where routing through Web Audio would stop "Play on" from
 * choosing an output; the visualiser then falls back to a steady beat.
 */
export function audioAnalyser(): AnalyserNode | null {
  if (graph) {
    resumeGraph();
    return graph.analyser;
  }
  if (graphFailed || typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const ctxSink = 'setSinkId' in AC.prototype;
  // Without a user gesture the context would start suspended and silence playback.
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  if (ua && !ua.isActive) return null;
  if (outputsSupported.value && !ctxSink) {
    graphFailed = true;
    return null;
  }
  try {
    const ctx = new AC();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.55;
    analyser.connect(ctx.destination);
    const ears: Ears = { bands: ctx.createAnalyser(), wave: ctx.createAnalyser() };
    ears.bands.fftSize = 4096;
    ears.bands.smoothingTimeConstant = 0.4;
    ears.wave.fftSize = 32768;
    analyser.connect(ears.bands);
    analyser.connect(ears.wave);
    for (const d of allDecks()) ctx.createMediaElementSource(d.el).connect(analyser);
    if (outputId.value !== 'default') void (ctx as AudioContext & Sinkable).setSinkId?.(outputId.value).catch(() => undefined);
    graph = { ctx, analyser, ears };
    resumeGraph();
    return analyser;
  } catch {
    graphFailed = true;
    return null;
  }
}

function resumeGraph(): void {
  if (graph && graph.ctx.state === 'suspended') void graph.ctx.resume().catch(() => undefined);
}

if (typeof window !== 'undefined') {
  // Browsers may suspend audio until the next click or key press.
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, resumeGraph, { capture: true });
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
  earlier = earlier.filter(ok);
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
