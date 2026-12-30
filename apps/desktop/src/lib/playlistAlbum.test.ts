import { describe, expect, it } from 'vitest';
import type { Track } from './api';
import { albumArtist, albumRequest } from './playlistAlbum';
import type { Playlist } from './profiles';

const song = (id: number, ...names: string[]): Track =>
  ({ id, title: `Song ${id}`, artist: names.join(' & ') || null, artists: names.map((name, i) => ({ id: i + 1, name })) }) as Track;

describe('turning a playlist into an album', () => {
  it('is by the artist on every song, or various', () => {
    expect(albumArtist([song(1, 'Mira Vale'), song(2, 'Low Tide', 'Mira Vale')])).toBe('Mira Vale');
    expect(albumArtist([song(1, 'Mira Vale'), song(2, 'Low Tide')])).toBe('Various Artists');
    expect(albumArtist([song(1)])).toBe('Various Artists');
    expect(albumArtist([])).toBe('Various Artists');
  });

  it('says which online playlist it came from, with the songs still to come', () => {
    const url = 'https://www.youtube.com/playlist?list=PLabc';
    const p: Playlist = { id: 'p', name: 'Road trip', tracks: ['s|2', 's|1'], online: { url, server: 's', songs: [{ url: 'a', key: 's|1' }, { url: 'b' }] } };
    const list = [song(2, 'x'), song(1, 'x')];
    expect(albumRequest(p, list, ' Road trip ', 'x', 's')).toEqual({ title: 'Road trip', artist: 'x', tracks: [2, 1], url, pages: [{ url: 'a', track: 1 }, { url: 'b' }] });
    // Downloaded on another server: only the songs.
    expect(albumRequest(p, list, 'Road trip', 'x', 'other')).toEqual({ title: 'Road trip', artist: 'x', tracks: [2, 1] });
  });
});
