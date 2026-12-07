// Turns what the server matched from another service's export into
// playlists and likes in the profile. Only songs found in your library are
// added; the rest are listed so you can see what's missing.
import type { ImportItem, ImportResult } from './api';
import type { Playlist, ProfileData } from './profiles';

export interface ImportChoice {
  /** One per playlist in the result: import it or not. */
  playlists: boolean[];
  likes: boolean;
}

export interface ImportSummary {
  playlists: number;
  songs: number;
  likes: number;
  /** What wasn't found, per list ("Liked songs" for likes). */
  missing: { list: string; items: ImportItem[] }[];
}

export const matched = (items: ImportItem[]) => items.filter((i) => i.track_id != null);

/**
 * Adds the chosen playlists (matched songs only, in order, without repeats)
 * and likes to `d`. `server` is the key tracks are stored under (see trackKey).
 */
export function applyImport(
  d: ProfileData,
  r: ImportResult,
  server: string,
  choice: ImportChoice,
  newId: () => string,
  likesName = 'Liked songs',
): { data: ProfileData; summary: ImportSummary } {
  const key = (id: number) => `${server}|${id}`;
  const summary: ImportSummary = { playlists: 0, songs: 0, likes: 0, missing: [] };
  const playlists: Playlist[] = [...d.playlists];
  r.playlists.forEach((p, i) => {
    if (!choice.playlists[i]) return;
    const keys = [...new Set(matched(p.items).map((x) => key(x.track_id!)))];
    const miss = p.items.filter((x) => x.track_id == null);
    if (miss.length) summary.missing.push({ list: p.name, items: miss });
    if (!keys.length) return;
    playlists.push({ id: newId(), name: p.name.trim() || 'Imported playlist', tracks: keys });
    summary.playlists++;
    summary.songs += keys.length;
  });
  let likes = d.likes;
  if (choice.likes && r.likes.length) {
    const have = new Set(d.likes);
    const add = [...new Set(matched(r.likes).map((x) => key(x.track_id!)))].filter((k) => !have.has(k));
    likes = [...add, ...d.likes];
    summary.likes = add.length;
    const miss = r.likes.filter((x) => x.track_id == null);
    if (miss.length) summary.missing.push({ list: likesName, items: miss });
  }
  return { data: { ...d, playlists, likes }, summary };
}
