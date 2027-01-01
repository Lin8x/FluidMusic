// Finding lyrics online, listening to the song for them, and writing or
// timing them yourself. Opens over Now playing from the lyrics panel.
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { FoundLyrics, Track, TranscribeJob } from '../lib/api';
import { logLookups } from '../lib/discovery';
import { t } from '../lib/i18n';
import { fromEditLines, lrcTime, toEditLines, type EditLine } from '../lib/lrc';
import { canEditLyrics, lyricsOnline, reloadLyrics, timeToSong, timing } from '../lib/lyrics';
import { playing, position, seek, toggle } from '../lib/player';
import { api, showToast } from '../lib/store';
import { Icon } from './Icon';

type Open = { tr: Track; view: 'find' } | { tr: Track; view: 'edit'; text: string; from?: string };

/** The lyrics window, when it's open. */
export const lyricsTools = signal<Open | null>(null);

export function openFindLyrics(tr: Track): void {
  lyricsTools.value = { tr, view: 'find' };
}

export function openEditLyrics(tr: Track, text: string, from?: string): void {
  lyricsTools.value = { tr, view: 'edit', text, from };
}

const close = () => (lyricsTools.value = null);

export function LyricsTools() {
  const o = lyricsTools.value;
  if (!o) return null;
  // Escape closes this window only, and keys typed here (space, Enter) don't
  // reach the app's own shortcuts.
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  };
  return createPortal(
    <>
      <div class="scrim lyr-scrim" onClick={close} />
      <div
        class="modal lyr-modal"
        role="dialog"
        aria-modal="true"
        aria-label={o.view === 'find' ? t('lyrics.find') : t('lyrics.edit')}
        onKeyDown={onKey}
      >
        {o.view === 'find' ? <Finder tr={o.tr} /> : <Editor key={o.tr.id + o.text} tr={o.tr} text={o.text} from={o.from} />}
      </div>
    </>,
    document.body,
  );
}

function Head({ title }: { title: string }) {
  return (
    <div class="modal-h">
      <h2>{title}</h2>
      <button class="b hv round" aria-label={t('lyrics.close')} onClick={close}>
        <Icon name="close" size={16} stroke={2.2} />
      </button>
    </div>
  );
}

const textOf = (f: { synced: string | null; plain: string | null }) => f.synced ?? f.plain ?? '';

// ---------- finding ----------

