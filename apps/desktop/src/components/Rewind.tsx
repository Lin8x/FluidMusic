import { useEffect, useMemo, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { Cover } from './Cover';
import { t } from '../lib/i18n';
import { history } from '../lib/listening';
import { buildRewind, rewindYears, type Rewind } from '../lib/rewind';
import { inDecoy } from '../lib/profiles';
import { overlay, tracks } from '../lib/store';
import { plural } from '../lib/format';

const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2026, i, 1).toLocaleString(undefined, { month: 'short' }));
const monthName = (i: number) => new Date(2026, i, 1).toLocaleString(undefined, { month: 'long' });

/** The newest year with plays, and its summary (null with no history). */
export function useRewind(year?: number): Rewind | null {
  const h = history.value;
  const lib = tracks.value;
  return useMemo(() => {
    const y = year ?? rewindYears(h)[0];
    return y ? buildRewind(h, y, lib) : null;
  }, [h, lib, year]);
}

/** "Your year in music" on Home. */
export function RewindCard() {
  const r = useRewind();
  if (inDecoy.value || !r || !r.plays) return null;
  const top = r.topSongs[0];
  return (
    <section class="rewind-card">
      <div class="rw-year">{r.year}</div>
      <div class="rw-card-t">
        <div class="rw-kicker">{t('rewind.yourYear')}</div>
        <div class="rw-ready">{t('rewind.ready')}</div>
        <div class="rw-sum">
          {t('rewind.summary', {
            minutes: plural(r.minutes, 'minute'),
            artists: plural(r.artists, 'artist'),
            song: top?.title ?? '',
            plays: top?.plays === 1 ? 'once' : plural(top?.plays ?? 0, 'time'),
          })}
        </div>
      </div>
      <button class="b rw-play" onClick={() => (overlay.value = 'rewind')}>
        {t('rewind.play')}
      </button>
    </section>
  );
}

const SLIDES = 6;
const SLIDE_MS = 6500;

