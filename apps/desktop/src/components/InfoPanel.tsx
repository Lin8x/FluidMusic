import { TrackArtists } from './ArtistLink';
import { InstrumentalTag } from './Instrumental';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { Cover, TrackCover } from './Cover';
import { SavePill } from './SaveSong';
import { LyricsPanel } from './Lyrics';
import { openEditLyrics, openFindLyrics } from './LyricsTools';
import { canEditLyrics, loadLyrics, lyricsState } from '../lib/lyrics';
import { ApiError, isLibraryTrack, type FoundSong, type OnlineAbout, type TagEdit, type Track } from '../lib/api';
import { fmtFormat, fmtTime, plural, sourceName, trackTitle } from '../lib/format';
import { t } from '../lib/i18n';
import { hasAbout, infoImage, infoTab, infoTrack, onlineRows, type InfoTab } from '../lib/info';
import { internet } from '../lib/net';
import { history } from '../lib/listening';
import { logLookups } from '../lib/discovery';
import { inDecoy, isLiked, trackKey, viewData } from '../lib/profiles';
import { usable } from '../lib/services';
import { api, coverVersion, me, privateSession, refreshLibrary, settings, showToast } from '../lib/store';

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
  ['source', 'info.f.source'],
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
    source: s(tr.source),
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

/** A found song's value for a field, as the field's text ('' when it has none). */
function foundValue(c: FoundSong, k: Field): string {
  const v = k === 'source' ? c.link : c[k];
  return v == null ? '' : String(v).trim();
}

/** Every value the services found for a field, with who found it, most found first. Leaves out the current one. */
export function choicesFor(found: FoundSong[], k: Field, current: string): { value: string; from: string[] }[] {
  const out: { value: string; from: string[] }[] = [];
  for (const c of found) {
    const v = foundValue(c, k);
    if (!v || v.toLowerCase() === current.trim().toLowerCase()) continue;
    const same = out.find((o) => o.value.toLowerCase() === v.toLowerCase());
    if (same) {
      if (!same.from.includes(c.source)) same.from.push(c.source);
    } else out.push({ value: v, from: [c.source] });
  }
  return out.sort((a, b) => b.from.length - a.from.length).slice(0, 6);
}

/** Every field from one found song, keeping what it doesn't have. */
export function candidateDraft(c: FoundSong, d: Draft): Draft {
  const out = { ...d };
  for (const [k] of FIELDS) {
    const v = foundValue(c, k);
    if (v) out[k] = v;
  }
  return out;
}

