// "What is this?": you can say a file is a song, a podcast, an audiobook, a
// voice memo or a sound. Only songs are music: the rest stay out of Home, mixes
// and the music library, and are listed in Settings › Library to change back.
import { computed } from '@preact/signals';
import type { Track } from './api';
import { trackKey, updateData, viewData } from './profiles';

export const FILE_KINDS = [
  ['song', 'Song'],
  ['podcast', 'Podcast episode'],
  ['audiobook', 'Audiobook'],
  ['memo', 'Voice memo'],
  ['sound', 'Sound or other'],
] as const;
export type FileKind = (typeof FILE_KINDS)[number][0];

export const kindName = (k: string) => FILE_KINDS.find(([v]) => v === k)?.[1] ?? 'Song';

/** Track keys marked as something other than a song. */
export const notMusic = computed(() => new Set(Object.entries(viewData.value.kinds ?? {}).filter(([, k]) => k !== 'song').map(([key]) => key)));

export function kindOf(t: Pick<Track, 'id'>): FileKind {
  return ((viewData.value.kinds ?? {})[trackKey(t)] as FileKind) ?? 'song';
}

export function setKind(t: Pick<Track, 'id'>, k: FileKind): void {
  const key = trackKey(t);
  updateData((d) => {
    const kinds = { ...(d.kinds ?? {}) };
    if (k === 'song') delete kinds[key];
    else kinds[key] = k;
    return { ...d, kinds };
  });
}