export function RewindOverlay() {
  const years = rewindYears(history.value);
  const [year, setYear] = useState<number | undefined>(years[0]);
  const r = useRewind(year);
  const [at, setAt] = useState(-1);
  const [paused, setPaused] = useState(false);
  const close = () => (overlay.value = null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') setAt((x) => Math.min(SLIDES - 1, x + 1));
      else if (e.key === 'ArrowLeft') setAt((x) => Math.max(0, x - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (at < 0 || at >= SLIDES - 1 || paused) return;
    const id = setTimeout(() => setAt((x) => x + 1), SLIDE_MS);
    return () => clearTimeout(id);
  }, [at, paused]);
  if (!r || inDecoy.value) return null;
  const peak = Math.max(1, ...r.months);
  const song = r.topSongs[0];
  const styleName = t(`rewind.style.${r.style}`);
  return (
    <div class="rewind" role="dialog" aria-label={t('rewind.title', { year: r.year })}>
      <button class="b rw-x" aria-label={t('rewind.close')} onClick={close}>
        <Icon name="close" size={18} stroke={2.4} />
      </button>
      <div class="rw-stage">
        {at < 0 ? (
          <div class="rw-slide rw-cover">
            <div class="rw-kicker">{t('rewind.brand')}</div>
            <div class="rw-big-year">{r.year}</div>
            <div class="rw-lead">{t('rewind.madeHere')}</div>
            {years.length > 1 && (
              <div class="seg rw-years" role="group" aria-label={t('rewind.year')}>
                {years.map((y) => (
                  <button class={`b seg-i${y === r.year ? ' on' : ''}`} aria-pressed={y === r.year} onClick={() => setYear(y)}>
                    {y}
                  </button>
                ))}
              </div>
            )}
            <button class="b rw-play big" onClick={() => setAt(0)}>
              {t('rewind.play')}
            </button>
            <div class="rw-fine">{t('rewind.howTo')}</div>
          </div>
        ) : (
          <>
            <div class="rw-bars">
              {Array.from({ length: SLIDES }, (_, i) => (
                <span class={i < at ? 'done' : i === at ? (paused ? 'now paused' : 'now') : ''} style={{ '--rw-ms': `${SLIDE_MS}ms` }}>
                  <i />
                </span>
              ))}
            </div>
            <div class="rw-head">
              <span>{t('rewind.title', { year: r.year })}</span>
              <button class="b rw-pause" onClick={() => setPaused(!paused)}>
                {paused ? t('rewind.resume') : t('rewind.pause')}
              </button>
            </div>
            {at === 0 && (
              <div class="rw-slide">
                <div class="rw-lead">{t('rewind.listenedFor')}</div>
                <div class="rw-huge">{r.minutes.toLocaleString()}</div>
                <div class="rw-lead">{t('rewind.minutesPlays', { plays: plural(r.plays, 'play'), songs: plural(r.songs, 'song') })}</div>
                <div class="rw-months" aria-label={t('rewind.timeline')}>
                  {r.months.map((m, i) => (
                    <span class="rw-month" title={`${MONTHS[i]}: ${m.toLocaleString()} min`} style={{ height: `${Math.max(3, (m / peak) * 100)}%`, animationDelay: `${i * 60}ms` }} />
                  ))}
                </div>
                <div class="rw-axis">
                  <span>{MONTHS[0]}</span>
                  <span>{r.peakMonth >= 0 ? t('rewind.peak', { month: monthName(r.peakMonth) }) : ''}</span>
                  <span>{MONTHS[11]}</span>
                </div>
              </div>
            )}
            {at === 1 && (
              <div class="rw-slide">
                <div class="rw-orb" />
                <div class="rw-lead">{t('rewind.styleTitle')}</div>
                <div class="rw-style">{styleName}</div>
                <div class="rw-lead small">{t(`rewind.styleSub.${r.style}`, { pct: Math.round(r.styleShare * 100) })}</div>
              </div>
            )}
            {at === 2 && (
              <div class="rw-slide">
                <div class="rw-h">{t('rewind.topArtists')}</div>
                {r.topArtists.map((a, i) => (
                  <div class="rw-row" style={{ animationDelay: `${i * 120}ms` }}>
                    <span class="rw-n">{i + 1}</span>
                    <Cover trackId={a.track_id} seed={a.name} size={56} round />
                    <span class="rw-row-t">
                      <b>{a.name}</b>
                      <span>{t('rewind.playsMinutes', { plays: plural(a.plays, 'play'), minutes: a.minutes })}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            {at === 3 && song && (
              <div class="rw-slide center">
                <div class="rw-lead">{t('rewind.songOfYear')}</div>
                <div class="rw-art">
                  <Cover trackId={song.track_id} seed={song.title} radius={18} />
                </div>
                <div class="rw-style">{song.title}</div>
                <div class="rw-lead">{song.artist}</div>
                <div class="rw-chips">
                  <span>{t('rewind.nPlays', { n: plural(song.plays, 'play') })}</span>
                  <span>{t('rewind.nMinutes', { n: plural(song.minutes, 'minute') })}</span>
                </div>
              </div>
            )}
            {at === 4 && (
              <div class="rw-slide">
                <div class="rw-h">{t('rewind.topSongs')}</div>
                <ol class="rw-list">
                  {r.topSongs.map((s) => (
                    <li>
                      <b>{s.title}</b> <span>{s.artist}</span>
                    </li>
                  ))}
                </ol>
                {r.topAlbums.length > 0 && (
                  <>
                    <div class="rw-h sm">{t('rewind.topAlbums')}</div>
                    <ol class="rw-list">
                      {r.topAlbums.map((a) => (
                        <li>
                          <b>{a.name}</b> <span>{a.artist}</span>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
                {r.topGenres.length > 0 && (
                  <>
                    <div class="rw-h sm">{t('rewind.topGenres')}</div>
                    <div class="rw-chips">
                      {r.topGenres.map((g) => (
                        <span>{g.name}</span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
            {at === 5 && (
              <div class="rw-slide">
                <div class="rw-summary">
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
                <button class="b rw-again" onClick={() => setAt(0)}>
                  {t('rewind.again')}
                </button>
                <div class="rw-fine">{t('rewind.private')}</div>
              </div>
            )}
            <button class="b rw-prev" aria-label={t('rewind.prev')} onClick={() => setAt((x) => Math.max(0, x - 1))} />
            <button class="b rw-next" aria-label={t('rewind.next')} onClick={() => setAt((x) => Math.min(SLIDES - 1, x + 1))} />
          </>
        )}
      </div>
    </div>
  );
}
