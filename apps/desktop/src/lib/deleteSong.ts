// Deleting songs for good: the file goes, not just its place in the library
// (that's hiding, see hidden.ts). It can't be undone, so every delete goes
// through the dialog in components/DeleteSong.tsx, which asks first and offers
// to keep the song from coming back.
import { signal } from '@preact/signals';
import { ApiError, type ArtistDetail, type BlockedSong, type HiddenFile, type Track } from './api';
import { removeDownloads } from './downloads';
import { artistNames, artistsOf } from './credits';
import { plural, trackTitle } from './format';
import { loadHidden } from './hidden';
import { infoTrack } from './info';
import { dropFromQueue } from './player';
import { api, refreshLibrary, showToast } from './store';

export interface DeleteAsk {
  title: string;
  artist: string | null;
  /** Set when it's an artist and everything by them. */
  all?: ArtistSongs;
  run: (block: boolean) => Promise<unknown>;
}

/** What deleting an artist takes with it. */
export interface ArtistSongs {
  count: number;
  /** Songs with other artists too: they go from those artists' pages as well. */
  shared: { title: string; others: string[] }[];
  /** Songs by others on this artist's albums. They stay, and so does the artist. */
  staying: number;
}

export function songsOfArtist(d: ArtistDetail): ArtistSongs {
  const albums = new Set(d.albums.map((a) => a.id));
  const onAlbums = d.tracks.filter((t) => t.album_id != null && albums.has(t.album_id)).length;
  return {
    count: d.tracks.length,
    shared: d.tracks
      .filter((t) => artistsOf(t).some((a) => a.id !== d.artist.id))
      .map((t) => ({ title: trackTitle(t), others: artistNames(t).filter((n) => n !== d.artist.name) })),
    staying: Math.max(0, d.albums.reduce((n, a) => n + a.track_count, 0) - onAlbums),
  };
}

/** The song the dialog is asking about, if it's open. */
export const deleteAsk = signal<DeleteAsk | null>(null);

/** Asks before deleting a song of the library. */
export function askDeleteSong(t: Track): void {
  deleteAsk.value = {
    title: trackTitle(t),
    artist: t.artist,
    run: async (block) => {
      const a = api.value!;
      await a.deleteSong(t.id, block);
      await letGo([t]);
    },
  };
}

/** Takes deleted songs out of the queue, the info panel and this device's downloads. */
async function letGo(list: Track[]): Promise<void> {
  const ids = list.map((t) => t.id);
  dropFromQueue(ids);
  if (infoTrack.value && ids.includes(infoTrack.value.id)) infoTrack.value = null;
  await removeDownloads(api.value!, list).catch(() => undefined);
}

/**
 * Asks before deleting an artist and every song by them. `onDeleted` hears
 * whether the artist is gone from the library.
 */
export async function askDeleteArtist(id: number, onDeleted: (gone: boolean) => void): Promise<void> {
  let d: ArtistDetail;
  try {
    // As the library is now, so the dialog names exactly what's deleted.
    d = await api.value!.artist(id);
  } catch (e) {
    return showToast((e as Error).message || "Couldn't load that artist");
  }
  if (!d.tracks.length) return showToast(`${d.artist.name} has no songs to delete`);
  const all = songsOfArtist(d);
  deleteAsk.value = {
    title: d.artist.name,
    artist: d.artist.name,
    all,
    run: async (block) => {
      const r = await api.value!.deleteSongs(
        d.tracks.map((t) => t.id),
        block,
      );
      const gone = new Set(r.deleted);
      await letGo(d.tracks.filter((t) => gone.has(t.id)));
      if (r.failed.length) {
        await Promise.all([refreshLibrary(), loadHidden()]);
        onDeleted(false);
        throw new Error(`Deleted ${gone.size} of ${plural(all.count, 'song')}. The rest couldn't be deleted: ${r.failed[0].error}`);
      }
      onDeleted(all.staying === 0);
    },
  };
}

/** Asks before deleting a file hidden from the library. */
export function askDeleteFile(f: HiddenFile): void {
  deleteAsk.value = { title: f.title || f.name, artist: f.artist, run: (block) => api.value!.deleteHidden(f.path, block) };
}

/** Deletes what the dialog asks about. Throws with a message to show when it can't. */
export async function confirmDelete(block: boolean): Promise<void> {
  const ask = deleteAsk.value;
  if (!ask) return;
  try {
    await ask.run(block);
  } catch (e) {
    // Servers from before this have no such address.
    if (e instanceof ApiError && e.status === 405) throw new Error('Your server is too old to delete songs. Update it first.');
    throw e;
  }
  deleteAsk.value = null;
  await Promise.all([refreshLibrary(), loadHidden()]);
  const what = ask.all ? `${plural(ask.all.count, 'song')} by ${ask.title}` : ask.title;
  const back = ask.all && ask.all.count > 1 ? "They won't come back unless you allow them" : "It won't come back unless you allow it";
  showToast(block ? `Deleted ${what}. ${back} in Your Library › Hidden.` : `Deleted ${what}`);
}

/** Lets a deleted song be added again. */
export async function allowAgain(b: BlockedSong): Promise<void> {
  try {
    await api.value!.unblock(b.id);
    await loadHidden();
    showToast(`${b.title || b.name} can be added again`);
  } catch (e) {
    showToast((e as Error).message || "Couldn't change that");
  }
}
