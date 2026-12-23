// Discovery: mixes from your own library, plus songs you don't have yet from
// free and Creative Commons catalogues (through your server). Only genre and
// artist names leave, every lookup is written to the Privacy log, and
// nothing is looked up in decoy mode.
import { artistNames } from './credits';
import { computed, signal } from '@preact/signals';
import { suggestionTrack, type Lookup, type Suggestion, type Track } from './api';
import { visibleTracks } from './library';
import { active, inDecoy, trackKey, updateData, viewData } from './profiles';
import { api, settings } from './store';
import { usable } from './services';

export const suggestions = signal<Suggestion[]>([]);
export const suggestionsAt = signal(0);
const busy = signal(false);

/** Discovery may run: it's on, the server answers, and this isn't decoy mode. */
export const discoveryAllowed = computed(() => usable(settings.value, 'free') && !inDecoy.value && !!api.value && !!active.value);

export function logLookups(lookups: Lookup[], via: string): void {
  if (!lookups.length) return;
  updateData((d) => ({
    ...d,
    log: [...lookups.map((l) => ({ at: l.at * 1000, to: `${l.to} (through ${via})`, what: l.what })), ...(d.log ?? [])].slice(0, 200),
  }));
}

export function logNote(to: string, what: string): void {
  updateData((d) => ({ ...d, log: [{ at: Date.now(), to, what }, ...(d.log ?? [])].slice(0, 200) }));
}

export function clearLog(): void {
  updateData((d) => ({ ...d, log: [] }));
}

const plays = (t: Track) => viewData.value.plays?.[trackKey(t)] ?? 0;
/** How often you've played a song on this profile. */
export const playsOf = plays;

