// Rewind, the show: your year as full-screen scenes, each playing the song
// it's about. Used by the desktop and web app (components/Rewind.tsx), and
// packed into one page for the phone apps (phone.tsx), so it knows nothing of
// the app around it: everything it needs comes in through `host`.
import { createContext } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Icon } from '../components/Icon';
import type { Track } from '../lib/api';
import { plural } from '../lib/format';
import { t } from '../lib/i18n';
import type { LrcLine } from '../lib/lrc';
import { activeLine } from '../lib/lrc';
import type { Rewind, RewindSong } from '../lib/rewind';
import { cardBlob, drawCard } from './card';
import { LOOKS, PICTURE_TOP, raceMonth, Ribbons, SKIES, cardBox, fiveRow, type Frame } from './ribbons';
import './rewind.css';
import { Sound, type SoundHost } from './sound';
import { buildScenes, finder, fiveLanded, guessOptions, type Scene, type SceneId } from './story';

export const FONT = "'Anybody', Inter, system-ui, sans-serif";

export interface ShowHost extends SoundHost {
  coverUrl(trackId: number): string | null;
  /** Makes a playlist of these songs. */
  savePlaylist(name: string, tracks: Track[]): void;
  hasPlaylist(name: string): boolean;
  /** Saves the picture; resolves to false when nothing was saved. */
  saveImage(name: string, png: Blob): Promise<boolean>;
  close(): void;
}

/** Runs once a frame with the scene's time in milliseconds. */
type Tick = (ms: number) => void;
interface Stage {
  id: SceneId | 'intro';
  r: Rewind;
  still: boolean;
  /** The song this scene picked to tell about. */
  song: RewindSong | null;
  frame: Frame;
  host: ShowHost;
  sound: Sound;
  find: ReturnType<typeof finder>;
  ticks: Set<Tick>;
  next(): void;
  confetti(x: number, y: number): void;
}
const StageContext = createContext<Stage>(null!);
const useStage = () => useContext(StageContext);

function useTick(fn: Tick): void {
  const { ticks } = useStage();
  const ref = useRef(fn);
  ref.current = fn;
  useLayoutEffect(() => {
    const run: Tick = (ms) => ref.current(ms);
    run(0);
    ticks.add(run);
    return () => void ticks.delete(run);
  }, [ticks]);
}

const month = (i: number) => new Date(2026, i, 1).toLocaleString(undefined, { month: 'long' });
const hourName = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });
const longDay = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

// ---------- pieces ----------

/** A song's cover, or a flat square with its first letter. */
function Art({ id, seed, class: cls = '' }: { id: number | null; seed: string; class?: string }) {
  const { host } = useStage();
  const [bad, setBad] = useState(false);
  const url = id != null ? host.coverUrl(id) : null;
  return (
    <span class={`rs-art ${cls}`} aria-hidden="true">
      {url && !bad ? <img src={url} alt="" onError={() => setBad(true)} /> : <b>{seed.trim().charAt(0).toUpperCase() || '♪'}</b>}
    </span>
  );
}

/** Words that rise from behind a line, stretching as they come. */
function Words({ children, delay = 0, step = 70 }: { children: string; delay?: number; step?: number }) {
  return (
    <span class="rs-words" aria-label={children}>
      {children.split(' ').map((w, i) => (
        <span class="rs-mask" aria-hidden="true">
          <span style={{ animationDelay: `${delay + i * step}ms` }}>{w}</span>
        </span>
      ))}
    </span>
  );
}

const Say = ({ children, delay = 0 }: { children: string; delay?: number }) => (
  <p class="rs-say">
    <Words delay={delay}>{children}</Words>
  </p>
);
const Note = ({ children, delay = 0 }: { children: ComponentChildren; delay?: number }) => (
  <p class="rs-note" style={{ animationDelay: `${delay}ms` }}>
    {children}
  </p>
);

