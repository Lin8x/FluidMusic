// The browser library's index: songs, albums and artists built from scanned
// files, answering the same JSON calls a FluidMusic server does. Pure code
// (no browser storage), so it's easy to test.
import type { Album, AlbumDetail, Artist, ArtistDetail, SearchResults, Stats, Track } from '../api';
import { knownArtists, splitCredit } from './credits';
import { isByArtist } from '../credits';
import { findRows } from '../matchScore';
import type { Tags } from './tags';

export interface FileRef {
  /** The source (a picked folder, or the files imported into this browser). */
  source: string;
  /** Path inside the source, folder names then the file name. */
  path: string[];
}

export interface Index {
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  files: Record<number, FileRef>;
  /** Album id → where its cover is: an embedded picture (track id) or an image file. */
  covers: Record<number, { track?: number; file?: FileRef }>;
  /** Stable id of this browser library (likes and playlists are keyed by it). */
  id: string;
  scanned_at: number;
}

/** A stable positive 31-bit id from text (FNV-1a), so ids survive rescans. */
export function stableId(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 1) || 1;
}

export interface Scanned {
  file: FileRef;
  tags: Tags;
  /** A cover.jpg/folder.jpg (or similar) next to the file. */
  folderCover?: FileRef;
}

/** Builds the index from scanned files. */
export function buildIndex(items: Scanned[], id: string, now = Date.now()): Index {
  const tracks: Track[] = [];
  const files: Record<number, FileRef> = {};
  const albums = new Map<number, Album>();
  const artists = new Map<number, Artist & { albums: Set<number> }>();
  const covers: Index['covers'] = {};
  const artist = (name: string) => {
    const aid = stableId('artist|' + name.toLowerCase());
    if (!artists.has(aid)) artists.set(aid, { id: aid, name, album_count: 0, track_count: 0, albums: new Set() });
    return artists.get(aid)!;
  };
  const known = knownArtists(new Set(items.flatMap((x) => [x.tags.artist, x.tags.album_artist]).filter((x) => x !== null)));
  for (const it of items) {
    const t = it.tags;
    const tid = stableId(it.file.source + '/' + it.file.path.join('/'));
    if (files[tid]) continue;
    files[tid] = it.file;
    const by = t.artist ? splitCredit(t.artist, known).map(artist) : [];
    // No album artist: the song's first artist, so a song with a guest stays on the album.
    const albumArtistName = t.album_artist ?? by[0]?.name ?? null;
    let albumId: number | null = null;
    if (t.album) {
      const aa = albumArtistName ? artist(splitCredit(albumArtistName, known)[0]) : null;
      albumId = stableId('album|' + (albumArtistName ?? '').toLowerCase() + '|' + t.album.toLowerCase());
      const al = albums.get(albumId) ?? {
        id: albumId,
        title: t.album,
        album_artist: albumArtistName,
        album_artist_id: aa?.id ?? null,
        year: t.year,
        track_count: 0,
        duration_ms: 0,
        cover_track_id: tid,
      };
      al.track_count += 1;
      al.duration_ms += t.duration_ms;
      al.year = al.year ?? t.year;
      albums.set(albumId, al);
      aa?.albums.add(albumId);
      if (!covers[albumId] && t.picture) covers[albumId] = { track: tid };
      if (!covers[albumId] && it.folderCover) covers[albumId] = { file: it.folderCover };
    }
    for (const a of new Set(by)) a.track_count += 1;
    tracks.push({
      id: tid,
      album_id: albumId,
      artist_id: by[0]?.id ?? null,
      artists: [...new Set(by)].map((a) => ({ id: a.id, name: a.name })),
      title: t.title,
      artist: t.artist,
      album: t.album,
      album_artist: t.album_artist ?? (t.album ? albumArtistName : null),
      track_no: t.track_no,
      disc_no: t.disc_no,
      year: t.year,
      genre: t.genre,
      duration_ms: t.duration_ms,
      codec: t.codec,
      sample_rate: t.sample_rate,
      bit_depth: t.bit_depth,
      bitrate: t.bitrate,
      gain_track: t.gain_track,
      gain_album: t.gain_album,
    });
  }
  const order = (a: Track, b: Track) =>
    (a.album_artist ?? '').localeCompare(b.album_artist ?? '', undefined, { sensitivity: 'base' }) ||
    (a.album ?? '').localeCompare(b.album ?? '', undefined, { sensitivity: 'base' }) ||
    (a.disc_no ?? 0) - (b.disc_no ?? 0) ||
    (a.track_no ?? 0) - (b.track_no ?? 0) ||
    (a.title ?? '').localeCompare(b.title ?? '');
  tracks.sort(order);
  for (const al of albums.values()) al.cover_track_id = covers[al.id]?.track ?? tracks.find((t) => t.album_id === al.id)?.id ?? null;
  const artistList: Artist[] = [...artists.values()].map(({ albums: a, ...rest }) => ({ ...rest, album_count: a.size }));
  return {
    tracks,
    albums: [...albums.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })),
    artists: artistList.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    files,
    covers,
    id,
    scanned_at: now,
  };
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const notHere = () => json({ error: 'This needs a FluidMusic server. Add one in Settings › Servers.' }, 404);

