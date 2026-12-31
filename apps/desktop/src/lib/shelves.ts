// What Home and Your Library show, worked out from the library, your
// playlists and your listening history. Kept free of the UI so it can be
// tested, and so Home grows with the library: nothing, one song, a few songs
// or a big collection each get their own layout.
import type { Album, Artist, Track } from './api';
import { artistsOf } from './credits';
import type { HistoryEntry } from './history';
import type { Playlist } from './profiles';

/** How big the library is, which decides Home's layout. */
export type LibSize = 'empty' | 'one' | 'few' | 'many';

/** Up to this many songs, Home lists every song instead of shelves. */
export const FEW_SONGS = 12;

export function libSize(songs: number): LibSize {
  if (songs <= 0) return 'empty';
  if (songs === 1) return 'one';
  if (songs < FEW_SONGS) return 'few';
  return 'many';
}

export type ItemKind = 'liked' | 'playlist' | 'album' | 'artist' | 'song';

/** One thing in Your Library or a Home tile: Liked songs, a playlist, an album, an artist or a song. */
export interface LibItem {
  kind: ItemKind;
  /** Unique across kinds, e.g. `album:12`. */
  key: string;
  /** The id for routing: album, artist or song id, or the playlist id. */
  id: number | string;
  title: string;
  /** The line under the title, e.g. "Album · Harbor Lights". */
  sub: string;
  /** Who a song or album is by, to open their pages from the line under the title. */
  by?: Pick<Track, 'artist' | 'artist_id' | 'artists' | 'album_artist'>;
  /** Who made it, for the Creator sort. */
  creator: string;
  /** A track whose cover stands for it. */
  coverTrack: number | null;
  /** Larger is newer: the newest song id in it (ids grow as songs are added); playlists keep their list order. */
  added: number;
  /** When something in it was last played (ms), or 0. */
  played: number;
  /** Songs in it, when known. */
  count: number;
}

export interface LibInput {
  albums: Album[];
  artists: Artist[];
  tracks: Track[];
  playlists: Playlist[];
  /** Songs of a playlist that play from somewhere else, or the service whose player it plays in. */
  elsewhere?: (p: Playlist) => { songs: number; service?: string };
  /** Liked songs, resolved to this server's tracks. */
  liked: Track[];
  /** Resolves a playlist's track keys to tracks. */
  resolve: (keys: string[]) => Track[];
  history: HistoryEntry[];
  /** Show the Liked songs entry even when it's empty (not in decoy mode or a preview). */
  showLiked: boolean;
}

/** When each song, album and artist was last played, from the history (newest first). */
export function lastPlayed(history: HistoryEntry[], tracks: Track[]) {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const song = new Map<number, number>();
  const album = new Map<number, number>();
  const artist = new Map<number, number>();
  for (const e of history) {
    if (e.track_id == null) continue;
    const t = byId.get(e.track_id);
    if (!t) continue;
    if (!song.has(t.id)) song.set(t.id, e.at);
    if (t.album_id != null && !album.has(t.album_id)) album.set(t.album_id, e.at);
    for (const a of artistsOf(t)) if (!artist.has(a.id)) artist.set(a.id, e.at);
  }
  return { song, album, artist };
}

const songCount = (n: number) => `${n} ${n === 1 ? 'song' : 'songs'}`;

/**
 * Everything Your Library lists. An album shows once you have at least two of
 * its songs, and then stands for them; a single song from an album is listed as
 * that song, so one song never looks like an album.
 */
