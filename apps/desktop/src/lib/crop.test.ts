import { describe, expect, it } from 'vitest';
import { ZOOM_MAX, clampCrop, initialCrop, panBy, sourceRect, zoomAt } from './crop';

const wide = { w: 2000, h: 1000 };
const V = 300;

describe('photo crop', () => {
  it('starts centred on the middle square', () => {
    const c = initialCrop(wide, V);
    expect(c.zoom).toBe(1);
    expect(sourceRect(wide, V, c)).toEqual({ sx: 500, sy: 0, side: 1000 });
  });

  it('never lets the image leave a gap in the circle', () => {
    const c = panBy(wide, V, initialCrop(wide, V), 5000, -5000);
    expect(c.x).toBe(0);
    expect(c.y).toBe(0);
    const r = sourceRect(wide, V, panBy(wide, V, c, -99999, 0));
    expect(r.sx + r.side).toBeCloseTo(2000);
  });

  it('keeps zoom between 1 and the maximum', () => {
    expect(clampCrop(wide, V, { zoom: 0.2, x: 0, y: 0 }).zoom).toBe(1);
    expect(clampCrop(wide, V, { zoom: 99, x: 0, y: 0 }).zoom).toBe(ZOOM_MAX);
  });

  it('zooms around the given point', () => {
    const c = initialCrop(wide, V);
    const z = zoomAt(wide, V, c, 2);
    const r = sourceRect(wide, V, z);
    expect(r.side).toBeCloseTo(500);
    expect(r.sx + r.side / 2).toBeCloseTo(1000);
    expect(r.sy + r.side / 2).toBeCloseTo(500);
    // Zooming at the top-left corner keeps that corner fixed.
    const tl = sourceRect(wide, V, zoomAt(wide, V, c, 2, 0, 0));
    expect(tl.sx).toBeCloseTo(500);
    expect(tl.sy).toBeCloseTo(0);
  });
});
