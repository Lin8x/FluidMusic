import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { TrackCover } from './Cover';
import { LyricsPanel } from './Lyrics';
import { ApiError, isLibraryTrack, type TagCandidate, type TagEdit, type Track } from '../lib/api';
import { fmtFormat, fmtTime, plural, trackArtist, trackTitle } from '../lib/format';
import { t } from '../lib/i18n';
import { infoTab, infoTrack, type InfoTab } from '../lib/info';
import { history } from '../lib/listening';
import { logLookups } from '../lib/discovery';
import { inDecoy, isLiked, trackKey, viewData } from '../lib/profiles';
import { api, coverVersion, me, privateSession, refreshLibrary, showToast } from '../lib/store';

const close = () => (infoTrack.value = null);

/** The server's error, as a sentence. */
export function errText(e: unknown): string {
  const m = (e as ApiError)?.message || t('info.failed');
  return m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? '' : '.');
}

// ---------- Details (tag editing for admins) ----------

const FIELDS = [
  ['title', 'info.f.title'],
  ['artist', 'info.f.artist'],
  ['album', 'info.f.album'],
  ['album_artist', 'info.f.albumArtist'],
  ['track_no', 'info.f.track'],
  ['disc_no', 'info.f.disc'],
  ['year', 'info.f.year'],
  ['genre', 'info.f.genre'],
] as const;
type Field = (typeof FIELDS)[number][0];
const NUMBERS: Field[] = ['track_no', 'disc_no', 'year'];
type Draft = Record<Field, string>;

export function draftOf(tr: Track): Draft {
  const s = (v: string | number | null | undefined) => (v == null ? '' : String(v));
  return {
    title: s(tr.title),
    artist: s(tr.artist),
    album: s(tr.album),
    album_artist: s(tr.album_artist),
    track_no: s(tr.track_no),
    disc_no: s(tr.disc_no),
    year: s(tr.year),
    genre: s(tr.genre),
  };
}

/** Only the fields that changed; an emptied number becomes null (cleared). Throws on a bad number. */
export function tagEdit(base: Draft, draft: Draft): TagEdit {
  const out: Record<string, string | number | null> = {};
  for (const [k] of FIELDS) {
    const v = draft[k].trim();
    if (v === base[k].trim()) continue;
    if (NUMBERS.includes(k)) {
      if (v === '') out[k] = null;
      else if (/^\d{1,4}$/.test(v)) out[k] = Number(v);
      else throw new Error(t('info.badNumber'));
    } else out[k] = v;
  }
  return out as TagEdit;
}

function candidateDraft(c: TagCandidate, d: Draft): Draft {
  const s = (v: string | number | null) => (v == null ? undefined : String(v));
  return {
    ...d,
    title: c.title || d.title,
    artist: s(c.artist) ?? d.artist,
    album: s(c.album) ?? d.album,
    album_artist: s(c.album_artist) ?? d.album_artist,
    year: s(c.year) ?? d.year,
    track_no: s(c.track_no) ?? d.track_no,
    disc_no: s(c.disc_no) ?? d.disc_no,
  };
}

