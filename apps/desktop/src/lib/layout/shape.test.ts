import { describe, expect, it } from 'vitest';
import { isCompact, usesRail, windowShape } from './shape';

// The six shapes the layout is checked at, plus the edges between them.
describe('windowShape', () => {
  it.each([
    ['narrow and tall (phone portrait)', 390, 844, 'compact', 'regular'],
    ['narrow window', 599, 900, 'compact', 'regular'],
    ['phone-shaped up to 840 wide', 700, 1250, 'compact', 'regular'],
    ['medium (small tablet, half screen)', 744, 1024, 'medium', 'regular'],
    ['unfolded foldable', 673, 841, 'medium', 'regular'],
    ['wide (laptop)', 1440, 900, 'large', 'regular'],
    ['wide (tablet landscape)', 1180, 820, 'expanded', 'regular'],
    ['very wide (ultrawide, TV)', 2560, 1080, 'xlarge', 'regular'],
    ['short and wide (phone landscape)', 844, 390, 'expanded', 'short'],
    ['very short (split top and bottom)', 1280, 320, 'large', 'tiny'],
  ])('%s', (_, w, h, width, height) => {
    expect(windowShape(w, h)).toEqual({ width, height });
  });

  it('switches exactly at the shared breakpoints', () => {
    expect(windowShape(600, 700).width).toBe('medium');
    expect(windowShape(840, 700).width).toBe('expanded');
    expect(windowShape(1200, 700).width).toBe('large');
    expect(windowShape(1600, 700).width).toBe('xlarge');
    expect(windowShape(1000, 480).height).toBe('regular');
    expect(windowShape(1000, 479).height).toBe('short');
    expect(windowShape(1000, 359).height).toBe('tiny');
  });

  it('puts navigation in the right place for each shape', () => {
    expect(isCompact(windowShape(390, 844))).toBe(true);
    expect(usesRail(windowShape(744, 1024))).toBe(true);
    expect(usesRail(windowShape(844, 390))).toBe(true);
    expect(usesRail(windowShape(1440, 900))).toBe(false);
    expect(usesRail(windowShape(390, 844))).toBe(false);
  });
});
