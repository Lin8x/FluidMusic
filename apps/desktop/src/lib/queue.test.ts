import { describe, expect, it } from 'vitest';
import * as Q from './queue';

const seq = (vals: number[]) => {
  let i = 0;
  return () => vals[i++ % vals.length];
};

describe('queue', () => {
  it('plays in order and stops at the end', () => {
    let q = Q.load(Q.emptyQueue<string>(), ['a', 'b', 'c'], 1);
    expect(Q.current(q)).toBe('b');
    q = Q.next(q)!;
    expect(Q.current(q)).toBe('c');
    expect(Q.next(q)).toBeNull();
    expect(Q.current(Q.prev(q))).toBe('b');
  });

  it('repeats all and one', () => {
    let q = Q.cycleRepeat(Q.load(Q.emptyQueue<string>(), ['a', 'b'], 1));
    expect(q.repeat).toBe('all');
    expect(Q.current(Q.next(q)!)).toBe('a');
    expect(Q.current(Q.prev(Q.load(q, ['a', 'b'], 0)))).toBe('b');
    q = Q.cycleRepeat(q);
    expect(q.repeat).toBe('one');
    expect(Q.current(Q.next(q, true)!)).toBe('b'); // song ended: replay
    expect(Q.current(Q.next(q, false)!)).toBe('a'); // pressed next: move on (wraps)
    expect(Q.cycleRepeat(q).repeat).toBe('off');
  });

  it('shuffles keeping the current song first and every song once', () => {
    let q = Q.load(Q.emptyQueue<number>(), [0, 1, 2, 3, 4], 2);
    q = Q.setShuffle(q, true, seq([0.9, 0.1, 0.5, 0.3]));
    expect(Q.current(q)).toBe(2);
    expect([...q.order].sort()).toEqual([0, 1, 2, 3, 4]);
    q = Q.next(q)!;
    const playing = Q.current(q);
    q = Q.setShuffle(q, false);
    expect(Q.current(q)).toBe(playing);
    expect(q.order).toEqual([0, 1, 2, 3, 4]);
  });

  it('play next, add to queue, jump and remove', () => {
    let q = Q.load(Q.emptyQueue<string>(), ['a', 'b', 'c'], 0);
    q = Q.playNext(q, ['x', 'y']);
    expect(Q.upNext(q)).toEqual(['x', 'y', 'b', 'c']);
    q = Q.enqueue(q, ['z']);
    expect(Q.upNext(q)).toEqual(['x', 'y', 'b', 'c', 'z']);
    q = Q.removeUpcoming(q, 1);
    expect(Q.upNext(q)).toEqual(['x', 'b', 'c', 'z']);
    q = Q.jump(q, 2);
    expect(Q.current(q)).toBe('c');
    expect(Q.upNext(q)).toEqual(['z']);
    expect(Q.current(Q.enqueue(Q.emptyQueue<string>(), ['n']))).toBe('n');
  });

  it('handles empty loads', () => {
    const q = Q.load(Q.emptyQueue<string>(), []);
    expect(Q.current(q)).toBeNull();
    expect(Q.next(q)).toBeNull();
  });
});

describe('autoplay', () => {
  it('keeps going with songs that were not in the queue', async () => {
    const { autoplayPicks, load, emptyQueue } = await import('./queue');
    const q = load(emptyQueue<number>(), [1, 2, 3], 2);
    expect(autoplayPicks(q, [3, 4, 4, 2, 5, 6], (x) => x, 2)).toEqual([4, 5]);
  });
});

describe('a deleted song', () => {
  it('leaves the queue, and the next song takes over when it was playing', async () => {
    const { current, emptyQueue, load, upNext, without } = await import('./queue');
    const q = load({ ...emptyQueue<string>(), repeat: 'all' as const }, ['a', 'b', 'c', 'b', 'd'], 1);
    const b = without(q, (x) => x === 'b');
    expect([current(b), upNext(b), b.items]).toEqual(['c', ['d'], ['a', 'c', 'd']]);
    const a = without(q, (x) => x === 'a');
    expect([current(a), upNext(a)]).toEqual(['b', ['c', 'b', 'd']]);
    expect(current(without(load(q, ['a', 'b'], 1), (x) => x === 'b'))).toBeNull();
  });

  it('leaves Back where it was', async () => {
    // Started at "b", now at "c": Back goes to "b", and from there out of this queue.
    const q = Q.next(Q.load(Q.emptyQueue<string>(), ['a', 'b', 'c'], 1))!;
    const n = Q.without(q, (x) => x === 'a');
    expect(Q.playedBefore(n)).toEqual(['b']);
    expect(Q.atStart(Q.prev(n))).toBe(true);
    expect(Q.atStart(Q.without(q, (x) => x === 'b'))).toBe(true);
  });

  it('keeps the shuffled order', async () => {
    const { current, without, upNext } = await import('./queue');
    const q = { items: ['a', 'b', 'c', 'd'], order: [2, 0, 3, 1], pos: 1, shuffle: true, repeat: 'off' as const };
    const n = without(q, (x) => x === 'c');
    expect([current(n), upNext(n), n.items]).toEqual(['a', ['d', 'b'], ['a', 'b', 'd']]);
  });
});

describe('going back', () => {
  it('goes to what played before, then returns to where you were', () => {
    // You picked "c" out of an album after hearing "x".
    let q = Q.load(Q.emptyQueue<string>(), ['a', 'b', 'c', 'd'], 2);
    expect(Q.atStart(q)).toBe(true);
    q = Q.stepBackTo(q, 'x');
    expect(Q.current(q)).toBe('x');
    expect(Q.atStart(q)).toBe(true); // back again goes further back
    q = Q.next(q)!;
    expect(Q.current(q)).toBe('c');
    expect(Q.current(Q.prev(q))).toBe('x');
    expect(Q.current(Q.next(q)!)).toBe('d');
  });

  it('works while shuffled, and keeps the order when shuffle turns off', () => {
    let q = Q.load({ ...Q.emptyQueue<string>(), shuffle: true }, ['a', 'b', 'c'], 1, seq([0.5]));
    q = Q.stepBackTo(q, 'x');
    expect(Q.current(q)).toBe('x');
    expect([...q.order].sort()).toEqual([0, 1, 2, 3]);
    expect(Q.current(Q.next(q)!)).toBe('b');
    expect(Q.setShuffle(q, false).items).toEqual(['a', 'x', 'b', 'c']);
  });

  it('knows which songs were played', () => {
    let q = Q.load(Q.emptyQueue<string>(), ['a', 'b', 'c', 'd'], 1);
    expect(Q.playedBefore(q)).toEqual([]);
    q = Q.next(Q.next(q)!)!;
    expect(Q.playedBefore(q)).toEqual(['b', 'c']);
    expect(Q.playedBefore(Q.emptyQueue())).toEqual([]);
  });

  it('goes round and back again', () => {
    let q = Q.load(Q.emptyQueue<string>(), ['a', 'b'], 1);
    q = Q.loopRound(q);
    expect(Q.current(q)).toBe('a');
    expect(Q.atStart(q)).toBe(false);
    expect(Q.current(Q.prev(q))).toBe('b');
  });
});
