import { describe, expect, it } from 'vitest';
import { menuPlace } from './FloatMenu';

const button = (right: number, top: number) => ({ right, top, bottom: top + 30 });

describe('menuPlace', () => {
  it('opens just under the button, lined up with its right side', () => {
    expect(menuPlace(button(1390, 200), 1440, 900)).toEqual({ left: 1140, top: 234, maxHeight: 460 });
  });

  it('opens just above a button near the bottom', () => {
    expect(menuPlace(button(1390, 800), 1440, 900)).toEqual({ left: 1140, bottom: 104, maxHeight: 460 });
  });

  it('stays inside a narrow or short window', () => {
    expect(menuPlace(button(100, 10), 390, 844).left).toBe(8);
    const p = menuPlace(button(600, 100), 640, 320);
    expect(p.top! + p.maxHeight).toBeLessThanOrEqual(312);
  });
});
