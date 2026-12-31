// "All songs" on an artist's page: everything they released (from Deezer,
// through your server) together with the songs of theirs you have and the ones
// found on your services, as one list to sort and filter. Kept free of the UI
// so it can be tested; the same rules as Android's ArtistCatalogue.kt and the
// iPhone app's ArtistCatalogue.swift.
import type { CatalogueSong, ExternalHit, SongToGet, Track } from './api';
import { eachOnce } from './artistSongs';
import { matchHit, plainTitle } from './following';
import { songKey, songOf } from './owned';
import { fitsVocals, isInstrumental, isInstrumentalTrack, type Vocals } from './instrumental';
import { fold } from './searchFilters';

/** One song on the list, and every way there is to play it. */
export interface ArtistSong {
  key: string;
  title: string;
  artist: string | null;
  /** The release it first came out on. */
  release: string | null;
  /** When it came out: YYYY-MM-DD, only the year for some of your own songs, '' when nobody says. */
  date: string;
  duration_ms: number | null;
  /** How much it's played on Deezer; 0 when not known. */
  rank: number;
  /** Image id for mediaImageUrl. */
  image: string | null;
  /** Your copy. */
  mine?: Track;
  /** A free copy. */
  free?: Track;
  /** Where it plays on your services. */
  hit?: ExternalHit;
  /** What the catalogue says, to find it on your services. */
  song?: CatalogueSong;
}

export const SORTS = ['Newest', 'Oldest', 'Most played', 'A to Z'] as const;
export type SongSort = (typeof SORTS)[number];
export const SHOWS = ['All', "Songs I don't have", 'In my library'] as const;
export type SongShow = (typeof SHOWS)[number];

export interface SongFilter {
  /** Words to find in the title, artist, release or year. */
  words: string;
  sort: SongSort;
  show: SongShow;
  /** Leave out remixes, live recordings and the like. */
  originals: boolean;
  /** Only instrumentals, none of them, or (null) both. */
  vocals: Vocals;
}

export const ALL_SONGS: SongFilter = { words: '', sort: 'Newest', show: 'All', originals: false, vocals: null };

/** Names many different songs of one artist have: only the same length makes them the same song. */
const COMMON = new Set(['intro', 'outro', 'interlude', 'skit', 'prelude', 'untitled', 'bonus track']);

const keys = new Map<string, string>();
/** A song's name for comparing, without its guests. */
function keyOf(title: string): string {
  let k = keys.get(title);
  if (k === undefined) {
    k = songKey(plainTitle(title)) || title.trim().toLowerCase();
    if (keys.size > 20_000) keys.clear();
    keys.set(title, k);
  }
  return k;
}

function idOf(title: string, ms: number | null | undefined): string {
  const k = keyOf(title);
  return COMMON.has(k) ? `${k} ${Math.round((ms ?? 0) / 5000)}` : k;
}

const VERSION = /\b(live|remix(ed)?|rmx|mix|edit|acoustic|instrumental|karaoke|demo|sped up|slowed|a ?cappella|unplugged|dub)\b/;

/** Whether the title says it's a remix, a live recording or another version of a song. */
export function isVersion(title: string): boolean {
  const t = fold(title);
  const said = [...t.matchAll(/[([]([^)\]]*)[)\]]/g)].map((m) => m[1]);
  const dash = t.match(/\s[-–—]\s+(.*)$/);
  if (dash) said.push(dash[1]);
  return said.some((x) => VERSION.test(x.replace(/original mix/g, '')));
}

/**
 * The list, each song once. A song on several releases counts from the first
 * one, so a reissue doesn't make an old song new. `mineOf` finds your copy of
 * a song; `owned` are your songs by the artist.
 */