export function libraryItems(i: LibInput): LibItem[] {
  const lp = lastPlayed(i.history, i.tracks);
  const inAlbum = new Map<number, number>();
  for (const t of i.tracks) if (t.album_id != null) inAlbum.set(t.album_id, (inAlbum.get(t.album_id) ?? 0) + 1);
  const isAlbum = (id: number | null | undefined) => id != null && (inAlbum.get(id) ?? 0) >= 2;
  const out: LibItem[] = [];
  const maxOf = (ts: Track[]) => ts.reduce((m, t) => Math.max(m, lp.song.get(t.id) ?? 0), 0);
  if (i.showLiked || i.liked.length) {
    out.push({
      kind: 'liked',
      key: 'liked',
      id: 'liked',
      title: 'Liked songs',
      sub: `Playlist · ${songCount(i.liked.length)}`,
      creator: '',
      coverTrack: null,
      added: Number.MAX_SAFE_INTEGER,
      played: maxOf(i.liked),
      count: i.liked.length,
    });
  }
  i.playlists.forEach((p, n) => {
    const ts = i.resolve(p.tracks);
    const more = i.elsewhere?.(p);
    const count = ts.length + (more?.songs ?? 0);
    out.push({
      kind: 'playlist',
      key: `playlist:${p.id}`,
      id: p.id,
      title: p.name,
      sub: `Playlist · ${more?.service ?? songCount(count)}`,
      creator: '',
      coverTrack: ts[0]?.id ?? null,
      // Newer playlists are added at the end of the list.
      added: 1e12 + n,
      played: maxOf(ts),
      count,
    });
  });
  // Track ids grow as songs are added, so an album's newest song dates it.
  const newestInAlbum = new Map<number, number>();
  for (const t of i.tracks) if (t.album_id != null) newestInAlbum.set(t.album_id, Math.max(newestInAlbum.get(t.album_id) ?? 0, t.id));
  for (const a of i.albums) {
    if (!isAlbum(a.id)) continue;
    out.push({
      kind: 'album',
      key: `album:${a.id}`,
      id: a.id,
      title: a.title,
      sub: `Album · ${a.album_artist ?? 'Unknown artist'}`,
      by: { artist: a.album_artist, artist_id: a.album_artist_id, album_artist: null },
      creator: a.album_artist ?? '',
      coverTrack: a.cover_track_id,
      added: newestInAlbum.get(a.id) ?? a.cover_track_id ?? 0,
      played: lp.album.get(a.id) ?? 0,
      count: a.track_count,
    });
  }
  const artistCover = new Map<number, number>();
  for (const a of i.albums) if (a.album_artist_id != null && a.cover_track_id != null && !artistCover.has(a.album_artist_id)) artistCover.set(a.album_artist_id, a.cover_track_id);
  for (const t of i.tracks) for (const a of artistsOf(t)) if (!artistCover.has(a.id)) artistCover.set(a.id, t.id);
  const newestByArtist = new Map<number, number>();
  for (const t of i.tracks) for (const a of artistsOf(t)) newestByArtist.set(a.id, Math.max(newestByArtist.get(a.id) ?? 0, t.id));
  for (const a of i.artists) {
    out.push({
      kind: 'artist',
      key: `artist:${a.id}`,
      id: a.id,
      title: a.name,
      sub: 'Artist',
      creator: a.name,
      coverTrack: artistCover.get(a.id) ?? null,
      added: newestByArtist.get(a.id) ?? 0,
      played: lp.artist.get(a.id) ?? 0,
      count: a.track_count,
    });
  }
  for (const t of i.tracks) {
    if (isAlbum(t.album_id)) continue;
    out.push(songItem(t, lp.song.get(t.id) ?? 0));
  }
  return out;
}

export function songItem(t: Track, played = 0): LibItem {
  const artist = t.artist ?? t.album_artist ?? 'Unknown artist';
  return {
    kind: 'song',
    key: `song:${t.id}`,
    id: t.id,
    title: t.title ?? 'Unknown song',
    sub: `Song · ${artist}`,
    by: { artist: t.artist, artist_id: t.artist_id, artists: t.artists, album_artist: t.album_artist },
    creator: artist,
    coverTrack: t.id,
    added: t.id,
    played,
    count: 1,
  };
}

/** The filter chips of Your Library. */
export type LibFilter = 'all' | 'playlists' | 'albums' | 'artists' | 'songs';
export type LibSort = 'recents' | 'added' | 'alpha' | 'creator';

export const SORT_LABELS: Record<LibSort, string> = {
  recents: 'Recents',
  added: 'Recently added',
  alpha: 'Alphabetical',
  creator: 'Creator',
};

const KIND_FOR: Record<Exclude<LibFilter, 'all'>, ItemKind[]> = {
  playlists: ['liked', 'playlist'],
  albums: ['album'],
  artists: ['artist'],
  songs: ['song'],
};

