import { describe, expect, it } from 'vitest';
import { buildRewind, longestStreak, partOfDay, rewindYears } from './rewind';
import type { HistoryEntry } from './history';

const at = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h, 0, 0).getTime();
let n = 0;
const play = (track_id: number | null, title: string, artist: string, album: string | null, when: number, ms = 180_000): HistoryEntry => ({
  id: `h${n++}`,
  track_id,
  title,
  artist,
  album,
  at: when,
  ms_played: ms,
});

const history: HistoryEntry[] = [
  play(1, 'Low Tide Letters', 'Harbor Lights', 'Salt & Static', at(2026, 0, 3, 22)),
  play(1, 'Low Tide Letters', 'Harbor Lights', 'Salt & Static', at(2026, 0, 4, 23)),
  play(1, 'Low Tide Letters', 'Harbor Lights', 'Salt & Static', at(2026, 10, 9, 21)),
  play(2, 'Static Bloom', 'Harbor Lights', 'Salt & Static', at(2026, 10, 9, 22), 240_000),
  play(3, 'Glass Orchard', 'Mira Okafor', 'Paper Satellites', at(2026, 10, 10, 9), 120_000),
  play(null, 'Open Road', 'Some Band', null, at(2026, 5, 1, 14), 60_000),
  play(1, 'Low Tide Letters', 'Harbor Lights', 'Salt & Static', at(2025, 11, 31, 20)),
];
const library = [
  { id: 1, genre: 'Indie pop; Dream pop' },
  { id: 2, genre: 'Indie pop' },
  { id: 3, genre: 'Folk' },
];

describe('Rewind', () => {
  it('lists years with plays, newest first', () => {
    expect(rewindYears(history)).toEqual([2026, 2025]);
  });

  it('adds up the year: plays, minutes and the monthly timeline', () => {
    const r = buildRewind(history, 2026, library);
    expect(r.plays).toBe(6);
    expect(r.minutes).toBe(Math.round((3 * 180 + 240 + 120 + 60) / 60));
    expect(r.months[0]).toBe(6);
    expect(r.months[10]).toBe(3 + 4 + 2);
    expect(r.months[5]).toBe(1);
    expect(r.peakMonth).toBe(10);
    expect(r.songs).toBe(4);
    expect(r.artists).toBe(3);
  });

  it('ranks top songs, artists, albums and genres', () => {
    const r = buildRewind(history, 2026, library);
    expect(r.topSongs[0]).toMatchObject({ title: 'Low Tide Letters', plays: 3, minutes: 9, track_id: 1 });
    expect(r.topArtists.map((a) => [a.name, a.plays])).toEqual([
      ['Harbor Lights', 4],
      ['Mira Okafor', 1],
      ['Some Band', 1],
    ]);
    expect(r.topAlbums.map((a) => a.name)).toEqual(['Salt & Static', 'Paper Satellites']);
    expect(r.topGenres.map((g) => [g.name, g.plays])).toEqual([
      ['Indie pop', 4],
      ['Folk', 1],
    ]);
  });

  it('finds when you listen most', () => {
    const r = buildRewind(history, 2026, library);
    expect(r.style).toBe('night');
    expect(r.styleShare).toBeCloseTo(4 / 6);
    expect(partOfDay(4)).toBe('night');
    expect(partOfDay(8)).toBe('morning');
    expect(partOfDay(13)).toBe('daytime');
    expect(partOfDay(19)).toBe('evening');
  });

  it('counts hours, days, streaks and first-time songs', () => {
    const r = buildRewind(history, 2026, library);
    expect(r.hours).toHaveLength(24);
    expect(r.hours[22]).toBe(2);
    expect(r.hours[9]).toBe(1);
    expect(r.peakHour).toBe(22);
    // Jan 3, Jan 4, Jun 1, Nov 9, Nov 10.
    expect(r.activeDays).toBe(5);
    expect(r.streak).toBe(2);
    // Low Tide Letters was already played in 2025.
    expect(r.newSongs).toBe(3);
    expect(longestStreak([5, 1, 2, 3, 3, 9])).toBe(3);
    expect(longestStreak([])).toBe(0);
  });

  it('remembers the first song, the biggest day and favourites in each group', () => {
    const r = buildRewind(history, 2026, library);
    expect(r.first).toMatchObject({ title: 'Low Tide Letters', at: at(2026, 0, 3, 22) });
    // Plays from other years don't count.
    expect(r.binge?.plays).toBe(1);
    const twice = [...history, play(2, 'Static Bloom', 'Harbor Lights', 'Salt & Static', at(2026, 10, 9, 23))];
    expect(buildRewind(twice, 2026, library).binge).toMatchObject({ title: 'Static Bloom', plays: 2 });
    expect(r.styleSongs[0]).toMatchObject({ title: 'Low Tide Letters', plays: 3 });
    expect(r.peakSongs.map((s) => s.title)).toEqual(['Static Bloom', 'Low Tide Letters', 'Glass Orchard']);
    expect(r.artistSongs[0].map((s) => s.plays)).toEqual([3, 1]);
    expect(r.albumSongs[1][0].title).toBe('Glass Orchard');
    // Harbor Lights: two plays by the end of January, four in November.
    expect(r.race[0]).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 4, 4]);
    expect(r.days).toHaveLength(365);
    expect(r.days[2]).toBe(3);
    expect(r.best).toEqual([1, 2, 3]);
  });

  it('says which decade the music is from, when most songs have a year', () => {
    const many = Array.from({ length: 12 }, (_, i) => play((i % 3) + 1, `Song ${i % 3}`, 'Harbor Lights', null, at(2026, 2, i + 1, 12)));
    const dated = library.map((x, i) => ({ ...x, year: i === 0 ? 2003 : 1994 }));
    expect(buildRewind(many, 2026, dated).era).toMatchObject({ decade: 1990, share: 8 / 12 });
    expect(buildRewind(many, 2026, library).era).toBeNull();
  });

  it('is empty for a year without plays', () => {
    const r = buildRewind(history, 2024, library);
    expect(r.plays).toBe(0);
    expect(r.peakMonth).toBe(-1);
    expect(r.topSongs).toEqual([]);
    expect(r.peakHour).toBe(-1);
    expect(r.streak).toBe(0);
    expect(r.first).toBeNull();
    expect(r.binge).toBeNull();
    expect(r.era).toBeNull();
    expect(r.peakSongs).toEqual([]);
  });

  it('counts a play for everyone the song is by', () => {
    const both = play(9, 'Together', 'Jamie Paige, Tobuscus', 'Tape', at(2026, 1, 1, 12));
    const solo = play(8, 'Solo', 'Jamie Paige', 'Tape', at(2026, 1, 2, 12));
    const jamie = { id: 1, name: 'Jamie Paige' };
    const r = buildRewind([both, solo], 2026, [
      { id: 9, genre: null, artists: [jamie, { id: 2, name: 'Tobuscus' }] },
      { id: 8, genre: null, artists: [jamie] },
    ]);
    expect(r.topArtists.map((a) => [a.name, a.plays])).toEqual([['Jamie Paige', 2], ['Tobuscus', 1]]);
    expect(r.topAlbums.map((a) => [a.name, a.artist, a.plays])).toEqual([['Tape', 'Jamie Paige', 2]]);
    expect(r.topSongs.find((s) => s.title === 'Together')?.artist).toBe('Jamie Paige, Tobuscus');
  });
});
