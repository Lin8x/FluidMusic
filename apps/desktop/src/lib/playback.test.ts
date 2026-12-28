import { describe, expect, it } from 'vitest';
import { deckVolume, fadeGains, fadeLength, gainFactor, nextSpeed, pickFade, planTransition, type TransitionInput } from './playback';

describe('ReplayGain', () => {
  it('turns hundredths of a dB into a volume factor, track gain first', () => {
    expect(gainFactor({ gain_track: -600, gain_album: -200 }, true)).toBeCloseTo(Math.pow(10, -6 / 20), 6);
    expect(gainFactor({ gain_track: null, gain_album: -200 }, true)).toBeCloseTo(Math.pow(10, -2 / 20), 6);
    expect(gainFactor({ gain_track: 0, gain_album: -200 }, true)).toBe(1);
    expect(gainFactor({ gain_track: null, gain_album: null }, true)).toBe(1);
    expect(gainFactor({}, true)).toBe(1);
    expect(gainFactor({ gain_track: -600 }, false)).toBe(1);
  });

  it('never lets the volume go above 1', () => {
    const loud = gainFactor({ gain_track: 600 }, true);
    expect(loud).toBeGreaterThan(1);
    expect(deckVolume(0.9, loud)).toBe(1);
    expect(deckVolume(0.5, gainFactor({ gain_track: -600 }, true))).toBeCloseTo(0.2506, 3);
    expect(deckVolume(0.8, 1, 0.5)).toBeCloseTo(0.4, 6);
    expect(deckVolume(-1, 1)).toBe(0);
    expect(deckVolume(1, NaN)).toBe(0);
  });
});

describe('crossfade and gapless scheduling', () => {
  const at = (p: Partial<TransitionInput>): TransitionInput => ({
    position: 0,
    duration: 200,
    rate: 1,
    crossfade: 0,
    gapless: true,
    hasNext: true,
    canFade: true,
    ...p,
  });

  it('does nothing without a next item or a known length', () => {
    expect(planTransition(at({ hasNext: false, position: 199.9 }))).toEqual({ action: 'none' });
    expect(planTransition(at({ duration: 0 }))).toEqual({ action: 'none' });
    expect(planTransition(at({ duration: Infinity }))).toEqual({ action: 'none' });
  });

  it('preloads ahead and schedules a gapless start just before the end', () => {
    expect(planTransition(at({ position: 100 }))).toEqual({ action: 'none' });
    expect(planTransition(at({ position: 185 }))).toEqual({ action: 'preload' });
    const p = planTransition(at({ position: 199.5 }));
    expect(p.action).toBe('schedule');
    expect(p.action === 'schedule' && p.wait).toBeCloseTo(0.46, 5);
    expect(planTransition(at({ position: 200 }))).toEqual({ action: 'schedule', wait: 0 });
  });

  it('without gapless only preloads; the next song starts when this one ends', () => {
    expect(planTransition(at({ gapless: false, position: 199.9 }))).toEqual({ action: 'preload' });
  });

  it('fades over the crossfade length, preloading before that', () => {
    expect(planTransition(at({ crossfade: 6, position: 170 }))).toEqual({ action: 'none' });
    expect(planTransition(at({ crossfade: 6, position: 180 }))).toEqual({ action: 'preload' });
    expect(planTransition(at({ crossfade: 6, position: 194 }))).toEqual({ action: 'fade', fade: 6 });
    // Joined late (e.g. after a seek): fade over what's left.
    expect(planTransition(at({ crossfade: 6, position: 198 }))).toEqual({ action: 'fade', fade: 2 });
  });

  it('keeps fades within half of short songs', () => {
    expect(fadeLength(12, 30)).toBe(12);
    expect(fadeLength(12, 10)).toBe(5);
    expect(fadeLength(0, 300)).toBe(0);
    expect(planTransition(at({ crossfade: 12, duration: 10, position: 5 }))).toEqual({ action: 'fade', fade: 5 });
  });

  it('blends in a song you press over 3 s at most', () => {
    expect(pickFade(0, 200)).toBe(0);
    expect(pickFade(3, 200)).toBe(3);
    expect(pickFade(12, 200)).toBe(3);
    expect(pickFade(12, 4)).toBe(2);
    expect(pickFade(12, 0)).toBe(3);
  });

  it('never crossfades podcasts, but can still go gapless', () => {
    expect(planTransition(at({ crossfade: 6, canFade: false, position: 194 }))).toEqual({ action: 'preload' });
    expect(planTransition(at({ crossfade: 6, canFade: false, position: 199.8 })).action).toBe('schedule');
  });

  it('counts remaining time in real seconds at podcast speed', () => {
    // 10 media seconds left at 2× = 5 real seconds: inside a 6 s fade.
    expect(planTransition(at({ crossfade: 6, rate: 2, position: 190 }))).toEqual({ action: 'fade', fade: 5 });
  });

  it('uses equal-power fade curves', () => {
    expect(fadeGains(0)).toEqual({ out: 1, in: 0 });
    const mid = fadeGains(0.5);
    expect(mid.out).toBeCloseTo(Math.SQRT1_2, 6);
    expect(mid.in).toBeCloseTo(Math.SQRT1_2, 6);
    expect(fadeGains(1).out).toBeCloseTo(0, 6);
    expect(fadeGains(2).in).toBe(1);
  });
});

describe('podcast speed', () => {
  it('cycles through the speeds', () => {
    expect(nextSpeed(1)).toBe(1.25);
    expect(nextSpeed(1.25)).toBe(1.5);
    expect(nextSpeed(1.5)).toBe(2);
    expect(nextSpeed(2)).toBe(1);
    expect(nextSpeed(3)).toBe(1);
  });
});
