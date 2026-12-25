// Artists on the artist page and the Artists page:
// - Edit artist: their name, picture and details, typed in or filled in from
//   MusicBrainz, Deezer, TheAudioDB, iTunes or YouTube.
// - Merge: one artist under two names (one site says "Harbor Lights", YouTube
//   says "Harbor Lights - Topic") becomes one, so their songs go together.
// - SameArtistPrompt: asks about artists that look like the same one.
// Nothing here changes a music file: the server keeps names and merges.
import { isByArtist } from '../lib/credits';
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Artist, ArtistDetail, ArtistInfo, FoundArtist, SameArtist } from '../lib/api';
import { logLookups } from '../lib/discovery';
import { fold } from '../lib/searchFilters';
import { plural } from '../lib/format';
import { visibleArtists } from '../lib/library';
import { api, coverVersion, go, refreshLibrary, showToast, tracks } from '../lib/store';
import { canManage } from './ArtistAdd';
import { ArtistCover } from './Cover';
import { errText } from './InfoPanel';

// ---------- same artist, two names ----------

/** Pairs that look like one artist, from the server. null: not asked yet. */
export const sameArtists = signal<SameArtist[] | null>(null);
let asked = '';

/** Asks the server again when the library changed (admins only). */
function useSameArtists(): SameArtist[] {
  const stamp = `${tracks.value.length}|${visibleArtists.value.length}`;
  useEffect(() => {
    if (!canManage() || !api.value || asked === stamp) return;
    asked = stamp;
    api.value.sameArtists().then(
      (r) => (sameArtists.value = r.same),
      () => (sameArtists.value = []),
    );
  }, [stamp]);
  return sameArtists.value ?? [];
}

async function mergeInto(from: Artist, into: Artist): Promise<number> {
  const r = await api.value!.mergeArtist(from.id, into.id);
  sameArtists.value = (sameArtists.value ?? []).filter((p) => ![p.keep.id, p.merge.id].includes(from.id));
  asked = '';
  coverVersion.value = Date.now();
  await refreshLibrary();
  showToast(`${from.name} is now part of ${into.name}`);
  return r.artist?.artist.id ?? into.id;
}

/**
 * "Same artist?" cards: two names that look like one artist, with Merge and
 * Not the same. On an artist page (`only`), just the pairs with that artist.
 */
export function SameArtistPrompt({ only, onMerged }: { only?: number; onMerged?: (id: number) => void }) {
  const all = useSameArtists();
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState('');
  const list = only == null ? all : all.filter((p) => p.keep.id === only || p.merge.id === only);
  if (!list.length) return null;
  const merge = async (p: SameArtist, from: Artist, into: Artist) => {
    setBusy(p.merge.id);
    setErr('');
    try {
      const id = await mergeInto(from, into);
      onMerged?.(id);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(0);
    }
  };
  const no = async (p: SameArtist) => {
    setBusy(p.merge.id);
    setErr('');
    try {
      await api.value!.notSameArtists(p.keep.id, p.merge.id);
      sameArtists.value = (sameArtists.value ?? []).filter((x) => x !== p);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(0);
    }
  };
  return (
    <section class="same-artists" aria-label="Artists that may be the same">
      {list.slice(0, only == null ? 6 : 2).map((p) => {
        // On an artist page, offer to keep the artist you're looking at.
        const [keep, other] = only === p.merge.id ? [p.merge, p.keep] : [p.keep, p.merge];
        return (
          <div class="same-card">
            <div class="same-arts" aria-hidden="true">
              <ArtistCover id={keep.id} name={keep.name} trackId={coverTrack(keep.id)} size={44} />
              <ArtistCover id={other.id} name={other.name} trackId={coverTrack(other.id)} size={44} />
            </div>
            <div class="same-t">
              <b>
                Are {keep.name} and {other.name} the same artist?
              </b>
              <span class="muted">
                {p.why}. Merging puts {plural(other.track_count, 'song')} by {other.name} with {keep.name}. Your files stay as they are.
              </span>
            </div>
            <div class="row-btns tight">
              <button class="b btn sm primary" disabled={!!busy} onClick={() => void merge(p, other, keep)}>
                {busy === p.merge.id ? 'Merging…' : `Merge into ${keep.name}`}
              </button>
              <button class="b btn sm" disabled={!!busy} onClick={() => void no(p)}>
                Not the same
              </button>
            </div>
          </div>
        );
      })}
      {err && <p class="err">{err}</p>}
    </section>
  );
}

