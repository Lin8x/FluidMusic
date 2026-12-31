// Downloads from YouTube, SoundCloud and other sites, run by yt-dlp on your
// server (server/src/downloader.rs). Off until an admin turns it on in
// Settings › Sources, after a one-time note about what you may download.

import { signal } from '@preact/signals';
import { ApiError, type Api, type DownloadJob, type DownloadTool, type PlaylistStart, type SongToGet } from './api';
import { logLookups } from './discovery';
import { api, refreshLibrary, showToast, type ToastAction } from './store';
import { sourceKey } from './owned';

export const dlTool = signal<DownloadTool | null>(null);
export const dlJobs = signal<DownloadJob[]>([]);
/** You stopped the downloads for now. Null on a server that can't do that. */
export const dlPaused = signal<boolean | null>(null);

/** Services whose results can be downloaded (Spotify is DRM-protected). */
export const DOWNLOADABLE = new Set(['youtube', 'soundcloud']);

let timer: ReturnType<typeof setTimeout> | null = null;
let seenDone = new Set<string>();
let started = false;

/** Reads the server's yt-dlp and downloads. An older server has neither. */
export async function loadSiteDownloads(a: Api | null | undefined): Promise<void> {
  if (!a) return;
  try {
    const r = await a.siteDownloads();
    const fresh = r.jobs.filter((j) => j.state === 'done' && !seenDone.has(j.id));
    // A download that finished since last time: show the new song.
    if (fresh.length && started) void refreshLibrary();
    started = true;
    seenDone = new Set(r.jobs.filter((j) => j.state === 'done').map((j) => j.id));
    // A slow answer for a library you've since left isn't about this one.
    if (api.value !== a) return;
    dlTool.value = r.tool;
    dlJobs.value = r.jobs;
    dlPaused.value = r.paused ?? null;
    if (!r.paused && r.jobs.some((j) => j.state === 'queued' || j.state === 'running')) poll(a);
  } catch {
    dlTool.value = null;
  }
}

function poll(a: Api): void {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    void loadSiteDownloads(a);
  }, 1500);
}

/** Stops the downloads for now, or goes on with them. The server remembers it, and the songs still to come. */
export async function pauseDownloads(a: Api, paused: boolean): Promise<void> {
  try {
    await a.pauseSiteDownloads(paused);
    dlPaused.value = paused;
    if (!paused) void loadSiteDownloads(a);
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That didn’t work');
  }
}

/** Asking for a download means go: the stopped ones go on too. */
const unpause = (a: Api) => void (dlPaused.value && pauseDownloads(a, false));

/** Starts every failed download again. */
export async function retryAllDownloads(a: Api): Promise<void> {
  try {
    await a.retrySiteDownloads();
    unpause(a);
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Those downloads didn’t start');
  }
  await loadSiteDownloads(a);
}

/** Starts a song's download without saying so. Null when the server didn't take it. */
export async function startQuietDownload(a: Api, url: string): Promise<DownloadJob | null> {
  try {
    const job = await a.startSiteDownload(url.trim(), false);
    dlJobs.value = [job, ...dlJobs.value.filter((j) => j.id !== job.id)];
    poll(a);
    return job;
  } catch {
    return null;
  }
}

/** Starts a download; the list shows its progress. */
export async function startSiteDownload(a: Api, url: string, video: boolean): Promise<boolean> {
  try {
    const job = await a.startSiteDownload(url.trim(), video);
    dlJobs.value = [job, ...dlJobs.value.filter((j) => j.id !== job.id)];
    unpause(a);
    showToast(job.duplicate ? `You already have “${job.title ?? 'this song'}”, so it wasn’t downloaded again` : video ? 'Downloading the video…' : 'Downloading the song…');
    poll(a);
    return true;
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That download didn’t start');
    return false;
  }
}

/** What the message says when a playlist's download starts. */
export function startedLine(r: Pick<PlaylistStart, 'title' | 'count' | 'already' | 'total'>): string {
  const name = r.title ? `“${r.title}”` : 'the playlist';
  const all = (r.total ?? 0) <= r.count;
  const todo = r.count - r.already;
  if (todo === 0) return `You already have ${all ? 'every song' : `the first ${r.count} songs`} in ${name}`;
  const skipped = r.already ? ` (${r.already} you already have are skipped)` : '';
  return `Downloading ${todo} song${todo === 1 ? '' : 's'} from ${name}${all ? '' : `, from its first ${r.count}`}${skipped}…`;
}

/**
 * Downloads every song of a playlist; songs you already have are skipped.
 * `then.started` runs before the message, whose button is `then.open`.
 */
export async function startPlaylistDownload(
  a: Api,
  url: string,
  video: boolean,
  then: { started?: (r: PlaylistStart) => void; open?: (r: PlaylistStart) => ToastAction | undefined } = {},
): Promise<boolean> {
  try {
    const r = await a.startPlaylistDownload(url.trim(), video);
    const ids = new Set(r.jobs.map((j) => j.id));
    dlJobs.value = [...r.jobs, ...dlJobs.value.filter((j) => !ids.has(j.id))];
    if (api.value === a) then.started?.(r);
    unpause(a);
    showToast(startedLine(r), then.open?.(r));
    poll(a);
    return true;
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That playlist didn’t start');
    return false;
  }
}

