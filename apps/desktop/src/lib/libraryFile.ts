// Words for the library file (what the library knows about each song, kept
// with the music) and for songs added to a music folder.
import type { AddedSong, LibraryFileStatus } from './api';
import { plural } from './format';

/** File types the library reads, for the Add song files picker. */
export const SONG_TYPES = '.flac,.m4a,.mp3,.ogg,.opus,.wav,audio/*';

/** True for a file name the library can read. */
export const isSongName = (name: string) => /\.(flac|m4a|mp3|ogg|opus|wav)$/i.test(name);

/** "Saved 3 minutes ago" style, from Unix seconds. */
export function savedAgo(at: number | null, nowMs = Date.now()): string {
  if (!at) return 'Not saved yet';
  const s = Math.max(0, Math.round(nowMs / 1000 - at));
  if (s < 60) return 'Saved just now';
  if (s < 3600) return `Saved ${plural(Math.floor(s / 60), 'minute')} ago`;
  if (s < 86400) return `Saved ${plural(Math.floor(s / 3600), 'hour')} ago`;
  return `Saved ${new Date(at * 1000).toLocaleDateString()}`;
}

/** One line on what the library file holds. */
export function fileSummary(st: Pick<LibraryFileStatus, 'songs' | 'missing'>): string {
  const base = `Remembers ${plural(st.songs, 'song')}`;
  return st.missing ? `${base}, ${st.missing.toLocaleString()} of them not found right now` : base;
}

/** What happened after adding songs, for a toast. */
export function addedSummary(added: AddedSong[], failed: string[]): string {
  const fresh = added.filter((a) => !a.duplicate);
  const dup = added.length - fresh.length;
  const parts: string[] = [];
  if (fresh.length === 1) parts.push(`Added ${fresh[0].path}`);
  else if (fresh.length > 1) parts.push(`Added ${plural(fresh.length, 'song')}`);
  if (dup) parts.push(`${plural(dup, 'song')} ${dup === 1 ? 'was' : 'were'} already there`);
  if (failed.length) parts.push(`${plural(failed.length, 'file')} couldn’t be added`);
  return parts.join('. ') || 'Nothing added';
}
