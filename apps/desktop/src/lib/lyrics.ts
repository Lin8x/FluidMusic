// Lyrics for library songs: from the file, or from LRCLIB through your server
// when "Find lyrics online" is on (never in decoy mode), then from lyrics
// plugins. Lookups go to the
// Privacy log.
import { computed, signal } from "@preact/signals";
import { isLibraryTrack, type Lyrics, type Track } from "./api";
import { logLookups } from "./discovery";
import { parseLrc, plainLines, type LrcLine } from "./lrc";
import { inDecoy } from "./profiles";
import { api, conn, me, settings } from "./store";

export type LyricsState =
  | { status: "loading" }
  | { status: "none"; online: boolean }
  | { status: "error" }
  | {
      status: "ok";
      lyrics: Lyrics;
      synced: LrcLine[] | null;
      plain: string[] | null;
    };

/** Online lookups are allowed right now. */
export const lyricsOnline = computed(
  () => settings.value.lyricsOnline && !inDecoy.value,
);

const cache = signal<Record<string, LyricsState>>({});
const keyOf = (t: Track, online: boolean) =>
  `${api.value?.conn.url ?? ""}|${t.id}|${online ? 1 : 0}`;

/** The lyrics state for a track (null until asked for). */
export function lyricsState(t: Track | null): LyricsState | null {
  if (!t || !isLibraryTrack(t)) return null;
  return cache.value[keyOf(t, lyricsOnline.value)] ?? null;
}

export async function loadLyrics(t: Track): Promise<void> {
  const a = api.value;
  if (!a || !isLibraryTrack(t)) return;
  const online = lyricsOnline.value;
  const key = keyOf(t, online);
  if (cache.value[key] && cache.value[key].status !== "error") return;
  cache.value = { ...cache.value, [key]: { status: "loading" } };
  let st: LyricsState;
  try {
    const r = await a.lyrics(t.id, online);
    logLookups(r.lookups, "your server");
    let l = r.lyrics;
    // Nothing in the file or on LRCLIB: ask the lyrics plugins.
    if (!l && online && t.title && t.artist) {
      const p = await a.pluginLyrics(t.title, t.artist).catch(() => null);
      if (p) logLookups(p.lookups ?? [], "your server");
      if (p?.lyrics)
        l = { synced: null, plain: p.lyrics, source: p.source ?? "a plugin" };
    }
    const synced = l?.synced ? parseLrc(l.synced) : null;
    const plain = l?.plain ? plainLines(l.plain) : null;
    st =
      l && (synced?.length || plain?.some((x) => x))
        ? {
            status: "ok",
            lyrics: l,
            synced: synced?.length ? synced : null,
            plain,
          }
        : { status: "none", online };
  } catch {
    st = { status: "error" };
  }
  cache.value = { ...cache.value, [key]: st };
}

/** Forgets the lyrics loaded for a track (after they're saved), and loads them again. */
export function reloadLyrics(t: Track): Promise<void> {
  const prefix = `${api.value?.conn.url ?? ""}|${t.id}|`;
  const next = { ...cache.value };
  for (const k of Object.keys(next)) if (k.startsWith(prefix)) delete next[k];
  cache.value = next;
  return loadLyrics(t);
}

/** This person can save lyrics into songs (an admin, or the library on this device). */
export const canEditLyrics = computed(
  () => !inDecoy.value && !conn.value?.browser && (!!conn.value?.local || me.value?.role === "admin"),
);

/** Songs whose lyrics are being timed in the background, by track id. */
export const timing = signal<Record<number, string>>({});

/**
 * Times lyrics to the song on the library's computer (YouTube's captions or
 * Whisper) and waits for it, even with the lyrics window closed. With
 * `save`, the server saves them and the lyrics are loaded again here.
 * Resolves with the timed text, or throws with why it couldn't.
 */
export async function timeToSong(t: Track, text: string, save: boolean): Promise<string> {
  const a = api.value;
  if (!a) throw new Error("Not connected");
  const set = (step: string | null) => {
    const next = { ...timing.value };
    if (step === null) delete next[t.id];
    else next[t.id] = step;
    timing.value = next;
  };
  try {
    let j = await a.timeLyrics(t.id, text, save, lyricsOnline.value);
    while (j.state === "running") {
      set(j.step);
      await new Promise((r) => setTimeout(r, 2000));
      j = await a.transcribeStatus(t.id);
    }
    if (j.state === "failed") throw new Error(j.error);
    if (j.state !== "done") throw new Error("Timing stopped");
    if (j.saved) await reloadLyrics(t);
    return j.lyrics.synced ?? j.lyrics.plain ?? "";
  } finally {
    set(null);
  }
}

/** The lyrics panel on Now playing is open. */
export const lyricsOpen = signal(false);
