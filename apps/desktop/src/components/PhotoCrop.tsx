// Crop editor shown after picking a profile photo: drag to move, scroll,
// pinch or use the slider to zoom, and the circle shows what will be kept.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Icon } from './Icon';
import { PHOTO_SIZE, ZOOM_MAX, initialCrop, panBy, sourceRect, zoomAt, type Crop } from '../lib/crop';

const VIEW = 280;

/** Draws the cropped square as the 256 px JPEG data URL profiles store. */
export function renderCrop(img: HTMLImageElement, c: Crop): string {
  const size = { w: img.naturalWidth, h: img.naturalHeight };
  const { sx, sy, side } = sourceRect(size, VIEW, c);
  const cv = document.createElement('canvas');
  cv.width = cv.height = PHOTO_SIZE;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('That image could not be opened');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  return cv.toDataURL('image/jpeg', 0.85);
}

export function PhotoCrop({ img, onDone, onCancel }: { img: HTMLImageElement; onDone: (c: Crop) => void; onCancel: () => void }) {
  const size = { w: img.naturalWidth, h: img.naturalHeight };
  const [c, setC] = useState<Crop>(() => initialCrop(size, VIEW));
  const cur = useRef(c);
  cur.current = c;
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const set = (f: (c: Crop) => Crop) => setC((old) => f(old));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) onDone(cur.current);
    };
    window.addEventListener('keydown', onKey);
    box.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A non-passive listener, so a trackpad pinch (ctrl + wheel) doesn't zoom the whole window.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const step = e.ctrlKey ? e.deltaY * 0.01 : e.deltaY * 0.0025;
      set((c) => zoomAt(size, VIEW, c, c.zoom * Math.exp(-step), e.clientX - r.left, e.clientY - r.top));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const local = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const mid = (ps: { x: number; y: number }[]) => ({ x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 });
  const dist = (ps: { x: number; y: number }[]) => Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);

  const onDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
  };
  const onMove = (e: PointerEvent) => {
    const map = pointers.current;
    const prev = map.get(e.pointerId);
    if (!prev) return;
    const before = [...map.values()];
    map.set(e.pointerId, local(e));
    const after = [...map.values()];
    if (after.length === 1) {
      const p = after[0];
      set((c) => panBy(size, VIEW, c, p.x - prev.x, p.y - prev.y));
    } else if (after.length >= 2) {
      // Pinch: zoom by the change in finger spread, and follow the midpoint.
      const m0 = mid(before);
      const m1 = mid(after);
      const k = dist(before) > 0 ? dist(after) / dist(before) : 1;
      set((c) => panBy(size, VIEW, zoomAt(size, VIEW, c, c.zoom * k, m0.x, m0.y), m1.x - m0.x, m1.y - m0.y));
    }
  };
  const onUp = (e: PointerEvent) => pointers.current.delete(e.pointerId);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 10;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      set((c) => panBy(size, VIEW, c, ...moves[e.key]));
    } else if (e.key === '+' || e.key === '=') set((c) => zoomAt(size, VIEW, c, c.zoom * 1.15));
    else if (e.key === '-' || e.key === '_') set((c) => zoomAt(size, VIEW, c, c.zoom / 1.15));
    else if (e.key === '0') set(() => initialCrop(size, VIEW));
  };

  const s = (VIEW / Math.min(size.w, size.h)) * c.zoom;
  const imgStyle = { width: `${size.w * s}px`, height: `${size.h * s}px`, transform: `translate(${c.x}px, ${c.y}px)` };
  // Preview: the same crop at avatar size.
  const P = 56;
  const k = P / VIEW;
  const prevStyle = { width: `${size.w * s * k}px`, height: `${size.h * s * k}px`, transform: `translate(${c.x * k}px, ${c.y * k}px)` };
  const zoomBtn = (f: number) => set((c) => zoomAt(size, VIEW, c, c.zoom * f));

  return createPortal(
    <>
      <div class="scrim" onClick={onCancel} />
      <div class="modal crop-modal" role="dialog" aria-modal="true" aria-label="Crop photo">
        <div class="modal-h">
          <h2>Crop photo</h2>
          <button class="b hv round" aria-label="Cancel" onClick={onCancel}>
            <Icon name="close" size={16} stroke={2.2} />
          </button>
        </div>
        <div
          ref={box}
          class="crop-view"
          tabIndex={0}
          role="application"
          aria-label="Photo position. Drag or use the arrow keys to move it, scroll or press plus and minus to zoom."
          style={{ width: `${VIEW}px`, height: `${VIEW}px` }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKeyDown}
          onDblClick={() => set(() => initialCrop(size, VIEW))}
        >
          <img src={img.src} alt="" draggable={false} style={imgStyle} />
          <div class="crop-ring" aria-hidden="true" />
        </div>
        <div class="crop-zoom">
          <button class="b hv round" aria-label="Zoom out" disabled={c.zoom <= 1} onClick={() => zoomBtn(1 / 1.25)}>
            <Icon name="minus" size={16} stroke={2.2} />
          </button>
          <input
            class="slider"
            type="range"
            min={1}
            max={ZOOM_MAX}
            step="any"
            value={c.zoom}
            aria-label="Zoom"
            style={{ '--pct': `${((c.zoom - 1) / (ZOOM_MAX - 1)) * 100}%` }}
            onInput={(e) => {
              const z = Number((e.target as HTMLInputElement).value);
              set((c) => zoomAt(size, VIEW, c, z));
            }}
          />
          <button class="b hv round" aria-label="Zoom in" disabled={c.zoom >= ZOOM_MAX} onClick={() => zoomBtn(1.25)}>
            <Icon name="plus" size={16} stroke={2.2} />
          </button>
        </div>
        <p class="muted crop-hint">Drag to move · scroll or pinch to zoom · double-click to reset</p>
        <div class="modal-foot">
          <span class="crop-prev" aria-hidden="true" style={{ width: `${P}px`, height: `${P}px` }}>
            <img src={img.src} alt="" draggable={false} style={prevStyle} />
          </span>
          <span />
          <button class="b btn" onClick={onCancel}>
            Cancel
          </button>
          <button class="b btn primary" onClick={() => onDone(c)}>
            Use photo
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
