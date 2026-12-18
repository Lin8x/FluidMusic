// Rewind: your year in music, as a story. Each slide has its own colours that
// melt into the next, numbers count up, charts draw themselves in, and your
// songs of the year play underneath when they're in your library.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Track } from '../lib/api';
import { t } from '../lib/i18n';
import { history } from '../lib/listening';
import { playTracks, playing, toggle } from '../lib/player';
import { buildRewind, rewindYears, type Rewind } from '../lib/rewind';
import { inDecoy } from '../lib/profiles';
import { overlay, settings, tracks } from '../lib/store';
import { plural } from '../lib/format';
import { Cover } from './Cover';
import { Icon } from './Icon';

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2026, i, 1).toLocaleString(undefined, { month: 'short' }));
const monthName = (i: number) => new Date(2026, i, 1).toLocaleString(undefined, { month: 'long' });
const hourName = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });

/** The newest year with plays, and its summary (null with no history). */
export function useRewind(year?: number): Rewind | null {
  const h = history.value;
  const lib = tracks.value;
  return useMemo(() => {
    const y = year ?? rewindYears(h)[0];
    return y ? buildRewind(h, y, lib) : null;
  }, [h, lib, year]);
}

/** Animations off: the Calm setting, or the system's reduced motion. */
function still(): boolean {
  if (settings.value.calm) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Counts from 0 up to `to` with an ease-out, starting after `delay` ms. */
function useCountUp(to: number, ms = 1600, delay = 0): number {
  const [v, setV] = useState(() => (still() ? to : 0));
  useEffect(() => {
    if (still()) {
      setV(to);
      return;
    }
    let raf = 0;
    const start = performance.now() + delay;
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / ms));
      setV(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return v;
}

/** Words that rise in one after another. */
function Rise({ text, delay = 0, cls = '' }: { text: string; delay?: number; cls?: string }) {
  return (
    <span class={`rw-rise ${cls}`} aria-label={text}>
      {text.split(' ').map((w, i) => (
        <span class="rw-w" aria-hidden="true" style={{ animationDelay: `${delay + i * 70}ms` }}>
          {w}{' '}
        </span>
      ))}
    </span>
  );
}

/** Library songs for the year's top songs, to play under the story. */
function soundtrack(r: Rewind, lib: Track[]): Track[] {
  const byId = new Map(lib.map((x) => [x.id, x]));
  return r.topSongs.map((s) => (s.track_id != null ? byId.get(s.track_id) : undefined)).filter((x): x is Track => !!x);
}

/** "Your year in music" on Home: drifting colour, a fan of your top covers, and the year. */
export function RewindCard() {
  const r = useRewind();
  if (inDecoy.value || !r || !r.plays) return null;
  const top = r.topSongs[0];
  const fan = r.topSongs.slice(0, 3);
  return (
    <section class="rewind-card">
      <div class="rwc-blobs" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <div class="rwc-fan" aria-hidden="true">
        {fan.map((s, i) => (
          <span class={`rwc-c c${i}`}>
            <Cover trackId={s.track_id} seed={s.title} radius={10} />
          </span>
        ))}
      </div>
      <div class="rw-card-t">
        <div class="rw-kicker">{t('rewind.yourYear')}</div>
        <div class="rw-year">{r.year}</div>
        <div class="rw-ready">{t('rewind.ready')}</div>
        <div class="rw-sum">
          {t('rewind.summary', {
            minutes: plural(r.minutes, 'minute'),
            artists: plural(r.artists, 'artist'),
            song: top?.title ?? '',
            plays: top?.plays === 1 ? 'once' : plural(top?.plays ?? 0, 'time'),
          })}
        </div>
        <button class="b rw-play" onClick={() => (overlay.value = 'rewind')}>
          <Icon name="play" size={15} fill /> {t('rewind.play')}
        </button>
      </div>
    </section>
  );
}

/** Each slide's three colours; the stage melts from one set to the next. */
const THEMES: [string, string, string][] = [
  ['#ff4d8d', '#7a5cff', '#1b0f3d'], // minutes
  ['#2b6cff', '#00d4c8', '#07122e'], // clock
  ['#ff8a3d', '#ff2e63', '#2a0a1f'], // top artist
  ['#b3ff4d', '#1fbf75', '#06241a'], // artists 2-5
  ['#ffd23f', '#ff6b3d', '#2b1203'], // song of the year
  ['#7a5cff', '#ff4dd8', '#160a33'], // top songs
  ['#00d4ff', '#7a5cff', '#081433'], // genres and more
  ['#ff4d8d', '#ffd23f', '#1a0d2e'], // summary
];
const INTRO: [string, string, string] = ['#7a5cff', '#ff4d8d', '#0f0a26'];
const SLIDES = THEMES.length;
const SLIDE_MS = 7000;

export function RewindOverlay() {
  const years = rewindYears(history.value);
  const [year, setYear] = useState<number | undefined>(years[0]);
  const r = useRewind(year);
  const [at, setAt] = useState(-1);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [sound, setSound] = useState(true);
  const holdAt = useRef(0);
  const started = useRef(false);
  const music = useMemo(() => (r ? soundtrack(r, tracks.value) : []), [r]);

  const stopMusic = () => {
    if (started.current && playing.value) toggle();
    started.current = false;
  };
  const close = () => {
    stopMusic();
    overlay.value = null;
  };
  const begin = () => {
    setAt(0);
    setPaused(false);
    if (sound && music.length && !started.current) {
      playTracks(music);
      started.current = true;
    }
  };
  const go = (d: number) => setAt((x) => Math.max(0, Math.min(SLIDES - 1, x + d)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => () => stopMusic(), []);
  useEffect(() => {
    if (at < 0 || at >= SLIDES - 1 || paused || held) return;
    const id = setTimeout(() => go(1), SLIDE_MS);
    return () => clearTimeout(id);
  }, [at, paused, held]);

  if (!r || inDecoy.value) return null;
  const [a, b, c] = at < 0 ? INTRO : THEMES[at];
  const song = r.topSongs[0];
  const toggleSound = () => {
    if (sound) stopMusic();
    else if (at >= 0 && music.length) {
      playTracks(music);
      started.current = true;
    }
    setSound(!sound);
  };
  // Tap a side to skip; hold anywhere on it to pause, like a story.
  const side = (d: number) => ({
    onPointerDown: () => {
      holdAt.current = Date.now();
      setHeld(true);
    },
    onPointerUp: () => setHeld(false),
    onPointerLeave: () => setHeld(false),
    onClick: () => {
      if (Date.now() - holdAt.current < 300) go(d);
    },
  });

  return (
    <div class="rewind" role="dialog" aria-modal="true" aria-label={t('rewind.title', { year: r.year })} style={{ '--rw-a': a, '--rw-b': b, '--rw-c': c }}>
      {song && (
        <div class="rw-ambient" aria-hidden="true">
          <Cover trackId={song.track_id} seed={song.title} radius={0} />
        </div>
      )}
      <button class="b rw-x" aria-label={t('rewind.close')} onClick={close}>
        <Icon name="close" size={18} stroke={2.4} />
      </button>
      <div class={`rw-stage${held || paused ? ' held' : ''}`}>
        <div class="rw-bg" aria-hidden="true">
          <i />
          <i />
          <i />
          <span class="rw-grain" />
        </div>
        {at < 0 ? (
          <Intro r={r} years={years} onYear={setYear} onPlay={begin} music={music.length > 0} />
        ) : (
          <>
            <div class="rw-bars">
              {Array.from({ length: SLIDES }, (_, i) => (
                <span class={i < at ? 'done' : i === at ? (paused || held ? 'now paused' : 'now') : ''} style={{ '--rw-ms': `${SLIDE_MS}ms` }} key={`${i}-${i === at ? at : ''}`}>
                  <i />
                </span>
              ))}
            </div>
            <div class="rw-head">
              <span>{t('rewind.title', { year: r.year })}</span>
              <span class="rw-head-b">
                {music.length > 0 && (
                  <button class="b rw-ic" aria-label={sound ? t('rewind.soundOff') : t('rewind.soundOn')} aria-pressed={sound} onClick={toggleSound}>
                    <Icon name={sound ? 'volume' : 'mute'} size={16} />
                  </button>
                )}
                <button class="b rw-ic" aria-label={paused ? t('rewind.resume') : t('rewind.pause')} onClick={() => setPaused(!paused)}>
                  <Icon name={paused ? 'play' : 'pause'} size={15} fill />
                </button>
              </span>
            </div>
            <div class="rw-slot" key={at}>
              {at === 0 && <Minutes r={r} />}
              {at === 1 && <Clock r={r} />}
              {at === 2 && <TopArtist r={r} />}
              {at === 3 && <MoreArtists r={r} />}
              {at === 4 && <SongOfYear r={r} />}
              {at === 5 && <TopSongs r={r} />}
              {at === 6 && <Extras r={r} />}
              {at === 7 && <Summary r={r} onAgain={() => setAt(0)} />}
            </div>
            <button class="b rw-prev" aria-label={t('rewind.prev')} {...side(-1)} />
            {at < SLIDES - 1 && <button class="b rw-next" aria-label={t('rewind.next')} {...side(1)} />}
          </>
        )}
      </div>
    </div>
  );
}

function Intro({ r, years, onYear, onPlay, music }: { r: Rewind; years: number[]; onYear: (y: number) => void; onPlay: () => void; music: boolean }) {
  const orbit = r.topSongs.slice(0, 5);
  return (
    <div class="rw-slide rw-cover">
      <div class="rw-kicker">{t('rewind.brand')}</div>
      <div class="rw-orbit" aria-hidden="true">
        {orbit.map((s, i) => (
          <span class="rw-orbit-i" style={{ '--i': i, '--n': orbit.length }}>
            <span>
              <Cover trackId={s.track_id} seed={s.title} radius={12} />
            </span>
          </span>
        ))}
      </div>
      <div class="rw-big-year" aria-label={String(r.year)}>
        {String(r.year)
          .split('')
          .map((d, i) => (
            <span aria-hidden="true" style={{ animationDelay: `${200 + i * 110}ms` }}>
              {d}
            </span>
          ))}
      </div>
      <div class="rw-lead">{t('rewind.madeHere')}</div>
      {years.length > 1 && (
        <div class="seg rw-years" role="group" aria-label={t('rewind.year')}>
          {years.map((y) => (
            <button class={`b seg-i${y === r.year ? ' on' : ''}`} aria-pressed={y === r.year} onClick={() => onYear(y)}>
              {y}
            </button>
          ))}
        </div>
      )}
      <button class="b rw-play big" onClick={onPlay}>
        <Icon name="play" size={18} fill /> {t('rewind.play')}
      </button>
      <div class="rw-fine">{music ? t('rewind.howToSound') : t('rewind.howTo')}</div>
    </div>
  );
}

function Minutes({ r }: { r: Rewind }) {
  const n = useCountUp(r.minutes, 1800, 350);
  const peak = Math.max(1, ...r.months);
  const hours = Math.round(r.minutes / 60);
  return (
    <div class="rw-slide">
      <Rise text={t('rewind.listenedFor')} cls="rw-lead" />
      <div class="rw-huge rw-glow">{n.toLocaleString()}</div>
      <Rise text={t('rewind.minutesPlays', { plays: plural(r.plays, 'play'), songs: plural(r.songs, 'song') })} cls="rw-lead" delay={500} />
      {hours >= 2 && <div class="rw-pill rw-in" style={{ animationDelay: '1.6s' }}>{t('rewind.hoursLine', { hours: hours.toLocaleString() })}</div>}
      <div class="rw-months" aria-label={t('rewind.timeline')}>
        {r.months.map((m, i) => (
          <span class={`rw-month${i === r.peakMonth ? ' peak' : ''}`} title={`${MONTHS[i]}: ${m.toLocaleString()} min`} style={{ height: `${Math.max(3, (m / peak) * 100)}%`, animationDelay: `${900 + i * 70}ms` }}>
            {i === r.peakMonth && <b class="rw-flag">{MONTHS[i]}</b>}
          </span>
        ))}
      </div>
      <div class="rw-axis">
        <span>{MONTHS[0]}</span>
        <span>{r.peakMonth >= 0 ? t('rewind.peak', { month: monthName(r.peakMonth) }) : ''}</span>
        <span>{MONTHS[11]}</span>
      </div>
    </div>
  );
}

/** A 24-hour clock whose spokes are your plays in each hour, with the sky of your listening style in the middle. */
function Clock({ r }: { r: Rewind }) {
  const pct = useCountUp(Math.round(r.styleShare * 100), 1200, 900);
  const max = Math.max(1, ...r.hours);
  const R0 = 64;
  const R1 = 132;
  return (
    <div class="rw-slide center">
      <Rise text={t('rewind.styleTitle')} cls="rw-lead" />
      <div class="rw-clock">
        <svg viewBox="-150 -150 300 300" aria-label={t('rewind.clock')}>
          <circle r={R0 - 6} class="rw-clock-face" />
          {r.hours.map((n, h) => {
            const ang = (h / 24) * Math.PI * 2 - Math.PI / 2;
            const len = 6 + (n / max) * (R1 - R0);
            const x0 = Math.cos(ang) * R0;
            const y0 = Math.sin(ang) * R0;
            return (
              <line
                class={`rw-spoke${h === r.peakHour ? ' peak' : ''}`}
                x1={x0}
                y1={y0}
                x2={x0 + Math.cos(ang) * len}
                y2={y0 + Math.sin(ang) * len}
                pathLength={1}
                style={{ animationDelay: `${300 + h * 45}ms` }}
              />
            );
          })}
          {[0, 6, 12, 18].map((h) => {
            const ang = (h / 24) * Math.PI * 2 - Math.PI / 2;
            return (
              <text class="rw-clock-l" x={Math.cos(ang) * 146} y={Math.sin(ang) * 146 + 4}>
                {h === 0 ? '12a' : h === 12 ? '12p' : h === 6 ? '6a' : '6p'}
              </text>
            );
          })}
        </svg>
        <div class={`rw-sky ${r.style}`} aria-hidden="true">
          <i />
          {r.style === 'night' && (
            <>
              <b style={{ left: '20%', top: '25%' }} />
              <b style={{ left: '72%', top: '20%', animationDelay: '0.6s' }} />
              <b style={{ left: '60%', top: '70%', animationDelay: '1.2s' }} />
            </>
          )}
        </div>
      </div>
      <div class="rw-style rw-in" style={{ animationDelay: '1.2s' }}>
        {t(`rewind.style.${r.style}`)}
      </div>
      <div class="rw-lead small rw-in" style={{ animationDelay: '1.5s' }}>
        {t(`rewind.styleSub.${r.style}`, { pct })}
      </div>
      {r.peakHour >= 0 && (
        <div class="rw-pill rw-in" style={{ animationDelay: '1.8s' }}>
          {t('rewind.peakHour', { hour: hourName(r.peakHour) })}
        </div>
      )}
    </div>
  );
}

function TopArtist({ r }: { r: Rewind }) {
  const a = r.topArtists[0];
  const mins = useCountUp(a?.minutes ?? 0, 1400, 1300);
  if (!a) return null;
  return (
    <div class="rw-slide center">
      <Rise text={t('rewind.topArtistIs')} cls="rw-lead" />
      <div class="rw-hero">
        <span class="rw-hero-n" aria-hidden="true">
          #1
        </span>
        <span class="rw-ring" aria-hidden="true" />
        <span class="rw-hero-art">
          <Cover trackId={a.track_id} seed={a.name} round />
        </span>
      </div>
      <div class="rw-name">
        {a.name.split('').map((ch, i) => (
          <span style={{ animationDelay: `${800 + i * 40}ms` }}>{ch === ' ' ? '\u00a0' : ch}</span>
        ))}
      </div>
      <div class="rw-chips rw-in" style={{ animationDelay: '1.3s' }}>
        <span>{plural(a.plays, 'play')}</span>
        <span>{t('rewind.nMin', { n: mins.toLocaleString() })}</span>
      </div>
    </div>
  );
}

function MoreArtists({ r }: { r: Rewind }) {
  const rest = r.topArtists.slice(1);
  const max = Math.max(1, ...r.topArtists.map((a) => a.plays));
  return (
    <div class="rw-slide">
      <Rise text={t('rewind.topArtists')} cls="rw-h" />
      <div class="rw-lead small rw-in" style={{ animationDelay: '0.3s' }}>
        {t('rewind.artistsCount', { n: plural(r.artists, 'artist') })}
      </div>
      <div class="rw-rank">
        {r.topArtists.slice(0, 1).concat(rest).map((a, i) => (
          <div class="rw-rank-row" style={{ animationDelay: `${400 + i * 160}ms` }}>
            <span class="rw-rank-n">{i + 1}</span>
            <Cover trackId={a.track_id} seed={a.name} size={52} round />
            <span class="rw-rank-t">
              <b>{a.name}</b>
              <span class="rw-meter">
                <i style={{ width: `${(a.plays / max) * 100}%`, animationDelay: `${700 + i * 160}ms` }} />
              </span>
              <span>{t('rewind.playsMinutes', { plays: plural(a.plays, 'play'), minutes: a.minutes })}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The song of the year slides out of its sleeve as a spinning record. */
function SongOfYear({ r }: { r: Rewind }) {
  const s = r.topSongs[0];
  const plays = useCountUp(s?.plays ?? 0, 1200, 1500);
  if (!s) return null;
  return (
    <div class="rw-slide center">
      <Rise text={t('rewind.songOfYear')} cls="rw-lead" />
      <div class="rw-deck" aria-hidden="true">
        <span class="rw-record">
          <span class="rw-label">
            <Cover trackId={s.track_id} seed={s.title} round />
          </span>
        </span>
        <span class="rw-sleeve">
          <Cover trackId={s.track_id} seed={s.title} radius={10} />
        </span>
      </div>
      <div class="rw-style rw-in" style={{ animationDelay: '1.1s' }}>
        {s.title}
      </div>
      <div class="rw-lead rw-in" style={{ animationDelay: '1.25s' }}>
        {s.artist}
      </div>
      <div class="rw-chips rw-in" style={{ animationDelay: '1.5s' }}>
        <span>{t('rewind.nPlays', { n: plural(plays, 'play') })}</span>
        <span>{t('rewind.nMinutes', { n: plural(s.minutes, 'minute') })}</span>
      </div>
    </div>
  );
}

/** Your top songs as a countdown: number 5 lands first, number 1 last and biggest. */
function TopSongs({ r }: { r: Rewind }) {
  const l = r.topSongs;
  return (
    <div class="rw-slide">
      <Rise text={t('rewind.topSongs')} cls="rw-h" />
      <div class="rw-count">
        {l.map((s, i) => (
          <div class={`rw-count-row${i === 0 ? ' first' : ''}`} style={{ animationDelay: `${300 + (l.length - 1 - i) * 380}ms` }}>
            <span class="rw-count-n">{i + 1}</span>
            <Cover trackId={s.track_id} seed={s.title} size={i === 0 ? 64 : 46} radius={8} />
            <span class="rw-rank-t">
              <b>{s.title}</b>
              <span>
                {s.artist} · {plural(s.plays, 'play')}
              </span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Genres as bubbles, plus albums and a few fun numbers. */
function Extras({ r }: { r: Rewind }) {
  const days = useCountUp(r.activeDays, 1200, 700);
  const fresh = useCountUp(r.newSongs, 1200, 900);
  const gMax = Math.max(1, ...r.topGenres.map((g) => g.plays));
  return (
    <div class="rw-slide">
      <Rise text={t('rewind.moreTitle')} cls="rw-h" />
      <div class="rw-stats">
        <div class="rw-stat rw-in" style={{ animationDelay: '0.3s' }}>
          <b>{days}</b>
          <span>{t('rewind.daysListening')}</span>
        </div>
        <div class="rw-stat rw-in" style={{ animationDelay: '0.45s' }}>
          <b>{r.streak}</b>
          <span>{t('rewind.streak')}</span>
        </div>
        <div class="rw-stat rw-in" style={{ animationDelay: '0.6s' }}>
          <b>{fresh}</b>
          <span>{t('rewind.newSongs')}</span>
        </div>
      </div>
      {r.topGenres.length > 0 && (
        <>
          <div class="rw-h sm rw-in" style={{ animationDelay: '0.8s' }}>
            {t('rewind.topGenres')}
          </div>
          <div class="rw-bubbles">
            {r.topGenres.map((g, i) => (
              <span class="rw-bubble" style={{ '--s': 0.7 + (g.plays / gMax) * 0.5, animationDelay: `${1000 + i * 120}ms, ${i * 0.4}s` }}>
                {g.name}
              </span>
            ))}
          </div>
        </>
      )}
      {r.topAlbums.length > 0 && (
        <>
          <div class="rw-h sm rw-in" style={{ animationDelay: '1.4s' }}>
            {t('rewind.topAlbums')}
          </div>
          <div class="rw-albums">
            {r.topAlbums.slice(0, 4).map((a, i) => (
              <span class="rw-album" style={{ animationDelay: `${1600 + i * 120}ms` }} title={`${a.name} · ${a.artist}`}>
                <Cover trackId={a.track_id} seed={a.name} radius={8} />
                <b>{a.name}</b>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Summary({ r, onAgain }: { r: Rewind; onAgain: () => void }) {
  const styleName = t(`rewind.style.${r.style}`);
  const art = r.topSongs.slice(0, 4);
  return (
    <div class="rw-slide">
      <div class="rw-summary">
        <div class="rw-sum-art" aria-hidden="true">
          {art.map((s) => (
            <Cover trackId={s.track_id} seed={s.title} radius={0} />
          ))}
          <span class="rw-sum-year">{r.year}</span>
        </div>
        <div class="rw-sum-h">
          <b>{t('rewind.title', { year: r.year })}</b>
          <span>FluidMusic</span>
        </div>
        <div class="rw-sum-grid">
          <div>
            <div class="rw-sum-k">{t('rewind.topArtists')}</div>
            {r.topArtists.slice(0, 3).map((a, i) => (
              <div class="rw-sum-v">
                {i + 1} {a.name}
              </div>
            ))}
          </div>
          <div>
            <div class="rw-sum-k">{t('rewind.topSongs')}</div>
            {r.topSongs.slice(0, 3).map((s, i) => (
              <div class="rw-sum-v">
                {i + 1} {s.title}
              </div>
            ))}
          </div>
          <div>
            <div class="rw-sum-k">{t('rewind.minutes')}</div>
            <div class="rw-sum-big">{r.minutes.toLocaleString()}</div>
          </div>
          <div>
            <div class="rw-sum-k">{t('rewind.style')}</div>
            <div class="rw-sum-v">{styleName}</div>
          </div>
        </div>
      </div>
      <button class="b rw-again" onClick={onAgain}>
        <Icon name="repeat" size={15} /> {t('rewind.again')}
      </button>
      <div class="rw-fine">{t('rewind.private')}</div>
    </div>
  );
}
