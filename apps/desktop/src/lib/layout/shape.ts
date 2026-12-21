import { signal } from '@preact/signals';
import { HEIGHT, TALL_RATIO, WIDTH } from './breakpoints';

/**
 * The app picks its layout from the space its window actually has, width and
 * height, and never from the kind of device. The same sizes are used on every
 * platform (design/layout.json).
 */
export type WidthClass = 'compact' | 'medium' | 'expanded' | 'large' | 'xlarge';
export type HeightClass = 'tiny' | 'short' | 'regular';
export interface Shape {
  width: WidthClass;
  height: HeightClass;
}

export function windowShape(w: number, h: number): Shape {
  // Narrow and tall: under the medium width, or phone-shaped (about 9:16) up to the expanded width.
  const tall = w < WIDTH.expanded && h / Math.max(1, w) >= TALL_RATIO;
  const width: WidthClass =
    w < WIDTH.medium || tall ? 'compact' : w < WIDTH.expanded ? 'medium' : w < WIDTH.large ? 'expanded' : w < WIDTH.xlarge ? 'large' : 'xlarge';
  const height: HeightClass = h < HEIGHT.short ? 'tiny' : h < HEIGHT.regular ? 'short' : 'regular';
  return { width, height };
}

/** Phone layout: bottom navigation, one pane, sheets, larger touch targets. */
export const isCompact = (s: Shape): boolean => s.width === 'compact';
/** Navigation as a side rail: medium windows, and short ones that aren't phone-shaped. */
export const usesRail = (s: Shape): boolean => s.width !== 'compact' && (s.width === 'medium' || s.height !== 'regular');

const measure = (): Shape =>
  typeof window === 'undefined' ? { width: 'large', height: 'regular' } : windowShape(window.innerWidth, window.innerHeight);

export const shape = signal<Shape>(measure());

/**
 * Follows the window as it changes (resizing, split screen, rotating, folding)
 * and puts the classes on <html> for the stylesheet. Also tracks the on-screen
 * keyboard, so nothing important ends up behind it.
 */
export function watchShape(root: HTMLElement = document.documentElement): () => void {
  let frame = 0;
  const apply = () => {
    frame = 0;
    const next = measure();
    if (next.width !== shape.value.width || next.height !== shape.value.height) shape.value = next;
    root.dataset.w = next.width;
    root.dataset.h = next.height;
    root.dataset.nav = isCompact(next) ? 'tabs' : usesRail(next) ? 'rail' : 'sidebar';
    const vv = window.visualViewport;
    const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    root.style.setProperty('--kb', kb + 'px');
  };
  const later = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  apply();
  window.addEventListener('resize', later);
  window.visualViewport?.addEventListener('resize', later);
  return () => {
    window.removeEventListener('resize', later);
    window.visualViewport?.removeEventListener('resize', later);
    if (frame) cancelAnimationFrame(frame);
  };
}
