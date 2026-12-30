// Downloads from YouTube, SoundCloud and other sites, run by yt-dlp on your
// server (server/src/downloader.rs). Off until an admin turns it on in
// Settings › Sources, after a one-time note about what you may download.

import { signal } from '@preact/signals';
import type { Api, DownloadJob, DownloadTool, PlaylistStart } from './api';
import { api, refreshLibrary, showToast, type ToastAction } from './store';
import { sourceKey } from './owned';

export const dlTool = signal<DownloadTool | null>(null);
export const dlJobs = signal<DownloadJob[]>([]);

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
    if (r.jobs.some((j) => j.state === 'queued' || j.state === 'running')) poll(a);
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
    showToast(startedLine(r), then.open?.(r));
    poll(a);
    return true;
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That playlist didn’t start');
    return false;
  }
}

/** Stops a download that hasn't finished, or takes a failed one off the list. */
export async function removeSiteDownload(a: Api, j: DownloadJob): Promise<void> {
  try {
    await a.removeSiteDownload(j.id);
    dlJobs.value = dlJobs.value.filter((x) => x.id !== j.id);
    if (j.state !== 'failed') showToast('Download stopped');
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That download didn’t stop');
  }
}

/** Starts a failed download again, in place of the failed one. */
export async function retrySiteDownload(a: Api, j: DownloadJob): Promise<void> {
  if (await startSiteDownload(a, j.url, j.video)) await removeSiteDownload(a, j);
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

/** A short line for a download in the list. */
export function jobLine(j: DownloadJob): string {
  switch (j.state) {
    case 'queued':
      return 'Waiting…';
    case 'running':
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
