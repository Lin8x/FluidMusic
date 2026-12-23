import { describe, expect, it } from 'vitest';
import { artistNames, artistsOf, creditParts } from '../credits';
import { knownArtists, splitCredit } from './credits';

const split = (credit: string, library: string[] = []) => splitCredit(credit, knownArtists([...library, credit]));

// The same cases as core/src/credits.rs.
describe('artists in a credit', () => {
  it('are told apart', () => {
    for (const c of [
      'Jamie Paige, Tobuscus', 'Jamie Paige,Tobuscus', 'Jamie Paige; Tobuscus', 'Jamie Paige / Tobuscus', 'Jamie Paige feat. Tobuscus',
      'Jamie Paige Ft. Tobuscus', 'Jamie Paige (feat. Tobuscus)', 'Jamie Paige [ft Tobuscus]', 'Jamie Paige featuring Tobuscus', 'Jamie Paige vs. Tobuscus',
    ]) expect(split(c), c).toEqual(['Jamie Paige', 'Tobuscus']);
    for (const c of ['Ana, Björk & Çelik', 'Ana, Björk and Çelik', 'Ana, Björk, and Çelik', 'Ana feat. Björk & Çelik, Ana'])
      expect(split(c, ['Björk']), c).toEqual(['Ana', 'Björk', 'Çelik']);
    expect(split('Ana, The Weeknd')).toEqual(['Ana', 'The Weeknd']);
  });
  it('stay whole when they are one', () => {
    for (const c of [
      'Jamie Paige', 'Tyler, The Creator', 'Earth, Wind & Fire', 'Earth, Wind and Fire', 'Peter, Paul and Mary', 'Simon & Garfunkel', '10,000 Maniacs',
      'AC/DC', 'Sammy Davis, Jr.', 'Little Feat', 'Okon & Vale', 'Okon x Vale', ', ', 'feat. Someone',
    ]) expect(split(c), c).toEqual([c]);
    expect(split('Ana, Tyler, The Creator, Earth, Wind & Fire')).toEqual(['Ana', 'Tyler, The Creator', 'Earth, Wind & Fire']);
    expect(split('Okon & The Vales', ['Okon'])).toEqual(['Okon & The Vales']);
    expect(split('Okon & Friends', ['Okon'])).toEqual(['Okon & Friends']);
  });
  it('need an artist you have around "&"', () => {
    expect(split('Okon & Vale', ['Okon'])).toEqual(['Okon', 'Vale']);
    expect(split('Okon x Vale', ['Vale, Someone'])).toEqual(['Okon', 'Vale']);
    expect(split('Okon & The Vales', ['Okon', 'The Vales'])).toEqual(['Okon', 'The Vales']);
  });
});

describe('a song’s artists', () => {
  const both = [{ id: 1, name: 'Jamie Paige' }, { id: 2, name: 'Tobuscus' }];
  it('fall back to the first one from older servers', () => {
    expect(artistsOf({ artist: 'A, B', artist_id: 3 })).toEqual([{ id: 3, name: 'A, B' }]);
    expect(artistsOf({ artist: 'A', artist_id: null })).toEqual([]);
    expect(artistNames({ artist: null, album_artist: 'C' })).toEqual(['C']);
    expect(artistNames({ artist: 'x', album_artist: null, artists: both })).toEqual(['Jamie Paige', 'Tobuscus']);
  });
  it('are marked in the line', () => {
    expect(creditParts('Jamie Paige (feat. Tobuscus)', both)).toEqual([
      { text: 'Jamie Paige', artist: both[0] }, { text: ' (feat. ' }, { text: 'Tobuscus', artist: both[1] }, { text: ')' },
    ]);
  });
});
