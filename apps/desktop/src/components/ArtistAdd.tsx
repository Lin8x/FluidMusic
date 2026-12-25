// "Add songs" on an artist's page. Two ways in:
// - Your library: pick songs you already have and credit them to the artist
//   (their artist tag is set to the artist's name, like editing it in Song info).
// - Find online: songs by the artist on free music sites, your plugins and
//   YouTube or SoundCloud that you don't have yet, to play or save.
import { createPortal } from 'preact/compat';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, suggestionTrack, type ExternalHit, type Track } from '../lib/api';
import { alreadyHave, creditable, eachOnce, isBy } from '../lib/artistSongs';
import { discoveryAllowed, logLookups } from '../lib/discovery';
import { visibleTracks } from '../lib/library';
import { internet } from '../lib/net';
import { playTracks } from '../lib/player';
import { inDecoy } from '../lib/profiles';
import { EXTERNAL_NAMES, externalRequest } from '../lib/services';
import { dlTool } from '../lib/siteDownloads';
import { api, conn, go, me, refreshLibrary, settings, showToast } from '../lib/store';
import { fmtTime, plural, trackTitle } from '../lib/format';
import { TrackCover, Cover } from './Cover';
import { playExternal } from './EmbedPlayer';
import { Icon } from './Icon';
import { SaveButtons } from './PasteLink';
import { FoundMore, FoundTracks, useOwned } from './Found';
import { SongMore, TrackList } from './Lists';
import { errText } from './InfoPanel';

/** Whoever manages the library: the only one who can change songs or add files. */
export const canManage = () => !inDecoy.value && (!!conn.value?.local || me.value?.role === 'admin');

