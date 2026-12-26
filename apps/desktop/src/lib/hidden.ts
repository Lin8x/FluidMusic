// Hidden: everything kept out of your music, in one place. Two kinds of file
// end up here: ones you said aren't songs (a podcast episode, an audiobook, a
// voice memo or a sound; see fileKinds.ts, kept per profile) and files hidden
// from the library on the server (admin only; they stay on disk). Recently
// deleted songs are here too, until their files are removed for good.
import { computed, signal } from '@preact/signals';
import { ApiError, type BlockedSong, type DeletedSong, type HiddenFile, type Track } from './api';
import { FILE_KINDS, notMusic, setKind, type FileKind } from './fileKinds';
import { plural, trackTitle } from './format';
import { filterTracks } from './library';
import { inDecoy, trackKey, viewData } from './profiles';
import { api, conn, me, refreshLibrary, showToast, tracks } from './store';

/** Whether this connection may hide files on the server. */
export const canHideFiles = computed(() => !inDecoy.value && (!!conn.value?.local || me.value?.role === 'admin'));

/** Files hidden on the server, or null before the first load. */
export const hiddenFiles = signal<HiddenFile[] | null>(null);

/** Deleted songs kept from coming back. */
export const blockedSongs = signal<BlockedSong[]>([]);

/** Deleted songs that can still be put back. */
export const deletedSongs = signal<DeletedSong[]>([]);

/** Whether this server keeps deleted songs for a while; null until it's known. */
export const keepsDeleted = signal<boolean | null>(null);

export async function loadHidden(): Promise<void> {
  const a = api.value;
  if (!a || !canHideFiles.value) {
    hiddenFiles.value = [];
    blockedSongs.value = [];
    deletedSongs.value = [];
    keepsDeleted.value = null;
    return;
  }
  await loadDeleted();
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

export async function loadDeleted(): Promise<void> {
  try {
    deletedSongs.value = (await api.value!.deleted()).deleted;
    keepsDeleted.value = true;
  } catch (e) {
    deletedSongs.value = [];
    // Older servers remove the file at once.
    keepsDeleted.value = e instanceof ApiError && (e.status === 404 || e.status === 405) ? false : null;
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
export const hiddenCount = computed(() => notSongs.value.length + (hiddenFiles.value?.length ?? 0) + blockedSongs.value.length + deletedSongs.value.length);

/** "Podcast episode" → "Podcast episodes", for the headings on the Hidden page. */
export const KIND_GROUPS: [Exclude<FileKind, 'song'>, string][] = FILE_KINDS.filter(([k]) => k !== 'song').map(([k, label]) => [
  k as Exclude<FileKind, 'song'>,
  k === 'sound' ? 'Sounds and other' : `${label}s`,
]);

/** Moves a song out of your music as [kind]. */
export function moveOutOfMusic(t: Track, kind: Exclude<FileKind, 'song'>): void {
  setKind(t, kind);
  const label = FILE_KINDS.find(([k]) => k === kind)?.[1].toLowerCase() ?? kind;
  showToast(`${trackTitle(t)} is now a ${label}. Find it in Your Library › Hidden.`, { label: 'Undo', run: () => putBackSong(t) });
}

/** The song the "Hide this song?" dialog is asking about, if it's open. */
export const hideAsk = signal<Track | null>(null);

/** Hides the song's file on the server, once the dialog was confirmed. Throws with a message to show when it can't. */
export async function hideSong(t: Track): Promise<void> {
  const { hidden } = await api.value!.hide(t.id);
  hideAsk.value = null;
  await Promise.all([refreshLibrary(), loadHidden()]);
  showToast(`${trackTitle(t)} is hidden. It's in Your Library › Hidden.`, { label: 'Undo', run: () => putBackFile(hidden) });
}

/** Puts deleted songs back in the library, with their likes and playlists. */
export async function restoreDeleted(ids: string[], what: string): Promise<void> {
  try {
    const { restored, failed } = await api.value!.restoreDeleted(ids);
    await Promise.all([refreshLibrary(), loadHidden()]);
    if (!failed.length) showToast(`${what} ${ids.length === 1 ? 'is' : 'are'} back in your music`);
    else if (!restored.length) showToast(`Couldn't put ${ids.length === 1 ? 'it' : 'them'} back: ${failed[0].error}`);
    else showToast(`${restored.length} of ${plural(ids.length, 'song')} are back. The rest couldn't be put back: ${failed[0].error}`);
  } catch (e) {
    showToast((e as Error).message || "Couldn't put it back");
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