/** The most songs in one request (server downloader.rs, SONGS_MAX). */
export const SONGS_MAX = 1000;

/** What the message says when several songs start downloading. */
export function songsLine(count: number, already: number): string {
  if (!count) return already ? 'You already have those songs' : 'Those songs are already downloading';
  const skipped = already ? ` (${already} you already have ${already === 1 ? 'is' : 'are'} skipped)` : '';
  return `Downloading ${count.toLocaleString()} song${count === 1 ? '' : 's'}${skipped}…`;
}

/** Downloads several songs. The server finds the ones without a page, one by one. */
export async function startSongsDownload(a: Api, songs: SongToGet[], open?: ToastAction): Promise<boolean> {
  try {
    let [count, already] = [0, 0];
    for (let i = 0; i < songs.length; i += SONGS_MAX) {
      const r = await a.startSongsDownload(songs.slice(i, i + SONGS_MAX));
      logLookups(r.lookups, 'your server');
      // The server lists the newest first.
      if (api.value === a) dlJobs.value = [...r.jobs].reverse().concat(dlJobs.value);
      count += r.count;
      already += r.already;
    }
    unpause(a);
    showToast(songsLine(count, already), count ? open : undefined);
    poll(a);
    return true;
  } catch (e) {
    const old = e instanceof ApiError && (e.status === 404 || e.status === 405);
    showToast(old ? 'Your server needs an update before it can download several songs at once.' : e instanceof Error ? e.message : 'Those downloads didn’t start');
    return false;
  }
}

/** Stops every download still to come, or clears the failed ones. */
export async function removeSiteDownloads(a: Api, failed: boolean): Promise<void> {
  const gone = (j: DownloadJob) => (failed ? j.state === 'failed' : j.state === 'queued' || j.state === 'running');
  try {
    await a.removeSiteDownloads(failed);
    dlJobs.value = dlJobs.value.filter((j) => !gone(j));
    if (!failed) showToast('Took them off the list');
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Those downloads didn’t stop');
  }
}

/** Stops a download that hasn't finished, or takes a failed one off the list. */
export async function removeSiteDownload(a: Api, j: DownloadJob): Promise<void> {
  try {
    await a.removeSiteDownload(j.id);
    dlJobs.value = dlJobs.value.filter((x) => x.id !== j.id);
    if (j.state !== 'failed') showToast(`“${j.title ?? j.url}” won’t be downloaded`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That download didn’t stop');
  }
}

/** Starts a failed download again, in place of the failed one. */
export async function retrySiteDownload(a: Api, j: DownloadJob): Promise<void> {
  const w = j.wanted;
  const again = w && !j.url ? startSongsDownload(a, [{ title: w.title, artist: w.artist, ms: w.ms, page: w.page ?? undefined }]) : startSiteDownload(a, j.url, j.video);
  if (await again) await removeSiteDownload(a, j);
}

/**
 * What Your Library shows above your songs: the download running now, the ones
 * waiting in the order they'll run, then the ones that didn't work. Finished
 * ones are songs in the list by then. The server lists the newest first.
 */
export function pendingJobs(jobs: DownloadJob[]): DownloadJob[] {
  const of = (state: DownloadJob['state']) => jobs.filter((j) => j.state === state).reverse();
  return [...of('running'), ...of('queued'), ...of('failed')];
}

/** Whether a link is a playlist (a YouTube playlist, a SoundCloud set, a Bandcamp album…). */
export function looksLikePlaylist(s: string): boolean {
  try {
    const u = new URL(s.trim());
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host === 'youtu.be') return !!u.searchParams.get('list') || u.pathname.startsWith('/playlist');
    if (host.includes('soundcloud.com')) return u.pathname.includes('/sets/');
    if (host.endsWith('bandcamp.com')) return u.pathname.startsWith('/album/');
    return false;
  } catch {
    return false;
  }
}

/** The download of this page, if one was started. */
export function jobFor(url: string): DownloadJob | undefined {
  const k = sourceKey(url);
  return dlJobs.value.find((j) => j.url === url || (k && sourceKey(j.url) === k));
}

/** The download of a song from an artist's catalogue, started by its name. */
export const jobForPage = (page: string): DownloadJob | undefined => dlJobs.value.find((j) => j.wanted?.page === page);

/** A short line for a download in the list. */
export function jobLine(j: DownloadJob): string {
  switch (j.state) {
    case 'queued':
      return dlPaused.value ? 'Stopped' : 'Waiting…';
    case 'running':
      if (dlPaused.value) return 'Stopped';
      if (!j.url) return 'Finding it…';
      return j.progress > 0 ? `${Math.round(j.progress)}%` : 'Starting…';
    case 'done':
      return j.duplicate ? 'Already in your library, so it wasn’t downloaded again' : `Saved to ${j.path ?? 'your music'}`;
    case 'failed':
      return j.error ?? 'Didn’t work';
  }
}

/** Looks like a link someone pasted. */
export function looksLikeLink(s: string): boolean {
  try {
    const u = new URL(s.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname;
  } catch {
    return false;
  }
}
