// The library as the current mode may see it. In decoy mode (and while
// previewing it) only the albums chosen for decoy mode exist anywhere in the
// app: lists, search, artist pages and the queue.
import { computed } from '@preact/signals';
import type { Album, Artist, SearchResults, Track } from './api';
import { artistsOf } from './credits';
import { albums, artists, tracks } from './store';
import { trackKey, visibleAlbumIds } from './profiles';
import { notMusic } from './fileKinds';

export function albumVisible(id: number | null | undefined): boolean {
  const v = visibleAlbumIds.value;
  return v === null || (id != null && v.has(id));
}

export function filterTracks(list: Track[]): Track[] {
  const v = visibleAlbumIds.value;
  return v === null ? list : list.filter((t) => t.album_id != null && v.has(t.album_id));
}

export function filterAlbums(list: Album[]): Album[] {
  const v = visibleAlbumIds.value;
  return v === null ? list : list.filter((a) => v.has(a.id));
}

/** The music: what this mode may see, without files marked as not a song (see fileKinds.ts). */
export const visibleTracks = computed(() => {
  const off = notMusic.value;
  const list = filterTracks(tracks.value);
  return off.size ? list.filter((t) => !off.has(trackKey(t))) : list;
});
export const visibleAlbums = computed(() => filterAlbums(albums.value));

export function filterArtists(list: Artist[]): Artist[] {
  if (visibleAlbumIds.value === null) return list;
  const ids = new Set<number>();
  for (const t of visibleTracks.value) for (const a of artistsOf(t)) ids.add(a.id);
  for (const a of visibleAlbums.value) if (a.album_artist_id != null) ids.add(a.album_artist_id);
  return list.filter((a) => ids.has(a.id));
}

export const visibleArtists = computed(() => filterArtists(artists.value));

export function filterSearch(r: SearchResults): SearchResults {
  return { tracks: filterTracks(r.tracks), albums: filterAlbums(r.albums), artists: filterArtists(r.artists) };
}
