import { describe, expect, it } from 'vitest';
import { Envelope, reactGain, shape } from './reactivity';

describe('reactivity', () => {
  it('makes a loud, barely changing song move across the whole range', () => {
    const e = new Envelope();
    let lo = 1;
    let hi = 0;
    for (let i = 0; i < 600; i++) {
      // A mastered song: always 0.80 to 0.86 loud, with a beat every half second.
      const v = e.next(i % 30 < 4 ? 0.86 : 0.8);
      if (i > 120) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
    expect(lo).toBeLessThan(0.2);
    expect(hi).toBeGreaterThan(0.9);
  });

  it('spreads more the more it should react', () => {
    expect(shape(1, reactGain('Max'))).toBe(1);
    expect(shape(1, reactGain('A little'))).toBeLessThan(0.75);
    expect(shape(0.35, reactGain('A lot'))).toBeCloseTo(0.35);
    expect(reactGain('Steady')).toBe(0);
    expect(reactGain('nonsense')).toBe(reactGain('A lot'));
  });
});
