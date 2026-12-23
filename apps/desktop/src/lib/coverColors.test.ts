import { describe, expect, it } from 'vitest';
import { coverLook, mainColors } from './coverColors';
import { contrast, hexToHsl } from './theme';

/** Pixels: each colour repeated `n` times. */
const image = (...parts: [n: number, rgb: [number, number, number]][]) => parts.flatMap(([n, c]) => Array.from({ length: n }, () => [...c, 255]).flat());

describe('cover colours', () => {
  it('finds the striking colours, not just the biggest', () => {
    const c = mainColors(image([700, [20, 20, 22]], [200, [214, 40, 40]], [100, [30, 90, 200]]))!;
    expect(c.main).toEqual(['#D62828', '#1E5AC8']);
  });

  it('keeps a black and white cover grey', () => {
    const look = coverLook(mainColors(image([600, [20, 20, 20]], [400, [235, 235, 235]]))!, false, '#F5F5F7');
    for (const v of look.vis) expect(hexToHsl(v)[1]).toBeLessThan(12);
  });

  it('has nothing to say about an empty or see-through image', () => {
    expect(mainColors([])).toBeNull();
    expect(mainColors([10, 20, 30, 0])).toBeNull();
  });

  it('is always readable, in light and dark mode', () => {
    for (const rgb of [[255, 240, 60], [250, 250, 250], [10, 10, 10], [0, 40, 255], [120, 255, 60], [255, 105, 180]] as [number, number, number][])
      for (const [light, ink] of [[false, '#F5F5F7'], [true, '#1C1C1E']] as const) {
        const look = coverLook(mainColors(image([100, rgb]))!, light, ink);
        expect(contrast(look.card, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
        expect(contrast(look.wash, ink)).toBeGreaterThanOrEqual(6.9);
        expect(look.vis).toHaveLength(4);
      }
  });
});