/** The biggest type that fits in `lines` lines of `max` units; long names get more, smaller lines. */
function Big({ children, max = 15, lines = 2, class: cls = '' }: { children: ComponentChildren; max?: number; lines?: number; class?: string }) {
  const { frame } = useStage();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // Under a tall window's words there has to be room for the picture.
      let size = (frame.wide || lines === 1 ? max : Math.min(max, 8.5)) * frame.s;
      const room = size * lines * 1.05;
      // At its widest, and not halfway through arriving.
      el.classList.add('measure');
      el.classList.remove('split');
      for (let k = 0; k < 40; k++) {
        el.style.fontSize = `${size}px`;
        if (el.scrollWidth <= el.clientWidth + 1 && el.offsetHeight <= room) break;
        // One endless word: break it rather than make it tiny.
        if (size < 4.6 * frame.s) el.classList.add('split');
        else size *= 0.94;
        if (size < 4.6 * frame.s && el.offsetHeight > room) size *= 0.94;
      }
      el.classList.remove('measure');
    };
    fit();
    let on = true;
    void document.fonts?.ready.then(() => on && fit());
    return () => {
      on = false;
    };
  }, [children, frame, max, lines]);
  return (
    <div ref={ref} class={`rs-big ${cls}`}>
      {children}
    </div>
  );
}

/** Counts up to `to`, landing after `ms`. */
function Count({ to, ms = 1900, delay = 300 }: { to: number; ms?: number; delay?: number }) {
  const { still } = useStage();
  const ref = useRef<HTMLSpanElement>(null);
  useTick((now) => {
    const p = still ? 1 : Math.min(1, Math.max(0, (now - delay) / ms));
    const s = Math.round(to * (1 - (1 - p) ** 4)).toLocaleString();
    if (ref.current && ref.current.textContent !== s) ref.current.textContent = s;
  });
  return (
    <span class="rs-count" data-to={to.toLocaleString()} aria-label={to.toLocaleString()}>
      <span ref={ref} aria-hidden="true" />
    </span>
  );
}

/** The scene's picture, in the middle of the ribbons. */
const Figure = ({ children, size = 1, class: cls = '' }: { children: ComponentChildren; size?: number; class?: string }) => (
  <div class={`rs-figure ${cls}`} style={{ '--size': size }}>
    {children}
  </div>
);

/** A scene's words. When they'd run into the picture (a long name, a small window), all of them shrink together. */
function Copy({ children, class: cls = '' }: { children: ComponentChildren; class?: string }) {
  const { frame, id } = useStage();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const high = el.offsetHeight;
      const fits = (room: number) => Math.max(0.5, Math.min(1, room / Math.max(1, high)));
      let k;
      if (!frame.wide) k = fits(frame.h * (PICTURE_TOP[id] ?? 0.9) - el.offsetTop);
      else if (cls === 'top') k = fits(frame.h * 0.68 - el.offsetTop);
      else if (id !== 'song') k = fits(frame.h * 0.76);
      else {
        // The song's words end above its lyrics, and move up when they have to.
        const end = frame.h - 56 - frame.s * 14;
        k = fits(end - (frame.h > 480 ? 76 : 28));
        el.style.top = `${Math.min(frame.h * 0.52, end - (high * k) / 2)}px`;
      }
      el.style.setProperty('--k', String(k));
    };
    fit();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    watch?.observe(el);
    return () => watch?.disconnect();
  }, [frame, id]);
  return (
    <div ref={ref} class={`rs-copy ${cls}`}>
      {children}
    </div>
  );
}

// ---------- scenes ----------

function Spool() {
  const { r, still } = useStage();
  const ref = useRef<HTMLSpanElement>(null);
  const now = Date.now();
  const start = new Date(r.year, 0, 1).getTime();
  const end = Math.min(now, new Date(r.year, 11, 31).getTime());
  useTick((ms) => {
    const p = still ? 1 : Math.min(1, Math.max(0, (ms - 150) / 2100));
    // Winds up, races, and stops on January 1.
    const e = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
    const s = new Date(end - (end - start) * e).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    if (ref.current && ref.current.textContent !== s) ref.current.textContent = s;
  });
  return (
    <div class="rs-middle">
      <span class="rs-date" ref={ref} />
    </div>
  );
}

