// How often discovery shuffle mixes in songs you don't have yet.
import type { DiscoverLevel } from './store';

/** Songs of yours between two suggestions, per level (Off: none are mixed in). */
export const OWN_BETWEEN: Record<DiscoverLevel, number> = { Off: 0, 'A little': 6, Balanced: 3, Lots: 1 };

/**
 * Where suggestions go in what's coming up: for each one, how many places
 * after the current song it lands, with `OWN_BETWEEN[level]` of your songs
 * before each. `upcoming` is how many of yours are coming up and `available`
 * how many suggestions there are.
 */
export function suggestionSlots(upcoming: number, available: number, level: DiscoverLevel): number[] {
  const gap = OWN_BETWEEN[level];
  if (!gap || available <= 0) return [];
  const n = Math.min(available, Math.max(1, Math.floor(upcoming / gap)));
  return Array.from({ length: n }, (_, i) => (i + 1) * (gap + 1));
}
