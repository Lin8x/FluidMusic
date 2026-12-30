// Turning a playlist into an album. The server writes the album into the
// songs' own tags, so it's an album everywhere, and remembers the online
// playlist it came from: songs you save from that playlist later join the same
// album. The same rules as Android's PlaylistAlbum.kt and the iPhone's
// PlaylistAlbum.swift.
import { signal } from '@preact/signals';
import { ApiError, type PlaylistToAlbum, type Track } from './api';
import { artistNames } from './credits';
import { plural } from './format';
import { deletePlaylist, serverKey, type Playlist } from './profiles';
import { api, go, refreshLibrary, showToast } from './store';

/** The playlist the dialog is asking about, if it's open. */
export const albumAsk = signal<Playlist | null>(null);

/** Who the album is by: the artist every song has, or "Various Artists". */
export function albumArtist(list: Track[]): string {
  const [first, ...rest] = list.map(artistNames);
  return first?.find((n) => rest.every((names) => names.includes(n))) ?? 'Various Artists';
}

/** What the server needs to make the album. `list` holds the playlist's songs in the library. */
export function albumRequest(p: Playlist, list: Track[], title: string, artist: string, server: string): PlaylistToAlbum {
  const body: PlaylistToAlbum = { title: title.trim(), artist: artist.trim(), tracks: list.map((t) => t.id) };
  if (p.online?.server !== server) return body;
  const id = (key: string) => Number(key.slice(key.lastIndexOf('|') + 1));
  return { ...body, url: p.online.url, pages: p.online.songs.map((s) => (s.key ? { url: s.url, track: id(s.key) } : { url: s.url })) };
}

/** Makes the playlist an album, in place of the playlist, and opens it. Throws when it didn't work. */
export async function playlistToAlbum(p: Playlist, list: Track[], title: string, artist: string): Promise<void> {
  const a = api.value;
  if (!a) throw new Error("Can't reach the server");
  let r;
  try {
    r = await a.playlistToAlbum(albumRequest(p, list, title, artist, serverKey.value));
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 405)) throw new Error('Your server needs an update before it can turn playlists into albums.');
    throw e;
  }
  albumAsk.value = null;
  const putBack = deletePlaylist(p.id);
  await refreshLibrary(true);
  if (r.album.album_id != null) go({ name: 'album', id: r.album.album_id });
  showToast(`“${r.album.title}” is now an album with ${plural(r.count, 'song')}`, {
    label: 'Undo',
    run: () => {
      void (async () => {
        try {
          await a.undoPlaylistAlbum(r.album.id);
          putBack();
          await refreshLibrary(true);
          go({ name: 'playlist', id: p.id });
          showToast(`${p.name} is a playlist again`);
        } catch (e) {
          showToast(e instanceof Error ? e.message : 'Couldn’t undo it');
        }
      })();
    },
  });
}
