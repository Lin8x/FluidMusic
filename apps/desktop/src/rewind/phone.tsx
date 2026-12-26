// Rewind for the phone apps: the same show as the desktop and web app, packed
// into one page (vite.rewind.config.ts) that the Android, iPhone and iPad apps
// open over everything else. The app puts what it needs in window.REWIND
// before this runs, and hears back through `tell`.
import { render } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import type { Lyrics, Track } from '../lib/api';
import type { HistoryEntry } from '../lib/history';
import { parseLrc, type LrcLine } from '../lib/lrc';
import { deckVolume, gainFactor } from '../lib/playback';
import { buildRewind, rewindYears } from '../lib/rewind';
import { Show, type ShowHost } from './Show';

/** What the phone app gives the page. */
interface Given {
  history: HistoryEntry[];
  /** The songs you can see (never hidden or decoy ones). */
  tracks: Track[];
  /** Your server, and the key this phone uses there. */
  url: string;
  token: string;
  /** Covers changed on this phone: song id to version. */
  covers?: Record<string, number>;
  /** Songs kept on this phone: song id to an address to fetch it from, or '' to ask the app for it. */
  files?: Record<string, string>;
  transcoding: boolean;
  /** Format the phone's player can always play when your server converts. */
  format: 'opus' | 'aac';
  normalize: boolean;
  calm: boolean;
  lyricsOnline: boolean;
  /** Playlist names there already are. */
  playlists: string[];
}

type Message = { do: 'close' } | { do: 'playlist'; name: string; ids: number[] } | { do: 'image'; name: string; data: string } | { do: 'song'; id: number };

declare global {
  interface Window {
    REWIND?: Given;
    /** The app's answers: 'image' with whether it was saved, 'song:<id>' with the file in base64 (or null). */
    REWIND_REPLY?: (to: string, answer: unknown) => void;
    /** Android. */
    FluidRewind?: { tell(json: string): void };
    /** iPhone and iPad. */
    webkit?: { messageHandlers?: { rewind?: { postMessage(json: string): void } } };
  }
}

function tell(m: Message): void {
  const json = JSON.stringify(m);
  if (window.FluidRewind) window.FluidRewind.tell(json);
  else window.webkit?.messageHandlers?.rewind?.postMessage(json);
}

const waiting = new Map<string, (answer: unknown) => void>();
window.REWIND_REPLY = (to, answer) => {
  waiting.get(to)?.(answer);
  waiting.delete(to);
};
/** Sends a message and waits for the app's answer to it. */
const ask = (m: Message, to: string): Promise<unknown> =>
  new Promise((done) => {
    waiting.set(to, done);
    tell(m);
  });

const base64 = (b: Blob): Promise<string> =>
  new Promise((done, fail) => {
    const r = new FileReader();
    r.onload = () => done(String(r.result).split(',')[1] ?? '');
    r.onerror = () => fail(r.error);
    r.readAsDataURL(b);
  });

function hostFor(g: Given): ShowHost {
  const at = (path: string, q: Record<string, string> = {}) => `${g.url}${path}?${new URLSearchParams({ token: g.token, ...q })}`;
  const kept = new Map<number, Promise<string | null>>();
  /** A song kept on this phone, so the show plays away from your server too. */
  const keptUrl = (id: number) => {
    let got = kept.get(id);
    if (!got) {
      const from = g.files?.[id];
      got = (async () => {
        const src = from || (await ask({ do: 'song', id }, `song:${id}`));
        if (typeof src !== 'string') return null;
        const r = await fetch(from ? src : `data:application/octet-stream;base64,${src}`);
        return r.ok ? URL.createObjectURL(await r.blob()) : null;
      })().catch(() => null);
      kept.set(id, got);
    }
    return got;
  };
  const words = new Map<number, Promise<LrcLine[] | null>>();
  return {
    async url(tr, attempt) {
      const ways = [
        g.files?.[tr.id] !== undefined ? await keptUrl(tr.id) : null,
        at(`/api/tracks/${tr.id}/stream`),
        g.transcoding ? at(`/api/tracks/${tr.id}/stream`, { format: g.format, bitrate: '256' }) : null,
      ].filter((x) => x !== null);
      return ways[attempt] ?? null;
    },
    volume: (tr) => deckVolume(1, gainFactor(tr, g.normalize)),
    lyrics(tr) {
      let got = words.get(tr.id);
      if (!got) {
        got = fetch(`${g.url}/api/tracks/${tr.id}/lyrics?online=${g.lyricsOnline ? 1 : 0}`, { headers: { Authorization: `Bearer ${g.token}` } })
          .then((r) => (r.ok ? (r.json() as Promise<{ lyrics: Lyrics | null }>) : null))
          .then((r) => (r?.lyrics?.synced ? parseLrc(r.lyrics.synced) : null))
          .catch(() => null);
        words.set(tr.id, got);
      }
      return got;
    },
    coverUrl: (id) => at(`/api/tracks/${id}/cover`, g.covers?.[id] ? { v: String(g.covers[id]) } : {}),
    savePlaylist: (name, list) => tell({ do: 'playlist', name, ids: list.map((x) => x.id) }),
    hasPlaylist: (name) => g.playlists.includes(name),
    async saveImage(name, png) {
      return (await ask({ do: 'image', name, data: await base64(png) }, 'image')) === true;
    },
    close: () => tell({ do: 'close' }),
  };
}

function Page({ given }: { given: Given }) {
  const years = useMemo(() => rewindYears(given.history), []);
  const [year, setYear] = useState(years[0]);
  const host = useMemo(() => hostFor(given), []);
  const r = useMemo(() => buildRewind(given.history, year, given.tracks), [year]);
  const still = given.calm || matchMedia('(prefers-reduced-motion: reduce)').matches;
  return <Show key={year} r={r} library={given.tracks} years={years} onYear={setYear} still={still} host={host} />;
}

const given = window.REWIND;
if (given?.history?.length) render(<Page given={given} />, document.getElementById('app')!);
else tell({ do: 'close' });
