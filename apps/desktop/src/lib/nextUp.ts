// What plays when the queue runs out, so Next always has a song: similar
// songs you already have, a new one downloaded in the background, or the
// queue again from the start. Each can be turned off in Settings › Playback ›
// When the songs run out. The same rules as Android's NextUp.kt and the
// iPhone app's NextUp.swift.
import { effect } from '@preact/signals';
import type { ExternalHit, Track } from './api';
import { artistNames } from './credits';
import { logLookups } from './discovery';
import { visibleTracks } from './library';
import { internet } from './net';
import { ownedCopy, ownedIndex, sourceKey } from './owned';
import { inDecoy, trackKey, viewData } from './profiles';
import { pickFor } from './recommend';
import { externalRequest } from './services';
import { dlJobs, dlTool, loadSiteDownloads, startQuietDownload } from './siteDownloads';
import { api, conn, me, settings, tracks } from './store';

const genreOf = (t: Pick<Track, 'genre'>) => t.genre?.split(/[,;/]/)[0].trim().toLowerCase() || null;

function shuffle<T>(list: T[]): T[] {
  const x = [...list];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

/**
 * Songs you have to go on with after `t`, best first: the same artist or
 * genre from a playlist `t` is in, then from the whole library, then the rest
 * of those playlists, then anything. Mixed within each group.
 */
export function goOnWith(t: Track, library: Track[], inPlaylist: (x: Track) => boolean, mix: (l: Track[]) => Track[] = shuffle): Track[] {
  const by = new Set(artistNames(t));
  const genre = genreOf(t);
  const groups: Track[][] = [[], [], [], []];
  for (const x of library) {
    if (x.id === t.id) continue;
    const alike = artistNames(x).some((a) => by.has(a)) || (genre !== null && genreOf(x) === genre);
    const listed = inPlaylist(x);
    groups[alike ? (listed ? 0 : 1) : listed ? 2 : 3].push(x);
  }
  return groups.flatMap(mix);
}

/** [goOnWith] from your library and playlists, as the current mode may see them. */
export function ownNext(t: Track): Track[] {
  const k = trackKey(t);
  const listed = new Set(viewData.value.playlists.filter((p) => p.tracks.includes(k)).flatMap((p) => p.tracks));
  return goOnWith(t, visibleTracks.value, (x) => listed.has(trackKey(x)));
}

// ---------- a new song, downloaded in the background ----------

/** Similar artists asked about when the artist has nothing new. */
const SIMILAR = 3;

const mayDownload = () => settings.value.nextDownload !== false && !inDecoy.value && internet.value && (!!conn.value?.local || me.value?.role === 'admin');

/** A song you don't have by the artist, or else by one that sounds like them. */
async function findNew(t: Track): Promise<ExternalHit | null> {
  const a = api.value;
  const artist = artistNames(t)[0];
  if (!a || !artist) return null;
  const idx = ownedIndex(visibleTracks.value);
  const tried = new Set(dlJobs.value.map((j) => sourceKey(j.url)));
  const look = async (name: string): Promise<ExternalHit | null> => {
    const req = externalRequest(settings.value, name, 20, ['youtube']);
    if (!req) return null;
    try {
      const r = await a.externalSearch(req);
      logLookups(r.lookups ?? [], 'your server');
      return pickFor(name, r.results, (h) => tried.has(sourceKey(h.url)) || !!ownedCopy(idx, h), new Set(), 1)[0] ?? null;
    } catch {
      return null;
    }
  };
  const same = await look(artist);
  if (same) return same;
  if (!externalRequest(settings.value, artist, 1, ['youtube'])) return null;
  try {
    const r = await a.externalSimilar([artist], [artist]);
    logLookups(r.lookups ?? [], 'your server');
    for (const x of r.artists.slice(0, SIMILAR)) {
      const h = await look(x.name);
      if (h) return h;
    }
  } catch {
    /* no similar artists */
  }
  return null;
}

let busy = false;

/**
 * Looks for a new song like `t` and downloads it; `ready` gets it once it's in
 * your library, or null when it didn't work. One at a time: returns false,
 * without calling `ready`, when one is on its way or downloads aren't possible.
 */
export function downloadNext(t: Track, starting: (title: string) => void, ready: (t: Track | null) => void): boolean {
  if (busy || !mayDownload()) return false;
  // Known to be off: nothing to wait for.
  if (dlTool.value && !dlTool.value.ready) return false;
  busy = true;
  void fetchNew(t, starting)
    .catch(() => null)
    .then((x) => {
      busy = false;
      ready(x);
    });
  return true;
}

async function fetchNew(t: Track, starting: (title: string) => void): Promise<Track | null> {
  const a = api.value;
  if (!a) return null;
  if (!dlTool.value) await loadSiteDownloads(a);
  if (!dlTool.value?.ready) return null;
  const hit = await findNew(t);
  if (!hit || api.value !== a || !mayDownload()) return null;
  const job = await startQuietDownload(a, hit.url);
  if (!job || job.duplicate) return null;
  starting(hit.title);
  return arrival(job.id, hit.url);
}

/** Resolves with the downloaded song once the library lists it, or null if the download fails or is stopped. */
function arrival(id: string, url: string): Promise<Track | null> {
  const key = sourceKey(url);
  return new Promise((resolve) => {
    let stop: (() => void) | null = null;
    let over = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (t: Track | null) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      queueMicrotask(() => stop?.());
      resolve(t);
    };
    stop = effect(() => {
      const job = dlJobs.value.find((j) => j.id === id);
      const mine = tracks.value.find((t) => sourceKey(t.source) === key);
      if (mine) end(mine);
      else if (!job || job.state === 'failed' || job.duplicate) end(null);
      // Done, but the library hasn't listed it yet: give it a moment.
      else if (job.state === 'done') timer ??= setTimeout(() => end(null), 60_000);
    });
  });
}
