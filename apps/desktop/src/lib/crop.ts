// Geometry for the profile photo crop editor. The image is drawn inside a
// square viewport `view` px wide; `zoom` 1 means the short side just fills it.
// `x` and `y` are where the image's top-left corner sits in the viewport.

export const ZOOM_MAX = 5;
export const PHOTO_SIZE = 256;

export type Crop = { zoom: number; x: number; y: number };
export type Size = { w: number; h: number };

/** Pixels on screen per image pixel at this zoom. */
export const scaleOf = (img: Size, view: number, zoom: number) => (view / Math.min(img.w, img.h)) * zoom;

const clampN = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps the zoom in range and the image covering the whole viewport. */
export function clampCrop(img: Size, view: number, c: Crop): Crop {
  const zoom = clampN(c.zoom, 1, ZOOM_MAX);
  const s = scaleOf(img, view, zoom);
  return {
    zoom,
    x: clampN(c.x, view - img.w * s, 0),
    y: clampN(c.y, view - img.h * s, 0),
  };
}

/** Zoom 1, centred: the same square the app used to pick on its own. */
export function initialCrop(img: Size, view: number): Crop {
  const s = scaleOf(img, view, 1);
  return { zoom: 1, x: (view - img.w * s) / 2, y: (view - img.h * s) / 2 };
}

/** Changes the zoom while the point (fx, fy) in the viewport stays put. */
export function zoomAt(img: Size, view: number, c: Crop, zoom: number, fx = view / 2, fy = view / 2): Crop {
  const z = clampN(zoom, 1, ZOOM_MAX);
  const k = scaleOf(img, view, z) / scaleOf(img, view, c.zoom);
  return clampCrop(img, view, { zoom: z, x: fx - (fx - c.x) * k, y: fy - (fy - c.y) * k });
}

export const panBy = (img: Size, view: number, c: Crop, dx: number, dy: number): Crop =>
  clampCrop(img, view, { ...c, x: c.x + dx, y: c.y + dy });

/** The square of the source image, in image pixels, that the viewport shows. */
export function sourceRect(img: Size, view: number, c: Crop): { sx: number; sy: number; side: number } {
  const s = scaleOf(img, view, c.zoom);
  // "+ 0" turns -0 into 0.
  return { sx: -c.x / s + 0, sy: -c.y / s + 0, side: view / s };
}
