import { describe, expect, it } from 'vitest';
import { infoOf, withFound } from './ArtistEdit';
import { linkName } from '../views/Library';

const empty = { name: 'Harbor Lights', genre: '', country: 'Leeds', started: '', bio: '', links: 'https://example.com/hl' };

describe('artist details', () => {
  it('fills in from a service and keeps what the service lacks', () => {
    const d = withFound(empty, {
      source: 'TheAudioDB',
      name: 'Harbor Lights',
      bio: 'A band.',
      genre: 'Indie',
      country: null,
      started: 2009,
      picture: null,
      link: 'https://www.theaudiodb.com/artist/7',
      website: 'https://example.com/hl',
      about: null,
      score: 100,
    });
    expect(d).toMatchObject({ name: 'Harbor Lights', genre: 'Indie', country: 'Leeds', started: '2009', bio: 'A band.' });
    expect(d.links.split('\n')).toEqual(['https://example.com/hl', 'https://www.theaudiodb.com/artist/7']);
  });

  it('saves only real years and web links', () => {
    const i = infoOf({ ...empty, started: '12', links: 'https://a.example\nnot a link\n', bio: '  ' }, null);
    expect(i).toMatchObject({ started: null, bio: null, country: 'Leeds', links: ['https://a.example'] });
  });

  it('names links by their site', () => {
    expect(linkName('https://www.youtube.com/channel/UC1')).toBe('YouTube');
    expect(linkName('https://musicbrainz.org/artist/a1')).toBe('MusicBrainz');
    expect(linkName('https://harbor.example/')).toBe('harbor.example');
  });
});
