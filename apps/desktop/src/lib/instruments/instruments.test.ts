import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Ear, FAMILIES, MOST, genreMix } from './families';
import { CLASSES, FIRST_CLASS, InstrumentModel, resample } from './model';
import { BANDS, Scene } from './scene';

const file = readFileSync('public/models/instruments.bin');
const model = new InstrumentModel(new Uint8Array(file).buffer);

/** A buzzing 220 Hz note with gaps and a thump in each: the same in the Android app's test. */
const buzz = Float32Array.from({ length: 11200 }, (_, i) => {
  const t = i / 16000;
  const s = t % 0.35;
  return 0.4 * (2 * ((220 * t) % 1) - 1) * (s < 0.25 ? 1 : 0) + 0.5 * Math.exp(-s * 40) * Math.sin(2 * Math.PI * 70 * t);
});

describe('the instrument model', () => {
  it('gives the same answers as the original YAMNet', () => {
    const scores = model.listen(buzz, 16000)!;
    // From the original weights at full precision, for AudioSet classes, as log-odds
    // (what's compared between instruments). Packing to 8 bits moves them a little.
    const odds = (p: number) => Math.log(p / (1 - p));
    const original: [number, number][] = [[132, 0.1853], [234, 0.0491], [240, 0.0213], [153, 0.0207], [237, 0.0155], [154, 0.0129]];
    for (const [cls, score] of original) expect(Math.abs(odds(scores[cls - FIRST_CLASS]) - odds(score))).toBeLessThan(0.25);
  });

  it('hears the same at any volume and sample rate, and nothing in silence', () => {
    const a = model.listen(buzz, 16000)!;
    const quiet = model.listen(buzz.map((v) => v * 0.05), 16000)!;
    const top = a.indexOf(Math.max(...a));
    expect(quiet[top]).toBeCloseTo(a[top], 3);
    expect(model.listen(new Float32Array(12000), 16000)).toBeNull();
    expect(model.listen(buzz.slice(0, 2000), 16000)).toBeNull();
  });

  it('resamples without folding high sounds into low ones', () => {
    const tone = (hz: number) => Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 48000));
    const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
    expect(resample(tone(1000), 48000)).toHaveLength(1600);
    expect(rms(resample(tone(1000), 48000))).toBeCloseTo(0.707, 1);
    expect(rms(resample(tone(12000), 48000))).toBeLessThan(0.02);
  });
});

describe('which instruments are playing', () => {
  /** Scores where the given AudioSet classes stand out and everything else is as unlikely as usual. */
  const scores = (sure: Record<number, number>) => Float32Array.from({ length: CLASSES }, (_, i) => sure[i + FIRST_CLASS] ?? 0.0005);

  it('draws what stands out, once it has heard a little', () => {
    const ear = new Ear();
    const guitarAndDrums = scores({ 135: 0.4, 136: 0.2, 156: 0.2, 157: 0.1 });
    ear.add(guitarAndDrums);
    expect(ear.mix()).toBeNull();
    ear.add(guitarAndDrums);
    const mix = ear.mix()!;
    expect(FAMILIES.filter((f) => mix[f] > 0).sort()).toEqual(['drums', 'guitar']);
  });

  it('follows the song when the instruments change', () => {
    const ear = new Ear();
    for (let i = 0; i < 8; i++) ear.add(scores({ 148: 0.5, 147: 0.5 }));
    expect(ear.mix()!.keys).toBe(1);
    for (let i = 0; i < 20; i++) ear.add(scores({ 24: 0.5, 31: 0.3 }));
    expect(ear.mix()!.voice).toBe(1);
    expect(ear.mix()!.keys).toBe(0);
  });

  it('never draws too many at once', () => {
    const ear = new Ear();
    for (let i = 0; i < 2; i++) ear.add(new Float32Array(CLASSES).fill(0.3));
    expect(FAMILIES.filter((f) => ear.mix()![f] > 0).length).toBeLessThanOrEqual(MOST);
  });

  it('goes by the genre before that', () => {
    expect(genreMix('Punk Rock').guitar).toBe(1);
    expect(genreMix('Deep House').synth).toBe(1);
    expect(genreMix('Solo Piano')).toMatchObject({ keys: 1, drums: 0 });
    expect(Object.values(genreMix(null)).some((v) => v > 0)).toBe(true);
  });
});

describe('the scene', () => {
  const all = genreMix('rock');
  it('moves with the sound and settles after a pause', () => {
    const s = new Scene();
    const sound = (i: number) => ({ bands: new Float32Array(BANDS).fill(i % 30 < 4 ? 0.9 : 0.4), level: i % 30 < 4 ? 0.9 : 0.4, bass: i % 30 < 4 ? 0.9 : 0.3 });
    for (let i = 0; i < 300; i++) s.step(1 / 60, true, sound(i), all, 1.2, 100);
    expect(s.still).toBe(false);
    expect(s.shown.guitar).toBeGreaterThan(0.9);
    expect(s.shown.bells).toBe(0);
    for (let i = 0; i < 300; i++) s.step(1 / 60, false, null, all, 1.2, 100);
    expect(s.still).toBe(true);
  });

  it('keeps a steady beat when there is nothing to hear', () => {
    const s = new Scene();
    for (let i = 0; i < 120; i++) s.step(1 / 60, true, null, all, 1.2, 120);
    expect(s.still).toBe(false);
  });
});
