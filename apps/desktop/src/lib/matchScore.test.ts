import { describe, expect, it } from 'vitest';
import { CLOSE, matchScore, words } from './matchScore';

describe('matchScore', () => {
  it('normalises words', () => {
    expect(words('Beyoncé — Halo (Live!)')).toEqual(['beyonce', 'halo', 'live']);
    expect(words('Simon & Garfunkel')).toEqual(['simon', 'and', 'garfunkel']);
  });

  it('scores an exact title and artist as a close match', () => {
    expect(matchScore('midnight city m83', 'Midnight City', 'M83')).toBeGreaterThan(0.95);
    expect(matchScore('Midnight City', 'Midnight City (Official Video)', 'M83VEVO')).toBeGreaterThanOrEqual(CLOSE);
  });

  it('keeps a song that only shares one word out of the close matches', () => {
    expect(matchScore('midnight city m83', 'Midnight Rain', 'Made-Up Band')).toBeLessThan(CLOSE);
    expect(matchScore('midnight city m83', 'Sunrise', 'Nobody')).toBe(0);
  });

  it('ranks the plain song over a cover nobody asked for', () => {
    const plain = matchScore('harbor lights mira vale', 'Harbor Lights', 'Mira Vale');
    const cover = matchScore('harbor lights mira vale', 'Harbor Lights (Mira Vale cover)', 'Someone');
    expect(plain).toBeGreaterThan(cover);
    expect(matchScore('harbor lights remix', 'Harbor Lights (Remix)', 'Mira Vale')).toBeGreaterThanOrEqual(CLOSE);
  });

  it('prefers a short exact title to a long one that contains it', () => {
    expect(matchScore('harbor lights', 'Harbor Lights', 'Mira Vale')).toBeGreaterThan(matchScore('harbor lights', 'Harbor Lights Live Tour Diary Part 3', 'Mira Vale'));
  });

  it('gives nothing for an empty search', () => {
    expect(matchScore('', 'Anything', 'Anyone')).toBe(0);
    expect(matchScore('the', 'The', null)).toBe(0);
  });
});
