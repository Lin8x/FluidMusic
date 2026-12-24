import { describe, expect, it } from 'vitest';
import { CLOSE, findRows, hasWords, isName, matchScore, words } from './matchScore';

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

  // The same cases as the server's core/src/matching.rs.
  it('counts typos and half-typed words as close', () => {
    for (const q of ['harbr lights', 'habror ligths', 'harbor lig', 'harborlights', 'harbor lights mira vael', 'mira vale harbor', 'harbour lights']) {
      expect(matchScore(q, 'Harbor Lights', 'Mira Vale'), q).toBeGreaterThanOrEqual(CLOSE);
    }
    expect(matchScore('dont look down', "Don't Look Down", 'Okon')).toBeGreaterThan(0.95);
    expect(matchScore('mid night train', 'Midnight Train', 'Okon')).toBeGreaterThan(0.9);
    expect(matchScore('1999', '1989', 'Okon')).toBe(0);
    expect(matchScore('sun', 'Son', 'Okon')).toBe(0);
  });

  it("puts an artist's own songs above ones that mention them", () => {
    expect(matchScore('mira vale', 'Harbor Lights', 'Mira Vale')).toBeGreaterThan(matchScore('mira vale', 'Songs like Mira Vale and more', 'Someone'));
  });

  it('knows a whole name despite a typo', () => {
    expect(isName('mira vael', 'Mira Vale')).toBe(true);
    expect(isName('miravale', 'Mira Vale')).toBe(true);
    expect(isName('mira', 'Mira Vale')).toBe(false);
    expect(isName('mira vale harbor', 'Mira Vale')).toBe(false);
    expect(hasWords('harbr', 'Harbor Lights')).toBe(true);
    expect(hasWords('sunrise', 'Harbor Lights')).toBe(false);
  });

  it('finds rows best first, over title, artist and album', () => {
    const rows = [
      { title: 'Harbor Lights Reprise', artist: 'Okon', more: 'Salt' },
      { title: 'Harbor Lights', artist: 'Mira Vale', more: 'Salt' },
      { title: 'Low Tide', artist: 'Mira Vale', more: 'Foam' },
    ];
    const titles = (q: string, fuzzy = false) => findRows(rows, q, (r) => r, fuzzy).map((r) => r.title);
    expect(titles('harbor lights')).toEqual(['Harbor Lights', 'Harbor Lights Reprise']);
    expect(titles('mira salt')).toEqual(['Harbor Lights']);
    expect(titles('ow tid')).toEqual(['Low Tide']);
    expect(titles('harbr')).toEqual([]);
    expect(titles('harbr', true)).toHaveLength(2);
    expect(titles(' ')).toEqual([]);
  });
});
