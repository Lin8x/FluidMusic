import { describe, expect, it } from 'vitest';
import { HISTORY_MAX, ListenTracker, addEntry, countsAsPlay, entryFor, mergeHistory, setPlayed, type HistoryEntry } from './history';
import { emptyClock, merge, type SyncedData } from './merge';
import { emptyData } from './profiles';
import type { Track } from './api';

const play = (id: string, at: number, ms = 60_000, title = 'Low Tide Letters'): HistoryEntry => ({
  id,
  track_id: 1,
  title,
  artist: 'Harbor Lights',
  album: 'Salt & Static',
  at,
  ms_played: ms,
});

const song = (over: Partial<Track> = {}): Track => ({
  id: 7,
  album_id: 1,
  artist_id: 1,
  title: 'Glass Orchard',
  artist: 'Mira Okafor',
  album: 'Paper Satellites',
  album_artist: 'Mira Okafor',
  track_no: 2,
  disc_no: 1,
  year: 2026,
  genre: 'Folk',
  duration_ms: 200_000,
  codec: 'FLAC',
  sample_rate: 44100,
  bit_depth: 16,
  bitrate: 900,
  ...over,
});

describe('history merge', () => {
  it('unions by id, newest first, the same on both sides', () => {
    const a = [play('a1', 100), play('x', 300)];
    const b = [play('b1', 200), play('x', 300)];
    const m = mergeHistory(a, b);
    expect(m.history.map((e) => e.id)).toEqual(['x', 'b1', 'a1']);
    expect(mergeHistory(b, a).history).toEqual(m.history);
  });

  it('keeps the copy that was listened to longer', () => {
    const m = mergeHistory([play('x', 100, 31_000)], [play('x', 100, 180_000)]);
    expect(m.history).toHaveLength(1);
    expect(m.history[0].ms_played).toBe(180_000);
    expect(mergeHistory([play('x', 100, 180_000)], [play('x', 100, 31_000)]).history[0].ms_played).toBe(180_000);
  });

  it('drops everything at or before the newest history_cleared_at', () => {
    const a = [play('old', 100), play('edge', 500), play('new', 900)];
    const b = [play('older', 50), play('newer', 950)];
    const m = mergeHistory(a, b, 500, 200);
    expect(m.cleared).toBe(500);
    expect(m.history.map((e) => e.id)).toEqual(['newer', 'new']);
    // A device that hasn't heard of the delete yet can't bring plays back.
    const again = mergeHistory(m.history, [play('old', 100), play('edge', 500)], m.cleared, 0);
    expect(again.history.map((e) => e.id)).toEqual(['newer', 'new']);
  });

  it('keeps only the newest 5000', () => {
    const many = Array.from({ length: HISTORY_MAX + 20 }, (_, i) => play(`p${i}`, i + 1));
    const m = mergeHistory(many.slice(0, 3000), many.slice(3000));
    expect(m.history).toHaveLength(HISTORY_MAX);
    expect(m.history[0].at).toBe(HISTORY_MAX + 20);
    expect(m.history.at(-1)!.at).toBe(21);
  });

  it('syncs through merge(): history and the clear travel together', () => {
    const base = (): SyncedData => ({ v: 1, settings: emptyData().settings, likes: [], playlists: [], clock: emptyClock(), profile: { name: 'Sam', color: '#5E5CE6', photo: null, t: 0 } });
    const phone = { ...base(), history: [play('p', 1_000), play('q', 3_000)] };
    const laptop = { ...base(), history: [], history_cleared_at: 2_000 };
    const m = merge(phone, laptop);
    expect(m.history!.map((e) => e.id)).toEqual(['q']);
    expect(m.history_cleared_at).toBe(2_000);
    // Data from versions without history merges as empty.
    expect(merge(base(), base()).history).toEqual([]);
  });

  it('adds plays and raises ms_played only upwards', () => {
    let h = addEntry([], play('a', 10));
    h = addEntry(h, play('b', 20));
    expect(h.map((e) => e.id)).toEqual(['b', 'a']);
    expect(addEntry(h, play('c', 5), 6)).toEqual(h); // before a clear
    expect(setPlayed(h, 'a', 90_000)![1].ms_played).toBe(90_000);
    expect(setPlayed(h, 'a', 1_000)).toBeNull();
  });

  it('makes entries: library songs keep their id; podcasts use the show as artist', () => {
    expect(entryFor(song(), 5, 31_000, 'id1')).toEqual({ id: 'id1', track_id: 7, title: 'Glass Orchard', artist: 'Mira Okafor', album: 'Paper Satellites', at: 5, ms_played: 31_000 });
    const ep = song({ id: -5, podcast: { id: 'e', feed: 'https://feeds.example/x', guid: 'g', show: 'Signal & Noise', image: null, published: null } });
    expect(entryFor(ep, 5, 1, 'id2')).toMatchObject({ track_id: null, artist: 'Signal & Noise' });
  });
});

describe('when a play counts', () => {
  it('counts after 30 seconds, or half of a short song', () => {
    expect(countsAsPlay(29, 300)).toBe(false);
    expect(countsAsPlay(30, 300)).toBe(true);
    expect(countsAsPlay(10, 20)).toBe(true);
    expect(countsAsPlay(9, 20)).toBe(false);
  });

  const run = (tr: Track, steps: number[]) => {
    const counted: { at: number; ms: number }[] = [];
    const played: [string, number][] = [];
    const k = new ListenTracker({
      counted: (_t, at, ms) => (counted.push({ at, ms }), 'e1'),
      played: (id, ms) => played.push([id, ms]),
      now: () => 1_000,
    });
    k.start(tr);
    for (const p of steps) k.progress(p, tr.duration_ms / 1000);
    return { k, counted, played };
  };

  it('counts real listening once, and saves the final time', () => {
    const ticks = Array.from({ length: 141 }, (_, i) => i * 0.25); // 35 s of playback
    const { k, counted, played } = run(song(), ticks);
    expect(counted).toHaveLength(1);
    expect(counted[0].at).toBe(1_000);
    expect(counted[0].ms).toBeGreaterThanOrEqual(30_000);
    k.pause();
    k.end();
    expect(played.at(-1)![0]).toBe('e1');
    expect(played.at(-1)![1]).toBeCloseTo(35_000, -2);
  });

  it("doesn't count a seek to the end", () => {
    const { counted, k } = run(song(), [0, 0.25, 0.5, 150, 150.25]);
    expect(counted).toHaveLength(0);
    expect(k.playedS).toBeCloseTo(0.75);
  });

  it("doesn't count the gap after a pause", () => {
    const k = new ListenTracker({ counted: () => 'x', played: () => undefined, now: () => 0 });
    k.start(song());
    k.progress(0, 200);
    k.progress(1, 200);
    k.pause();
    k.progress(2.5, 200); // first update after resuming
    k.progress(3, 200);
    expect(k.playedS).toBeCloseTo(1.5);
  });

  it('a play that was not saved (private session) is not updated later', () => {
    const played: string[] = [];
    const k = new ListenTracker({ counted: () => null, played: (id) => played.push(id), now: () => 0 });
    k.start(song());
    for (let i = 0; i <= 140; i++) k.progress(i * 0.25, 200);
    k.end();
    expect(played).toEqual([]);
  });
});
