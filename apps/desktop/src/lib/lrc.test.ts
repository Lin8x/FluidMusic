import { describe, expect, it } from 'vitest';
import { activeLine, parseLrc, plainLines } from './lrc';

const SONG = `[ar:Harbor Lights]
[ti:Low Tide Letters]
[00:01.50]Paper boats along the pier
[00:05.20][00:20.00]Salt in the radio
[00:09.75]<00:09.75>Static <00:10.30>bloom
[00:14]
[01:02.345]Long way home`;

describe('LRC', () => {
  it('parses times, repeats, word timings and blank lines', () => {
    const l = parseLrc(SONG);
    expect(l.map((x) => x.t)).toEqual([1.5, 5.2, 9.75, 14, 20, 62.345]);
    expect(l.map((x) => x.text)).toEqual(['Paper boats along the pier', 'Salt in the radio', 'Static bloom', '', 'Salt in the radio', 'Long way home']);
  });

  it('applies an offset and ignores text that is not timed', () => {
    const l = parseLrc('[offset:+500]\nnot a lyric\n[00:02.00]First\n[00:00.20]Zero');
    expect(l).toEqual([
      { t: 0, text: 'Zero' },
      { t: 1.5, text: 'First' },
    ]);
    expect(parseLrc('')).toEqual([]);
    expect(parseLrc('just plain words')).toEqual([]);
  });

  it('finds the active line', () => {
    const l = parseLrc(SONG);
    expect(activeLine(l, 0)).toBe(-1);
    expect(activeLine(l, 1.5)).toBe(0);
    expect(activeLine(l, 5.1)).toBe(0);
    // Lines light up 50 ms early, so they never feel late.
    expect(activeLine(l, 5.16)).toBe(1);
    expect(activeLine(l, 5.2)).toBe(1);
    expect(activeLine(l, 19.9)).toBe(3);
    expect(activeLine(l, 600)).toBe(5);
    expect(activeLine([], 3)).toBe(-1);
  });

  it('splits plain lyrics', () => {
    expect(plainLines('One\r\n\r\nTwo ')).toEqual(['One', '', 'Two']);
  });
});