function First() {
  const { r } = useStage();
  const s = r.first!;
  return (
    <>
      <Copy>
        <Say delay={150}>{t('rewind.firstOn', { day: longDay(s.at) })}</Say>
        <Big max={13} lines={3}>
          <Words delay={600}>{s.title}</Words>
        </Big>
        <Note delay={1050}>{t('rewind.by', { artist: s.artist })}</Note>
      </Copy>
      <Figure size={1.62}>
        <Art id={s.track_id} seed={s.title} />
      </Figure>
    </>
  );
}

function Minutes() {
  const { r } = useStage();
  const hours = Math.round(r.minutes / 60);
  const days = r.minutes / 1440;
  return (
    <Copy class="top">
      <Say delay={150}>{t('rewind.listenedFor')}</Say>
      <Big max={26} lines={1} class="beat num">
        <Count to={r.minutes} ms={1500} />
      </Big>
      <Say delay={450}>{t(r.minutes === 1 ? 'rewind.minuteOf' : 'rewind.minutesOf')}</Say>
      {hours >= 2 && (
        <Note delay={1700}>{days >= 2 ? t('rewind.daysLine', { days: days.toFixed(days < 10 ? 1 : 0) }) : t('rewind.hoursLine', { hours: hours.toLocaleString() })}</Note>
      )}
    </Copy>
  );
}

function Months() {
  const { r, song: s } = useStage();
  return (
    <Copy class="top narrow">
      <Say delay={150}>{t('rewind.loudest')}</Say>
      <Big max={15} lines={1}>
        <Words delay={1000}>{month(r.peakMonth)}</Words>
      </Big>
      {s && <Note delay={1450}>{t('rewind.monthSong', { minutes: plural(r.months[r.peakMonth], 'minute'), song: s.title })}</Note>}
    </Copy>
  );
}

function Binge() {
  const { r } = useStage();
  const s = r.binge!;
  return (
    <Copy>
      <Say delay={150}>{t('rewind.bingeOn', { day: longDay(s.at), song: s.title })}</Say>
      <Big max={24} lines={1} class="beat num">
        <Count to={s.plays} ms={1400} />
      </Big>
      <Say delay={500}>{t('rewind.bingeTimes')}</Say>
      <Note delay={1700}>{t('rewind.bingeNote')}</Note>
    </Copy>
  );
}

function Clock() {
  const { r } = useStage();
  return (
    <Copy>
      <Say delay={150}>{t('rewind.styleIs')}</Say>
      <Big max={12} lines={2}>
        <Words delay={750}>{t(`rewind.style.${r.style}`)}</Words>
      </Big>
      <Note delay={1250}>
        {t(`rewind.styleSub.${r.style}`, { pct: Math.round(r.styleShare * 100) })} {r.peakHour >= 0 && t('rewind.peakHour', { hour: hourName(r.peakHour) })}
      </Note>
    </Copy>
  );
}

function Era() {
  const { r, song } = useStage();
  const e = r.era!;
  return (
    <Copy class="top">
      <Say delay={150}>{t('rewind.eraIs', { now: r.year })}</Say>
      <Big max={22} lines={1} class="beat">
        <Words delay={650}>{t('rewind.decade', { decade: e.decade })}</Words>
      </Big>
      <Note delay={1150}>{t('rewind.eraNote', { pct: Math.round(e.share * 100), song: song?.title ?? '' })}</Note>
    </Copy>
  );
}

function Race() {
  const { r, still } = useStage();
  const ref = useRef<HTMLSpanElement>(null);
  // As wide as the longest month, so none runs off the side and none changes size.
  const longest = useMemo(() => Array.from({ length: 12 }, (_, i) => month(i)).reduce((a, b) => (b.length > a.length ? b : a)), []);
  useTick((ms) => {
    const s = month(Math.round(raceMonth(still ? 99 : ms / 1000)));
    if (ref.current && ref.current.textContent !== s) ref.current.textContent = s;
  });
  return (
    <Copy class="top narrow">
      <Say delay={150}>{t('rewind.raceTitle')}</Say>
      <Big max={8.5} lines={1}>
        <span class="rs-month" data-to={longest}>
          <span ref={ref} />
        </span>
      </Big>
      <Note delay={600}>{t('rewind.artistsCount', { n: plural(r.artists, 'artist') })}</Note>
    </Copy>
  );
}

