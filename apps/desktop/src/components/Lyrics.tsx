import { useEffect, useRef } from 'preact/hooks';
import type { Track } from '../lib/api';
import { t } from '../lib/i18n';
import { activeLine } from '../lib/lrc';
import { loadLyrics, lyricsState, type LyricsState } from '../lib/lyrics';
import { position, seek } from '../lib/player';
import { useMotionAllowed } from './Visualiser';

export function lyricsSource(st: LyricsState | null): string {
  if (!st || st.status !== 'ok') return '';
  if (st.lyrics.source === 'file') return t('lyrics.fromFile');
  if (st.lyrics.source !== 'LRCLIB') return t('lyrics.fromPlugin', { name: st.lyrics.source });
  return st.synced ? t('lyrics.syncedLrclib') : t('lyrics.plainLrclib');
}

/** Loads lyrics for the track (once per track and setting). */
export function useLyrics(tr: Track | null): LyricsState | null {
  useEffect(() => {
    if (tr) void loadLyrics(tr);
  }, [tr?.id]);
  return lyricsState(tr);
}

/** The line being sung and the next one, for the big Now playing view. */
export function currentLines(st: LyricsState | null): { now: string; next: string } | null {
  if (!st || st.status !== 'ok' || !st.synced) return null;
  const i = activeLine(st.synced, position.value);
  if (i < 0) return null;
  return { now: st.synced[i].text || '♪', next: st.synced[i + 1]?.text ?? '' };
}

/** Synced lyrics highlight and follow the song (click a line to jump there); plain lyrics just show. */
export function LyricsPanel({ tr }: { tr: Track }) {
  const st = useLyrics(tr);
  const box = useRef<HTMLDivElement>(null);
  const userScrolled = useRef(0);
  const motion = useMotionAllowed();
  const lines = st?.status === 'ok' ? st.synced : null;
  const cur = lines ? activeLine(lines, position.value) : -1;

  useEffect(() => {
    const b = box.current;
    if (!b || cur < 0 || Date.now() - userScrolled.current < 4000) return;
    const el = b.querySelector<HTMLElement>(`[data-i="${cur}"]`);
    if (!el) return;
    b.scrollTo({ top: el.offsetTop - b.clientHeight / 2 + el.clientHeight / 2, behavior: motion ? 'smooth' : 'auto' });
  }, [cur]);

  const onUser = () => (userScrolled.current = Date.now());
  let body: preact.ComponentChildren;
  if (!st || st.status === 'loading') body = <p class="muted">{t('lyrics.loading')}</p>;
  else if (st.status === 'error') body = <p class="muted">{t('lyrics.error')}</p>;
  else if (st.status === 'none') body = <p class="muted">{st.online ? t('lyrics.none') : t('lyrics.noneOffline')}</p>;
  else if (lines)
    body = lines.map((l, i) => (
      <button
        data-i={i}
        class={`b lyr-line${i === cur ? ' on' : i < cur ? ' past' : ''}`}
        aria-current={i === cur ? 'true' : undefined}
        title={l.text ? t('lyrics.seekTo', { line: l.text }) : undefined}
        onClick={() => seek(l.t)}
      >
        {l.text || '♪'}
      </button>
    ));
  else body = (st.plain ?? []).map((l) => (l ? <p class="lyr-plain">{l}</p> : <br />));
  return (
    <section class="np-lyrics" aria-label={t('lyrics.title')}>
      <div ref={box} class="lyr-box scr" onWheel={onUser} onTouchMove={onUser}>
        {body}
      </div>
      {st?.status === 'ok' && <div class="lyr-src">{lyricsSource(st)}</div>}
    </section>
  );
}
