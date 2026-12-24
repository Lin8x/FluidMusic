// Every artist has a page. One in your library opens with your songs; anyone
// else opens by name, with what can be found of theirs online. The names on a
// song each open their own page. The same rules as Android's ArtistPages.kt.
import { computed } from '@preact/signals';
import type { ArtistRef, Track } from './api';
import { splitCredit } from './browserlib/credits';
import { artistsOf } from './credits';
import { trackArtist } from './format';
import { infoTrack } from './info';
import { visibleArtists } from './library';
import { artistKey } from './owned';
import { go, overlay } from './store';
import { watching } from './videos';

/** An artist to open: by id when they're in your library, else by name. */
export type ArtistTarget = { id?: number | null; name: string };

/** A piece of a credit line: an artist's name to press, or the text between two of them. */
export interface NamePart {
  text: string;
  to?: ArtistTarget;
}

/** What a song says when it doesn't know who it's by, or names a service. */
const NOBODY = new Set(['unknown artist', 'various artists', 'youtube', 'unknown']);

/** An artist's name for comparing; one written only in symbols ("!!!") is compared as it is. */
const keyOf = (name: string) => artistKey(name) || name.trim().toLowerCase();

/** The name without what YouTube adds to an artist's channel. */
export const plainName = (name: string) => name.replace(/\s+-\s+Topic\s*$/i, '').replace(/(\S)VEVO\s*$/, '$1').trim();

const byName = computed(() => {
  const m = new Map<string, ArtistRef>();
  for (const a of visibleArtists.value) if (!m.has(keyOf(a.name))) m.set(keyOf(a.name), a);
  return m;
});
const known = computed(() => new Set(visibleArtists.value.map((a) => a.name.toLowerCase())));

/** The artist in your library with this name, if there is one. */
export const libraryArtist = (name: string): ArtistRef | undefined => byName.value.get(keyOf(plainName(name)));

/** The names in a credit like "Okon, Tide Pool feat. Salt Flats", each opening its own page. */
export function nameParts(text: string | null | undefined, artists: ArtistTarget[] = splitCredit(text ?? '', known.value).map((name) => ({ name }))): NamePart[] {
  if (!text) return [];
  if (NOBODY.has(text.trim().toLowerCase())) return [{ text }];
  if (artists.length === 1) return [{ text, to: artists[0] }];
  const out: NamePart[] = [];
  let at = 0;
  for (const a of artists) {
    const i = text.indexOf(a.name, at);
    // A name that isn't in the text as it's known (merged into another): list the artists instead.
    if (i < 0) return artists.flatMap((x, n) => [...(n ? [{ text: ', ' }] : []), { text: x.name, to: x }]);
    if (i > at) out.push({ text: text.slice(at, i) });
    out.push({ text: a.name, to: a });
    at = i + a.name.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

export type Credited = Pick<Track, 'artist' | 'album_artist'> & Partial<Pick<Track, 'artist_id' | 'artists' | 'radio' | 'podcast'>>;

/** A song's artist line in parts. A station or a podcast isn't by an artist. */
export function trackParts(t: Credited): NamePart[] {
  const text = trackArtist(t);
  if (t.radio || t.podcast) return [{ text }];
  const mine = artistsOf({ artist: t.artist, artist_id: t.artist_id ?? null, artists: t.artists });
  return mine.length ? nameParts(text, mine) : nameParts(text);
}

/** The artists of a song you can open, for its menu. */
export const trackTargets = (t: Credited): ArtistTarget[] => trackParts(t).flatMap((p) => (p.to ? [p.to] : []));

/** Opens an artist's page, closing whatever is over the page (Now playing, Song info, a video). */
export function openArtist(a: ArtistTarget): void {
  const name = plainName(a.name);
  const id = a.id ?? libraryArtist(name)?.id;
  overlay.value = null;
  infoTrack.value = null;
  watching.value = null;
  go(id != null ? { name: 'artist', id } : { name: 'artistNamed', artist: name });
}