function Details({ tr }: { tr: Track }) {
  const admin = me.value?.role === 'admin' && !inDecoy.value && isLibraryTrack(tr);
  const base = draftOf(tr);
  const [draft, setDraft] = useState<Draft>(base);
  const [busy, setBusy] = useState<'' | 'save' | 'mb' | 'cover'>('');
  const [err, setErr] = useState('');
  const [found, setFound] = useState<TagCandidate[] | null>(null);
  useEffect(() => {
    setDraft(draftOf(tr));
    setFound(null);
    setErr('');
  }, [tr.id]);
  const dirty = FIELDS.some(([k]) => draft[k].trim() !== base[k].trim());

  if (!admin) {
    return (
      <dl class="info-dl">
        {FIELDS.map(([k, label]) => (
          <>
            <dt>{t(label)}</dt>
            <dd>{base[k] || '—'}</dd>
          </>
        ))}
        {isLibraryTrack(tr) && !inDecoy.value && (
          <dd class="info-wide muted">{t('info.adminOnly')}</dd>
        )}
      </dl>
    );
  }

  const save = async () => {
    setErr('');
    let edit: TagEdit;
    try {
      edit = tagEdit(base, draft);
    } catch (e) {
      return setErr((e as Error).message);
    }
    if (!Object.keys(edit).length) return;
    setBusy('save');
    try {
      const r = await api.value!.editTags(tr.id, edit);
      if (r?.track) infoTrack.value = { ...tr, ...r.track };
      showToast(t('info.saved'));
      await refreshLibrary();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const lookup = async () => {
    setErr('');
    setBusy('mb');
    try {
      const r = await api.value!.musicbrainz(tr.id);
      logLookups(r.lookups ?? [], 'your server');
      setFound(r.candidates);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const saveCover = async (release: string) => {
    if (tr.album_id == null) return;
    setErr('');
    setBusy('cover');
    try {
      const r = await api.value!.saveCover(tr.album_id, release);
      logLookups(r.lookups ?? [], 'your server');
      coverVersion.value = Date.now();
      showToast(t('info.coverSaved', { file: r.saved }));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <div class="info-form">
      {FIELDS.map(([k, label]) => (
        <label class={`info-field${draft[k].trim() !== base[k].trim() ? ' changed' : ''}`}>
          <span>{t(label)}</span>
          <input
            value={draft[k]}
            inputMode={NUMBERS.includes(k) ? 'numeric' : undefined}
            maxLength={NUMBERS.includes(k) ? 4 : 300}
            onInput={(e) => setDraft({ ...draft, [k]: (e.target as HTMLInputElement).value })}
          />
        </label>
      ))}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      {busy === 'mb' ? (
        <div class="muted info-busy">
          <span class="spin" /> {t('info.mbLooking')}
        </div>
      ) : (
        !found && (
          <button class="b btn" onClick={lookup} disabled={!!busy}>
            {t('info.mbFind')}
          </button>
        )
      )}
      {found && (
        <div class="info-cands">
          <div class="info-h">{found.length ? t('info.mbFound') : t('info.mbNone')}</div>
          {found.map((c) => (
            <div class="info-cand">
              <div class="info-cand-h">
                <b>{c.title}</b>
                <span class="ok-t">{c.score}%</span>
              </div>
              <div class="muted info-cand-s">
                {[c.artist, c.album, c.year, c.track_no ? t('info.trackN', { n: c.track_no }) : null, c.disc_no ? t('info.discN', { n: c.disc_no }) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <div class="row-btns tight">
                <button class="b btn sm primary" onClick={() => setDraft(candidateDraft(c, draft))}>
                  {t('info.useThese')}
                </button>
                {c.release && tr.album_id != null && (
                  <button class="b btn sm" disabled={!!busy} onClick={() => void saveCover(c.release!)}>
                    {busy === 'cover' ? t('info.savingCover') : t('info.saveCover')}
                  </button>
                )}
              </div>
            </div>
          ))}
          <button class="b lnk" onClick={() => setFound(null)}>
            {t('info.noneOfThese')}
          </button>
        </div>
      )}
      <p class="set-s">{t('info.writesFile')}</p>
      {dirty && (
        <div class="info-save">
          <button class="b btn primary" onClick={save} disabled={!!busy}>
            {busy === 'save' ? t('info.saving') : t('info.save')}
          </button>
          <button class="b btn" onClick={() => setDraft(base)} disabled={!!busy}>
            {t('info.revert')}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- File ----------

function FileTab({ tr }: { tr: Track }) {
  const gain = (g: number | null | undefined) => (g == null ? null : `${(g / 100).toFixed(2)} dB`);
  const rows: [string, string | null][] = [
    [t('info.format'), tr.external ? `${tr.external.source} · ${tr.external.license}` : fmtFormat(tr)],
    [t('info.codec'), tr.codec],
    [t('info.sampleRate'), tr.sample_rate ? `${(tr.sample_rate / 1000).toLocaleString()} kHz` : null],
    [t('info.bitDepth'), tr.bit_depth ? `${tr.bit_depth}-bit` : null],
    [t('info.bitrate'), tr.bitrate ? `${tr.bitrate} kbps` : null],
    [t('info.length'), fmtTime(tr.duration_ms / 1000)],
    [t('info.gainTrack'), gain(tr.gain_track)],
    [t('info.gainAlbum'), gain(tr.gain_album)],
  ];
  return (
    <dl class="info-dl">
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </>
        ))}
    </dl>
  );
}

// ---------- History ----------

function HistoryTab({ tr }: { tr: Track }) {
  const lib = isLibraryTrack(tr);
  const mine = history.value.filter((e) =>
    lib ? e.track_id === tr.id : e.track_id == null && e.title === tr.title && (e.artist ?? '') === (tr.podcast?.show ?? tr.artist ?? ''),
  );
  const ms = mine.reduce((a, e) => a + e.ms_played, 0);
  const key = lib ? trackKey(tr) : null;
  const pls = key ? viewData.value.playlists.filter((p) => p.tracks.includes(key)).map((p) => p.name) : [];
  const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  if (inDecoy.value) return <p class="muted">{t('info.historyOff')}</p>;
  return (
    <>
      {privateSession.value && <p class="note">{t('privacy.privateOnNote')}</p>}
      <dl class="info-dl">
        <dt>{t('info.plays')}</dt>
        <dd>{mine.length.toLocaleString()}</dd>
        <dt>{t('info.listened')}</dt>
        <dd>{ms >= 3_600_000 ? plural(Math.round(ms / 60000), 'minute') : fmtTime(ms / 1000)}</dd>
        <dt>{t('info.lastPlayed')}</dt>
        <dd>{mine[0] ? when(mine[0].at) : t('info.never')}</dd>
        <dt>{t('info.firstPlayed')}</dt>
        <dd>{mine.length ? when(mine[mine.length - 1].at) : t('info.never')}</dd>
        {lib && (
          <>
            <dt>{t('info.inPlaylists')}</dt>
            <dd>{pls.join(', ') || t('info.none')}</dd>
            <dt>{t('info.liked')}</dt>
            <dd>{isLiked(tr) ? t('info.yes') : t('info.no')}</dd>
          </>
        )}
      </dl>
      {mine.length > 0 && (
        <>
          <div class="info-h">{t('info.recentPlays')}</div>
          <ul class="info-plays">
            {mine.slice(0, 12).map((e) => (
              <li>
                <span>{when(e.at)}</span>
                <span class="muted">{fmtTime(e.ms_played / 1000)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// ---------- the panel ----------

export function InfoPanel() {
  const tr = infoTrack.value;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!tr) return null;
  const lib = isLibraryTrack(tr);
  const tabs: [InfoTab, string][] = [
    ['details', t('info.details')],
    ['file', t('info.file')],
    ...(lib ? ([['lyrics', t('lyrics.title')]] as [InfoTab, string][]) : []),
    ['history', t('info.history')],
  ];
  const tab = tabs.some(([k]) => k === infoTab.value) ? infoTab.value : 'details';
  return (
    <>
      <div class="scrim clear info-scrim" onClick={close} />
      <aside class="info-panel scr" aria-label={t('info.title')}>
        <div class="info-top">
          <h2>{t('info.title')}</h2>
          <button class="b hv round" aria-label={t('info.close')} onClick={close}>
            <Icon name="close" size={16} stroke={2.2} />
          </button>
        </div>
        <div class="info-head">
          <TrackCover t={tr} size={88} radius={10} />
          <div class="info-head-t">
            <div class="info-title">{trackTitle(tr)}</div>
            <div class="muted">{trackArtist(tr)}</div>
            <div class="muted info-fmt">
              {fmtFormat(tr)} · {fmtTime(tr.duration_ms / 1000)}
            </div>
          </div>
        </div>
        <div class="seg info-tabs" role="tablist">
          {tabs.map(([k, label]) => (
            <button role="tab" aria-selected={tab === k} class={`b seg-i${tab === k ? ' on' : ''}`} onClick={() => (infoTab.value = k)}>
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel" class="info-body">
          {tab === 'details' && <Details tr={tr} />}
          {tab === 'file' && <FileTab tr={tr} />}
          {tab === 'lyrics' && lib && <LyricsPanel tr={tr} />}
          {tab === 'history' && <HistoryTab tr={tr} />}
        </div>
      </aside>
    </>
  );
}
