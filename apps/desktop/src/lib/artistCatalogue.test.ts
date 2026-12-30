import { describe, expect, it } from 'vitest';
import type { CatalogueSong, ExternalHit, Track } from './api';
import { ALL_SONGS, artistSongs, isVersion, pickSongs, type SongFilter } from './artistCatalogue';

const song = (title: string, date: string, x: Partial<CatalogueSong> = {}): CatalogueSong => ({
  artist: 'Harbor Lights', title, release: title, kind: 'single', date, duration_ms: 200_000, rank: 0, image: 'dz-1', url: `https://d.example/${title}/${date}`, ...x,
});
const track = (id: number, title: string, x: Partial<Track> = {}) => ({ id, title, artist: 'Harbor Lights', album: 'Home tapes', year: null, duration_ms: 200_000, ...x }) as Track;
const hit = (id: string, title: string, x: Partial<ExternalHit> = {}) =>
  ({ service: 'youtube', id, title, artist: 'Harbor Lights', duration_ms: 200_000, image: null, url: `https://y.example/${id}`, embed: null, ...x }) as ExternalHit;
const none = () => null;
const titles = (l: { title: string }[]) => l.map((x) => x.title);
const pick = (l: ReturnType<typeof artistSongs>, f: Partial<SongFilter>) => titles(pickSongs(l, { ...ALL_SONGS, ...f }));

describe('all songs by an artist', () => {
  it('lists newest first, with songs nobody has a date for last', () => {
    const l = artistSongs([song('Old', '2001-02-03'), song('New', '2026-01-01')], [track(1, 'Demo tape', { year: 2010 })], [hit('a', 'Basement session')], [], none);
    expect(pick(l, {})).toEqual(['New', 'Demo tape', 'Old', 'Basement session']);
    expect(pick(l, { sort: 'Oldest' })).toEqual(['Old', 'Demo tape', 'New', 'Basement session']);
  });

  it('counts a song from its first release, not a reissue', () => {
    const l = artistSongs(
      [song('Low Tide', '2023-05-12', { release: 'Tides (Anniversary)', rank: 9 }), song('Low Tide (feat. Okon)', '2013-05-17', { release: 'Tides', rank: 5 }), song('Newer', '2020-01-01')],
      [], [], [], none,
    );
    expect(pick(l, {})).toEqual(['Newer', 'Low Tide (feat. Okon)']);
    expect(l.find((x) => x.release === 'Tides')?.rank).toBe(9);
  });

  it('keeps versions and different intros apart', () => {
    const l = artistSongs([song('Rain', '2020-01-01'), song('Rain (Live)', '2021-01-01'), song('Intro', '2020-01-01', { duration_ms: 40_000 }), song('Intro', '2010-01-01', { duration_ms: 90_000 })], [], [], [], none);
    expect(l).toHaveLength(4);
  });

  it('marks songs you have, and where the others play', () => {
    const l = artistSongs([song('Rain', '2020-01-01'), song('Sun', '2021-01-01'), song('Wind', '2022-01-01')], [track(1, 'Rain')], [hit('a', 'Harbor Lights - Sun (Official Video)'), hit('b', 'Sun (Lyrics)')], [], none);
    expect(l).toHaveLength(3);
    expect(l.map((x) => [x.title, x.mine?.id ?? null, x.hit?.id ?? null])).toEqual([['Rain', 1, null], ['Sun', null, 'a'], ['Wind', null, null]]);
    expect(pick(l, { show: 'In my library' })).toEqual(['Rain']);
    expect(pick(l, { show: "Songs I don't have" })).toEqual(['Wind', 'Sun']);
  });

  it('finds words in the title, album, guest or year, whatever the accents', () => {
    const l = artistSongs([song('Jóga', '1997-09-15', { release: 'Homogenic' }), song('Tides', '2020-01-01', { artist: 'Okon', rank: 3 })], [], [], [], none);
    expect(pick(l, { words: 'joga' })).toEqual(['Jóga']);
    expect(pick(l, { words: 'HOMOG 1997' })).toEqual(['Jóga']);
    expect(pick(l, { words: 'okon' })).toEqual(['Tides']);
    expect(pick(l, { words: 'okon 1997' })).toEqual([]);
    expect(pick(l, { sort: 'Most played' })).toEqual(['Tides', 'Jóga']);
    expect(pick(l, { sort: 'A to Z' })).toEqual(['Jóga', 'Tides']);
  });

  it('knows remixes and live recordings by their title', () => {
    for (const t of ['Rain (Live at the Pier)', 'Rain [Okon Remix]', 'Rain - Radio Edit', 'Rain (Acoustic)']) expect(isVersion(t)).toBe(true);
    for (const t of ['Rain', 'Live Forever', 'Rain (feat. Okon)', 'Rain (Original Mix)', "Rain (Okon's Version)", 'Rain - 2011 Remaster']) expect(isVersion(t)).toBe(false);
    const l = artistSongs([song('Rain', '2020-01-01'), song('Rain (Live)', '2021-01-01')], [], [], [], none);
    expect(pick(l, { originals: true })).toEqual(['Rain']);
  });

  it('shows only instrumentals, or none', () => {
    const l = artistSongs([song('Rain', '2020-01-01'), song('Rain (Instrumental)', '2021-01-01'), song('Wind', '2019-01-01', { release: 'Pier (Instrumentals)' })], [], [], [], none);
    expect(pick(l, { vocals: 'Only instrumentals' })).toEqual(['Rain (Instrumental)', 'Wind']);
    expect(pick(l, { vocals: 'No instrumentals' })).toEqual(['Rain']);
  });
});
