// A small menu that opens right beside the button that was pressed.
import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

const GAP = 4;
const EDGE = 8;
const WIDTH = 250;
const TALL = 460;
/** With this much room under the button, a menu opens downwards. */
const ENOUGH = 350;

type Place = { left: number; maxHeight: number; top?: number; bottom?: number };

/** Under the button when there's room, else on the side with more of it; never past the window's edge. */
export function menuPlace(at: Pick<DOMRect, 'top' | 'bottom' | 'right'>, w = window.innerWidth, h = window.innerHeight): Place {
  const below = h - at.bottom - GAP - EDGE;
  const above = at.top - GAP - EDGE;
  const down = below >= ENOUGH || below >= above;
  return {
    left: Math.max(EDGE, Math.min(at.right, w - EDGE) - WIDTH),
    maxHeight: Math.max(0, Math.min(TALL, down ? below : above)),
    ...(down ? { top: at.bottom + GAP } : { bottom: h - at.top + GAP }),
  };
}

/**
 * Drawn on the page's body, not where the button is: a moving, clipped or
 * layered part of the app would otherwise shift the menu or cover it.
 */
export function FloatMenu({ from, onClose, children }: { from: HTMLElement; onClose: () => void; children: ComponentChildren }) {
  const [place] = useState(() => menuPlace(from.getBoundingClientRect()));
  const box = useRef<HTMLDivElement>(null);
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
      <div class="scrim clear menu-scrim" onClick={onClose} />
      <div ref={box} class="pop rowmenu" role="menu" tabIndex={-1} style={place}>
        {children}
      </div>
    </>,
    document.body,
  );
}