function coverTrack(artistId: number): number | null {
  return tracks.value.find((t) => isByArtist(t, artistId))?.id ?? null;
}

// ---------- Edit artist ----------

interface Draft {
  name: string;
  genre: string;
  country: string;
  started: string;
  bio: string;
  links: string;
}

function draftOf(name: string, i: ArtistInfo | undefined): Draft {
  return {
    name,
    genre: i?.genre ?? '',
    country: i?.country ?? '',
    started: i?.started ? String(i.started) : '',
    bio: i?.bio ?? '',
    links: (i?.links ?? []).join('\n'),
  };
}

/** The details from a service, over what's typed in (empty ones are kept). */
export function withFound(d: Draft, f: FoundArtist): Draft {
  const links = [...new Set([...d.links.split('\n').map((l) => l.trim()), f.link ?? '', f.website ?? ''].filter(Boolean))];
  return {
    name: d.name,
    genre: f.genre ?? d.genre,
    country: f.country ?? d.country,
    started: f.started ? String(f.started) : d.started,
    bio: f.bio ?? d.bio,
    links: links.join('\n'),
  };
}

export function infoOf(d: Draft, source: string | null): ArtistInfo {
  const year = Number.parseInt(d.started, 10);
  return {
    genre: d.genre.trim() || null,
    country: d.country.trim() || null,
    started: Number.isFinite(year) && year > 999 && year < 3000 ? year : null,
    bio: d.bio.trim() || null,
    links: d.links
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^https?:\/\//.test(l)),
    source,
  };
}

/** Picture choice: keep the current one, none, or a picture id from a lookup. */
type Pic = 'keep' | 'none' | string;

