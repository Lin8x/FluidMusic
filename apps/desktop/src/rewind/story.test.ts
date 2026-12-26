import { describe, expect, it } from 'vitest';
import type { Track } from '../lib/api';
import type { HistoryEntry } from '../lib/history';
import { buildRewind } from '../lib/rewind';
import { buildScenes, clipStart, FIVE_STEP_MS, finder, fiveLanded, guessOptions } from './story';

const NAMES = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'];
const song = (id: number) => ({ id, title: NAMES[id - 1], artist: id % 2 ? 'Harbor Lights' : 'Mira Okafor', year: 2014 });
const library = NAMES.map((_, i) => ({ ...song(i + 1), album_artist: null, genre: null, duration_ms: 200_000 }) as unknown as Track);
let n = 0;
const play = (id: number, m: number, d: number, h = 22): HistoryEntry => ({
  id: `h${n++}`,
  track_id: id,
  title: song(id).title,
  artist: song(id).artist,
  album: `Album ${id % 2}`,
  at: new Date(2026, m, d, h, n % 60).getTime(),
  ms_played: 200_000,
});
// One 12 times, Two 9, Three 7, Four 5, Five 3, Six once: the very first.
const history = [play(6, 0, 1), ...[12, 9, 7, 5, 3].flatMap((c, i) => Array.from({ length: c }, (_, k) => play(i + 1, (k * 5) % 11, 2 + k + i)))];

describe('the Rewind show', () => {
  const r = buildRewind(history, 2026, library);
  const scenes = buildScenes(r, library);
  const plays = (id: string) => scenes.find((s) => s.id === id)?.cues.map((c) => c.clip.track.title);

  it('plays the song each scene is about', () => {
    expect(plays('first')).toEqual(['Six']);
    expect(plays('song')).toEqual(['One']);
    expect(plays('five')).toEqual(['Five', 'Four', 'Three', 'Two', 'One']);
    expect(scenes.find((s) => s.id === 'five')!.cues.map((c) => c.after)).toEqual([0, 1, 2, 3, 4].map((k) => k * FIVE_STEP_MS));
    for (const s of scenes) if (s.song && s.cues[0]) expect(s.cues[0].clip.track.title).toBe(s.song.title);
  });

  it('keeps moving: under a minute and three quarters, and never long on one song', () => {
    const timed = scenes.filter((s) => s.id !== 'card');
    expect(timed.reduce((a, s) => a + s.ms, 0)).toBeLessThan(105_000);
    for (const s of timed) if (s.id !== 'guess') expect(s.ms / Math.max(1, s.cues.length)).toBeLessThanOrEqual(8500);
    expect([0, 450, 450 + FIVE_STEP_MS, 1e6].map((ms) => fiveLanded(ms, 5))).toEqual([0, 1, 2, 5]);
  });

  it('keeps the song of the year for the end', () => {
    const guess = scenes.findIndex((s) => s.id === 'guess');
    expect(guess).toBeGreaterThan(3);
    for (const s of scenes.slice(0, guess)) for (const c of s.cues) expect(c.clip.track.title).not.toBe('One');
    expect(scenes[guess].cues[0].clip).toMatchObject({ muffled: true, from: 'intro', track: { title: 'One' } });
    expect(guessOptions(r).map((s) => s.title).sort()).toEqual(['One', 'Three', 'Two']);
  });

  it("the artist's scene plays that artist", () => {
    const s = scenes.find((x) => x.id === 'artist')!;
    expect(s.cues[0].clip.track.artist).toBe(r.topArtists[0].name);
  });

  it('leaves out what a short year has nothing to say about', () => {
    const few = buildRewind([play(1, 3, 3)], 2026, library);
    expect(buildScenes(few, library).map((s) => s.id)).toEqual(['spool', 'first', 'minutes', 'artist', 'song', 'card']);
  });

  it('still runs with no songs to play', () => {
    const silent = buildScenes(r, []);
    expect(silent.map((s) => s.id)).toEqual(scenes.map((s) => s.id));
    expect(silent.every((s) => s.cues.length === 0)).toBe(true);
  });

  it('finds songs saved after they were played', () => {
    expect(finder(library)({ title: ' two', artist: 'mira okafor', track_id: null })?.id).toBe(2);
    expect(finder(library)({ title: 'Two', artist: 'Somebody else', track_id: null })).toBeNull();
  });
});

describe('where a song starts', () => {
  const line = (t: number, text: string) => ({ t, text });
  it('is the first chorus, with timed lyrics', () => {
    const lines = [line(5, 'a first verse'), line(10, 'goes like this'), line(40, 'Sing it with me!'), line(44, 'All night long'), line(70, 'a second verse'), line(100, 'sing it with me'), line(104, 'all night long')];
    expect(clipStart(200, lines, { from: 'chorus' })).toBeCloseTo(39.6);
    expect(clipStart(200, lines, { from: 'intro' })).toBe(16);
  });
  it('is a third of the way in without them, and never too near the end', () => {
    expect(clipStart(300, null, { from: 'chorus' })).toBeCloseTo(99);
    expect(clipStart(30, null, { from: 'chorus' })).toBe(5);
    expect(clipStart(10, null, { from: 'chorus' })).toBe(0);
  });
});
