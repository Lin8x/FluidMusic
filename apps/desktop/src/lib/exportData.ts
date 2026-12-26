// "Export everything": this profile's data as one open JSON file. Only the
// normal mode's data: decoy mode never exports, and the decoy's data is never
// included. Secrets (the ListenBrainz token, sync and backup keys) stay out.
import type { Track } from './api';
import type { ProfileData } from './profiles';

export interface ExportSong {
  /** How FluidMusic refers to the song: `<server id>|<track id>`. */
  key: string;
  title: string | null;
  artist: string | null;
  album: string | null;
}

export function buildExport(d: ProfileData, library: Track[], profile: string, now = new Date()) {
  const byKeyId = new Map(library.map((t) => [t.id, t]));
  const song = (key: string): ExportSong => {
    const id = Number(key.slice(key.lastIndexOf('|') + 1));
    const t = byKeyId.get(id);
    return { key, title: t?.title ?? null, artist: t?.artist ?? t?.album_artist ?? null, album: t?.album ?? null };
  };
  const { listenbrainzToken: _token, ...settings } = d.settings;
  void _token;
  return {
    kind: 'fluidmusic-export',
    version: 1,
    exported_at: now.toISOString(),
    profile,
    settings,
    likes: d.likes.map(song),
    playlists: d.playlists.map((p) => ({ name: p.name, songs: p.tracks.map(song) })),
    history: d.history ?? [],
    searches: d.searches ?? [],
    stations: d.stations ?? [],
    podcasts: d.podcasts ?? [],
    episodes: d.episodes ?? {},
  };
}

/** Saves text as a download (the web app and the desktop app's web view). */
export function downloadText(name: string, text: string, type = 'application/json'): void {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function exportFileName(now = new Date()): string {
  const d = (n: number) => String(n).padStart(2, '0');
  return `fluidmusic-export-${now.getFullYear()}-${d(now.getMonth() + 1)}-${d(now.getDate())}.json`;
}
