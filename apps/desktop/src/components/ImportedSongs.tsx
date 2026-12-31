// On a playlist from another app: how finding its songs on YouTube goes, the
// list of the ones that weren't found, and choosing the right one yourself.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ExternalHit } from '../lib/api';
import { MISSING_SORTS, canFind, changeSongs, dropSong, dropSongs, findSongs, finding, isWaiting, lookAgain, missingSongs, pauseFinding, settle, stopFinding, type MissingSort } from '../lib/bring';
import { fmtTime, plural } from '../lib/format';
import { t } from '../lib/i18n';
import { viewData, type OnlineSong, type Playlist } from '../lib/profiles';
import { externalRequest } from '../lib/services';
import { api, settings, showToast } from '../lib/store';
import { Icon } from './Icon';
import { errText } from './InfoPanel';
import { useRows } from './Lists';

export function ImportedSongs({ p }: { p: Playlist }) {
  const total = p.online?.songs.length ?? 0;
  const waiting = p.online?.songs.filter(isWaiting).length ?? 0;
  const paused = !!p.online?.paused;
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!waiting || paused) return;
    void findSongs(p.id);
    return stopFinding;
  }, [p.id, again, waiting > 0, paused]);
  if (!waiting) return null;
  if (!canFind()) return <p class="muted">{t('bring.ytOff')}</p>;
  const error = !paused && finding.value?.id === p.id && finding.value.error;
  const at = { n: (total - waiting).toLocaleString(), total: total.toLocaleString() };
  return (
    <div class={`find-box${paused || error ? ' off' : ''}`}>
      <p aria-live="polite">{paused ? t('bring.paused', at) : error ? t('bring.stopped', { n: plural(waiting, 'song') }) : t('bring.finding', at)}</p>
      <div class="row-btns">
        {(paused || error) && (
          <button
            class="b lnk bad"
            onClick={() => {
              const rest = p.online!.songs.filter(isWaiting);
              const undo = dropSongs(p.id, rest);
              showToast(t('bring.canceled', { n: plural(rest.length, 'song') }), { label: t('bring.undo'), run: undo });
            }}
          >
            {t('bring.cancelRest')}
          </button>
        )}
        <button class={`b btn${paused || error ? ' primary' : ''}`} onClick={() => (error ? setAgain(again + 1) : pauseFinding(p.id, !paused))}>
          {error ? t('bring.again') : paused ? t('bring.continue') : t('bring.stop')}
        </button>
      </div>
      <span class="keep-bar" role="progressbar" aria-label={t('bring.finding', at)} aria-valuemin={0} aria-valuemax={total} aria-valuenow={total - waiting}>
        <span style={{ width: `${((total - waiting) / total) * 100}%` }} />
      </span>
    </div>
  );
}