function topBy<T>(items: T[], key: (t: T) => string | null | undefined, n: number): string[] {
  const count = new Map<string, number>();
  for (const it of items) {
    const k = key(it)?.trim();
    if (k) count.set(k, (count.get(k) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}

/** Genres and artists you play most (or have most of), for lookups and mixes. */
export function tastes(): { genres: string[]; artists: string[] } {
  const list = visibleTracks.value;
  const weighted = list.flatMap((t) => Array(1 + Math.min(20, plays(t))).fill(t) as Track[]);
  return {
    genres: topBy(weighted, (t) => t.genre?.split(/[,;/]/)[0], 3),
    artists: topBy(weighted.flatMap(artistNames), (a) => a, 2),
  };
}

/** Records a play (for mixes like Deep cuts and On repeat). */
export function recordPlay(t: Track): void {
  if (t.external || !active.value || active.value.preview) return;
  const k = trackKey(t);
  updateData((d) => ({ ...d, plays: { ...(d.plays ?? {}), [k]: (d.plays?.[k] ?? 0) + 1 } }));
}

function shuffle<T>(a: T[]): T[] {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

export interface Mix {
  id: string;
  name: string;
  sub: string;
  tracks: Track[];
  newToYou: number;
}

/** "Made for you": mixes from your library, with a few new songs when discovery is on. */
export const mixes = computed<Mix[]>(() => {
  const list = visibleTracks.value;
  if (!list.length) return [];
  const extra = discoveryAllowed.value ? suggestions.value.map(suggestionTrack) : [];
  const out: Mix[] = [];
  const artistsOf = (ts: Track[]) => {
    const names = ts.flatMap(artistNames);
    const a = topBy(names, (x) => x, 2);
    return a.length ? `${a.join(', ')}${new Set(names).size > 2 ? ' and more' : ''}` : 'Your library';
  };
  const withNew = (own: Track[], genre: string | null) => {
    const fresh = extra.filter((e) => !genre || e.external?.because.endsWith(genre)).slice(0, 3);
    const merged = [...own];
    fresh.forEach((f, i) => merged.splice(Math.min(merged.length, (i + 1) * 4), 0, f));
    return { tracks: merged, newToYou: fresh.length };
  };
  for (const g of topBy(list, (t) => t.genre?.split(/[,;/]/)[0], 3)) {
    const own = shuffle(list.filter((t) => t.genre?.startsWith(g))).slice(0, 40);
    const m = withNew(own, g);
    out.push({ id: `genre:${g}`, name: `${g} mix`, sub: artistsOf(own), ...m });
  }
  const played = list.filter((t) => plays(t) > 0).sort((a, b) => plays(b) - plays(a));
  if (played.length >= 3) out.push({ id: 'repeat', name: 'On repeat', sub: 'Songs you play the most', tracks: played.slice(0, 30), newToYou: 0 });
  const deep = shuffle(list.filter((t) => plays(t) === 0)).slice(0, 30);
  if (deep.length >= 3) {
    const m = withNew(deep, null);
    out.push({ id: 'deep', name: 'Deep cuts', sub: 'Songs you rarely play', ...m });
  }
  // Too few songs for genre mixes yet: a mix per artist, from the very first song.
  if (!out.length) {
    for (const a of topBy(list.flatMap(artistNames), (x) => x, 3)) {
      const own = list.filter((t) => artistNames(t).includes(a));
      const fresh = extra.filter((e) => e.external?.because.includes(a)).slice(0, 4);
      const tracks = [...own, ...fresh];
      out.push({ id: `artist:${a}`, name: `${a} mix`, sub: fresh.length ? `${own.length} of yours + ${fresh.length} new` : `${own.length === 1 ? '1 song' : `${own.length} songs`} · grows as you add music`, tracks, newToYou: fresh.length });
    }
  }
  return out;
});

/** What Home suggests before there's any music to learn tastes from. */
export const STARTER_GENRES = ['pop', 'electronic', 'folk', 'jazz', 'hip hop', 'rock', 'ambient', 'classical'];

/** Free songs of one genre (Openverse, through your server), ready to play. */
export async function genreMix(genre: string): Promise<Track[]> {
  const a = api.value;
  if (!a || !discoveryAllowed.value) return [];
  const r = await a.discover([genre], [], 20);
  logLookups(r.lookups, 'your server');
  return r.suggestions.map(suggestionTrack);
}

/** Fetches suggestions for your tastes (at most every 6 hours unless forced). */
export async function loadSuggestions(force = false): Promise<void> {
  const a = api.value;
  if (!a || !discoveryAllowed.value || busy.value) return;
  if (!force && Date.now() - suggestionsAt.value < 6 * 3600_000 && suggestions.value.length) return;
  let { genres, artists } = tastes();
  // An empty library has no tastes yet: start with a few popular genres.
  if (!genres.length && !artists.length) genres = STARTER_GENRES.slice(0, 3);
  busy.value = true;
  try {
    const r = await a.discover(genres, artists, 12);
    suggestions.value = r.suggestions;
    suggestionsAt.value = Date.now();
    logLookups(r.lookups, 'your server');
  } catch {
    /* offline or turned off on the server: no suggestions */
  } finally {
    busy.value = false;
  }
}

/** Songs like this one: similar songs you have, plus a few you don't. */
export async function songMix(t: Track): Promise<Track[]> {
  const by = artistNames(t);
  const own = visibleTracks.value.filter((x) => x.id !== t.id && (artistNames(x).some((a) => by.includes(a)) || (t.genre && x.genre === t.genre)));
  const local = [t, ...shuffle(own).slice(0, 24)];
  const a = api.value;
  if (!a || !discoveryAllowed.value || t.external) return local;
  const genres = t.genre ? [t.genre.split(/[,;/]/)[0]] : [];
  const artists = by.slice(0, 2);
  if (!genres.length && !artists.length) return local;
  try {
    const r = await a.discover(genres, artists, 6);
    logNote('your server', `Asked for songs like “${t.title ?? 'this song'}” (genres and artist names only)`);
    logLookups(r.lookups, 'your server');
    const fresh = r.suggestions.map(suggestionTrack);
    const out = [...local];
    fresh.forEach((f, i) => out.splice(Math.min(out.length, 2 + i * 4), 0, f));
    return out;
  } catch {
    return local;
  }
}