/** Answers a server API path from the index. */
export function answer(ix: Index, method: string, path: string, name = 'This browser'): Response {
  const u = new URL(path, 'http://local');
  const p = u.pathname.replace(/^.*\/api\//, '/api/');
  const q = (k: string) => u.searchParams.get(k);
  if (method === 'GET') {
    if (p === '/api/health') return json({ ok: true, id: ix.id, name, version: __APP_VERSION__, onion_address: null, transcoding: false });
    if (p === '/api/me') return json({ id: 1, name: 'you', role: 'admin', created_at: 0, last_used_at: null });
    if (p === '/api/stats') {
      const s: Stats = { tracks: ix.tracks.length, albums: ix.albums.length, artists: ix.artists.length, duration_ms: ix.tracks.reduce((n, t) => n + t.duration_ms, 0) };
      return json(s);
    }
    if (p === '/api/tracks') {
      const limit = Number(q('limit') ?? 5000), offset = Number(q('offset') ?? 0);
      return json(ix.tracks.slice(offset, offset + limit));
    }
    let m = /^\/api\/tracks\/(\d+)$/.exec(p);
    if (m) {
      const t = ix.tracks.find((x) => x.id === Number(m![1]));
      return t ? json(t) : json({ error: 'track not found' }, 404);
    }
    if (p === '/api/albums') return json(ix.albums);
    m = /^\/api\/albums\/(\d+)$/.exec(p);
    if (m) {
      const album = ix.albums.find((a) => a.id === Number(m![1]));
      if (!album) return json({ error: 'album not found' }, 404);
      const d: AlbumDetail = { album, tracks: ix.tracks.filter((t) => t.album_id === album.id) };
      return json(d);
    }
    if (p === '/api/artists') return json(ix.artists);
    m = /^\/api\/artists\/(\d+)$/.exec(p);
    if (m) {
      const artist = ix.artists.find((a) => a.id === Number(m![1]));
      if (!artist) return json({ error: 'artist not found' }, 404);
      const tracks = ix.tracks.filter((t) => isByArtist(t, artist.id) || ix.albums.find((a) => a.id === t.album_id)?.album_artist_id === artist.id);
      const d: ArtistDetail = { artist, albums: ix.albums.filter((a) => a.album_artist_id === artist.id), tracks };
      return json(d);
    }
    if (p === '/api/search') {
      const s = q('q') ?? '';
      const limit = Number(q('limit') ?? 30);
      const find = (typos: boolean): SearchResults => ({
        tracks: findRows(ix.tracks, s, (t) => ({ title: t.title, artist: t.artist, more: t.album }), typos).slice(0, limit),
        albums: findRows(ix.albums, s, (a) => ({ title: a.title, artist: a.album_artist }), typos).slice(0, limit),
        artists: findRows(ix.artists, s, (a) => ({ title: a.name }), typos).slice(0, limit),
      });
      let r = find(false);
      // Typos only count when nothing is spelled that way, as on the server.
      if (!r.tracks.length && !r.albums.length && !r.artists.length) r = find(true);
      return json(r);
    }
    if (p === '/api/players') return json([]);
  }
  return notHere();
}