function TopArtist() {
  const { r } = useStage();
  const a = r.topArtists[0];
  const share = Math.round((a.plays / Math.max(1, r.plays)) * 100);
  return (
    <>
      <Copy>
        <Say delay={150}>{t('rewind.topArtistIs')}</Say>
        <Big max={15} lines={3} class="beat">
          <Words delay={900} step={100}>
            {a.name}
          </Words>
        </Big>
        <Note delay={1450}>{t('rewind.artistNote', { minutes: plural(a.minutes, 'minute'), pct: share })}</Note>
      </Copy>
      <Figure size={1.9} class="round late">
        <Art id={a.track_id} seed={a.name} />
      </Figure>
    </>
  );
}

function TopAlbum() {
  const { r } = useStage();
  const a = r.topAlbums[0];
  return (
    <>
      <Copy>
        <Say delay={150}>{t('rewind.albumIs')}</Say>
        <Big max={13} lines={3}>
          <Words delay={700}>{a.name}</Words>
        </Big>
        <Note delay={1150}>{t('rewind.albumNote', { artist: a.artist, plays: plural(a.plays, 'play') })}</Note>
      </Copy>
      <Figure size={1.8}>
        <Art id={a.track_id} seed={a.name} />
      </Figure>
    </>
  );
}

/** The top song plays, muffled: which one is it? */
function Guess() {
  const { r, sound, next, confetti } = useStage();
  const options = useMemo(() => guessOptions(r), [r]);
  const [picked, setPicked] = useState<number | null>(null);
  const right = options.indexOf(r.topSongs[0]);
  const pick = (i: number, e: MouseEvent) => {
    if (picked !== null) return;
    setPicked(i);
    sound.clear();
    if (i === right) {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      confetti(b.left + b.width / 2, b.top + b.height / 2);
    }
    setTimeout(next, 1700);
  };
  return (
    <div class="rs-guess">
      {/* The answer takes the question's place. */}
      <div class="rs-ask">
        <div style={{ visibility: picked === null ? 'visible' : 'hidden' }}>
          <Say delay={300}>{t('rewind.guess')}</Say>
        </div>
        <p class="rs-say rs-verdict" aria-live="polite">
          {picked !== null && <Words>{t(picked === right ? 'rewind.guessRight' : 'rewind.guessWrong')}</Words>}
        </p>
      </div>
      <div class="rs-options">
        {options.map((s, i) => (
          <button
            class={`b rs-option${picked === null ? '' : i === right ? ' right' : i === picked ? ' wrong' : ' out'}`}
            style={{ animationDelay: `${500 + i * 110}ms` }}
            onClick={(e) => pick(i, e as unknown as MouseEvent)}
          >
            <Art id={s.track_id} seed={s.title} />
            <b>{s.title}</b>
            <span>{s.artist}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The words being sung, when the song has timed lyrics. */
function Sung({ track }: { track: Track | null }) {
  const { host, sound } = useStage();
  const [lines, setLines] = useState<LrcLine[] | null>(null);
  const [at, setAt] = useState(-1);
  useEffect(() => {
    let on = true;
    if (track) void host.lyrics(track).then((l) => on && setLines(l), () => undefined);
    return () => {
      on = false;
    };
  }, [track]);
  useTick(() => {
    if (lines && track && sound.now?.id === track.id) setAt(activeLine(lines, sound.position));
  });
  const text = lines?.[at]?.text;
  return (
    <p class="rs-sung" aria-hidden="true">
      {text && (
        <Words key={at} step={40}>
          {text}
        </Words>
      )}
    </p>
  );
}

function TopSong() {
  const { r, find } = useStage();
  const s = r.topSongs[0];
  return (
    <>
      <Copy>
        <Say delay={250}>{t('rewind.songOfYear')}</Say>
        <Big max={15} lines={3} class="beat">
          <Words delay={500} step={100}>
            {s.title}
          </Words>
        </Big>
        <Note delay={1100}>{t('rewind.songNote', { artist: s.artist, plays: plural(s.plays, 'time') })}</Note>
      </Copy>
      <Sung track={find(s)} />
      <Figure size={1.75} class="round">
        <span class="rs-record">
          <Art id={s.track_id} seed={s.title} />
        </span>
      </Figure>
    </>
  );
}

function TopFive() {
  const { r, frame, still } = useStage();
  const n = r.topSongs.length;
  const [landed, setLanded] = useState(still ? n : 0);
  useTick((ms) => {
    const k = still ? n : fiveLanded(ms, n);
    if (k !== landed) setLanded(k);
  });
  return (
    <div class="rs-five">
      <Say delay={200}>{t('rewind.fiveTitle')}</Say>
      {r.topSongs.map((s, i) => {
        const row = fiveRow(frame, n, i);
        return (
          <div class={`rs-row${i >= n - landed ? ' in' : ''}${i === n - landed ? ' now' : ''}${i === n - landed - 1 ? ' soon' : ''}`} style={{ top: `${row.y - row.h / 2}px`, height: `${row.h}px` }}>
            <span class="rs-place">{i + 1}</span>
            <Art id={s.track_id} seed={s.title} />
            <span class="rs-row-t">
              <b>{s.title}</b>
              <span>{frame.wide ? s.artist : `${plural(s.plays, 'play')} · ${s.artist}`}</span>
            </span>
            <span class="rs-row-n">{plural(s.plays, 'play')}</span>
          </div>
        );
      })}
    </div>
  );
}

function Days() {
  const { r } = useStage();
  return (
    <Copy class="top narrow">
      <Say delay={150}>{t('rewind.daysTitle')}</Say>
      <Big max={20} lines={1} class="num">
        <Count to={r.activeDays} ms={2000} delay={500} />
      </Big>
      <Say delay={400}>{t(r.activeDays === 1 ? 'rewind.dayOf' : 'rewind.daysOf')}</Say>
      <Note delay={1700}>{t('rewind.daysNote', { streak: plural(r.streak, 'day'), songs: plural(r.newSongs, 'song') })}</Note>
    </Copy>
  );
}

function Card({ again, playlist }: { again: () => void; playlist: Track[] }) {
  const { r, host, frame } = useStage();
  const ref = useRef<HTMLCanvasElement>(null);
  const name = t('rewind.playlistName', { year: r.year });
  const [saved, setSaved] = useState(() => host.hasPlaylist(name));
  const [pic, setPic] = useState<'no' | 'busy' | 'yes' | 'failed'>('no');
  const box = cardBox(frame);
  useEffect(() => {
    if (ref.current) void drawCard(ref.current, r, (id) => host.coverUrl(id), FONT);
  }, [r]);
  const save = async () => {
    if (!ref.current) return;
    setPic('busy');
    const png = await cardBlob(ref.current).catch(() => null);
    const ok = png ? await host.saveImage(`fluidmusic-rewind-${r.year}.png`, png).catch(() => false) : false;
    setPic(ok ? 'yes' : 'failed');
  };
  return (
    <div class="rs-end">
      <canvas
        ref={ref}
        class="rs-card"
        role="img"
        aria-label={t('rewind.cardLabel', { year: r.year, song: r.topSongs[0]?.title ?? '', artist: r.topArtists[0]?.name ?? '' })}
        style={{ width: `${box.w}px`, height: `${box.h}px`, left: `${(frame.wide ? frame.x : frame.w / 2) - box.w / 2}px`, top: `${box.y - box.h / 2}px` }}
      />
      <div class="rs-end-t">
        <Big max={11} lines={2}>
          <Words delay={300}>{t('rewind.wrap', { year: r.year })}</Words>
        </Big>
        <div class="rs-acts">
          <button class="b rs-btn main" onClick={() => void save()} disabled={pic === 'busy'}>
            <Icon name={pic === 'yes' ? 'check' : 'download'} size={18} stroke={2.4} /> {t(pic === 'yes' ? 'rewind.imageSaved' : pic === 'failed' ? 'rewind.imageFailed' : 'rewind.saveImage')}
          </button>
          {playlist.length > 1 && (
            <button
              class="b rs-btn"
              disabled={saved}
              onClick={() => {
                host.savePlaylist(name, playlist);
                setSaved(true);
              }}
            >
              <Icon name={saved ? 'check' : 'plus'} size={18} stroke={2.4} /> {saved ? t('rewind.playlistSaved') : t('rewind.savePlaylist', { n: playlist.length })}
            </button>
          )}
          <button class="b rs-btn" onClick={again}>
            <Icon name="repeat" size={18} stroke={2.4} /> {t('rewind.again')}
          </button>
        </div>
        <p class="rs-fine">{t('rewind.private')}</p>
      </div>
    </div>
  );
}

function Intro({ years, onYear, onPlay, music }: { years: number[]; onYear: (y: number) => void; onPlay: () => void; music: boolean }) {
  const { r } = useStage();
  return (
    <Copy class="intro">
      <Say>{t('rewind.yourYear')}</Say>
      <Big max={30} lines={1}>
        <span class="rs-digits" aria-label={String(r.year)}>
          {String(r.year)
            .split('')
            .map((d, i) => (
              <span aria-hidden="true" style={{ animationDelay: `${i * 90}ms, ${900 + i * 160}ms` }}>
                {d}
              </span>
            ))}
        </span>
      </Big>
      {years.length > 1 && (
        <div class="rs-years" role="group" aria-label={t('rewind.year')}>
          {years.map((y) => (
            <button class={`b${y === r.year ? ' on' : ''}`} aria-pressed={y === r.year} onClick={() => onYear(y)}>
              {y}
            </button>
          ))}
        </div>
      )}
      <button class="b rs-btn main start" autofocus onClick={onPlay}>
        <Icon name="play" size={20} fill /> {t('rewind.play')}
      </button>
      <p class="rs-fine">{t(music ? 'rewind.howToSound' : 'rewind.howTo')}</p>
    </Copy>
  );
}

const SCENES: Record<Exclude<SceneId, 'card'>, () => preact.JSX.Element> = {
  spool: Spool,
  first: First,
  minutes: Minutes,
  months: Months,
  binge: Binge,
  clock: Clock,
  era: Era,
  race: Race,
  artist: TopArtist,
  album: TopAlbum,
  guess: Guess,
  song: TopSong,
  five: TopFive,
  days: Days,
};

// ---------- the show ----------

const lookOf = (id: SceneId | 'intro', r: Rewind) => (id === 'clock' ? SKIES[r.style] : LOOKS[id]);

export function Show({ r, library, years, onYear, still, host }: { r: Rewind; library: Track[]; years: number[]; onYear: (y: number) => void; still: boolean; host: ShowHost }) {
  const scenes = useMemo<Scene[]>(() => buildScenes(r, library), [r]);
  const find = useMemo(() => finder(library), [r]);
  const playlist = useMemo(() => {
    const byId = new Map(library.map((x) => [x.id, x]));
    return r.best.flatMap((id) => byId.get(id) ?? []).slice(0, 50);
  }, [r]);
  const music = useMemo(() => scenes.some((s) => s.cues.length), [scenes]);

  const [at, setAt] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [now, setNow] = useState<Track | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);

  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ribbons = useRef<Ribbons | null>(null);
  const bars = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  const ticks = useRef(new Set<Tick>()).current;
  const sound = useRef<Sound | null>(null);
  sound.current ??= new Sound(host);
  const pressedAt = useRef(0);

  const scene = at < 0 ? null : scenes[at];
  const id: SceneId | 'intro' = scene?.id ?? 'intro';
  const hold = paused || pressed;
  // The frame loop reads the latest of these without starting over.
  const live = useRef({ at, scene, hold, r, ms: 0, cue: 0 });
  Object.assign(live.current, { scene, hold, r });
  if (live.current.at !== at) Object.assign(live.current, { at, ms: 0, cue: 0 });

  const go = (d: number) => setAt((x) => (x < 0 ? x : Math.max(0, Math.min(scenes.length - 1, x + d))));
  const next = () => go(1);
  const nextRef = useRef(next);
  nextRef.current = next;
  const begin = () => {
    sound.current!.open();
    sound.current!.muted = quiet;
    setPaused(false);
    setAt(0);
  };

  useEffect(() => {
    const s = sound.current!;
    s.onNow = setNow;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') host.close();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) setPaused((p) => !p);
      else return;
      // The app's own shortcuts stay out of the show.
      e.preventDefault();
      e.stopPropagation();
    };
    const onHide = () => document.hidden && setPaused(true);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onHide);
      s.close();
    };
  }, []);

  useEffect(() => sound.current!.hold(hold), [hold]);
  useEffect(() => {
    sound.current!.muted = quiet;
  }, [quiet]);

  // Entering a scene: load its songs, and the next one's.
  useEffect(() => {
    if (!scene) return;
    const s = sound.current!;
    if (scene.id === 'spool') s.whirr(3500);
    const soon = scene.cues.length > 1 ? scene.cues[1] : scenes[at + 1]?.cues[0];
    if (scene.cues[0]?.after === 0) s.play(scene.cues[0].clip);
    if (soon) s.prepare(soon.clip);
  }, [scene]);

  // The picture: size, and one loop that drives everything.
  useLayoutEffect(() => {
    const rb = new Ribbons(canvas.current!, still, FONT);
    ribbons.current = rb;
    const size = () => {
      const b = root.current!.getBoundingClientRect();
      setFrame(rb.resize(b.width, b.height, window.devicePixelRatio));
    };
    size();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    watch?.observe(root.current!);
    let raf = 0;
    let last = performance.now();
    let clock = 0;
    const step = (time: number) => {
      raf = requestAnimationFrame(step);
      const l = live.current;
      const dt = Math.min(0.05, Math.max(0, (time - last) / 1000));
      last = time;
      const s = sound.current!;
      s.listen(dt);
      const run = l.hold ? 0 : dt;
      clock += run;
      l.ms += run * 1000;
      const cues = l.scene?.cues ?? [];
      if (cues[l.cue] && l.ms >= cues[l.cue].after) {
        const c = cues[l.cue++];
        if (c.after > 0) s.play(c.clip);
        const soon = cues[l.cue] ?? (l.cue === cues.length && cues.length > 1 ? scenes[l.at + 1]?.cues[0] : undefined);
        if (soon) s.prepare(soon.clip);
      }
      for (const f of ticks) f(l.ms);
      const beat = still ? 0 : s.beat;
      root.current?.style.setProperty('--beat', beat.toFixed(3));
      const n = l.r.topSongs.length;
      const landed = l.scene?.id === 'five' ? (still ? n : fiveLanded(l.ms, n)) : 0;
      rb.go(l.scene?.id ?? 'intro', lookOf(l.scene?.id ?? 'intro', l.r));
      rb.draw(l.r, l.ms / 1000, clock, run, { beat, level: still ? 0 : s.level, bands: still ? SILENT : s.bands }, landed);
      const bar = bars.current?.children[l.at]?.firstElementChild as HTMLElement | undefined;
      const done = l.scene ? Math.max(0, Math.min(1, l.ms < 0 ? 1 : l.ms / l.scene.ms)) : 0;
      if (bar && l.scene) bar.style.transform = `scaleX(${done})`;
      if (ring.current) ring.current.style.strokeDashoffset = String(1 - done);
      if (l.scene && l.ms >= l.scene.ms && l.at === live.current.at) {
        l.ms = -1e9; // once
        nextRef.current();
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      watch?.disconnect();
    };
  }, [scenes, still]);

  const look = lookOf(id, r);
  const stage = frame && { id, r, still, song: scene?.song ?? null, frame, host, sound: sound.current, find, ticks, next, confetti: (x: number, y: number) => ribbons.current?.confetti(x, y) };
  const press = (d: number) => ({
    onPointerDown: () => {
      pressedAt.current = Date.now();
      setPressed(true);
    },
    onPointerUp: () => setPressed(false),
    onPointerLeave: () => setPressed(false),
    onPointerCancel: () => setPressed(false),
    onClick: () => Date.now() - pressedAt.current < 350 && go(d),
  });
  const Scene = scene && scene.id !== 'card' ? SCENES[scene.id] : null;
  const vars = frame && { '--s': `${frame.s}px`, '--fx': `${frame.x}px`, '--fy': `${frame.y}px`, '--fr': `${frame.r}px` };

  return (
    <div
      ref={root}
      class={`rs${frame?.wide ? ' wide' : ''}${hold ? ' held' : ''}${still ? ' still' : ''}`}
      data-scene={id}
      role="dialog"
      aria-modal="true"
      aria-label={t('rewind.title', { year: r.year })}
      style={{ '--bg': look.bg, '--fg': look.ink, ...vars }}
      // A clicked button doesn't keep the focus, or the space bar would press it again instead of pausing.
      onMouseDown={(e) => e.preventDefault()}
    >
      <canvas ref={canvas} class="rs-tape" aria-hidden="true" />
      {stage && (
        <StageContext.Provider value={stage}>
          {scene && id !== 'card' && (
            <>
              <button class="b rs-side prev" aria-label={t('rewind.prev')} {...press(-1)} />
              <button class="b rs-side next" aria-label={t('rewind.next')} {...press(1)} />
            </>
          )}
          {/* Runs down to the next scene, so there's never a doubt it's coming. */}
          {scene && id !== 'spool' && id !== 'card' && (
            <button class="b rs-next" aria-label={t('rewind.next')} onClick={next}>
              <svg viewBox="0 0 48 48" aria-hidden="true">
                <circle cx="24" cy="24" r="20" />
                <circle ref={ring} class="on" cx="24" cy="24" r="20" pathLength={1} />
              </svg>
              <Icon name="fwd" size={20} stroke={2.6} />
            </button>
          )}
          {scene && paused && (
            <button class="b rs-btn main rs-paused" onClick={() => setPaused(false)}>
              <Icon name="play" size={18} fill /> {t('rewind.paused')}
            </button>
          )}
          <div class="rs-scene" key={at}>
            {at < 0 && <Intro years={years} onYear={onYear} onPlay={begin} music={music} />}
            {Scene && <Scene />}
            {id === 'card' && <Card again={() => setAt(0)} playlist={playlist} />}
          </div>
          {scene && now && id !== 'spool' && id !== 'guess' && id !== 'five' && id !== 'card' && (
            <div class="rs-now" key={now.id}>
              <Art id={now.id} seed={now.title ?? '?'} />
              <span>
                <b>{now.title}</b>
                <span>{now.artist ?? now.album_artist}</span>
              </span>
              <i class="rs-eq" aria-hidden="true">
                <i />
                <i />
                <i />
              </i>
            </div>
          )}
        </StageContext.Provider>
      )}
      {scene && (
        <div class="rs-bars" ref={bars} aria-hidden="true">
          {scenes.map((_, i) => (
            <span>
              <i key={i === at ? 'now' : i < at ? 'done' : 'todo'} style={{ transform: `scaleX(${i < at ? 1 : 0})` }} />
            </span>
          ))}
        </div>
      )}
      <div class="rs-top">
        <b>{scene ? t('rewind.title', { year: r.year }) : t('rewind.brand')}</b>
        {scene && music && (
          <button class="b" aria-label={t(quiet ? 'rewind.soundOn' : 'rewind.soundOff')} aria-pressed={!quiet} onClick={() => setQuiet(!quiet)}>
            <Icon name={quiet ? 'mute' : 'volume'} size={22} />
          </button>
        )}
        {scene && (
          <button class="b" aria-label={t(paused ? 'rewind.resume' : 'rewind.pause')} onClick={() => setPaused(!paused)}>
            <Icon name={paused ? 'play' : 'pause'} size={20} fill />
          </button>
        )}
        <button class="b" aria-label={t('rewind.close')} onClick={() => host.close()}>
          <Icon name="close" size={22} stroke={2.4} />
        </button>
      </div>
    </div>
  );
}

const SILENT = new Float32Array(16);
