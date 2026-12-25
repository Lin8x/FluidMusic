// Hidden: everything kept out of your music, in one place. Two kinds of file
// end up here: ones you said aren't songs (a podcast episode, an audiobook, a
// voice memo or a sound; see fileKinds.ts, kept per profile) and files hidden
// from the library on the server (admin only; they stay on disk).
import { computed, signal } from '@preact/signals';
import type { BlockedSong, HiddenFile, Track } from './api';
import { FILE_KINDS, notMusic, setKind, type FileKind } from './fileKinds';
import { filterTracks } from './library';
import { inDecoy, trackKey, viewData } from './profiles';
import { api, conn, me, refreshLibrary, showToast, tracks } from './store';
import { trackTitle } from './format';

/** Whether this connection may hide files on the server. */
export const canHideFiles = computed(() => !inDecoy.value && (!!conn.value?.local || me.value?.role === 'admin'));

/** Files hidden on the server, or null before the first load. */
export const hiddenFiles = signal<HiddenFile[] | null>(null);

/** Deleted songs kept from coming back. */
export const blockedSongs = signal<BlockedSong[]>([]);

export async function loadHidden(): Promise<void> {
  const a = api.value;
  if (!a || !canHideFiles.value) {
    hiddenFiles.value = [];
    blockedSongs.value = [];
    return;
  }
  try {
    hiddenFiles.value = (await a.hidden()).hidden;
  } catch {
    // Older servers have no hidden list.
    hiddenFiles.value = [];
  }
  try {
    blockedSongs.value = (await a.blocked()).blocked;
  } catch {
    // Older servers can't delete songs.
    blockedSongs.value = [];
  }
}

/** Songs marked as something other than a song, with what they are. */
export const notSongs = computed<{ t: Track; kind: FileKind }[]>(() => {
  const off = notMusic.value;
  if (!off.size) return [];
  const kinds = viewData.value.kinds ?? {};
  return filterTracks(tracks.value)
    .filter((t) => off.has(trackKey(t)))
    .map((t) => ({ t, kind: kinds[trackKey(t)] as FileKind }));
});

/** How many files and deleted songs Hidden lists. */
export const hiddenCount = computed(() => notSongs.value.length + (hiddenFiles.value?.length ?? 0) + blockedSongs.value.length);

/** "Podcast episode" → "Podcast episodes", for the headings on the Hidden page. */
export const KIND_GROUPS: [Exclude<FileKind, 'song'>, string][] = FILE_KINDS.filter(([k]) => k !== 'song').map(([k, label]) => [
  k as Exclude<FileKind, 'song'>,
  k === 'sound' ? 'Sounds and other' : `${label}s`,
]);

/** Moves a song out of your music as [kind], or hides its file on the server for `hide`. */
export async function moveOutOfMusic(t: Track, kind: Exclude<FileKind, 'song'> | 'hide'): Promise<void> {
  if (kind !== 'hide') {
    setKind(t, kind);
    const label = FILE_KINDS.find(([k]) => k === kind)?.[1].toLowerCase() ?? kind;
    showToast(`${trackTitle(t)} is now a ${label}. Find it in Your Library › Hidden.`);
    return;
  }
  try {
    await api.value!.hide(t.id);
    await Promise.all([refreshLibrary(), loadHidden()]);
    showToast(`${trackTitle(t)} is hidden. The file is kept: put it back in Your Library › Hidden.`);
  } catch (e) {
    showToast((e as Error).message || "Couldn't hide it");
  }
}

/** Makes a marked song a song again. */
export function putBackSong(t: Track): void {
  setKind(t, 'song');
  showToast(`${trackTitle(t)} is back in your music`);
}

/** Lets a hidden file back into the library. */
export async function putBackFile(f: HiddenFile): Promise<void> {
  try {
    await api.value!.unhide(f.path);
    await Promise.all([refreshLibrary(), loadHidden()]);
    showToast(`${f.title || f.name} is back in your music`);
  } catch (e) {
    showToast((e as Error).message || "Couldn't put it back");
  }
}
