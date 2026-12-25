// Deleting songs for good: the file goes, not just its place in the library
// (that's hiding, see hidden.ts). It can't be undone, so every delete goes
// through the dialog in components/DeleteSong.tsx, which asks first and offers
// to keep the song from coming back.
import { signal } from '@preact/signals';
import { ApiError, type BlockedSong, type HiddenFile, type Track } from './api';
import { removeDownloads } from './downloads';
import { trackTitle } from './format';
import { loadHidden } from './hidden';
import { infoTrack } from './info';
import { dropFromQueue } from './player';
import { api, refreshLibrary, showToast } from './store';

export interface DeleteAsk {
  title: string;
  artist: string | null;
  run: (block: boolean) => Promise<unknown>;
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
      dropFromQueue(t.id);
      if (infoTrack.value?.id === t.id) infoTrack.value = null;
      // The copy kept on this device for offline goes too.
      await removeDownloads(a, [t]).catch(() => undefined);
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
  showToast(block ? `Deleted ${ask.title}. It won't come back unless you allow it in Your Library › Hidden.` : `Deleted ${ask.title}`);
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
