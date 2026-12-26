// The Rewind show as a list of scenes: what each one is about, how long it
// stays, and which part of which song plays with it. Pure; tested in story.test.ts.
import type { Track } from '../lib/api';
import type { LrcLine } from '../lib/lrc';
import type { Rewind, RewindSong } from '../lib/rewind';

export type SceneId =
  | 'spool'
  | 'first'
  | 'minutes'
  | 'months'
  | 'binge'
  | 'clock'
  | 'era'
  | 'race'
  | 'artist'
  | 'album'
  | 'guess'
  | 'song'
  | 'five'
  | 'days'
  | 'card';

/** A piece of a song. */
export interface Clip {
  track: Track;
  /** From the chorus, or from near the start. */
  from: 'chorus' | 'intro';
  /** As if heard through a wall, for "guess the song". */
  muffled?: boolean;
}

export interface Cue {
  /** Milliseconds into the scene. */
  after: number;
  clip: Clip;
}

export interface Scene {
  id: SceneId;
  ms: number;
  /** The song the scene tells about and plays, for scenes with a choice. */
  song: RewindSong | null;
  cues: Cue[];
}

/** How long each place in the top five gets, counting down. */
export const FIVE_STEP_MS = 2300;

/** How many of the top five have landed, this far into their scene. */
export const fiveLanded = (ms: number, n: number) => (ms < 450 ? 0 : Math.min(n, Math.floor((ms - 450) / FIVE_STEP_MS) + 1));

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** Finds a song from your history in your library: by id, else by the same title and artist (you saved it later, say). */
export function finder(lib: Track[]): (s: Pick<RewindSong, 'title' | 'artist' | 'track_id'> | null | undefined) => Track | null {
  const byId = new Map(lib.map((t) => [t.id, t]));
  const byName = new Map(lib.map((t) => [`${norm(t.title)}|${norm(t.artist ?? t.album_artist)}`, t]));
  return (s) => (s ? ((s.track_id != null ? byId.get(s.track_id) : undefined) ?? byName.get(`${norm(s.title)}|${norm(s.artist)}`) ?? null) : null);
}

/** The scenes this year has something to say in, in order. */
export function buildScenes(r: Rewind, lib: Track[]): Scene[] {
  const find = finder(lib);
  const top = r.topSongs.map(find);
  const best = r.topSongs[0];
  const sameSong = (a: RewindSong, b: RewindSong) => a.title === b.title && a.artist === b.artist;
  const told: RewindSong[] = [];
  /**
   * The first of these that hasn't played yet, and isn't your song of the
   * year: that one is saved for the end. Songs that can play come first.
   */
  const pick = (songs: RewindSong[]): RewindSong | null => {
    const fresh = songs.filter((s) => !sameSong(s, best) && !told.some((x) => sameSong(s, x)));
    const s = fresh.find(find) ?? songs.find((x) => !sameSong(x, best) && find(x)) ?? fresh[0] ?? songs[0] ?? null;
    if (s) told.push(s);
    return s;
  };
  const chorus = (s: RewindSong | null | undefined): Cue[] => {
    const track = find(s);
    return track ? [{ after: 0, clip: { track, from: 'chorus' } }] : [];
  };
  const out: Scene[] = [{ id: 'spool', ms: 2700, song: null, cues: [] }];
  const add = (id: SceneId, ms: number, cues: Cue[], song: RewindSong | null = null) => out.push({ id, ms, cues, song });
  const about = (id: SceneId, ms: number, songs: RewindSong[]) => {
    const s = pick(songs);
    add(id, ms, chorus(s), s);
  };

  // These two are about one exact song each: the others work round them.
  const binge = r.binge && r.binge.plays >= 4 ? r.binge : null;
  if (r.first) told.push(r.first);
  if (binge) told.push(binge);

  if (r.first) add('first', 5400, chorus(find(r.first) ? r.first : pick(r.topSongs)));
  about('minutes', 5800, [...r.topSongs.slice(1), ...r.topSongs.slice(0, 1)]);
  if (r.months.filter((m) => m > 0).length >= 2) about('months', 5800, r.peakSongs);
  if (binge) add('binge', 5400, chorus(binge));
  if (r.plays >= 5) about('clock', 5800, r.styleSongs);
  if (r.era) about('era', 5400, r.era.songs);
  if (r.topArtists.length >= 3 && r.race[0]?.[11] >= 4) about('race', 8000, r.artistSongs[1]);
  if (r.topArtists.length) about('artist', 6000, r.artistSongs[0]);
  if (r.topAlbums[0]?.plays >= 3) about('album', 5400, r.albumSongs[0]);
  if (r.topSongs.length >= 3 && r.topSongs[0].plays > r.topSongs[1].plays) {
    add('guess', 11000, top[0] ? [{ after: 0, clip: { track: top[0], from: 'intro', muffled: true } }] : []);
  }
  if (r.topSongs.length) add('song', 8500, chorus(r.topSongs[0]));
  if (r.topSongs.length >= 3) {
    // Number 5 first; each plays as its row lands.
    const n = r.topSongs.length;
    const cues = r.topSongs.flatMap((_, k): Cue[] => {
      const track = top[n - 1 - k];
      return track ? [{ after: k * FIVE_STEP_MS, clip: { track, from: 'chorus' } }] : [];
    });
    add('five', n * FIVE_STEP_MS + 1600, cues);
  }
  if (r.activeDays >= 3) add('days', 5600, []);
  add('card', Infinity, chorus(r.topSongs.find(find)));
  return out;
}

/** The three to guess from: the real one and two runners-up, in an order that's the same each time for the same year. */
export function guessOptions(r: Rewind): RewindSong[] {
  const l = r.topSongs.slice(0, 3);
  const turn = (r.plays + r.year) % 3;
  return [...l.slice(turn), ...l.slice(0, turn)];
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();

/**
 * Where to start a song, in seconds. With timed lyrics, the first time the
 * most repeated stretch of lines is sung (the chorus, almost always);
 * otherwise a third of the way in, where most songs have got going.
 */
export function clipStart(durationS: number, lines: LrcLine[] | null, clip: Pick<Clip, 'from'>): number {
  // Leave enough song to play out the scene.
  const last = Math.max(0, durationS - 25);
  if (clip.from === 'intro') return Math.min(last, durationS * 0.08);
  if (lines && lines.length >= 6) {
    const text = lines.map((l) => words(l.text));
    const count = new Map<string, number>();
    for (const w of text) if (w.length >= 6) count.set(w, (count.get(w) ?? 0) + 1);
    let best = -1;
    let score = 0;
    for (let i = 0; i < lines.length; i++) {
      if ((count.get(text[i]) ?? 0) < 2 || lines[i].t > last) continue;
      let s = 0;
      for (let k = i; k < Math.min(lines.length, i + 4); k++) s += Math.min(4, (count.get(text[k]) ?? 1) - 1);
      // The same stretch later in the song scores the same: keep the first.
      if (s > score) [best, score] = [i, s];
    }
    if (best >= 0) return Math.max(0, lines[best].t - 0.4);
  }
  return Math.min(last, durationS * 0.33);
}
