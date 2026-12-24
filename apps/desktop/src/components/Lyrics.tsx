import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { Track } from '../lib/api';
import { t } from '../lib/i18n';
import { activeLine } from '../lib/lrc';
import { canEditLyrics, loadLyrics, lyricsState, timing, type LyricsState } from '../lib/lyrics';
import { position, seek } from '../lib/player';
import { Icon } from './Icon';
import { openEditLyrics, openFindLyrics } from './LyricsTools';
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

/** Scrolls `box` (and only it) so line `i` sits `at` of the way down. */
function centreLine(box: HTMLElement | null, i: number, at: number, smooth: boolean) {
  const el = box?.querySelector<HTMLElement>(`[data-i="${i}"]`);
  if (!box || !el) return;
  box.scrollTo({ top: el.offsetTop - box.clientHeight * at + el.clientHeight / 2, behavior: smooth ? 'smooth' : 'auto' });
}

/**
 * The lyrics card under the cover on Now playing: a few lines that follow the
 * song, and a button that opens the full lyrics. It has no scrolling of its
 * own, so scrolling the page never gets stuck in it. Nothing shows for a song
 * without lyrics.
 */
export function LyricsCard({ st, onExpand }: { st: LyricsState | null; onExpand: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  const motion = useMotionAllowed();
  const ok = st?.status === 'ok' ? st : null;
  const lines = ok?.synced ?? null;
  const cur = lines ? activeLine(lines, position.value) : -1;

  useLayoutEffect(() => {
    // Jump straight to the line when the card appears, then glide with the song.
    centreLine(box.current, Math.max(cur, 0), 0.35, motion && shown.current);
    shown.current = !!ok;
  }, [cur, ok]);

  if (!ok) return null;
  return (
    <section class="np-card" aria-label={t('lyrics.title')} onClick={onExpand}>
      <div class="np-card-h">
        <h2>{t('lyrics.title')}</h2>
        <button
          class="b round np-card-x"
          aria-label={t('lyrics.expand')}
          title={t('lyrics.expand')}
          onClick={(e) => {
            e.stopPropagation();
            onExpand();
          }}
        >
          <Icon name="expand" size={16} stroke={2.2} />
        </button>
      </div>
      <div ref={box} class={`np-card-lines${lines ? '' : ' plain'}`}>
        {lines
          ? lines.map((l, i) => (
              <p data-i={i} class={i === cur ? 'on' : i < cur ? 'past' : ''} aria-current={i === cur ? 'true' : undefined}>
                {l.text || '♪'}
              </p>
            ))
          : (ok.plain ?? []).map((l) => (l ? <p>{l}</p> : <br />))}
      </div>
      <div class="np-card-src">{lyricsSource(ok)}</div>
    </section>
  );
}

/** Synced lyrics highlight and follow the song (click a line to jump there); plain lyrics just show. */
export function LyricsPanel({ tr, onCollapse }: { tr: Track; onCollapse?: () => void }) {
  const st = useLyrics(tr);
  const box = useRef<HTMLDivElement>(null);
  const userScrolled = useRef(0);
  const motion = useMotionAllowed();
  const lines = st?.status === 'ok' ? st.synced : null;
  const cur = lines ? activeLine(lines, position.value) : -1;

  useEffect(() => {
    if (cur < 0 || Date.now() - userScrolled.current < 4000) return;
    centreLine(box.current, cur, 0.5, motion);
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
      {onCollapse && (
        <div class="np-card-h">
          <h2>{t('lyrics.title')}</h2>
          <button class="b round np-card-x" aria-label={t('lyrics.collapse')} title={t('lyrics.collapse')} onClick={onCollapse}>
            <Icon name="collapse" size={16} stroke={2.2} />
          </button>
        </div>
      )}
      <div ref={box} class="lyr-box scr" onWheel={onUser} onTouchMove={onUser}>
        {body}
      </div>
      {st?.status === 'none' && (
        <div class="lyr-empty-btns">
          <button class="btn sm primary" onClick={() => openFindLyrics(tr)}>
            {t('lyrics.find')}
          </button>
          {canEditLyrics.value && (
            <button class="btn sm" onClick={() => openEditLyrics(tr, '')}>
              {t('lyrics.writeYourself')}
            </button>
          )}
        </div>
      )}
      <div class="lyr-src">
        <span>{timing.value[tr.id] ? t('lyrics.timingNow', { step: timing.value[tr.id] }) : st?.status === 'ok' ? lyricsSource(st) : ''}</span>
        {(st?.status === 'ok' || st?.status === 'error') && (
          <span class="lyr-acts">
            <button class="b hv" onClick={() => openFindLyrics(tr)}>
              {t('lyrics.find')}
            </button>
            {canEditLyrics.value && st.status === 'ok' && (
              <button class="b hv" onClick={() => openEditLyrics(tr, st.lyrics.synced ?? st.lyrics.plain ?? '')}>
                {t('lyrics.edit')}
              </button>
            )}
          </span>
        )}
      </div>
    </section>
  );
}