/** Which chips to offer: only kinds the library has, so a small library isn't a row of empty filters. */
export function availableFilters(items: LibItem[], songCount: number): Exclude<LibFilter, 'all'>[] {
  const has = (k: ItemKind[]) => items.some((x) => k.includes(x.kind));
  const out: Exclude<LibFilter, 'all'>[] = [];
  if (has(KIND_FOR.playlists)) out.push('playlists');
  if (has(KIND_FOR.albums)) out.push('albums');
  if (has(KIND_FOR.artists)) out.push('artists');
  if (songCount > 0) out.push('songs');
  return out;
}

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

export function filterItems(items: LibItem[], filter: LibFilter, query = ''): LibItem[] {
  const q = fold(query.trim());
  return items.filter(
    (x) =>
      (filter === 'all' || filter === 'songs' || KIND_FOR[filter].includes(x.kind)) &&
      (!q || fold(x.title).includes(q) || fold(x.creator).includes(q)),
  );
}

/**
 * A playlist's play time is a guess (the history doesn't say where a song was
 * played from), so on a tie the album or song that was played comes first.
 */
const direct = (x: LibItem) => (x.kind === 'album' || x.kind === 'song' ? 0 : 1);

/** Liked songs stays pinned on top, like a pinned playlist. */
export function sortItems(items: LibItem[], sort: LibSort): LibItem[] {
  const alpha = (a: LibItem, b: LibItem) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  const by: Record<LibSort, (a: LibItem, b: LibItem) => number> = {
    recents: (a, b) => b.played - a.played || direct(a) - direct(b) || b.added - a.added || alpha(a, b),
    added: (a, b) => b.added - a.added || alpha(a, b),
    alpha,
    creator: (a, b) => (a.creator || '￿').localeCompare(b.creator || '￿', undefined, { sensitivity: 'base' }) || alpha(a, b),
  };
  const pinned = items.filter((x) => x.kind === 'liked');
  return [...pinned, ...items.filter((x) => x.kind !== 'liked').sort(by[sort])];
}

/** Songs for the Songs chip, in the chosen order. */
export function sortSongs(tracks: Track[], sort: LibSort, history: HistoryEntry[], query = ''): Track[] {
  const q = fold(query.trim());
  const lp = lastPlayed(history, tracks).song;
  const title = (t: Track) => t.title ?? '';
  const artist = (t: Track) => t.artist ?? t.album_artist ?? '￿';
  const list = q ? tracks.filter((t) => fold(title(t)).includes(q) || fold(artist(t)).includes(q) || fold(t.album ?? '').includes(q)) : [...tracks];
  const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  return list.sort((a, b) =>
    sort === 'recents'
      ? (lp.get(b.id) ?? 0) - (lp.get(a.id) ?? 0) || b.id - a.id
      : sort === 'added'
        ? b.id - a.id
        : sort === 'alpha'
          ? cmp(title(a), title(b))
          : cmp(artist(a), artist(b)) || cmp(title(a), title(b)),
  );
}

/**
 * Home's tiles at the top: up to `max` things to get back to, most recently
 * played first, then the newest. A small library fills them with what it has.
 */
export function homeTiles(items: LibItem[], max = 8): LibItem[] {
  // Artists live in their own shelf; a tile per artist would crowd out albums.
  const pool = items.filter((x) => x.kind !== 'artist' && !(x.kind === 'liked' && x.count === 0));
  return pool
    .sort((a, b) => b.played - a.played || (a.played ? direct(a) - direct(b) : 0) || (a.kind === 'liked' ? -1 : b.kind === 'liked' ? 1 : b.added - a.added))
    .slice(0, max);
}

/** "Jump back in": albums, playlists and loose songs played lately, newest first. */
export function jumpBackIn(items: LibItem[], max = 12): LibItem[] {
  return items
    .filter((x) => x.played > 0 && x.kind !== 'artist')
    .sort((a, b) => b.played - a.played || direct(a) - direct(b))
    .slice(0, max);
}

/** Artists you play most (by plays in the history), then the ones with the most songs. */
export function topArtists(items: LibItem[], history: HistoryEntry[], tracks: Track[], max = 12): LibItem[] {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const plays = new Map<number, number>();
  for (const e of history) {
    const t = e.track_id != null ? byId.get(e.track_id) : undefined;
    if (t) for (const a of artistsOf(t)) plays.set(a.id, (plays.get(a.id) ?? 0) + 1);
  }
  return items
    .filter((x) => x.kind === 'artist')
    .sort((a, b) => (plays.get(b.id as number) ?? 0) - (plays.get(a.id as number) ?? 0) || b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, max);
}
