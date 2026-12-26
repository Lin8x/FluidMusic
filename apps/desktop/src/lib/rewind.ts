// Rewind: your year in music, worked out on this device from your listening
// history. Nothing is uploaded.
import type { Track } from './api';
import type { HistoryEntry } from './history';

export interface RewindSong {
  title: string;
  artist: string;
  track_id: number | null;
  plays: number;
  minutes: number;
}

export interface RewindCount {
  name: string;
  plays: number;
  minutes: number;
  /** A song to take a cover from, when there is one. */
  track_id: number | null;
}

/** One song's biggest day. */
export interface RewindDay extends RewindSong {
  /** When it was played that day, in milliseconds since 1970. */
  at: number;
}

export type ListeningStyle = 'night' | 'morning' | 'daytime' | 'evening';

export interface Rewind {
  year: number;
  plays: number;
  minutes: number;
  songs: number;
  artists: number;
  topSongs: RewindSong[];
  topArtists: RewindCount[];
  topAlbums: (RewindCount & { artist: string })[];
  topGenres: RewindCount[];
  /** Minutes listened in each month, January first. */
  months: number[];
  /** 0-11, or -1 with no plays. */
  peakMonth: number;
  /** When you listen most. */
  style: ListeningStyle;
  /** Share of plays (0-1) in that part of the day. */
  styleShare: number;
  /** Plays in each hour of the day, midnight first. */
  hours: number[];
  /** The hour (0-23) with the most plays, or -1 with no plays. */
  peakHour: number;
  /** Days with at least one play. */
  activeDays: number;
  /** Most days in a row with a play. */
  streak: number;
  /** Songs played this year that you had never played before. */
  newSongs: number;
  /** The first song played that year. */
  first: RewindDay | null;
  /** The most played songs of your biggest month, most first (as are the other lists of songs here). */
  peakSongs: RewindSong[];
  /** In the part of the day you listen most. */
  styleSongs: RewindSong[];
  /** The song played most often in a single day; `plays` counts that day only. */
  binge: RewindDay | null;
  /** By each of topArtists, and from each of topAlbums. */
  artistSongs: RewindSong[][];
  albumSongs: RewindSong[][];
  /** Plays by each of topArtists up to the end of each month, January first. */
  race: number[][];
  /** The decade most of the music is from (1990 for the nineties), when enough songs say. */
  era: { decade: number; share: number; songs: RewindSong[] } | null;
  /** Minutes on each day of the year, January 1 first. */
  days: number[];
  /** Library songs by how much they were played, most first, for a playlist. */
  best: number[];
}

/** Years that have plays, newest first (local time). */
export function rewindYears(history: HistoryEntry[]): number[] {
  return [...new Set(history.map((e) => new Date(e.at).getFullYear()))].sort((a, b) => b - a);
}

function firstGenre(g: string | null | undefined): string | null {
  const x = g?.split(/[,;/]/)[0]?.trim();
  return x || null;
}

function top<T extends { plays: number; minutes: number; name?: string; title?: string }>(m: Map<string, T>, n: number): T[] {
  return [...m.values()]
    .sort((a, b) => b.plays - a.plays || b.minutes - a.minutes || String(a.name ?? a.title).localeCompare(String(b.name ?? b.title)))
    .slice(0, n);
}

export function partOfDay(hour: number): ListeningStyle {
  if (hour >= 21 || hour < 5) return 'night';
  if (hour < 11) return 'morning';
  if (hour < 17) return 'daytime';
  return 'evening';
}

function songKey(e: HistoryEntry): string {
  const title = e.title?.trim() || 'Unknown song';
  const artist = e.artist?.trim() || 'Unknown artist';
  return e.track_id != null ? `#${e.track_id}` : `${title.toLowerCase()}|${artist.toLowerCase()}`;
}

