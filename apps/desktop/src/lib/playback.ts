// Pure helpers for the player: ReplayGain, crossfade and gapless timing,
// podcast speed. No audio elements here, so all of it can be tested.
import type { Track } from './api';
import { PODCAST_SPEEDS, type PodcastSpeed } from './store';

/**
 * Volume factor for "Even out volume": the track's ReplayGain (in hundredths
 * of a dB), falling back to the album's. 1 when it's off or there's no tag.
 */
export function gainFactor(t: Pick<Track, 'gain_track' | 'gain_album'> | null | undefined, on: boolean): number {
  if (!on || !t) return 1;
  const g = t.gain_track ?? t.gain_album;
  if (g == null || !Number.isFinite(g)) return 1;
  return Math.pow(10, g / 2000);
}

/** The element volume: your volume × ReplayGain × fade, never above 1. */
export function deckVolume(user: number, factor: number, fade = 1): number {
  const v = user * factor * fade;
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

/** Equal-power crossfade gains at progress p (0 → start, 1 → done). */
export function fadeGains(p: number): { out: number; in: number } {
  const x = Math.max(0, Math.min(1, p));
  return { out: Math.cos((x * Math.PI) / 2), in: Math.sin((x * Math.PI) / 2) };
}

/** Start loading the next song this many seconds before it's needed. */
export const PRELOAD_SECONDS = 20;
/** Gapless: when this close to the end, a timer starts the next song. */
export const GAPLESS_WINDOW = 0.6;
/** Gapless: start the next song this much before the end, to cover startup. */
export const GAPLESS_LEAD = 0.04;

export interface TransitionInput {
  /** Current position and length in media seconds. */
  position: number;
  duration: number;
  /** Playback rate (podcast speed); remaining time is in real seconds. */
  rate: number;
  /** Crossfade setting in seconds (0 = off). */
  crossfade: number;
  gapless: boolean;
  /** There's a next item that can be loaded ahead (not live radio, not repeat-one). */
  hasNext: boolean;
  /** Crossfading is allowed between these two items (not for podcasts). */
  canFade: boolean;
}

export type TransitionPlan =
  | { action: 'none' }
  /** Load the next item into the spare player. */
  | { action: 'preload' }
  /** Start the next item now and fade over `fade` seconds. */
  | { action: 'fade'; fade: number }
  /** Start the next item in `wait` seconds with no fade (gapless). */
  | { action: 'schedule'; wait: number };

/** Fade length for a song of this length: the setting, at most half the song. */
export function fadeLength(crossfade: number, durationReal: number): number {
  if (crossfade <= 0 || !(durationReal > 0)) return 0;
  return Math.min(crossfade, durationReal / 2);
}

/** Pressing a song blends it in over at most this many seconds, so it's heard soon. */
export const PICK_FADE_MAX = 3;

/** Fade length when you press a song, Next or Back: the setting, but never long. */
export function pickFade(crossfade: number, durationReal: number): number {
  // Songs found online may not say how long they are.
  return Math.min(PICK_FADE_MAX, durationReal > 0 ? fadeLength(crossfade, durationReal) : Math.max(0, crossfade));
}

/** What the player should do about the next item at this moment. */
export function planTransition(i: TransitionInput): TransitionPlan {
  if (!i.hasNext || !(i.duration > 0) || !Number.isFinite(i.duration)) return { action: 'none' };
  const rate = i.rate > 0 ? i.rate : 1;
  const remaining = Math.max(0, (i.duration - i.position) / rate);
  const fade = i.canFade ? fadeLength(i.crossfade, i.duration / rate) : 0;
  if (fade > 0) {
    if (remaining <= fade) return { action: 'fade', fade: Math.max(0.05, remaining) };
    return remaining <= fade + PRELOAD_SECONDS ? { action: 'preload' } : { action: 'none' };
  }
  if (i.gapless && remaining <= GAPLESS_WINDOW) return { action: 'schedule', wait: Math.max(0, remaining - GAPLESS_LEAD) };
  // Without gapless the next song still loads early; it starts when this one ends.
  return remaining <= PRELOAD_SECONDS ? { action: 'preload' } : { action: 'none' };
}

/** 1× → 1.25× → 1.5× → 2× → 1×. */
export function nextSpeed(s: number): PodcastSpeed {
  const i = PODCAST_SPEEDS.indexOf(s as PodcastSpeed);
  return PODCAST_SPEEDS[(i + 1) % PODCAST_SPEEDS.length];
}

/** "1×", "1.25×". */
export const speedLabel = (s: number) => `${s}×`;