export function ArtistEdit({
  d,
  start = 'details',
  onClose,
  onSaved,
}: {
  d: ArtistDetail;
  /** The tab to open on. */
  start?: 'details' | 'merge';
  onClose: () => void;
  onSaved: (id: number) => void;
}) {
  const [tab, setTab] = useState<'details' | 'merge'>(start);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return createPortal(
    <>
      <div class="scrim" onClick={onClose} />
      <div class="modal artist-edit" role="dialog" aria-modal="true" aria-label={`Edit ${d.artist.name}`}>
        <div class="modal-h">
          <h2>Edit {d.artist.name}</h2>
          <button class="b btn sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div class="seg" role="tablist">
          {(
            [
              ['details', 'Name and details'],
              ['merge', 'Merge with another artist'],
            ] as const
          ).map(([k, label]) => (
            <button role="tab" aria-selected={tab === k} class={`b seg-i${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'details' ? <Details d={d} onSaved={onSaved} /> : <Merge d={d} onSaved={onSaved} />}
      </div>
    </>,
    document.body,
  );
}

function Details({ d, onSaved }: { d: ArtistDetail; onSaved: (id: number) => void }) {
  const base = useMemo(() => draftOf(d.artist.name, d.info), [d]);
  const [draft, setDraft] = useState<Draft>(base);
  const [pic, setPic] = useState<Pic>('keep');
  const [source, setSource] = useState<string | null>(d.info?.source ?? null);
  const [query, setQuery] = useState(d.artist.name);
  const [found, setFound] = useState<FoundArtist[] | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [askedAll, setAskedAll] = useState(false);
  const [busy, setBusy] = useState<'' | 'look' | 'save'>('');
  const [err, setErr] = useState('');
  const set = (k: keyof Draft) => (e: Event) => setDraft({ ...draft, [k]: (e.target as HTMLInputElement).value });

  const look = async () => {
    setErr('');
    setBusy('look');
    try {
      const r = await api.value!.lookupArtist(d.artist.id, query.trim() || undefined);
      logLookups(r.lookups ?? [], 'your server');
      setFound(r.results);
      setFailed(r.sources.filter((x) => x.error).map((x) => x.source));
      setAskedAll(r.sources.length > 0 && r.sources.every((x) => x.error));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const save = async () => {
    setErr('');
    if (!draft.name.trim()) return setErr('An artist needs a name.');
    setBusy('save');
    try {
      const renamed = draft.name.trim() !== d.artist.name;
      const r = await api.value!.editArtist(d.artist.id, {
        name: renamed ? draft.name.trim() : undefined,
        info: infoOf(draft, source),
      });
      const id = r.artist?.artist.id ?? d.artist.id;
      if (pic === 'none') await api.value!.removeArtistPicture(id);
      else if (pic !== 'keep') logLookups((await api.value!.setArtistPicture(id, pic)).lookups ?? [], 'your server');
      coverVersion.value = Date.now();
      await refreshLibrary();
      showToast(id !== d.artist.id ? `Merged into ${draft.name.trim()}` : 'Saved');
      onSaved(id);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };

  const pictures = (found ?? []).filter((f, i, all) => f.picture && all.findIndex((o) => o.picture === f.picture) === i);
  const hasOwn = !!d.artist.has_picture;
  return (
    <div class="info-form">
      <div class="ae-search">
        <input
          type="search"
          value={query}
          maxLength={200}
          aria-label="Search for the artist online"
          placeholder="Artist name"
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => e.key === 'Enter' && void look()}
        />
        <button class="b btn" onClick={() => void look()} disabled={!!busy}>
          {busy === 'look' ? 'Searching…' : 'Find online'}
        </button>
      </div>
      <p class="set-s">Searches MusicBrainz, Deezer, TheAudioDB, iTunes and YouTube through your server. Only the name is sent.</p>
      {busy === 'look' && (
        <div class="muted info-busy">
          <span class="spin" /> Looking on every service at once…
        </div>
      )}
      {found && busy !== 'look' && (
        <div class="info-cands ae-found">
          <div class="info-h">
            {found.length
              ? 'Pick the right one to fill in the details'
              : askedAll
                ? "None of the services answered. Check that your server can reach the internet, then try again."
                : 'Nothing found. Try another spelling.'}
          </div>
          {failed.length > 0 && !askedAll && <div class="muted info-cand-s">Didn't answer: {failed.join(', ')}</div>}
          {found.slice(0, 12).map((f) => (
            <div class="info-cand ae-cand">
              {f.picture ? (
                <img src={api.value!.mediaImageUrl(f.picture)} alt="" width={48} height={48} loading="lazy" />
              ) : (
                <span class="ae-noimg" aria-hidden="true" />
              )}
              <div class="ae-cand-b">
                <div class="info-cand-h">
                  <b>{f.name}</b>
                  <span class="ok-t">{f.score}%</span>
                </div>
                <div class="muted info-cand-s">{[f.source, f.about, f.genre, f.country, f.started].filter(Boolean).join(' · ')}</div>
                {f.bio && <div class="muted info-cand-s ae-bio">{f.bio}</div>}
                <div class="row-btns tight">
                  <button
                    class="b btn sm primary"
                    onClick={() => {
                      setDraft(withFound(draft, f));
                      setSource(f.source);
                      if (f.picture) setPic(f.picture);
                    }}
                  >
                    Use these details
                  </button>
                  {f.link && (
                    <a class="b btn sm" href={f.link} target="_blank" rel="noreferrer noopener">
                      Open on {f.source}
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <label class="info-field">
        <span>Name</span>
        <input value={draft.name} maxLength={200} onInput={set('name')} />
      </label>
      {draft.name.trim() !== d.artist.name && draft.name.trim() && (
        <p class="set-s">
          Songs keep their tags; FluidMusic shows them as by {draft.name.trim()}.
          {visibleArtists.value.some((a) => a.name === draft.name.trim() && a.id !== d.artist.id) && ` There's already an artist called ${draft.name.trim()}: the two will be merged.`}
        </p>
      )}
      <div class="info-field">
        <span>Picture</span>
        <div class="info-covers" role="radiogroup" aria-label="Picture">
          <button role="radio" aria-checked={pic === 'keep'} class={`b info-cover${pic === 'keep' ? ' on' : ''}`} onClick={() => setPic('keep')}>
            <ArtistCover id={d.artist.id} name={d.artist.name} trackId={d.tracks[0]?.id} size={64} />
            <small>{hasOwn ? 'Current' : 'From a song'}</small>
          </button>
          {hasOwn && (
            <button role="radio" aria-checked={pic === 'none'} class={`b info-cover${pic === 'none' ? ' on' : ''}`} onClick={() => setPic('none')}>
              <ArtistCover id={-1} name={d.artist.name} trackId={d.tracks[0]?.id} size={64} />
              <small>Song cover</small>
            </button>
          )}
          {pictures.map((f) => (
            <button role="radio" aria-checked={pic === f.picture} class={`b info-cover${pic === f.picture ? ' on' : ''}`} title={f.source} onClick={() => setPic(f.picture!)}>
              <img src={api.value!.mediaImageUrl(f.picture!)} alt="" width={64} height={64} loading="lazy" />
              <small>{f.source}</small>
            </button>
          ))}
        </div>
      </div>
      <div class="ae-row">
        <label class="info-field">
          <span>Genre</span>
          <input value={draft.genre} maxLength={80} onInput={set('genre')} />
        </label>
        <label class="info-field">
          <span>From</span>
          <input value={draft.country} maxLength={80} onInput={set('country')} />
        </label>
        <label class="info-field ae-year">
          <span>Started</span>
          <input value={draft.started} inputMode="numeric" maxLength={4} onInput={set('started')} />
        </label>
      </div>
      <label class="info-field">
        <span>About</span>
        <textarea rows={4} maxLength={4000} value={draft.bio} onInput={set('bio')} />
      </label>
      <label class="info-field">
        <span>Links, one per line (their YouTube channel, website…)</span>
        <textarea rows={3} value={draft.links} onInput={set('links')} placeholder="https://" />
      </label>
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      <div class="modal-foot">
        <span class="muted">{source ? `Details from ${source}` : ''}</span>
        <button class="b btn primary" onClick={() => void save()} disabled={!!busy}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

function Merge({ d, onSaved }: { d: ArtistDetail; onSaved: (id: number) => void }) {
  const [words, setWords] = useState('');
  const [pick, setPick] = useState<Artist | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const me = d.artist;
  const list = useMemo(() => {
    const w = fold(words).split(/\s+/).filter(Boolean);
    return visibleArtists.value.filter((a) => a.id !== me.id && w.every((x) => fold(a.name).includes(x)));
  }, [visibleArtists.value, words, me.id]);

  const merge = async (from: Artist, into: Artist) => {
    setBusy(true);
    setErr('');
    try {
      onSaved(await mergeInto(from, into));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const typed = words.trim();
  const named = !!typed && [me.name, ...(d.aliases ?? []), ...visibleArtists.value.map((a) => a.name)].some((n) => n.toLowerCase() === typed.toLowerCase());
  const addName = async () => {
    setBusy(true);
    setErr('');
    try {
      await api.value!.addArtistAlias(me.id, typed);
      await refreshLibrary();
      showToast(`Songs by ${typed} will show up under ${me.name}`);
      onSaved(me.id);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const separate = async (name: string) => {
    setBusy(true);
    setErr('');
    try {
      await api.value!.separateArtist(me.id, name);
      showToast(`${name} is separate again. Its songs move back in a moment.`);
      // The server reads the songs again; pick up the result.
      setTimeout(() => void refreshLibrary().then(() => onSaved(me.id)), 2500);
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };

  return (
    <>
      <p class="muted">
        One artist under two names, like “{me.name}” from one site and “{me.name} - Topic” from YouTube? Merge them and their songs go
        together. Songs added later under either name join them too. Your files stay as they are.
      </p>
      {!!d.aliases?.length && (
        <div class="ae-aliases">
          <div class="info-h">Already merged into {me.name}</div>
          {d.aliases.map((a) => (
            <div class="ae-alias">
              <span>{a}</span>
              <button class="b btn sm" disabled={busy} onClick={() => void separate(a)}>
                Separate
              </button>
            </div>
          ))}
        </div>
      )}
      <label class="field">
        <input
          type="search"
          placeholder="Find an artist, or type another name they go by"
          aria-label="Find an artist to merge with"
          value={words}
          onInput={(e) => setWords((e.target as HTMLInputElement).value)}
        />
      </label>
      <div class="fs-list aa-list" role="listbox" aria-label="Artists">
        {list.length === 0 && <div class="aa-empty muted">{typed ? `No artist in your library is called “${typed}”.` : 'No other artists in your library yet.'}</div>}
        {list.slice(0, 200).map((a) => (
          <button class="b hv aa-row" role="option" aria-selected={pick?.id === a.id} onClick={() => setPick(a)}>
            <span class={`filt-box${pick?.id === a.id ? ' on' : ''}`}>{pick?.id === a.id ? '✓' : ''}</span>
            <ArtistCover id={a.id} name={a.name} trackId={coverTrack(a.id)} size={34} />
            <span class="tt">
              <span class="tn">{a.name}</span>
              <span class="ta">{plural(a.track_count, 'song')}</span>
            </span>
          </button>
        ))}
      </div>
      {typed && !named && (
        <div class="ae-addname">
          <span class="muted">Not in your library yet? Songs you save later under “{typed}” will go under {me.name}.</span>
          <button class="b btn sm" disabled={busy} onClick={() => void addName()}>
            Add “{typed}” as another name
          </button>
        </div>
      )}
      {err && <p class="err">{err}</p>}
      {pick && (
        <div class="modal-foot ae-keep">
          <span class="muted">Which name should they go by?</span>
          <button class="b btn primary" disabled={busy} onClick={() => void merge(pick, me)}>
            {busy ? 'Merging…' : me.name}
          </button>
          <button class="b btn" disabled={busy} onClick={() => void merge(me, pick)}>
            {pick.name}
          </button>
        </div>
      )}
    </>
  );
}

/**
 * "Merge artists" on the page of an artist you have no songs by: pick the
 * artist in your library they are, and songs you save under this name go
 * there.
 */
export function MergeInto({ name, onClose }: { name: string; onClose: () => void }) {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState('');
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const list = useMemo(() => {
    const w = fold(words).split(/\s+/).filter(Boolean);
    return visibleArtists.value.filter((a) => w.every((x) => fold(a.name).includes(x)));
  }, [visibleArtists.value, words]);
  const pick = async (a: Artist) => {
    setBusy(a.id);
    setErr('');
    try {
      await api.value!.addArtistAlias(a.id, name);
      sameArtists.value = null;
      asked = '';
      await refreshLibrary();
      showToast(`${name} is now part of ${a.name}`);
      onClose();
      go({ name: 'artist', id: a.id });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(0);
    }
  };
  return createPortal(
    <>
      <div class="scrim" onClick={onClose} />
      <div class="modal artist-edit" role="dialog" aria-modal="true" aria-label={`Merge ${name} with another artist`}>
        <div class="modal-h">
          <h2>Merge {name}</h2>
          <button class="b btn sm" onClick={onClose}>
            Close
          </button>
        </div>
        <p class="muted">
          Is {name} an artist you already have, under another name or from another platform? Pick them. Songs you save as {name} will show up
          under that artist, and you can separate them again from Edit artist.
        </p>
        <label class="field">
          <input
            type="search"
            placeholder="Find an artist in your library"
            aria-label="Find an artist in your library"
            value={words}
            onInput={(e) => setWords((e.target as HTMLInputElement).value)}
          />
        </label>
        <div class="fs-list aa-list" role="listbox" aria-label="Artists in your library">
          {list.length === 0 && <div class="aa-empty muted">{words ? 'No artists match.' : 'No artists in your library yet.'}</div>}
          {list.slice(0, 200).map((a) => (
            <button class="b hv aa-row" role="option" aria-selected={false} disabled={!!busy} onClick={() => void pick(a)}>
              <ArtistCover id={a.id} name={a.name} trackId={coverTrack(a.id)} size={34} />
              <span class="tt">
                <span class="tn">{a.name}</span>
                <span class="ta">{busy === a.id ? 'Merging…' : plural(a.track_count, 'song')}</span>
              </span>
            </button>
          ))}
        </div>
        {err && <p class="err">{err}</p>}
      </div>
    </>,
    document.body,
  );
}