/** Most days in a row, from day numbers. */
export function longestStreak(days: Iterable<number>): number {
  const l = [...new Set(days)].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < l.length; i++) {
    run = i > 0 && l[i] - l[i - 1] === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

/** Counts songs in groups (a month, an artist…), to find each group's favourites. */
class Tally<K> {
  private groups = new Map<K, Map<string, RewindSong>>();
  add(group: K, key: string, like: RewindSong, min: number): RewindSong {
    let g = this.groups.get(group);
    if (!g) this.groups.set(group, (g = new Map()));
    let s = g.get(key);
    if (!s) g.set(key, (s = { ...like, plays: 0, minutes: 0 }));
    s.plays++;
    s.minutes += min;
    return s;
  }
  top(group: K): RewindSong[] {
    return top(this.groups.get(group) ?? new Map<string, RewindSong>(), 5).map((s) => ({ ...s, minutes: Math.round(s.minutes) }));
  }
}

/** Day of the year, January 1 being 0 (local time). */
const dayOfYear = (d: Date) => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 1)) / 86_400_000);

/** Builds the year's summary. `library` gives genres and each song's artists (history doesn't store them). */
export function buildRewind(history: HistoryEntry[], year: number, library: (Pick<Track, 'id' | 'genre' | 'artists'> & { year?: number | null })[] = [], n = 5): Rewind {
  const genreOf = new Map(library.map((t) => [t.id, firstGenre(t.genre)]));
  const artistsOf = new Map(library.map((t) => [t.id, t.artists?.map((a) => a.name) ?? []]));
  const yearOf = new Map(library.map((t) => [t.id, t.year ?? null]));
  const plays = history.filter((e) => new Date(e.at).getFullYear() === year);
  const months = Array(12).fill(0) as number[];
  const songs = new Map<string, RewindSong>();
  const artists = new Map<string, RewindCount>();
  const albums = new Map<string, RewindCount & { artist: string }>();
  const genres = new Map<string, RewindCount>();
  const parts: Record<ListeningStyle, number> = { night: 0, morning: 0, daytime: 0, evening: 0 };
  const hours = Array(24).fill(0) as number[];
  const days = new Set<number>();
  const byMonth = new Tally<number>();
  const byPart = new Tally<ListeningStyle>();
  const byDay = new Tally<number>();
  const byArtist = new Tally<string>();
  const byAlbum = new Tally<string>();
  const byDecade = new Tally<number>();
  const decades = new Map<number, number>();
  const artistMonths = new Map<string, number[]>();
  const perDay = Array(dayOfYear(new Date(year, 11, 31)) + 1).fill(0) as number[];
  let first: RewindDay | null = null;
  let binge: RewindDay | null = null;
  let ms = 0;
  // Oldest first, so the first song of the year and ties come out the same on every device.
  for (const e of [...plays].sort((a, b) => a.at - b.at)) {
    const d = new Date(e.at);
    hours[d.getHours()]++;
    days.add(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
    const min = e.ms_played / 60000;
    ms += e.ms_played;
    months[d.getMonth()] += min;
    parts[partOfDay(d.getHours())]++;
    const title = e.title?.trim() || 'Unknown song';
    const artist = e.artist?.trim() || 'Unknown artist';
    const sk = songKey(e);
    const s = songs.get(sk) ?? { title, artist, track_id: e.track_id, plays: 0, minutes: 0 };
    s.plays++;
    s.minutes += min;
    songs.set(sk, s);
    first ??= { title, artist, track_id: e.track_id, plays: 1, minutes: Math.round(min), at: e.at };
    byMonth.add(d.getMonth(), sk, s, min);
    byPart.add(partOfDay(d.getHours()), sk, s, min);
    const doy = dayOfYear(d);
    perDay[doy] += min;
    const today = byDay.add(doy, sk, s, min);
    if (today.plays > (binge?.plays ?? 0)) binge = { ...today, minutes: Math.round(today.minutes), at: e.at };
    const released = e.track_id != null ? yearOf.get(e.track_id) : null;
    if (released && released > 1900 && released <= year) {
      const decade = Math.floor(released / 10) * 10;
      decades.set(decade, (decades.get(decade) ?? 0) + 1);
      byDecade.add(decade, sk, s, min);
    }
    // A play counts for everyone the song is by; its album is the first one's.
    const known = e.track_id != null ? artistsOf.get(e.track_id) : null;
    const by = known?.length ? known : [artist];
    for (const name of by) {
      const a = artists.get(name.toLowerCase()) ?? { name, plays: 0, minutes: 0, track_id: e.track_id };
      a.plays++;
      a.minutes += min;
      a.track_id ??= e.track_id;
      artists.set(name.toLowerCase(), a);
      byArtist.add(name.toLowerCase(), sk, s, min);
      const per = artistMonths.get(name.toLowerCase()) ?? (Array(12).fill(0) as number[]);
      per[d.getMonth()]++;
      artistMonths.set(name.toLowerCase(), per);
    }
    if (e.album?.trim()) {
      const bk = `${e.album.trim().toLowerCase()}|${by[0].toLowerCase()}`;
      const b = albums.get(bk) ?? { name: e.album.trim(), artist: by[0], plays: 0, minutes: 0, track_id: e.track_id };
      b.plays++;
      b.minutes += min;
      b.track_id ??= e.track_id;
      albums.set(bk, b);
      byAlbum.add(bk, sk, s, min);
    }
    const g = e.track_id != null ? genreOf.get(e.track_id) : null;
    if (g) {
      const gk = g.toLowerCase();
      const x = genres.get(gk) ?? { name: g, plays: 0, minutes: 0, track_id: e.track_id };
      x.plays++;
      x.minutes += min;
      genres.set(gk, x);
    }
  }
  const round = <T extends { minutes: number }>(l: T[]) => l.map((x) => ({ ...x, minutes: Math.round(x.minutes) }));
  const peak = plays.length ? months.indexOf(Math.max(...months)) : -1;
  const before = new Set(history.filter((e) => new Date(e.at).getFullYear() < year).map(songKey));
  const newSongs = [...songs.keys()].filter((k) => !before.has(k)).length;
  const style = (Object.entries(parts) as [ListeningStyle, number][]).sort((a, b) => b[1] - a[1])[0];
  const topArtists = round(top(artists, n));
  const topAlbums = round(top(albums, n));
  const [decade, inDecade] = [...decades].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [0, 0];
  const dated = [...decades.values()].reduce((a, b) => a + b, 0);
  return {
    year,
    plays: plays.length,
    minutes: Math.round(ms / 60000),
    songs: songs.size,
    artists: artists.size,
    topSongs: round(top(songs, n)),
    topArtists,
    topAlbums,
    topGenres: round(top(genres, n)),
    months: months.map((m) => Math.round(m)),
    peakMonth: peak,
    style: style[0],
    styleShare: plays.length ? style[1] / plays.length : 0,
    hours,
    peakHour: plays.length ? hours.indexOf(Math.max(...hours)) : -1,
    activeDays: days.size,
    streak: longestStreak(days),
    newSongs,
    first,
    peakSongs: byMonth.top(peak),
    styleSongs: byPart.top(style[0]),
    binge,
    artistSongs: topArtists.map((a) => byArtist.top(a.name.toLowerCase())),
    albumSongs: topAlbums.map((a) => byAlbum.top(`${a.name.toLowerCase()}|${a.artist.toLowerCase()}`)),
    race: topArtists.map((a) => {
      let sum = 0;
      return (artistMonths.get(a.name.toLowerCase()) ?? []).map((x) => (sum += x));
    }),
    // Only when most of what you played says when it's from.
    era: dated >= 10 && dated >= plays.length / 2 ? { decade, share: inDecade / dated, songs: byDecade.top(decade) } : null,
    days: perDay,
    best: top(songs, songs.size).flatMap((s) => (s.track_id != null ? [s.track_id] : [])),
  };
}
