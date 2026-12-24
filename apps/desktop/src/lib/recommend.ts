// "Recommended from YouTube": songs you don't have yet, from the artists you
// play and save most and from artists that sound like them. Now and then
// (daily, never each time the app opens) your server asks Deezer which
// artists sound like yours, then looks each one up on YouTube. Only artist
// names leave, through your server, and every lookup is listed in the
// Privacy log. Songs play in YouTube's own player; nothing is downloaded.
import { computed, signal } from '@preact/signals';
import type { Api, ExternalHit, Track } from './api';
import { artistNames } from './credits';
import { isBy } from './artistSongs';
import { logLookups, playsOf } from './discovery';
import { followed } from './following';
import { visibleTracks } from './library';
import { internet } from './net';
import { artistKey, ownedCopy, ownedIndex, sourceKey } from './owned';
import { inDecoy } from './profiles';
import { externalRequest, onHome } from './services';
import { loadJson, saveJson } from './storage';
import { api, settings, type Settings } from './store';

/** One recommended song. */
export interface Rec {
  hit: ExternalHit;
  /** The artist it's by. */
  artist: string;
  /** Your artist it comes from: the same one ("More from…") or one it sounds like. */
  like: string;
  same: boolean;
}

interface Recs {
  /** When the last look finished (ms), 0 never. */
  checked: number;
  /** The artists it was for, so a change in your taste looks again sooner. */
  seeds: string[];
  items: Rec[];
  /** Artists that sound like yours, for ranking searches. */
  alike?: string[];
}

const KEY = 'fm.ytRecs';
const EVERY = 24 * 3600_000;
/** Your artists it starts from, and how many alike artists it looks up. */
const SEEDS = 5;
const SIMILAR = 10;
const PER_ARTIST = 3;
/** Your artists search ranks a little higher. */
const TASTE = 100;

export const recs = signal<Recs>(loadJson<Recs>(KEY, { checked: 0, seeds: [], items: [] }));
export const recsBusy = signal(false);

/** YouTube is on, with its Home shelves, and this isn't decoy mode. */
export const recsAllowed = computed(() => onHome(settings.value, 'youtube') && !inDecoy.value && !!api.value);

/**
 * Your artists, most first: each song counts once, plus how often you play
 * it, and artists you follow count as much as a well played song.
 */
export function seedArtists<T extends Pick<Track, 'artist' | 'album_artist' | 'artists'>>(tracks: T[], plays: (t: T) => number, follow: string[], n = SEEDS): string[] {
  const score = new Map<string, { name: string; n: number }>();
  const count = (name: string, w: number) => {
    const k = artistKey(name);
    const cur = score.get(k);
    if (cur) cur.n += w;
    else if (k) score.set(k, { name, n: w });
  };
  const add = (name: string | null | undefined, w: number) => {
    if (!artistKey(name) || !name) return;
    // "Artist feat. Other": the first named artist.
    const first = name.split(/\s+(?:feat\.?|ft\.?|featuring|&|x|with)\s+|,\s*/i)[0].trim() || name;
    count(first, w);
  };
  for (const t of tracks) {
    const w = 1 + Math.min(20, plays(t));
    // Your server already told the artists apart ("Tyler, The Creator" is one).
    if (t.artists?.length) for (const a of t.artists) count(a.name, w);
    else add(t.artist ?? t.album_artist, w);
  }
  for (const a of follow) add(a, 10);
  return [...score.values()].sort((a, b) => b.n - a.n).slice(0, n).map((x) => x.name);
}

/** Whether a YouTube result looks like a song (not an hour-long mix, full album, cover or reaction video). */
export function songLike(h: Pick<ExternalHit, 'title' | 'duration_ms'>): boolean {
  if (h.duration_ms != null && (h.duration_ms < 60_000 || h.duration_ms > 10 * 60_000)) return false;
  return !/\b(full album|cover|reaction|reacts?|interview|podcast|tutorial|lesson|karaoke|1 hour|playlist|mix 20\d\d)\b/i.test(h.title);
}

/**
 * The songs to keep from one artist's results: by them, song-like, not
 * yours already, and each once.
 */
export function pickFor(
  artist: string,
  hits: ExternalHit[],
  owned: (h: ExternalHit) => boolean,
  seen: Set<string>,
  n = PER_ARTIST,
): ExternalHit[] {
  const out: ExternalHit[] = [];
  for (const h of hits) {
    if (out.length >= n) break;
    if (h.service !== 'youtube' || !isBy(artist, h.artist, h.title) || !songLike(h) || owned(h)) continue;
    const k = sourceKey(h.url) ?? h.id;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
  }
  return out;
}

