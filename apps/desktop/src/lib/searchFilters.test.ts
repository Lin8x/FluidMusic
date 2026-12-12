import { describe, expect, it } from 'vitest';
import { activeChips, applyFilters, facetOptions, kindCounts, toggle, type Hit } from './searchFilters';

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
});
