// A small menu that opens right beside the button that was pressed, or as a
// sheet at the bottom of a phone-sized window.
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isCompact, shape } from '../lib/layout/shape';

const GAP = 4;
const EDGE = 8;
const WIDTH = 250;
const TALL = 460;

type Place = { left: number; maxHeight: number; top?: number; bottom?: number };

/**
 * Under the button when a menu this tall fits there, else above it. When it
 * fits neither way (short windows), it opens to the button's left and slides up as far
 * as it needs, so nothing in it is cut off. Never past the window's edge.
 */
export function menuPlace(at: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>, tall = TALL, w = window.innerWidth, h = window.innerHeight): Place {
  const need = Math.min(tall, TALL);
  const below = h - at.bottom - GAP - EDGE;
  const above = at.top - GAP - EDGE;
  const left = Math.max(EDGE, Math.min(at.right, w - EDGE) - WIDTH);
  if (below >= need) return { left, maxHeight: Math.min(TALL, below), top: at.bottom + GAP };
  if (above >= need) return { left, maxHeight: Math.min(TALL, above), bottom: h - at.top + GAP };
  const top = Math.max(EDGE, h - EDGE - need);
  return { left: Math.max(EDGE, Math.min(at.left - GAP, w - EDGE) - WIDTH), maxHeight: h - top - EDGE, top };
}

/**
 * Drawn on the page's body, not where the button is: a moving, clipped or
 * layered part of the app would otherwise shift the menu or cover it. `head`
 * says what the menu is for, and shows only on the sheet.
 */
export function FloatMenu({ from, onClose, head, children }: { from: HTMLElement; onClose: () => void; head?: ComponentChildren; children: ComponentChildren }) {
  const [sheet] = useState(() => isCompact(shape.value));
  const [place, setPlace] = useState(() => menuPlace(from.getBoundingClientRect()));
  const box = useRef<HTMLDivElement>(null);
  // Placed again once its real height is known, before it's painted.
  useLayoutEffect(() => {
    const m = box.current;
    if (m && !sheet) setPlace(menuPlace(from.getBoundingClientRect(), m.scrollHeight + m.offsetHeight - m.clientHeight));
  }, []);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onClose();
      from.focus({ preventScroll: true });
    };
    window.addEventListener('keydown', key);
    // The button moves when the window changes shape.
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', onClose);
    };
  }, []);
  return createPortal(
    <>
      <div class={`scrim menu-scrim${sheet ? '' : ' clear'}`} onClick={onClose} />
      <div ref={box} class={`pop rowmenu${sheet ? ' sheet' : ''}`} role="menu" tabIndex={-1} style={sheet ? undefined : place}>
        {sheet && head && <div class="sheet-head">{head}</div>}
        {children}
      </div>
    </>,
    document.body,
  );
}
