// Adding songs to an artist's page: credit songs you already have to the
// artist, or find their songs online that you don't have yet. Kept free of the
// UI so it can be tested; the same rules as Android's ArtistSongs.kt.
import type { ArtistRef } from './api';
import { songKey, songOf } from './owned';
import { fold } from './searchFilters';

/** A song's name for comparing: folded, with "(Live)", "[Remastered]", "- 2011 Remaster" and the like left out. */
export function bareTitle(title: string | null | undefined): string {
  return fold(title ?? '')
    .replace(/\s*[([].*?[)\]]\s*/g, ' ')
    .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo).*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whether a result is by the artist: their name is in its artist (or, for a video, its title). */
export function isBy(name: string, artist: string | null | undefined, title?: string | null): boolean {
  const n = bareTitle(name);
  if (!n) return false;
  const a = bareTitle(artist);
  if (a && (a === n || ` ${a} `.includes(` ${n} `))) return true;
  // YouTube often names the uploader something else and puts "Artist - Song" in the title.
  return title != null && ` ${bareTitle(title)} `.startsWith(` ${n} `);
}

/** Whether you already have this song: one of the artist's songs has the same name. */
export function alreadyHave(owned: (string | null | undefined)[], title: string | null | undefined): boolean {
  const t = bareTitle(title);
  if (!t) return false;
  return owned.some((o) => {
    const b = bareTitle(o);
    return !!b && (b === t || ` ${t} `.includes(` ${b} `));
  });
}

/** One row per song: the video, the audio and the lyric video of a song are one, and the first found stays. */
export function eachOnce<T extends { title: string; artist: string | null }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((h) => {
    const k = songKey(songOf(h.title, h.artist).title) || h.title;
    return !seen.has(k) && !!seen.add(k);
  });
}

/** Songs you could credit to the artist: not theirs yet, matching the typed words (in the title, artist or album). */
export function creditable<T extends { id: number; title: string | null; artist: string | null; artists?: ArtistRef[]; album: string | null }>(
  all: T[],
  name: string,
  words: string,
): T[] {
  // Only the exact name (any case) is already theirs: "Bjork" for "Björk" is worth fixing.
  const n = name.trim().toLowerCase();
  const w = fold(words).split(/\s+/).filter(Boolean);
  return all.filter((t) => {
    const by = t.artists?.length ? t.artists.map((a) => a.name) : [t.artist ?? ''];
    if (by.some((a) => a.trim().toLowerCase() === n)) return false;
    if (!w.length) return true;
    const hay = fold(`${t.title ?? ''} ${t.artist ?? ''} ${t.album ?? ''}`);
    return w.every((x) => hay.includes(x));
  });
}
