import { describe, expect, it } from 'vitest';
import { contrast, hexToHsl, hslToHex, isLight, mix, themeColors, themeVars } from './theme';

describe('theme', () => {
  it('mixes like the mockup', () => {
    expect(mix('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(mix('#5E5CE6', '#FFFFFF', 0)).toBe('#5E5CE6');
    expect(mix('#5E5CE6', '#FFFFFF', 1)).toBe('#FFFFFF');
    // Fluid accent-ink from the mockup: mix(accent, white, .45)
    expect(mix('#5E5CE6', '#FFFFFF', 0.45)).toBe('#A6A5F1');
  });

  it('applies valid custom colours only', () => {
    const c = themeColors('ember', { accent: '#112233', bg: 'red' as string });
    expect(c.accent).toBe('#112233');
    expect(c.bg).toBe('#17120F');
    expect(themeColors('nope').accent).toBe('#5E5CE6');
  });

  it('builds dark and light variables', () => {
    const d = themeVars('fluid', {}, false);
    expect(d['--bg']).toBe('#141416');
    expect(d['color-scheme']).toBe('dark');
    const l = themeVars('fluid', {}, true);
    expect(l['--bg']).toBe('#F2F2F7');
    expect(l['--accent']).toBe('#5E5CE6');
    expect(isLight('Match system', true)).toBe(true);
    expect(isLight('Match system', false)).toBe(false);
    expect(isLight('Dark', true)).toBe(false);
  });

  it('round-trips HSL', () => {
    for (const hex of ['#5E5CE6', '#1FA88F', '#E0582B', '#000000', '#FFFFFF', '#808080']) {
      const [h, s, l] = hexToHsl(hex);
      const back = hslToHex(h, s, l);
      const diff = [16, 8, 0].map((sh) => Math.abs(((parseInt(back.slice(1), 16) >> sh) & 255) - ((parseInt(hex.slice(1), 16) >> sh) & 255)));
      expect(Math.max(...diff)).toBeLessThanOrEqual(3);
    }
  });

  it('measures contrast', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contrast('#F5F5F7', '#141416')).toBeGreaterThan(15);
  });
});
