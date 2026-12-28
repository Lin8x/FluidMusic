// Pressing a song, Next or Back while one plays blends them (Crossfade).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from './api';

/** An audio element that "loads" at once, or when told to. */
class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  static slow = false;
  src = '';
  paused = true;
  ended = false;
  readyState = 0;
  currentTime = 0;
  duration = NaN;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  getAttribute(n: string) {
    return n === 'src' ? this.src || null : null;
  }
  removeAttribute() {
    this.src = '';
    this.readyState = 0;
  }
  load() {}
  pause() {
    this.paused = true;
  }
  play() {
    this.paused = false;
    this.readyState = FakeAudio.slow ? 0 : 4;
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  }
}

const song = (id: number, more: Partial<Track> = {}) => ({ id, title: `Song ${id}`, duration_ms: 200_000, ...more }) as Track;
const list = [song(1), song(2), song(3), song(4)];

/** Id → volume of everything sounding. */
const sounding = () =>
  Object.fromEntries(FakeAudio.all.filter((a) => a.src && !a.paused).map((a) => [Number(/tracks\/(\d+)\//.exec(a.src)?.[1]), Math.round(a.volume * 100) / 100]));

let P: typeof import('./player');
let S: typeof import('./store');

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  FakeAudio.all = [];
  FakeAudio.slow = false;
  vi.stubGlobal('Audio', FakeAudio);
  S = await import('./store');
  P = await import('./player');
  S.conn.value = { url: 'http://music.test', token: 'x' } as NonNullable<typeof S.conn.value>;
  S.updateSettings({ crossfade: 6, volume: 1, normalize: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('picking a song while one plays', () => {
  it('blends the old one out and the new one in, over 3 s at most', () => {
    P.playTracks(list, 0);
    expect(sounding()).toEqual({ 1: 1 });
    P.playTracks(list, 2);
    expect(P.nowPlaying.value?.id).toBe(3);
    expect(sounding()).toEqual({ 1: 1, 3: 0 });
    vi.advanceTimersByTime(1500);
    const half = sounding();
    expect(half[1]).toBeCloseTo(0.7, 1);
    expect(half[3]).toBeCloseTo(0.7, 1);
    vi.advanceTimersByTime(1700);
    expect(sounding()).toEqual({ 3: 1 });
  });

  it('does the same for Next, Back and the queue', () => {
    P.playTracks(list, 0);
    for (const [press, from, to] of [
      [P.nextTrack, 1, 2],
      [P.prevTrack, 2, 1],
      [() => P.jumpTo(1), 1, 3],
    ] as const) {
      press();
      vi.advanceTimersByTime(1000);
      expect(Object.keys(sounding())).toEqual(expect.arrayContaining([String(from), String(to)]));
      vi.advanceTimersByTime(3000);
      expect(sounding()).toEqual({ [to]: 1 });
    }
  });

  it('keeps the louder song fading when you press Next again quickly', () => {
    P.playTracks(list, 0);
    P.nextTrack();
    vi.advanceTimersByTime(300);
    P.nextTrack();
    expect(P.nowPlaying.value?.id).toBe(3);
    expect(sounding()[1]).toBeGreaterThan(0.9);
    vi.advanceTimersByTime(4000);
    expect(sounding()).toEqual({ 3: 1 });
  });

  it('fades the new song in from when it is first heard', () => {
    P.playTracks(list, 0);
    FakeAudio.slow = true;
    P.nextTrack();
    vi.advanceTimersByTime(2000);
    const next = FakeAudio.all.find((a) => a.src.includes('/2/'))!;
    expect(next.volume).toBe(0);
    next.readyState = 4;
    vi.advanceTimersByTime(1000);
    expect(next.volume).toBeGreaterThan(0.3);
    expect(next.volume).toBeLessThan(0.7);
    vi.advanceTimersByTime(3000);
    expect(sounding()).toEqual({ 2: 1 });
  });

  it('is at full volume if it loads after the old one went silent', () => {
    P.playTracks(list, 0);
    FakeAudio.slow = true;
    P.nextTrack();
    vi.advanceTimersByTime(3500);
    expect(sounding()).toEqual({ 2: 1 });
  });

  it('pausing during it stops both', () => {
    P.playTracks(list, 0);
    P.nextTrack();
    vi.advanceTimersByTime(500);
    P.toggle();
    expect(sounding()).toEqual({});
  });

  it('cuts when crossfade is off, nothing plays, or it is a podcast', () => {
    S.updateSettings({ crossfade: 0 });
    P.playTracks(list, 0);
    P.nextTrack();
    expect(sounding()).toEqual({ 2: 1 });
    S.updateSettings({ crossfade: 6 });
    P.toggle();
    P.nextTrack();
    expect(sounding()).toEqual({ 3: 1 });
    P.playTracks([song(9, { podcast: { id: 'e', feed: 'f', guid: 'g' } as Track['podcast'] })]);
    expect(FakeAudio.all.filter((a) => !a.paused)).toHaveLength(1);
  });

  it('cuts where the browser ignores volume (iPhone and iPad)', () => {
    Object.defineProperty(FakeAudio.prototype, 'volume', { get: () => 1, set: () => undefined, configurable: true });
    // Class fields would hide it: drop them from each new element.
    vi.stubGlobal('Audio', class extends FakeAudio {
      constructor() {
        super();
        delete (this as Partial<FakeAudio>).volume;
      }
    });
    P.playTracks(list, 0);
    P.nextTrack();
    expect(sounding()).toEqual({ 2: 1 });
  });
});
