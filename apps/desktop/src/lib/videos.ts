// Music videos found next to your music on the server. Hidden in decoy mode.
import { computed, effect, signal } from '@preact/signals';
import type { Video } from './api';
import { inDecoy } from './profiles';
import { api, onLibraryLoaded } from './store';

export const videos = signal<Video[]>([]);
/** The video showing in the player overlay. */
export const watching = signal<Video | null>(null);

/** Videos the UI may show: none in decoy mode. */
export const visibleVideos = computed(() => (inDecoy.value ? [] : videos.value));

/** The video for each song that has one. */
export const videoByTrack = computed(() => {
  const m = new Map<number, Video>();
  for (const v of visibleVideos.value) if (v.track_id != null && !m.has(v.track_id)) m.set(v.track_id, v);
  return m;
});

export async function loadVideos(): Promise<void> {
  const a = api.value;
  if (!a) return;
  try {
    videos.value = await a.videos();
  } catch {
    // Older servers have no videos.
    videos.value = [];
  }
}

onLibraryLoaded.add(() => void loadVideos());

// Leaving the server, or going into decoy mode, closes any video.
effect(() => {
  if (!api.value || inDecoy.value) watching.value = null;
});
