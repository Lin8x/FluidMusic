import { describe, expect, it } from 'vitest';
import { menuPlace } from './FloatMenu';

const button = (right: number, top: number) => ({ left: right - 30, right, top, bottom: top + 30 });

describe('menuPlace', () => {
  it('opens just under the button, lined up with its right side', () => {
    expect(menuPlace(button(1390, 200), 460, 1440, 900)).toEqual({ left: 1140, top: 234, maxHeight: 460 });
  });

  it('opens just above a button near the bottom', () => {
    expect(menuPlace(button(1390, 800), 460, 1440, 900)).toEqual({ left: 1140, bottom: 104, maxHeight: 460 });
  });

  it('stays inside a narrow or short window', () => {
    expect(menuPlace(button(100, 10), 460, 390, 844).left).toBe(8);
    const p = menuPlace(button(600, 100), 460, 640, 320);
    expect(p.top! + p.maxHeight).toBeLessThanOrEqual(312);
  });

  it('opens beside the button, whole, when neither under nor above has room', () => {
    // A phone, with the button in the middle of the screen.
    const p = menuPlace(button(370, 400), 410, 390, 844);
    expect(p).toEqual({ left: 86, top: 426, maxHeight: 410 });
    expect(p.left + 250).toBeLessThanOrEqual(340);
  });

  it('uses the menu’s own height to choose a side', () => {
    expect(menuPlace(button(370, 400), 300, 390, 844).top).toBe(434);
  });
});
