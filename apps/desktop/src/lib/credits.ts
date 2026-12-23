// Who a song is by. A song can have several artists ("Jamie Paige,
// Tobuscus") and belongs to each of them.
import type { ArtistRef, Track } from './api';

/** The song's artists you can open. Older servers only name the first one. */
export function artistsOf(t: Pick<Track, 'artist' | 'artist_id' | 'artists'>): ArtistRef[] {
  if (t.artists?.length) return t.artists;
  return t.artist_id != null ? [{ id: t.artist_id, name: t.artist ?? 'Unknown artist' }] : [];
}

/** The names of everyone the song is by (the album's artist when it has none). */
export function artistNames(t: Pick<Track, 'artist' | 'album_artist' | 'artists'>): string[] {
  if (t.artists?.length) return t.artists.map((a) => a.name);
  const name = t.artist ?? t.album_artist;
  return name ? [name] : [];
}

export function isByArtist(t: Pick<Track, 'artist' | 'artist_id' | 'artists'>, id: number | string): boolean {
  return artistsOf(t).some((a) => a.id === id);
}

export interface CreditPart {
  text: string;
  artist?: ArtistRef;
}

/** The song's artist line in parts, with the names that open an artist marked. */
export function creditParts(text: string, artists: ArtistRef[]): CreditPart[] {
  if (artists.length === 1) return [{ text, artist: artists[0] }];
  const out: CreditPart[] = [];
  let at = 0;
  for (const a of artists) {
    const i = text.indexOf(a.name, at);
    if (i < 0) continue;
    if (i > at) out.push({ text: text.slice(at, i) });
    out.push({ text: a.name, artist: a });
    at = i + a.name.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
