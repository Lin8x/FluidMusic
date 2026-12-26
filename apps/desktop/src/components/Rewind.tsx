// Rewind in the desktop and web app: the card on Home, and the show itself
// (src/rewind) with this app's library, covers and player behind it.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Track } from '../lib/api';
import { downloadBlob } from '../lib/exportData';
import { isDownloaded, offlineUrl } from '../lib/downloads';
import { plural } from '../lib/format';
import { t } from '../lib/i18n';
import { visibleTracks } from '../lib/library';
import { history } from '../lib/listening';
import { loadLyrics, lyricsState } from '../lib/lyrics';
import { deckVolume, gainFactor } from '../lib/playback';
import { muted, outputId, playing, toggle } from '../lib/player';
import { createPlaylist, inDecoy, viewData } from '../lib/profiles';
import { buildRewind, rewindYears, type Rewind } from '../lib/rewind';
import { api, coverVersion, health, overlay, settings, showToast } from '../lib/store';
import { LOOKS, Ribbons } from '../rewind/ribbons';
import { FONT, Show, type ShowHost } from '../rewind/Show';
import { Icon } from './Icon';

/** The newest year with plays, and its summary (null with no history). */
export function useRewind(year?: number): Rewind | null {
  const h = history.value;
  const lib = visibleTracks.value;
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

const QUIET = { beat: 0, level: 0, bands: new Float32Array(16) };

/** "Your year in music" on Home: the show's two reels, which wind when you point at them. */
export function RewindCard() {
  const r = useRewind();
  const box = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = !inDecoy.value && !!r && r.plays > 0;
  useEffect(() => {
    const el = box.current;
    if (!shown || !el || !canvas.current) return;
    const tape = new Ribbons(canvas.current, false, FONT);
    let raf = 0;
    let last = 0;
    let clock = 0;
    const draw = (dt: number) => tape.draw(r, 0, (clock += dt), dt, QUIET);
    const size = () => {
      tape.resize(el.clientWidth, el.clientHeight, devicePixelRatio);
      draw(0);
    };
    const step = (now: number) => {
      draw(Math.min(0.05, (now - last) / 1000));
      last = now;
      raf = requestAnimationFrame(step);
    };
    const wind = () => {
      if (still() || raf) return;
      last = performance.now();
      raf = requestAnimationFrame(step);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    size();
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    watch?.observe(el);
    el.addEventListener('pointerenter', wind);
    el.addEventListener('pointerleave', stop);
    return () => {
      stop();
      watch?.disconnect();
      el.removeEventListener('pointerenter', wind);
      el.removeEventListener('pointerleave', stop);
    };
  }, [shown, r]);
  if (!shown) return null;
  const top = r.topSongs[0];
  return (
    <section class="rewind-card" ref={box} style={{ background: LOOKS.intro.bg, color: LOOKS.intro.ink }}>
      <canvas ref={canvas} aria-hidden="true" />
      <div class="rwc-t">
        <h2>{t('rewind.cardTitle', { year: r.year })}</h2>
        <p>
          {t('rewind.summary', {
            minutes: r.minutes ? plural(r.minutes, 'minute') : t('rewind.underMinute'),
            artists: plural(r.artists, 'artist'),
            song: top?.title ?? '',
            plays: top?.plays === 1 ? 'once' : plural(top?.plays ?? 0, 'time'),
          })}
        </p>
        <button class="b" onClick={() => (overlay.value = 'rewind')}>
          <Icon name="play" size={16} fill /> {t('rewind.play')}
        </button>
      </div>
    </section>
  );
}

/** Timed lyrics for a song, looked up the same way as everywhere else. */
async function timed(tr: Track) {
  await loadLyrics(tr);
  const s = lyricsState(tr);
  return s?.status === 'ok' ? s.synced : null;
}

const host: ShowHost = {
  async url(tr, attempt) {
    const a = api.value;
    if (!a) return null;
    // As it is; else the copy on this device; else converted by your server.
    const ways = [
      async () => a.playUrl(tr, settings.value.streamQ, health.value?.transcoding ?? false),
      async () => (isDownloaded(a, tr) ? offlineUrl(a, tr) : null),
      async () => (health.value?.transcoding ? a.streamUrl(tr.id, 'High') : null),
    ];
    return ways[attempt]?.() ?? null;
  },
  volume: (tr) => (muted.value ? 0 : deckVolume(settings.value.volume, gainFactor(tr, settings.value.normalize))),
  lyrics: timed,
  get sink() {
    return outputId.value === 'default' ? '' : outputId.value;
  },
  coverUrl(id) {
    const v = coverVersion.value;
    return api.value && id > 0 ? api.value.coverUrl(id) + (v ? `&v=${v}` : '') : null;
  },
  savePlaylist(name, list) {
    createPlaylist(name, list);
    showToast(t('rewind.playlistMade', { name }));
  },
  hasPlaylist: (name) => viewData.value.playlists.some((p) => p.name === name),
  async saveImage(name, png) {
    downloadBlob(name, png);
    return true;
  },
  close: () => (overlay.value = null),
};

export function RewindOverlay() {
  const years = rewindYears(history.value);
  const [year, setYear] = useState<number | undefined>(years[0]);
  const live = useRewind(year);
  // A sync in the middle of the show doesn't start it over.
  const kept = useRef<{ year: number | undefined; r: Rewind; lib: Track[] } | null>(null);
  if (live && kept.current?.year !== year) kept.current = { year, r: live, lib: visibleTracks.value };

  // Your own music waits while the show plays, and carries on after.
  useEffect(() => {
    const was = playing.value;
    if (was) toggle();
    return () => {
      if (was && !playing.value) toggle();
    };
  }, []);

  if (!kept.current || inDecoy.value) return null;
  const { r, lib } = kept.current;
  return <Show key={r.year} r={r} library={lib} years={years} onYear={setYear} still={still()} host={host} />;
}