export function ArtistAdd({ name, owned, onClose, onChanged }: { name: string; owned: Track[]; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<'library' | 'online'>('library');
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return createPortal(
    <>
      <div class="scrim" onClick={onClose} />
      <div class="modal artist-add" role="dialog" aria-modal="true" aria-label={`Add songs to ${name}`}>
        <div class="modal-h">
          <h2>Add songs to {name}</h2>
          <button class="b btn sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div class="seg" role="tablist">
          {(
            [
              ['library', 'From your library'],
              ['online', 'Find online'],
            ] as const
          ).map(([k, label]) => (
            <button role="tab" aria-selected={tab === k} class={`b seg-i${tab === k ? ' on' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'library' ? <FromLibrary name={name} onChanged={onChanged} /> : <FindOnline name={name} owned={owned} onChanged={onChanged} />}
      </div>
    </>,
    document.body,
  );
}

function FromLibrary({ name, onChanged }: { name: string; onChanged: () => void }) {
  const [words, setWords] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const list = useMemo(() => creditable(visibleTracks.value, name, words), [visibleTracks.value, name, words]);
  if (!canManage())
    return <p class="muted">Only whoever manages this library can change which artist a song is by. Ask them, or sign in to the server as an admin.</p>;
  const flip = (id: number) => {
    const s = new Set(picked);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setPicked(s);
  };
  const save = async () => {
    setBusy(true);
    setErr('');
    let done = 0;
    try {
      for (const id of picked) {
        await api.value!.editTags(id, { artist: name });
        done++;
      }
      showToast(`${plural(done, 'song')} now by ${name}`);
      setPicked(new Set());
      await refreshLibrary();
      onChanged();
    } catch (e) {
      setErr(`${done ? `${plural(done, 'song')} changed, then: ` : ''}${errText(e)}`);
      if (done) {
        await refreshLibrary();
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p class="muted">Pick songs you already have. Each one's artist becomes {name}, the same as changing it in Song info.</p>
      <label class="field">
        <input
          type="search"
          placeholder="Find a song, artist or album"
          aria-label="Find songs in your library"
          value={words}
          onInput={(e) => setWords((e.target as HTMLInputElement).value)}
        />
      </label>
      <div class="fs-list aa-list" role="listbox" aria-multiselectable="true" aria-label="Songs in your library">
        {list.length === 0 && <div class="aa-empty muted">{words ? 'No songs match.' : `Every song in your library is already by ${name}.`}</div>}
        {list.slice(0, 200).map((t) => {
          const on = picked.has(t.id);
          return (
            <button class="b hv aa-row" role="option" aria-selected={on} onClick={() => flip(t.id)}>
              <span class={`filt-box${on ? ' on' : ''}`}>{on ? '✓' : ''}</span>
              <TrackCover t={t} size={34} />
              <span class="tt">
                <span class="tn">{trackTitle(t)}</span>
                <span class="ta">{[t.artist ?? 'Unknown artist', t.album].filter(Boolean).join(' · ')}</span>
              </span>
            </button>
          );
        })}
        {list.length > 200 && <div class="aa-empty muted">Showing 200 of {list.length}. Type to narrow it down.</div>}
      </div>
      {err && <p class="err">{err}</p>}
      <div class="modal-foot">
        <span class="muted">{picked.size ? `${plural(picked.size, 'song')} picked` : ''}</span>
        <button class="b btn primary" disabled={!picked.size || busy} onClick={() => void save()}>
          {busy ? 'Saving…' : picked.size ? `Add ${plural(picked.size, 'song')} to ${name}` : 'Add to artist'}
        </button>
      </div>
    </>
  );
}

/** The most results a service gives for one search (server external.rs). */
const MAX_FOUND = 40;

/** Songs by the artist online that you don't have yet: free music, plugins, YouTube, SoundCloud and Spotify. */
export function useArtistOnline(name: string, owned: Track[]) {
  const [free, setFree] = useState<Track[] | null>(null);
  const [ext, setExt] = useState<ExternalHit[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const a = api.value;
  const freeOn = discoveryAllowed.value && internet.value;
  const req = inDecoy.value ? null : externalRequest(settings.value, name, MAX_FOUND);
  const have = useOwned();
  const haveRef = useRef(have);
  haveRef.current = have;
  const titles = owned.map((t) => t.title);
  const titlesRef = useRef(titles);
  titlesRef.current = titles;
  useEffect(() => {
    let live = true;
    setFree(null);
    setExt(null);
    setNotes([]);
    if (!a || !internet.value) return;
    const keep = (title: string | null, artist: string | null, url?: string, ms?: number | null) =>
      isBy(name, artist, title) && !alreadyHave(titlesRef.current, title) && !haveRef.current({ title, artist, url, duration_ms: ms });
    const found: Track[] = [];
    const add = (list: Track[]) => {
      for (const t of list) if (keep(t.title, t.artist, undefined, t.duration_ms) && !found.some((x) => x.external?.id === t.external?.id)) found.push(t);
      if (live) setFree([...found]);
    };
    const jobs: Promise<unknown>[] = [];
    if (freeOn)
      jobs.push(
        a.searchFree(name).then(
          (r) => {
            logLookups(r.lookups ?? [], 'your server');
            add(r.suggestions.map(suggestionTrack));
          },
          () => live && setNotes((n) => [...n, "Free music sites couldn't be reached."]),
        ),
      );
    if (!inDecoy.value)
      jobs.push(
        a.pluginSearch(name).then(
          (r) => {
            logLookups(r.lookups ?? [], 'your server');
            add(r.suggestions.map(suggestionTrack));
          },
          () => undefined,
        ),
      );
    if (req)
      jobs.push(
        a.externalSearch(req).then(
          (r) => {
            logLookups(r.lookups ?? [], 'your server');
            if (live) setExt(r.results.filter((h) => keep(h.title, h.artist, h.url, h.duration_ms)));
            const errs = r.sources.filter((s) => s.error).map((s) => `${EXTERNAL_NAMES[s.service] ?? s.service} ${s.error}.`);
            if (live && errs.length) setNotes((n) => [...n, ...errs]);
          },
          () => live && setNotes((n) => [...n, "YouTube, Spotify and SoundCloud couldn't be searched. Your server may need updating."]),
        ),
      );
    void Promise.allSettled(jobs).then(() => {
      if (!live) return;
      setFree((x) => x ?? []);
      setExt((x) => x ?? []);
    });
    return () => {
      live = false;
    };
  }, [name, a, freeOn, JSON.stringify(req)]);
  // A song saved since it was found drops out.
  const extLeft = ext?.filter((h) => !have(h)) ?? null;
  return { free, ext: extLeft, notes, freeOn, req, a };
}

function FindOnline({ name, owned, onChanged }: { name: string; owned: Track[]; onChanged: () => void }) {
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const { free, ext, notes, freeOn, req, a } = useArtistOnline(name, owned);

  if (!a) return <p class="muted">Connect to your library first.</p>;
  if (!internet.value) return <p class="muted">You're offline. Connect to the internet to look for {name}'s songs.</p>;
  if (!freeOn && !req)
    return (
      <>
        <p class="muted">Turn on Free music, YouTube or SoundCloud in Settings › Sources to look for {name}'s songs online. Only the artist's name is sent.</p>
        <div class="modal-foot">
          <span />
          <button class="b btn" onClick={() => go({ name: 'settings', section: 'services' })}>
            Open Sources
          </button>
        </div>
      </>
    );

  const manage = canManage();
  const saveFree = async (t: Track) => {
    const id = t.external!.id;
    setSaving((s) => new Set(s).add(id));
    try {
      const r = await a.saveFound(id);
      setSaved((s) => new Set(s).add(id));
      showToast(r.duplicate ? `“${trackTitle(t)}” is already in your library` : `Saved “${trackTitle(t)}” to your music folder`);
      await refreshLibrary();
      onChanged();
    } catch (e) {
      const st = e instanceof ApiError ? e.status : 0;
      showToast(
        st === 404
          ? 'That search has expired. Close this and try again.'
          : st === 409
            ? 'Add a music folder first, in Settings › Library.'
            : `Couldn't download “${trackTitle(t)}”: ${errText(e)}`,
      );
    } finally {
      setSaving((s) => {
        const n = new Set(s);
        n.delete(id);
        return n;
      });
    }
  };
  const loading = free === null || ext === null;
  const none = !loading && !free!.length && !ext!.length;
  return (
    <>
      <p class="muted">
        Songs by {name} that you don't have yet. Only the artist's name is sent.
        {manage ? '' : ' Only whoever manages this library can save them into it.'}
      </p>
      {notes.map((n) => (
        <p class="muted">{n}</p>
      ))}
      {loading && <p class="muted">Looking for songs by {name}…</p>}
      {none && <p class="muted">No songs by {name} turned up that you don't already have. Try Search for more, where loose matches show too.</p>}
      {(free?.length ?? 0) + (ext?.length ?? 0) > 0 && (
        <div class="fs-list aa-list">
          {free?.map((t, i) => {
            const id = t.external!.id;
            return (
              <div class="aa-row">
                <button class="b hv aa-play" aria-label={`Play ${trackTitle(t)}`} onClick={() => playTracks(free, i)}>
                  <TrackCover t={t} size={34} />
                  <span class="tt">
                    <span class="tn">{trackTitle(t)}</span>
                    <span class="ta">{[t.artist, t.external!.source, t.external!.license, t.duration_ms ? fmtTime(t.duration_ms / 1000) : null].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
                {manage && (
                  <button class="b lnk" disabled={saving.has(id) || saved.has(id)} onClick={() => void saveFree(t)}>
                    {saved.has(id) ? 'Saved' : saving.has(id) ? 'Saving…' : 'Save song'}
                  </button>
                )}
                <SongMore t={t} cls="" />
              </div>
            );
          })}
          {ext?.map((h) => (
            <div class="aa-row">
              <button class="b hv aa-play" aria-label={`Play ${h.title} from ${EXTERNAL_NAMES[h.service] ?? h.service}`} onClick={() => playExternal(h)}>
                <Cover src={h.image ? (a.mediaImageUrl(h.image) ?? null) : null} trackId={null} seed={h.title} size={34} radius={4} />
                <span class="tt">
                  <span class="tn">{h.title}</span>
                  <span class="ta">{[h.artist, EXTERNAL_NAMES[h.service] ?? h.service, h.duration_ms ? fmtTime(h.duration_ms / 1000) : null].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
              <SaveButtons service={h.service} url={h.url} />
              <FoundMore h={h} cls="" />
            </div>
          ))}
        </div>
      )}
      {manage && !!ext?.length && !dlTool.value?.ready && (
        <p class="muted">To save YouTube and SoundCloud songs, turn on Download tools in Settings › Sources.</p>
      )}
      <div class="modal-foot">
        <span />
        <button class="b btn" onClick={() => go({ name: 'search', q: name, within: 'Artists' })}>
          <Icon name="search" size={14} /> Search for {name}
        </button>
      </div>
    </>
  );
}

/** On the artist's page: more of their songs, ones you don't have yet, in the same list as yours. */
export function ArtistMore({ name, owned, title = `More by ${name}` }: { name: string; owned: Track[]; title?: string }) {
  const { free, ext, notes, freeOn, req } = useArtistOnline(name, owned);
  const [open, setOpen] = useState(false);
  const [openFree, setOpenFree] = useState(false);
  const songs = useMemo(() => eachOnce(ext ?? []), [ext]);
  if (inDecoy.value || !internet.value || (!freeOn && !req)) return null;
  const loading = free === null || ext === null;
  const none = !loading && !free!.length && !ext!.length;
  return (
    <section>
      <div class="sec-h">
        <h2>{title}</h2>
        <span class="sec-s">Songs you don't have yet, from {[req?.youtube && 'YouTube', req?.soundcloud && 'SoundCloud', req?.spotify && 'Spotify', freeOn && 'free music'].filter(Boolean).join(', ')}</span>
        {songs.length > 10 && (
          <button class="b lnk" onClick={() => setOpen(!open)}>
            {open ? 'Show fewer' : `Show all ${songs.length}`}
          </button>
        )}
      </div>
      {notes.map((n) => (
        <p class="muted">{n}</p>
      ))}
      {loading && <p class="muted">Looking for more songs by {name}…</p>}
      {none && <p class="muted">Nothing by {name} turned up that you don't already have.</p>}
      {!!ext?.length && <FoundTracks list={open ? songs : songs.slice(0, 10)} />}
      {!!free?.length && (
        <>
          <TrackList list={openFree ? free : free.slice(0, 5)} />
          {free.length > 5 && (
            <button class="b lnk see-more" onClick={() => setOpenFree(!openFree)}>
              {openFree ? 'Show fewer' : `See ${free.length - 5} more free songs`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