export function artistSongs(
  catalogue: CatalogueSong[],
  owned: Track[],
  hits: ExternalHit[],
  free: Track[],
  mineOf: (s: { title: string; artist: string | null; duration_ms: number | null }) => Track | null,
): ArtistSong[] {
  const by = new Map<string, ArtistSong>();
  for (const s of catalogue) {
    const key = idOf(s.title, s.duration_ms);
    const was = by.get(key);
    if (was && was.date <= s.date) {
      was.rank = Math.max(was.rank, s.rank);
      continue;
    }
    by.set(key, {
      key,
      title: s.title,
      artist: s.artist,
      release: s.release,
      date: s.date,
      duration_ms: s.duration_ms,
      rank: Math.max(was?.rank ?? 0, s.rank),
      image: s.image,
      song: s,
    });
  }

  const own = new Map<string, Track>();
  for (const t of owned) {
    const k = idOf(t.title ?? '', t.duration_ms);
    if (!own.has(k)) own.set(k, t);
  }
  const used = new Set<number>();
  const found = new Map<string, ExternalHit[]>();
  for (const h of hits) {
    for (const k of new Set([keyOf(h.title), keyOf(songOf(h.title, h.artist).title)])) found.set(k, [...(found.get(k) ?? []), h]);
  }
  for (const x of by.values()) {
    const mine = own.get(x.key) ?? mineOf(x);
    if (mine) {
      x.mine = mine;
      used.add(mine.id);
    } else {
      x.hit = matchHit(x.song!, found.get(keyOf(x.title)) ?? []);
    }
  }

  // Yours that the catalogue doesn't have.
  for (const t of owned) {
    if (used.has(t.id)) continue;
    by.set(`mine:${t.id}`, {
      key: `mine:${t.id}`,
      title: t.title ?? 'Unknown song',
      artist: t.artist,
      release: t.album,
      date: t.year ? String(t.year) : '',
      duration_ms: t.duration_ms,
      rank: 0,
      image: null,
      mine: t,
    });
  }
  for (const t of free) {
    const same = by.get(idOf(t.title ?? '', t.duration_ms));
    if (same) {
      if (!same.mine) same.free ??= t;
      continue;
    }
    const key = `free:${t.external?.id ?? t.id}`;
    by.set(key, { key, title: t.title ?? 'Unknown song', artist: t.artist, release: null, date: '', duration_ms: t.duration_ms, rank: 0, image: null, free: t });
  }
  // Only what isn't another video of a song that's there already.
  for (const h of eachOnce(hits)) {
    if ([h.title, songOf(h.title, h.artist).title].some((x) => by.has(idOf(x, h.duration_ms)))) continue;
    const key = `${h.service}:${h.id}`;
    by.set(key, { key, title: h.title, artist: h.artist, release: null, date: '', duration_ms: h.duration_ms, rank: 0, image: h.image, hit: h });
  }
  return [...by.values()];
}

/** Services a download can come from; songs found elsewhere are looked up by name. */
const SAVABLE = new Set(['youtube', 'soundcloud']);

/** How to download a song on the list, or null when you have it or it's only on a free music site. */
export function toGet(x: ArtistSong): SongToGet | null {
  if (x.mine) return null;
  const url = x.hit && SAVABLE.has(x.hit.service) ? x.hit.url : undefined;
  if (!url && !x.song) return null;
  return { title: x.title, artist: x.artist, ms: x.duration_ms, url, page: x.song?.url };
}

/** Everything on the list you don't have, newest first; `originals` leaves out remixes, live recordings and the like. */
export function allToGet(list: ArtistSong[], originals: boolean): SongToGet[] {
  return pickSongs(list, { ...ALL_SONGS, originals }).flatMap((x) => toGet(x) ?? []);
}

/** Whether it's an instrumental, by its name on the list or your copy's details. */
export function instrumentalSong(x: ArtistSong): boolean {
  return isInstrumental({ title: x.title, artist: x.artist, album: x.release }) || (!!x.mine && isInstrumentalTrack(x.mine));
}

/** The songs that pass the filter, in the order picked. Ones without a date (or plays) go last. */
export function pickSongs(list: ArtistSong[], f: SongFilter): ArtistSong[] {
  const words = fold(f.words).split(/\s+/).filter(Boolean);
  const out = list.filter((x) => {
    if (f.show === 'In my library' && !x.mine) return false;
    if (f.show === "Songs I don't have" && x.mine) return false;
    if (f.originals && isVersion(x.title)) return false;
    if (f.vocals && !fitsVocals(instrumentalSong(x), f.vocals)) return false;
    if (!words.length) return true;
    const hay = fold(`${x.title} ${x.artist ?? ''} ${x.release ?? ''} ${x.date.slice(0, 4)}`);
    return words.every((w) => hay.includes(w));
  });
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => {
    if (f.sort === 'A to Z') return a.title.localeCompare(b.title);
    if (f.sort === 'Most played') return b.rank - a.rank || cmp(b.date, a.date);
    if (!a.date || !b.date) return Number(!a.date) - Number(!b.date);
    return f.sort === 'Oldest' ? cmp(a.date, b.date) : cmp(b.date, a.date);
  });
}

/** "Nov 20, 2026", or only the year when that's all there is. */
export function cameOut(date: string): string {
  if (date.length < 10) return date;
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
