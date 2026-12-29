import { describe, expect, it } from 'vitest';
import { activeChips, applyFilters, facetOptions, formatOf, kindCounts, matchesWithin, nameMatches, toggle, withinCounts, type Hit } from './searchFilters';

const hits: Hit<string>[] = [
  { ref: 'a', kind: 'Song', src: 'Your library', keep: 'In your library', quality: 'Lossless', dur: 200, year: 2021, genre: 'Folk' },
  { ref: 'b', kind: 'Song', src: 'Free music', keep: 'Free download', quality: 'High', dur: 120, year: 2014, genre: 'Jazz', license: 'CC BY' },
  { ref: 'c', kind: 'Album', src: 'Your library', keep: 'In your library', year: 2021, genre: 'Folk' },
  { ref: 'd', kind: 'Station', src: 'Radio', keep: 'Stream only', genre: 'Jazz' },
];

describe('search filters', () => {
  it('only offers kinds and values that are in the results, with counts', () => {
    expect(kindCounts(hits, {})).toEqual([['Song', 2], ['Album', 1], ['Station', 1]]);
    expect(facetOptions(hits, {}, 'src').map((o) => `${o.v} ${o.n}`)).toEqual(['Your library 2', 'Radio 1', 'Free music 1']);
    expect(facetOptions(hits, {}, 'decade').map((o) => o.v)).toEqual(['2010s', '2020s']);
  });

  it('combines filters, and counts each facet as if it were unset', () => {
    let f = toggle({}, 'genre', 'Jazz');
    expect(applyFilters(hits, f).map((h) => h.ref)).toEqual(['b', 'd']);
    expect(facetOptions(hits, f, 'genre').map((o) => `${o.v} ${o.n}`)).toEqual(['Folk 2', 'Jazz 2']);
    f = { ...f, length: 'Under 3 min' };
    expect(applyFilters(hits, f).map((h) => h.ref)).toEqual(['b']);
    expect(applyFilters(hits, { kind: 'Station' }).map((h) => h.ref)).toEqual(['d']);
  });

  it('shows what is filtered as chips that clear themselves', () => {
    const f = { ...toggle({}, 'src', 'Radio'), length: 'Over 6 min' as const };
    const chips = activeChips(f);
    expect(chips.map((c) => c.label)).toEqual(['Radio', 'Over 6 min']);
    expect(activeChips(chips[0].clear(f)).map((c) => c.label)).toEqual(['Over 6 min']);
  });

  it('filters for or against instrumentals, and only offers it when there are some', () => {
    const songs: Hit<string>[] = [
      { ref: 'sung', kind: 'Song', src: 'Your library' },
      { ref: 'inst', kind: 'Song', src: 'YouTube', instrumental: true },
      { ref: 'album', kind: 'Album', src: 'Your library' },
    ];
    expect(facetOptions(songs, {}, 'vocals').map((o) => `${o.v} ${o.n}`)).toEqual(['Only instrumentals 1', 'No instrumentals 1']);
    expect(applyFilters(songs, toggle({}, 'vocals', 'Only instrumentals')).map((h) => h.ref)).toEqual(['inst']);
    // Albums and artists stay when instrumentals are left out.
    expect(applyFilters(songs, toggle({}, 'vocals', 'No instrumentals')).map((h) => h.ref)).toEqual(['sung', 'album']);
    expect(facetOptions(hits, {}, 'vocals')).toEqual([]);
  });

  it('searches in song names, artists or albums only', () => {
    const songs: Hit<string>[] = [
      { ref: 'by', kind: 'Song', src: 'Your library', title: 'Rain', artist: 'Björk', album: 'Post' },
      { ref: 'named', kind: 'Song', src: 'Your library', title: 'Bjork Forever', artist: 'Someone', album: 'Odes' },
      { ref: 'artist', kind: 'Artist', src: 'Your library', title: 'Björk', artist: 'Björk' },
      { ref: 'album', kind: 'Album', src: 'Your library', title: 'Bjork Live', album: 'Bjork Live', artist: 'Various' },
    ];
    const q = 'bjork';
    expect(applyFilters(songs, { q }).map((h) => h.ref)).toEqual(['by', 'named', 'artist', 'album']);
    expect(applyFilters(songs, { q, within: 'Artists' }).map((h) => h.ref)).toEqual(['by', 'artist']);
    expect(applyFilters(songs, { q, within: 'Song names' }).map((h) => h.ref)).toEqual(['named', 'artist', 'album']);
    expect(applyFilters(songs, { q, within: 'Albums' }).map((h) => h.ref)).toEqual(['album']);
    expect(withinCounts(songs, { q })).toEqual([['Everything', 4], ['Song names', 3], ['Artists', 2], ['Albums', 1], ['Playlists', 0]]);
    expect(matchesWithin({ artist: 'Daft Punk' }, 'Artists', 'punk daft')).toBe(true);
    expect(matchesWithin({ artist: 'Daft Punk' }, 'Artists', '')).toBe(true);
  });

  it('filters by artist, album and file type', () => {
    const songs: Hit<string>[] = [
      { ref: 'a', kind: 'Song', src: 'Your library', artist: 'Nina', album: 'Blue', format: formatOf('FLAC') },
      { ref: 'b', kind: 'Song', src: 'Your library', artist: 'Nina', album: 'Red', format: formatOf('MP3') },
      { ref: 'c', kind: 'Song', src: 'Your library', artist: 'Otis', album: 'Blue', format: formatOf('PCM') },
      { ref: 'd', kind: 'Album', src: 'Your library', artist: 'Otis', album: 'Blue' },
    ];
    expect(facetOptions(songs, {}, 'artist').map((o) => `${o.v} ${o.n}`)).toEqual(['Nina 2', 'Otis 2']);
    // Only songs have an album to filter by.
    expect(facetOptions(songs, {}, 'album').map((o) => `${o.v} ${o.n}`)).toEqual(['Blue 2', 'Red 1']);
    expect(facetOptions(songs, {}, 'format').map((o) => o.v)).toEqual(['FLAC', 'MP3', 'WAV']);
    const f = toggle(toggle({}, 'artist', 'Nina'), 'format', 'MP3');
    expect(applyFilters(songs, f).map((h) => h.ref)).toEqual(['b']);
    expect(activeChips(f).map((c) => c.label)).toEqual(['Nina', 'MP3']);
  });

  it('finds playlists by name, and counts them as their own kind', () => {
    expect(nameMatches('Late Night Drives', 'night drive')).toBe(true);
    expect(nameMatches('Café Jazz', 'cafe')).toBe(true);
    expect(nameMatches('Gym', 'night')).toBe(false);
    expect(nameMatches('Gym', '  ')).toBe(false);
    const hits: Hit<string>[] = [
      { ref: 'a', kind: 'Song', src: 'Your library' },
      { ref: 'p', kind: 'Playlist', src: 'Your library' },
      { ref: 'q', kind: 'Playlist', src: 'YouTube', artist: 'Harbor Lights' },
    ];
    expect(kindCounts(hits, {})).toEqual([
      ['Song', 1],
      ['Playlist', 2],
    ]);
    expect(applyFilters(hits, { kind: 'Playlist' }).map((h) => h.ref)).toEqual(['p', 'q']);
    // "Search in: Playlists" keeps what the service found, whatever its name.
    expect(applyFilters(hits, { q: 'night', within: 'Playlists' }).map((h) => h.ref)).toEqual(['p', 'q']);
    expect(withinCounts(hits, { q: 'night' }).at(-1)).toEqual(['Playlists', 2]);
  });
});
