import { beforeEach, describe, expect, it } from 'vitest';
import type { Artist } from './api';
import { nameParts, openArtist, plainName, trackParts, trackTargets } from './artistPages';
import { artists, go, overlay, route } from './store';

const artist = (id: number, name: string) => ({ id, name, album_count: 1, track_count: 1 }) as Artist;
const song = { artist: 'Okon', album_artist: null, artist_id: 2 };

describe('artist pages', () => {
  beforeEach(() => {
    artists.value = [artist(1, 'Harbor Lights'), artist(2, 'Okon'), artist(3, '!!!')];
    go({ name: 'home' });
  });

  it('opens an artist you have by id, and anyone else by name', () => {
    overlay.value = 'nowplaying';
    openArtist({ name: 'harbor lights' });
    expect(route.value).toEqual({ name: 'artist', id: 1 });
    expect(overlay.value).toBeNull();
    openArtist({ name: 'Tide Pool' });
    expect(route.value).toEqual({ name: 'artistNamed', artist: 'Tide Pool' });
    openArtist({ name: '!!!' });
    expect(route.value).toEqual({ name: 'artist', id: 3 });
    openArtist({ name: '???' });
    expect(route.value).toEqual({ name: 'artistNamed', artist: '???' });
  });

  it("leaves out what YouTube adds to an artist's channel", () => {
    expect(plainName('Tide Pool - Topic')).toBe('Tide Pool');
    expect(plainName('OkonVEVO')).toBe('Okon');
    expect(plainName('Vevo')).toBe('Vevo');
    openArtist({ name: 'Okon - Topic' });
    expect(route.value).toEqual({ name: 'artist', id: 2 });
  });

  it('opens each name of a song on its own', () => {
    expect(nameParts('Tide Pool, Okon feat. Salt Flats').filter((p) => p.to).map((p) => p.text)).toEqual(['Tide Pool', 'Okon', 'Salt Flats']);
    expect(nameParts('Tide Pool, Okon').map((p) => p.text).join('')).toBe('Tide Pool, Okon');
    // One artist with a comma in the name.
    expect(nameParts('Tyler, the Creator')).toHaveLength(1);
    // Known by another name since a merge.
    const parts = trackParts({ ...song, artist: 'Okn, Tide Pool', artists: [{ id: 2, name: 'Okon' }, { id: 5, name: 'Tide Pool' }] });
    expect(parts.map((p) => p.text).join('')).toBe('Okon, Tide Pool');
    expect(trackTargets({ ...song, artist_id: null }).map((a) => a.name)).toEqual(['Okon']);
  });

  it('has no page for nobody, a station or a podcast', () => {
    expect(trackTargets({ artist: null, album_artist: null })).toEqual([]);
    expect(nameParts('YouTube')).toEqual([{ text: 'YouTube' }]);
    expect(nameParts(null)).toEqual([]);
    expect(trackTargets({ ...song, artist_id: null, podcast: { show: 'Okon' } as never })).toEqual([]);
  });
});
