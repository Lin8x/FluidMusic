// Below a playlist from another app: how finding its songs on YouTube goes,
// the ones that weren't found, and choosing the right one yourself.
import { useEffect, useState } from 'preact/hooks';
import type { ExternalHit } from '../lib/api';
import { canFind, changeSongs, findSongs, finding, isMissing, isWaiting, settle, stopFinding } from '../lib/bring';
import { fmtTime, plural } from '../lib/format';
import { t } from '../lib/i18n';
import { viewData, type OnlineSong, type Playlist } from '../lib/profiles';
import { externalRequest } from '../lib/services';
import { api, settings } from '../lib/store';
import { errText } from './InfoPanel';

export function ImportedSongs({ p, onPick }: { p: Playlist; onPick: (s: OnlineSong) => void }) {
  const waiting = p.online?.songs.filter(isWaiting).length ?? 0;
  const missing = p.online?.songs.filter(isMissing) ?? [];
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    void findSongs(p.id);
    return stopFinding;
  }, [p.id, again, waiting > 0]);
  const error = finding.value?.id === p.id && finding.value.error;
  return (
    <>
      {waiting > 0 && (
        <p class="muted" aria-live="polite">
          {!canFind() ? t('bring.ytOff') : error ? t('bring.stopped', { n: plural(waiting, 'song') }) : t('bring.finding', { n: waiting })}{' '}
          {error && canFind() && (
            <button class="b lnk" onClick={() => setAgain(again + 1)}>
              {t('bring.again')}
            </button>
          )}
        </p>
      )}
      {missing.length > 0 && (
        <details class="bring-missing">
          <summary>{t('bring.missing', { n: plural(missing.length, 'song') })}</summary>
          <p class="muted">{t('bring.missingSub')}</p>
          {missing.map((s) => (
            <div class="dev-row">
              <span class="dev-n">{[s.title, s.artist].filter(Boolean).join(' · ')}</span>
              <button class="b btn sm" onClick={() => onPick(s)} aria-label={`${t('bring.find')} ${s.title ?? ''}`}>
                {t('bring.find')}
              </button>
            </div>
          ))}
        </details>
      )}
    </>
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
