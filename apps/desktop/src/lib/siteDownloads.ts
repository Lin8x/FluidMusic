// Downloads from YouTube, SoundCloud and other sites, run by yt-dlp on your
// server (server/src/downloader.rs). Off until an admin turns it on in
// Settings › Sources, after a one-time note about what you may download.

import { signal } from '@preact/signals';
import type { Api, DownloadJob, DownloadTool } from './api';
import { refreshLibrary, showToast } from './store';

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

/** Starts a download; the list shows its progress. */
export async function startSiteDownload(a: Api, url: string, video: boolean): Promise<boolean> {
  try {
    const job = await a.startSiteDownload(url.trim(), video);
    dlJobs.value = [job, ...dlJobs.value.filter((j) => j.id !== job.id)];
    showToast(video ? 'Downloading the video…' : 'Downloading the song…');
    poll(a);
    return true;
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That download didn’t start');
    return false;
  }
}

/** A short line for a download in the list. */
export function jobLine(j: DownloadJob): string {
  switch (j.state) {
    case 'queued':
      return 'Waiting…';
    case 'running':
      return j.progress > 0 ? `${Math.round(j.progress)}%` : 'Starting…';
    case 'done':
      return j.duplicate ? 'Already in your library' : `Saved to ${j.path ?? 'your music'}`;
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