function Finder({ tr }: { tr: Track }) {
  const [title, setTitle] = useState(tr.title ?? '');
  const [artist, setArtist] = useState(tr.artist ?? '');
  const [found, setFound] = useState<FoundLyrics[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(-1);
  const [canTime, setCanTime] = useState(false);
  const online = lyricsOnline.value;

  const search = async () => {
    const a = api.value;
    if (!a || !online) return;
    setBusy(true);
    setErr('');
    try {
      const r = await a.findLyrics(tr.id, title.trim() || undefined, artist.trim() || undefined);
      logLookups(r.lookups, 'your server');
      setFound(r.found);
      setCanTime(!!r.can_time);
      setOpen(r.found.length ? 0 : -1);
    } catch (e) {
      setErr((e as Error).message);
      setFound([]);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void search();
  }, []);

  const use = async (f: FoundLyrics) => {
    const a = api.value;
    if (!a) return;
    try {
      const text = textOf(f);
      const r = await a.saveLyrics(tr.id, text);
      await reloadLyrics(tr);
      close();
      if (f.synced || !canTime) {
        showToast(r.saved_in === 'file' ? t('lyrics.saved') : t('lyrics.savedLibrary'));
        return;
      }
      // No times: saved as they are, then timed to the song in the background.
      showToast(t('lyrics.savedTiming'));
      timeToSong(tr, text, true).then(
        () => showToast(t('lyrics.timedDone')),
        (e) => showToast(t('lyrics.timedFailed', { why: (e as Error).message })),
      );
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <>
      <Head title={t('lyrics.find')} />
      {online ? (
        <form
          class="lyr-q"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input class="lyr-in" value={title} placeholder={t('lyrics.songTitle')} aria-label={t('lyrics.songTitle')} onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
          <input class="lyr-in" value={artist} placeholder={t('lyrics.artist')} aria-label={t('lyrics.artist')} onInput={(e) => setArtist((e.target as HTMLInputElement).value)} />
          <button class="btn sm primary" type="submit" disabled={busy}>
            <Icon name="search" size={14} /> {t('lyrics.search')}
          </button>
        </form>
      ) : (
        <p class="muted">{t('lyrics.findOff')}</p>
      )}
      {err && <p class="lyr-err">{err}</p>}
      {online && (
        <div class="lyr-results" aria-busy={busy}>
          {busy && !found && <p class="muted">{t('lyrics.searching')}</p>}
          {found && !found.length && !busy && <p class="muted">{t('lyrics.nothingFound')}</p>}
          {found?.map((f, i) => {
            const lines = (f.plain ?? textOf(f)).split('\n').filter((l) => l.trim());
            const shown = open === i;
            return (
              <div class={`lyr-hit${shown ? ' on' : ''}`}>
                <button class="b lyr-hit-h" aria-expanded={shown} onClick={() => setOpen(shown ? -1 : i)}>
                  <span class="lyr-hit-src">
                    {f.source}
                    {f.synced ? <span class="tag">{t('lyrics.timed')}</span> : null}
                  </span>
                  <span class="lyr-hit-d">{f.detail || t('lyrics.lines', { n: lines.length })}</span>
                </button>
                {shown && (
                  <>
                    <pre class="lyr-prev scr">{lines.slice(0, 40).join('\n')}{lines.length > 40 ? '\n…' : ''}</pre>
                    {canEditLyrics.value && (
                      <div class="lyr-hit-btns">
                        <button class="btn sm primary" onClick={() => void use(f)}>
                          <Icon name="check" size={14} /> {!f.synced && canTime ? t('lyrics.useAndTime') : t('lyrics.use')}
                        </button>
                        <button class="btn sm" onClick={() => openEditLyrics(tr, textOf(f), f.source)}>
                          {t('lyrics.editFirst')}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
      {canEditLyrics.value && <Listen tr={tr} />}
      {canEditLyrics.value && (
        <div class="modal-foot">
          <span class="muted">{t('lyrics.orYourself')}</span>
          <button class="btn sm" onClick={() => openEditLyrics(tr, '')}>
            {t('lyrics.writeYourself')}
          </button>
        </div>
      )}
    </>
  );
}

/** Listening to the song with Whisper, on the computer the library runs on. */
function Listen({ tr }: { tr: Track }) {
  const [job, setJob] = useState<TranscribeJob | null>(null);
  const [err, setErr] = useState('');
  const timer = useRef<number | undefined>(undefined);

  const poll = async (start = false) => {
    const a = api.value;
    if (!a) return;
    try {
      const got = start ? await a.transcribe(tr.id) : await a.transcribeStatus(tr.id);
      // Timing lyrics shares the same progress: it isn't listening.
      const j: TranscribeJob = got.state !== 'idle' && got.kind === 'time' ? { state: 'idle', transcriber: got.transcriber } : got;
      setJob(j);
      setErr('');
      if (j.state === 'running') timer.current = window.setTimeout(() => void poll(), 2000);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void poll();
    return () => window.clearTimeout(timer.current);
  }, [tr.id]);

  if (!job) return null;
  const tool = job.transcriber;
  return (
    <div class="lyr-listen">
      <div class="lyr-listen-h">
        <Icon name="sparkle" size={16} />
        <b>{t('lyrics.listen')}</b>
      </div>
      {!tool ? (
        <p class="muted">{t('lyrics.listenMissing')}</p>
      ) : job.state === 'running' ? (
        <p class="muted" aria-live="polite">
          {job.step}… {t('lyrics.listenWait')}
        </p>
      ) : job.state === 'done' ? (
        <div class="row-btns">
          <span class="muted">{t('lyrics.listenDone', { n: toEditLines(textOf(job.lyrics)).length })}</span>
          <button class="btn sm primary" onClick={() => openEditLyrics(tr, textOf(job.lyrics), t('lyrics.speech'))}>
            {t('lyrics.checkThem')}
          </button>
          <button class="btn sm" onClick={() => void poll(true)}>
            {t('lyrics.listenAgain')}
          </button>
        </div>
      ) : (
        <>
          <p class="muted">{t('lyrics.listenAbout', { tool })}</p>
          {job.state === 'failed' && <p class="lyr-err">{job.error}</p>}
          <button class="btn sm" onClick={() => void poll(true)}>
            {t('lyrics.listenStart')}
          </button>
        </>
      )}
      {err && <p class="lyr-err">{err}</p>}
    </div>
  );
}

// ---------- writing and timing ----------

function Editor({ tr, text, from }: { tr: Track; text: string; from?: string }) {
  const [mode, setMode] = useState<'words' | 'timing'>('words');
  const [words, setWords] = useState(text);
  const [lines, setLines] = useState<EditLine[]>(() => toEditLines(text));
  const [cur, setCur] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const autoStep = timing.value[tr.id];

  // Times every line to the song on the library's computer.
  const autoTime = async () => {
    setErr('');
    try {
      const timed = await timeToSong(tr, fromEditLines(lines), false);
      const next = toEditLines(timed);
      setLines(next);
      setCur(next.length);
    } catch (e) {
      setErr(t('lyrics.timedFailed', { why: (e as Error).message }));
    }
  };

  // Switching views carries the edits across.
  const toTiming = () => {
    const next = toEditLines(words);
    setLines(next);
    setCur(Math.max(0, next.findIndex((l) => l.t === null)));
    setMode('timing');
  };
  const toWords = () => {
    setWords(fromEditLines(lines));
    setMode('words');
  };
  const finalText = () => (mode === 'words' ? words : fromEditLines(lines));

  // The line being sung now, from the times so far (-1 before the first).
  const pos = position.value;
  let sung = -1;
  lines.forEach((l, i) => {
    if (l.t !== null && l.t <= pos && (sung < 0 || (lines[sung].t ?? 0) <= l.t)) sung = i;
  });
  // Follow along by itself: the line to time next, or, once it has a time
  // (checking times, or after Time automatically), the line being sung. It
  // sits near the top so the lines coming up are in view. Scrolling the list
  // yourself pauses this for a few seconds.
  const follow = cur < lines.length && lines[cur].t === null ? cur : playing.value && sung >= 0 ? sung : cur;
  const heldUntil = useRef(0);
  const hold = () => (heldUntil.current = Date.now() + 4000);
  useEffect(() => {
    const box = list.current;
    if (!box || Date.now() < heldUntil.current) return;
    const row = box.querySelector<HTMLElement>(`[data-i="${follow}"]`) ?? box.querySelector<HTMLElement>('.lyr-done');
    if (!row) return;
    const top = row.offsetTop - box.clientHeight * 0.3;
    box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [follow, mode, lines.length]);

  const setTime = (i: number, tm: number | null) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, t: tm } : l)));
  // Stamps the line being sung now (a little early, for reaction time) and moves on.
  const stamp = () => {
    if (cur >= lines.length) return;
    setTime(cur, Math.max(0, position.value - 0.15));
    setCur((c) => Math.min(c + 1, lines.length));
  };
  const onTimingKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (el.tagName === 'INPUT') return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      stamp();
    } else if (e.key === 'ArrowUp' || e.key === 'Backspace') {
      e.preventDefault();
      setCur((c) => Math.max(0, c - 1));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCur((c) => Math.min(lines.length, c + 1));
    }
  };

  const save = async (body: string) => {
    const a = api.value;
    if (!a) return;
    setBusy(true);
    setErr('');
    try {
      const r = await a.saveLyrics(tr.id, body);
      await reloadLyrics(tr);
      showToast(!body.trim() ? t('lyrics.removed') : r.saved_in === 'file' ? t('lyrics.saved') : t('lyrics.savedLibrary'));
      close();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const untimed = mode === 'timing' ? lines.filter((l) => l.t === null).length : 0;
  const someTimed = mode === 'timing' && untimed < lines.length;

  return (
    <>
      <Head title={from ? t('lyrics.editFrom', { from }) : t('lyrics.edit')} />
      <div class="seg lyr-seg" role="tablist">
        <button class={`b seg-i${mode === 'words' ? ' on' : ''}`} role="tab" aria-selected={mode === 'words'} onClick={() => mode !== 'words' && toWords()}>
          {t('lyrics.words')}
        </button>
        <button class={`b seg-i${mode === 'timing' ? ' on' : ''}`} role="tab" aria-selected={mode === 'timing'} onClick={() => mode !== 'timing' && toTiming()}>
          {t('lyrics.timing')}
        </button>
      </div>
      {mode === 'words' ? (
        <>
          <p class="muted lyr-hint">{t('lyrics.wordsHint')}</p>
          <textarea
            class="lyr-in lyr-text"
            value={words}
            spellcheck={false}
            aria-label={t('lyrics.title')}
            placeholder={t('lyrics.wordsPlaceholder')}
            onInput={(e) => setWords((e.target as HTMLTextAreaElement).value)}
          />
        </>
      ) : lines.length === 0 ? (
        <p class="muted">{t('lyrics.timingEmpty')}</p>
      ) : (
        <div class="lyr-timing" tabIndex={0} onKeyDown={onTimingKey} aria-label={t('lyrics.timingHint')}>
          <p class="muted lyr-hint">{t('lyrics.timingHint')}</p>
          <div class="lyr-ctl">
            <button class="b hv round" aria-label={playing.value ? 'Pause' : 'Play'} onClick={toggle}>
              <Icon name={playing.value ? 'pause' : 'play'} size={18} fill />
            </button>
            <span class="lyr-pos">{lrcTime(position.value).slice(1, -1)}</span>
            <button class="btn sm" onClick={() => (seek(0), setCur(0))}>
              <Icon name="prev" size={12} fill /> {t('lyrics.fromTop')}
            </button>
            <span style={{ flex: 1 }} />
            <button class="btn sm" disabled={!!autoStep} title={t('lyrics.autoTimeHint')} onClick={() => void autoTime()}>
              <Icon name="sparkle" size={12} /> {autoStep ? `${autoStep}…` : t('lyrics.autoTime')}
            </button>
            <button class="btn sm primary lyr-stamp" disabled={cur >= lines.length} onClick={stamp}>
              {t('lyrics.stamp')}
            </button>
          </div>
          <div ref={list} class="lyr-rows scr" onWheel={hold} onTouchMove={hold}>
            {lines.map((l, i) => (
              <div data-i={i} class={`lyr-row${i === cur ? ' on' : ''}${i === sung && playing.value ? ' sung' : ''}`}>
                <button
                  class="b lyr-t"
                  title={l.t !== null ? t('lyrics.playFromHere') : undefined}
                  onClick={() => {
                    setCur(i);
                    if (l.t !== null) seek(l.t);
                  }}
                >
                  {l.t !== null ? lrcTime(l.t).slice(1, -1) : '--:--.--'}
                </button>
                {i === cur && l.t !== null && (
                  <span class="lyr-nudge">
                    <button class="b hv" aria-label={t('lyrics.earlier')} title={t('lyrics.earlier')} onClick={() => setTime(i, Math.max(0, (l.t ?? 0) - 0.1))}>
                      −
                    </button>
                    <button class="b hv" aria-label={t('lyrics.later')} title={t('lyrics.later')} onClick={() => setTime(i, (l.t ?? 0) + 0.1)}>
                      +
                    </button>
                    <button class="b hv" aria-label={t('lyrics.clearTime')} title={t('lyrics.clearTime')} onClick={() => setTime(i, null)}>
                      ×
                    </button>
                  </span>
                )}
                <input
                  class="lyr-row-text"
                  value={l.text}
                  aria-label={t('lyrics.lineN', { n: i + 1 })}
                  placeholder="♪"
                  onFocus={() => setCur(i)}
                  onInput={(e) => {
                    const v = (e.target as HTMLInputElement).value;
                    setLines((ls) => ls.map((x, j) => (j === i ? { ...x, text: v } : x)));
                  }}
                />
              </div>
            ))}
            {cur >= lines.length && <p class="muted lyr-done">{t('lyrics.allTimed')}</p>}
          </div>
        </div>
      )}
      {err && <p class="lyr-err">{err}</p>}
      <div class="modal-foot">
        <span class="muted">{someTimed && untimed ? t('lyrics.untimed', { n: untimed }) : ''}</span>
        {text.trim() !== '' && !from && (
          <button class="btn sm danger" disabled={busy} onClick={() => void save('')}>
            {t('lyrics.remove')}
          </button>
        )}
        <button class="btn sm" onClick={close}>
          {t('lyrics.cancel')}
        </button>
        <button class="btn sm primary" disabled={busy || !finalText().trim()} onClick={() => void save(finalText())}>
          {t('lyrics.save')}
        </button>
      </div>
    </>
  );
}
