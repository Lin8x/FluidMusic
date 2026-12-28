// Saving a song that isn't in your library yet, from wherever you see it: the
// player bar, Now playing, Song info, a list or a song's menu. YouTube and
// SoundCloud songs go through the downloader (siteDownloads.ts); songs from
// free music sites and plugins are saved by the server straight away.
import { computed, signal } from '@preact/signals';
import { ApiError, type Track } from './api';
import { trackTitle } from './format';
import { visibleTracks } from './library';
import { ownedCopy, ownedIndex, sourceKey } from './owned';
import { inDecoy } from './profiles';
import { DOWNLOADABLE, dlJobs, dlTool, startSiteDownload } from './siteDownloads';
import { api, conn, me, refreshLibrary, showToast } from './store';

/** Only whoever manages the library can add songs to it. */
export const canManage = () => !inDecoy.value && (!!conn.value?.local || me.value?.role === 'admin');

/** Your songs, to tell which songs online you already have. */
const owned = computed(() => ownedIndex(visibleTracks.value));

/** Songs from free music sites being saved now, and the ones saved since the app opened. */
export const freeSaves = signal<ReadonlyMap<string, 'saving' | 'saved'>>(new Map());
function setFree(id: string, s: 'saving' | 'saved' | null): void {
  const next = new Map(freeSaves.value);
  if (s) next.set(id, s);
  else next.delete(id);
  freeSaves.value = next;
}

/** How a song online is saved, or null when it can't be (your own songs, radio, podcasts, Spotify). */
export function saveWay(t: Track): { by: 'site'; service: string; url: string } | { by: 'free'; id: string } | null {
  const e = t.external;
  if (!e) return null;
  // "yt-<video>" plays from YouTube; "info-<service>-<id>" is a search result shown in Song info.
  const service = e.id.startsWith('yt-') ? 'youtube' : e.id.match(/^info-([a-z]+)-/)?.[1];
  if (!service) return { by: 'free', id: e.id };
  return DOWNLOADABLE.has(service) && e.page ? { by: 'site', service, url: e.page } : null;
}

export type SaveState =
  | { is: 'new' | 'failed' | 'saved' | 'have' }
  /** The downloader is off; it can be turned on in Settings. */
  | { is: 'off' }
  | { is: 'saving'; pct: number };

/** Where saving this song stands, or null when there's nothing to offer. */
export function saveState(t: Track): SaveState | null {
  const way = saveWay(t);
  if (!way || !api.value || !canManage()) return null;
  let failed = false;
  if (way.by === 'free') {
    const s = freeSaves.value.get(way.id);
    if (s) return s === 'saving' ? { is: 'saving', pct: 0 } : { is: 'saved' };
  } else {
    // A saved video is not the song, so only the song's own download counts.
    const key = sourceKey(way.url);
    const j = dlJobs.value.find((x) => !x.video && (x.url === way.url || (!!key && sourceKey(x.url) === key)));
    if (j?.state === 'queued' || j?.state === 'running') return { is: 'saving', pct: Math.round(j.progress) };
    if (j?.state === 'done') return { is: j.duplicate ? 'have' : 'saved' };
    failed = j?.state === 'failed';
  }
  if (ownedCopy(owned.value, { url: t.external!.page, title: t.title, artist: t.artist, duration_ms: t.duration_ms })) return { is: 'have' };
  if (way.by === 'site' && !dlTool.value?.ready) return dlTool.value?.supported ? { is: 'off' } : null;
  return { is: failed ? 'failed' : 'new' };
}

/** Where a song online is from: "YouTube · Not saved", and only "YouTube" once it is saved. */
export function onlineFrom(t: Track): string {
  const e = t.external;
  if (!e) return '';
  const s = e.id.startsWith('yt-') ? saveState(t)?.is : null;
  return s === 'saved' || s === 'have' ? e.source : `${e.source} · ${e.license}`;
}

/** What a Save button says. */
export function saveLabel(s: SaveState): string {
  switch (s.is) {
    case 'new':
      return 'Save song';
    case 'failed':
      return 'Try saving again';
    case 'off':
      return 'Turn on downloads to save';
    case 'saving':
      return s.pct > 0 ? `Saving ${s.pct}%` : 'Saving…';
    case 'saved':
      return 'Saved';
    case 'have':
      return 'In your library';
  }
}

/** Saves a song online into your library. True once it's saved, or on its way. */
export async function saveSong(t: Track): Promise<boolean> {
  const way = saveWay(t);
  const a = api.value;
  if (!way || !a) return false;
  if (way.by === 'site') return startSiteDownload(a, way.url, false);
  if (freeSaves.value.has(way.id)) return true;
  setFree(way.id, 'saving');
  try {
    const r = await a.saveFound(way.id);
    setFree(way.id, 'saved');
    showToast(r.duplicate ? `“${trackTitle(t)}” is already in your library` : `Saved “${trackTitle(t)}” to your music folder`);
  } catch (e) {
    setFree(way.id, null);
    const st = e instanceof ApiError ? e.status : 0;
    showToast(
      st === 404
        ? 'That song’s link has expired. Search for it again to save it.'
        : st === 409
          ? 'Add a music folder first, in Settings › Library.'
          : `Couldn’t save “${trackTitle(t)}”: ${(e as Error)?.message || 'something went wrong'}`,
    );
    return false;
  }
  await refreshLibrary();
  return true;
}
