// The song info panel (Details, File, Lyrics, History).
import { signal } from '@preact/signals';
import type { Track } from './api';

export type InfoTab = 'details' | 'file' | 'lyrics' | 'history';
export const infoTrack = signal<Track | null>(null);
export const infoTab = signal<InfoTab>('details');

export function openInfo(t: Track, tab: InfoTab = 'details'): void {
  infoTrack.value = t;
  infoTab.value = tab;
}