/** One from each artist in turn, so a single artist doesn't fill the shelf. */
export function interleave<T>(groups: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; groups.some((g) => i < g.length); i++) for (const g of groups) if (i < g.length) out.push(g[i]);
  return out;
}

/** Whether a look is due: never looked, a day has passed, or your top artists changed. */
export function due(now = Date.now(), r = recs.value, seeds: string[] = []): boolean {
  if (!seeds.length) return false;
  if (now - r.checked >= EVERY) return true;
  const had = new Set(r.seeds.map(artistKey));
  return seeds.slice(0, 3).some((s) => !had.has(artistKey(s)));
}

const currentSeeds = () => seedArtists(visibleTracks.value, playsOf, followed.value);

/**
 * For ranking a search: the artists you play most and follow, and artists
 * that sound like them (from the last look for recommendations, so searching
 * asks nobody anything new).
 */
export function searchTaste(): { taste: string[]; alike: string[] } {
  const { alike, items } = recs.value;
  return {
    taste: seedArtists(visibleTracks.value, playsOf, followed.value, TASTE),
    alike: recsAllowed.value ? (alike ?? [...new Set(items.filter((x) => !x.same).map((x) => x.artist))]) : [],
  };
}

/** Looks for recommendations. `force` looks even when it isn't due. */
export async function loadRecs(force = false): Promise<void> {
  const a = api.value;
  if (!a || recsBusy.value || !recsAllowed.value || !internet.value) return;
  const seeds = currentSeeds();
  if (!seeds.length || (!force && !due(Date.now(), recs.value, seeds))) return;
  recsBusy.value = true;
  try {
    const { items, alike } = await lookFor(a, settings.value, seeds);
    // A failed look (offline, YouTube changed) keeps what was there.
    if (items.length || !recs.value.items.length) {
      recs.value = { checked: Date.now(), seeds, items, alike };
      saveJson(KEY, recs.value);
    }
  } finally {
    recsBusy.value = false;
  }
}

async function lookFor(a: Api, s: Settings, seeds: string[]): Promise<{ items: Rec[]; alike: string[] }> {
  const tracks = visibleTracks.value;
  const idx = ownedIndex(tracks);
  const owned = (h: ExternalHit) => !!ownedCopy(idx, h);
  // Artists that sound like yours, leaving out every artist you already have.
  let similar: { name: string; like: string }[] = [];
  let alike: string[] = [];
  try {
    const have = [...new Set(tracks.flatMap(artistNames))];
    const r = await a.externalSimilar(seeds, have);
    logLookups(r.lookups ?? [], 'your server');
    similar = r.artists.slice(0, SIMILAR);
    alike = r.artists.map((x) => x.name);
  } catch {
    /* no alike artists: still more from yours */
  }
  const jobs: { artist: string; like: string; same: boolean }[] = [
    ...similar.map((x) => ({ artist: x.name, like: x.like, same: false })),
    ...seeds.slice(0, 3).map((x) => ({ artist: x, like: x, same: true })),
  ];
  const seen = new Set<string>();
  const groups: Rec[][] = jobs.map(() => []);
  const one = async (i: number) => {
    const j = jobs[i];
    const req = externalRequest(s, j.artist, 12, ['youtube']);
    if (!req) return;
    try {
      const r = await a.externalSearch(req);
      logLookups(r.lookups ?? [], 'your server');
      groups[i] = pickFor(j.artist, r.results, owned, seen).map((hit) => ({ hit, ...j }));
    } catch {
      /* one artist failing doesn't stop the rest */
    }
  };
  // A few at a time, so YouTube isn't flooded.
  const queue = jobs.map((_, i) => i);
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) await one(i);
    }),
  );
  return { items: interleave(groups).slice(0, 40), alike };
}

/** The songs to show: ones you still don't have. */
export const recItems = computed(() => {
  const idx = ownedIndex(visibleTracks.value);
  return recs.value.items.filter((x) => !ownedCopy(idx, x.hit));
});

/** "Sounds like Okon" or "More from Okon". */
export const recWhy = (r: Rec) => (r.same ? `More from ${r.like}` : `Like ${r.like}`);