/** Every song that wasn't found: search it, sort it, and find or remove each one. */
export function MissingSongs({ p, onPick }: { p: Playlist; onPick: (s: OnlineSong) => void }) {
  const [words, setWords] = useState('');
  const [sort, setSort] = useState<MissingSort>('Playlist order');
  const songs = p.online!.songs;
  const total = useMemo(() => missingSongs(songs).length, [songs]);
  const shown = useMemo(() => missingSongs(songs, words, sort), [songs, words, sort]);
  const { rows, end } = useRows(shown.length);
  return (
    <section class="missing">
      <p class="muted">{t('bring.missingSub')}</p>
      <div class="as-bar">
        <label class="as-find">
          <Icon name="search" size={14} />
          <input type="search" placeholder={t('bring.missingFind')} aria-label={t('bring.missingFind')} value={words} onInput={(e) => setWords(e.currentTarget.value)} />
        </label>
        <div class="seg" role="group" aria-label="Sort songs">
          {MISSING_SORTS.map((s) => (
            <button class={`b seg-i${sort === s ? ' on' : ''}`} aria-pressed={sort === s} onClick={() => setSort(s)}>
              {s}
            </button>
          ))}
        </div>
        {canFind() && (
          <button
            class="b btn primary"
            onClick={() => {
              changeSongs(p.id, lookAgain);
              pauseFinding(p.id, false);
            }}
          >
            {t('bring.missingAgain')}
          </button>
        )}
        {shown.length > 0 && (
          <button
            class="b lnk bad"
            onClick={() => {
              const undo = dropSongs(p.id, shown);
              setWords('');
              showToast(`Removed ${plural(shown.length, 'song')}`, { label: t('bring.undo'), run: undo });
            }}
          >
            {words.trim() ? t('bring.removeSome', { n: shown.length.toLocaleString() }) : t('bring.removeAll')}
          </button>
        )}
        {words.trim() && (
          <span class="sec-s" aria-live="polite">
            {shown.length.toLocaleString()} of {plural(total, 'song')}
          </span>
        )}
      </div>
      {!shown.length && (
        <p class="muted">
          No songs match.{' '}
          <button class="b lnk" onClick={() => setWords('')}>
            Clear search
          </button>
        </p>
      )}
      <div class="tracks" role="table" aria-label={t('bring.missing')}>
        {shown.slice(0, rows).map((s, i) => {
          const name = s.title ?? t('bring.noName');
          return (
            <div class="tr row miss-row" role="row">
              <span class="c-n" role="cell">
                {i + 1}
              </span>
              <span class="c-title" role="cell">
                <span class="tt">
                  <span class="tn" title={name}>
                    {name}
                  </span>
                  <span class="ta">{s.artist}</span>
                </span>
              </span>
              <span class="c-time" role="cell">
                {s.ms ? fmtTime(s.ms / 1000) : ''}
              </span>
              <span role="cell">
                <button class="b btn sm" onClick={() => onPick(s)} aria-label={`${t('bring.find')} ${name}`}>
                  {t('bring.find')}
                </button>
              </span>
              <span class="c-more" role="cell">
                <button
                  class="b hv miss-x"
                  aria-label={`Remove ${name}`}
                  title="Remove from this playlist"
                  onClick={() => showToast(`Removed ${name}`, { label: 'Undo', run: dropSong(p.id, s) })}
                >
                  <Icon name="close" size={14} stroke={2.4} />
                </button>
              </span>
            </div>
          );
        })}
        {end && <div ref={end} aria-hidden="true" />}
      </div>
    </section>
  );
}

/** Looks for a song on YouTube and puts the chosen one in its place. */
export function PickSong({ id, song, onClose }: { id: string; song: OnlineSong; onClose: () => void }) {
  const [q, setQ] = useState([song.artist, song.title].filter(Boolean).join(' '));
  const [hits, setHits] = useState<ExternalHit[] | null>(null);
  const [err, setErr] = useState('');
  const look = async () => {
    const r = externalRequest(settings.value, q, 12, ['youtube']);
    if (!r || !api.value) return setErr(t('bring.ytOff'));
    setErr('');
    setHits(null);
    try {
      setHits((await api.value.externalSearch(r)).results);
    } catch (e) {
      setErr(errText(e));
    }
  };
  useEffect(() => void look(), []);
  const use = (h: ExternalHit) => {
    changeSongs(id, (s) => (s.url === song.url && !s.key ? settle({ ...s, ms: undefined }, h) : s));
    onClose();
  };
  if (!viewData.value.playlists.some((p) => p.id === id)) return null;
  return (
    <>
      <div class="scrim" onClick={onClose} />
      <div class="modal" role="dialog" aria-modal="true" aria-label={t('bring.pick')}>
        <div class="modal-h">
          <h2>{t('bring.pick')}</h2>
          <button class="b btn sm" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
        <form
          class="bring-link"
          onSubmit={(e) => {
            e.preventDefault();
            void look();
          }}
        >
          <input value={q} aria-label={t('bring.pick')} onInput={(e) => setQ(e.currentTarget.value)} />
          <button class="b btn" type="submit">
            {t('bring.pickGo')}
          </button>
        </form>
        {err && (
          <p class="err" role="alert">
            {err}
          </p>
        )}
        {hits?.length === 0 && <p class="muted">{t('bring.pickNone')}</p>}
        <div class="bring-hits">
          {hits?.map((h) => (
            <div class="dev-row">
              <span class="dev-n">
                {h.title}
                <span class="muted"> {[h.artist, h.duration_ms ? fmtTime(h.duration_ms / 1000) : null].filter(Boolean).join(' · ')}</span>
              </span>
              <button class="b btn sm" onClick={() => use(h)}>
                {t('bring.use')}
              </button>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