function Details({ tr }: { tr: Track }) {
  const admin = me.value?.role === 'admin' && !inDecoy.value && isLibraryTrack(tr);
  const base = draftOf(tr);
  const [draft, setDraft] = useState<Draft>(base);
  const [busy, setBusy] = useState<'' | 'save' | 'look' | 'cover' | 'refresh'>('');
  const [err, setErr] = useState('');
  const [found, setFound] = useState<FoundSong[] | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  /** A picture id from the lookup, saved as the cover with the tags. */
  const [cover, setCover] = useState<string | null>(null);
  useEffect(() => {
    setDraft(draftOf(tr));
    setFound(null);
    setCover(null);
    setErr('');
  }, [tr.id]);
  const dirty = FIELDS.some(([k]) => draft[k].trim() !== base[k].trim()) || cover != null;
  const site = tr.source ? sourceName(tr.source) : '';
  const online = usable(settings.value, 'details');

  if (!admin) {
    return (
      <dl class="info-dl">
        {FIELDS.map(([k, label]) => (
          <>
            <dt>{t(label)}</dt>
            <dd>
              {k === 'source' && base.source ? (
                <a href={base.source} target="_blank" rel="noreferrer noopener">
                  {site || base.source}
                </a>
              ) : (
                base[k] || '—'
              )}
            </dd>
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
    if (!Object.keys(edit).length && cover == null) return;
    setBusy('save');
    try {
      let now = tr;
      if (Object.keys(edit).length) {
        const r = await api.value!.editTags(tr.id, edit);
        if (r?.track) now = { ...now, ...r.track };
      }
      if (cover != null) {
        const r = await api.value!.setPicture(tr.id, cover);
        logLookups(r.lookups ?? [], 'your server');
        if (r?.track) now = { ...now, ...r.track };
        coverVersion.value = Date.now();
        setCover(null);
      }
      infoTrack.value = now;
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
    setBusy('look');
    try {
      const r = await api.value!.lookupSong(tr.id, query.trim() || undefined);
      logLookups(r.lookups ?? [], 'your server');
      setFound(r.results);
      setFailed(r.sources.filter((x) => x.error).map((x) => x.source));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const refresh = async () => {
    setErr('');
    setBusy('refresh');
    try {
      const r = await api.value!.refreshFromSource(tr.id);
      logLookups(r.lookups ?? [], 'your server');
      if (r?.track) infoTrack.value = { ...tr, ...r.track };
      if (r.cover) coverVersion.value = Date.now();
      showToast(t('info.refreshed', { site: r.from }));
      await refreshLibrary();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const saveAlbumCover = async (release: string) => {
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

  const covers = (found ?? []).filter((c, i, all) => c.cover && all.findIndex((o) => o.cover === c.cover) === i);

  return (
    <div class="info-form">
      {tr.source && (
        <div class="info-source">
          <span class="muted">
            {t('info.from')}{' '}
            <a href={tr.source} target="_blank" rel="noreferrer noopener">
              {site}
            </a>
          </span>
          <button class="b btn sm" onClick={refresh} disabled={!!busy}>
            {busy === 'refresh' ? t('info.refreshing') : t('info.refresh', { site })}
          </button>
        </div>
      )}
      {FIELDS.map(([k, label]) => {
        const choices = found ? choicesFor(found, k, draft[k]) : [];
        const changed = draft[k].trim() !== base[k].trim();
        return (
          <div class={`info-field${changed ? ' changed' : ''}`}>
            <label>
              <span>{t(label)}</span>
              <input
                value={draft[k]}
                inputMode={NUMBERS.includes(k) ? 'numeric' : k === 'source' ? 'url' : undefined}
                maxLength={NUMBERS.includes(k) ? 4 : k === 'source' ? 2000 : 300}
                placeholder={k === 'source' ? t('info.sourceNone') : undefined}
                onInput={(e) => setDraft({ ...draft, [k]: (e.target as HTMLInputElement).value })}
              />
            </label>
            {(choices.length > 0 || (found && changed)) && (
              <div class="info-choices" role="group" aria-label={t('info.choicesFor', { field: t(label) })}>
                {changed && (
                  <button class="b chip" title={t('info.current')} onClick={() => setDraft({ ...draft, [k]: base[k] })}>
                    {base[k] || t('info.empty')} <small>· {t('info.current')}</small>
                  </button>
                )}
                {choices.map((c) => (
                  <button class="b chip" title={c.from.join(', ')} onClick={() => setDraft({ ...draft, [k]: c.value })}>
                    {c.value} <small>· {c.from.join(', ')}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {isLibraryTrack(tr) && <LyricsField tr={tr} />}
      {covers.length > 0 && (
        <div class="info-field">
          <span>{t('info.cover')}</span>
          <div class="info-covers" role="radiogroup" aria-label={t('info.cover')}>
            <button role="radio" aria-checked={cover == null} class={`b info-cover${cover == null ? ' on' : ''}`} title={t('info.current')} onClick={() => setCover(null)}>
              <TrackCover t={tr} size={64} radius={8} />
              <small>{t('info.current')}</small>
            </button>
            {covers.map((c) => (
              <button role="radio" aria-checked={cover === c.cover} class={`b info-cover${cover === c.cover ? ' on' : ''}`} title={c.source} onClick={() => setCover(c.cover)}>
                <img src={api.value!.mediaImageUrl(c.cover!)} alt="" width={64} height={64} loading="lazy" />
                <small>{c.source}</small>
              </button>
            ))}
          </div>
        </div>
      )}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      {busy === 'look' ? (
        <div class="muted info-busy">
          <span class="spin" /> {t('info.looking')}
        </div>
      ) : !online ? (
        <p class="set-s">{t('info.lookupOff')}</p>
      ) : (
        !found && (
          <div class="info-search">
            <input
              value={query}
              placeholder={t('info.searchHint')}
              maxLength={200}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => e.key === 'Enter' && void lookup()}
            />
            <button class="b btn" onClick={lookup} disabled={!!busy}>
              {t('info.find')}
            </button>
          </div>
        )
      )}
      {found && (
        <div class="info-cands">
          <div class="info-h">{found.length ? t('info.foundPick') : t('info.foundNone')}</div>
          {failed.length > 0 && <div class="muted info-cand-s">{t('info.someFailed', { list: failed.join(', ') })}</div>}
          {found.map((c) => (
            <div class={`info-cand${c.from_source ? ' src' : ''}`}>
              <div class="info-cand-h">
                <b>{c.title}</b>
                <span class={c.from_source ? 'muted' : 'ok-t'}>{c.from_source ? t('info.thisSource') : `${c.score}%`}</span>
              </div>
              <div class="muted info-cand-s">
                {[c.source, c.artist, c.album, c.year, c.track_no ? t('info.trackN', { n: c.track_no }) : null, c.disc_no ? t('info.discN', { n: c.disc_no }) : null, c.genre]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <div class="row-btns tight">
                <button
                  class="b btn sm primary"
                  onClick={() => {
                    setDraft(candidateDraft(c, draft));
                    if (c.cover) setCover(c.cover);
                  }}
                >
                  {t('info.useAll')}
                </button>
                {c.release && tr.album_id != null && (
                  <button class="b btn sm" disabled={!!busy} onClick={() => void saveAlbumCover(c.release!)}>
                    {busy === 'cover' ? t('info.savingCover') : t('info.saveCover')}
                  </button>
                )}
                {c.link && (
                  <a class="b btn sm" href={c.link} target="_blank" rel="noreferrer noopener">
                    {t('info.openPage')}
                  </a>
                )}
              </div>
            </div>
          ))}
          <button class="b lnk" onClick={() => setFound(null)}>
            {t('info.searchAgain')}
          </button>
        </div>
      )}
      <p class="set-s">{t('info.writesFile')}</p>
      {dirty && (
        <div class="info-save">
          <button class="b btn primary" onClick={save} disabled={!!busy}>
            {busy === 'save' ? t('info.saving') : t('info.save')}
          </button>
          <button
            class="b btn"
            onClick={() => {
              setDraft(base);
              setCover(null);
            }}
            disabled={!!busy}
          >
            {t('info.revert')}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- a song online ----------

/** Answers from this session, so opening a song again doesn't ask again. */
const abouts = new Map<string, OnlineAbout>();

/** Everything known about a song found online, without playing or downloading it. */
function OnlineDetails({ tr }: { tr: Track }) {
  const page = tr.external?.page ?? null;
  const [about, setAbout] = useState<OnlineAbout | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'failed'>('');
  const site = page && hasAbout(page) ? sourceName(page) : '';
  useEffect(() => {
    const known = page ? (abouts.get(page) ?? null) : null;
    setAbout(known);
    setState('');
    if (known || !api.value || !hasAbout(page) || inDecoy.value || !internet.value) return;
    let live = true;
    setState('busy');
    api.value.externalAbout(page).then(
      (r) => {
        logLookups(r.lookups ?? [], 'your server');
        abouts.set(page, r.about);
        if (!live) return;
        setAbout(r.about);
        setState('');
      },
      // The site is away, or an older server: what the search found still shows.
      () => live && setState('failed'),
    );
    return () => {
      live = false;
    };
  }, [page]);
  return (
    <div class="info-form">
      <dl class="info-dl">
        {onlineRows(tr, about).map(([k, v]) => (
          <>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </>
        ))}
        {page && (
          <>
            <dt>{t('info.link')}</dt>
            <dd>
              <a href={page} target="_blank" rel="noreferrer noopener">
                {page}
              </a>
            </dd>
          </>
        )}
      </dl>
      {about?.description && (
        <>
          <div class="info-h">{t('info.description')}</div>
          <p class="info-about">{about.description}</p>
        </>
      )}
      <div aria-live="polite">
        {state === 'busy' && (
          <div class="muted info-busy">
            <span class="spin" /> {t('info.aboutLoading', { site })}
          </div>
        )}
        {state === 'failed' && <p class="set-s">{t('info.aboutFailed', { site })}</p>}
      </div>
      <p class="set-s">{t('info.notPlayed')}</p>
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
    [t('info.f.source'), tr.source ? `${sourceName(tr.source)} · ${tr.source}` : isLibraryTrack(tr) ? t('info.sourceLocal') : null],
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
  // A song online has no file here yet, only details.
  const online = !!tr.external;
  const tabs: [InfoTab, string][] = [
    ['details', t('info.details')],
    ...(online ? [] : ([['file', t('info.file')]] as [InfoTab, string][])),
    ...(lib ? ([['lyrics', t('lyrics.title')]] as [InfoTab, string][]) : []),
    ['history', t('info.history')],
  ];
  const tab = tabs.some(([k]) => k === infoTab.value) ? infoTab.value : 'details';
  return (
    <>
      <div class={`scrim clear info-scrim${online ? ' over' : ''}`} onClick={close} />
      <aside class={`info-panel scr${online ? ' over' : ''}`} aria-label={t('info.title')}>
        <div class="info-top">
          <h2>{t('info.title')}</h2>
          <button class="b hv round" aria-label={t('info.close')} onClick={close}>
            <Icon name="close" size={16} stroke={2.2} />
          </button>
        </div>
        <div class="info-head">
          {infoImage.value && api.value ? (
            <Cover src={api.value.mediaImageUrl(infoImage.value)} trackId={null} seed={trackTitle(tr)} size={88} radius={10} />
          ) : (
            <TrackCover t={tr} size={88} radius={10} />
          )}
          <div class="info-head-t">
            <div class="info-title">{trackTitle(tr)}</div>
            <div class="muted">
              <TrackArtists t={tr} />
            </div>
            <div class="muted info-fmt">
              <InstrumentalTag t={tr} />
              {[online ? tr.external!.source : fmtFormat(tr), tr.duration_ms ? fmtTime(tr.duration_ms / 1000) : null].filter(Boolean).join(' · ')}
            </div>
            {online && <SavePill t={tr} onLeave={close} />}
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
          {tab === 'details' && (online ? <OnlineDetails tr={tr} /> : <Details tr={tr} />)}
          {tab === 'file' && <FileTab tr={tr} />}
          {tab === 'lyrics' && lib && <LyricsPanel tr={tr} />}
          {tab === 'history' && <HistoryTab tr={tr} />}
        </div>
      </aside>
    </>
  );
}

/** Lyrics, with the song's other details: find them online, or write and time them yourself. */
function LyricsField({ tr }: { tr: Track }) {
  useEffect(() => void loadLyrics(tr), [tr.id]);
  const st = lyricsState(tr);
  const text = st?.status === 'ok' ? (st.lyrics.synced ?? st.lyrics.plain ?? '') : '';
  const has = st?.status === 'ok';
  return (
    <div class="info-field info-lyrics">
      <span>{t('lyrics.title')}</span>
      <div class="info-lyrics-row">
        <span class="muted">
          {st?.status === 'loading' ? t('info.looking') : has ? (st.lyrics.synced ? 'Synced lyrics' : 'Lyrics') : 'No lyrics yet'}
        </span>
        <button class="b btn sm" onClick={() => openFindLyrics(tr)}>
          <Icon name="search" size={13} /> {t('lyrics.find')}
        </button>
        {canEditLyrics.value && (
          <button class="b btn sm" onClick={() => openEditLyrics(tr, text)}>
            {has ? t('lyrics.edit') : t('lyrics.writeYourself')}
          </button>
        )}
      </div>
    </div>
  );
}
