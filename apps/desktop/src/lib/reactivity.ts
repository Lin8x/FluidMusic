// How strongly the Now playing visuals follow the music. Songs are mixed
// loud, so raw levels barely change from second to second; each level is
// measured against the song's own recent quiet and loud moments instead, so
// every beat and drop shows. The setting then spreads or narrows that motion.

export const VISUAL_REACTS = ['Steady', 'A little', 'A lot', 'Max'] as const;
export type VisualReact = (typeof VISUAL_REACTS)[number];
export const DEFAULT_REACT: VisualReact = 'A lot';

/** How far motion spreads around its resting point; 0 ignores the music (a steady beat). */
export const REACT_GAIN: Record<VisualReact, number> = { Steady: 0, 'A little': 0.55, 'A lot': 1.2, Max: 1.7 };

export function reactGain(r: string | undefined): number {
  return REACT_GAIN[(VISUAL_REACTS as readonly string[]).includes(r ?? '') ? (r as VisualReact) : DEFAULT_REACT];
}

const REST = 0.35;

/** Spreads a 0..1 reading around a resting point: small gains calm it, large ones make it jump. */
export function shape(n: number, gain: number): number {
  return Math.min(1, Math.max(0, REST + (n - REST) * gain));
}

/**
 * Follows the quietest and loudest a signal has been lately and says where
 * the current value sits between them (0..1). Rises to a new peak at once and
 * forgets old ones over a few seconds, so a quiet song moves as much as a loud one.
 */
export class Envelope {
  lo = 0;
  hi = 0;
  private started = false;
  constructor(private minSpan = 0.04) {}
  next(x: number, dt = 1 / 60): number {
    if (!this.started) {
      this.started = true;
      this.lo = x;
      this.hi = x + this.minSpan;
    }
    const k = (rate: number) => 1 - Math.exp(-rate * dt);
    this.lo += (x - this.lo) * k(x < this.lo ? 30 : 0.3);
    this.hi += (x - this.hi) * k(x > this.hi ? 30 : 0.4);
    const span = Math.max(this.minSpan, this.hi - this.lo);
    return Math.min(1, Math.max(0, (x - this.lo) / span));
  }
}
