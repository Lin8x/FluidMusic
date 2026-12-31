// "All songs" on an artist's page: everything they released, newest first,
// with the songs you have marked. Find words in it, sort it, and play or save
// any song. One you don't have is looked up on your services when you press it.
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { ApiError, type Api, type CatalogueSong, type ExternalHit, type SongToGet, type Track } from '../lib/api';
import { ALL_SONGS, SHOWS, SORTS, allToGet, artistSongs, cameOut, instrumentalSong, pickSongs, toGet, type ArtistSong, type SongFilter } from '../lib/artistCatalogue';
import { nameParts, openArtist } from '../lib/artistPages';
import { logLookups } from '../lib/discovery';
import { matchHit, plainTitle } from '../lib/following';
import { fmtTime, plural } from '../lib/format';
import { t as tr } from '../lib/i18n';
import { openHitInfo } from '../lib/info';
import { internet } from '../lib/net';
import { nowPlaying, playTracks } from '../lib/player';
import { inDecoy } from '../lib/profiles';
import { EXTERNAL_NAMES, externalRequest } from '../lib/services';
import { SONGS_MAX, jobForPage, startSiteDownload, startSongsDownload } from '../lib/siteDownloads';
import { api, settings, showToast } from '../lib/store';
import { useArtistOnline } from './ArtistAdd';
import { ArtistNames } from './ArtistLink';
import { Cover, TrackCover, pictures } from './Cover';
import { playExternal } from './EmbedPlayer';
import { FloatMenu } from './FloatMenu';
import { FoundMore, useOwned } from './Found';
import { Icon } from './Icon';
import { InstrumentalTag, VocalsChips } from './Instrumental';
import { SongMore } from './Lists';
import { SaveSong, Saving, canSave } from './PasteLink';
import { PickBar, PickBox, canDownload, downloaderOn, toYourLibrary, usePicker, type Picker } from './PickSongs';

/** What's been read of an artist's catalogue. */
interface Catalogue {
  songs: CatalogueSong[];
  /** Where to go on, null when that's all. */
  next: number | null;
  loading: boolean;
  failed: boolean;
}

const NOTHING: Catalogue = { songs: [], next: 0, loading: false, failed: false };
/** Read this session, so going back to an artist doesn't ask again. */
const catalogues = signal<Record<string, Catalogue>>({});

/** Reads the rest of an artist's catalogue, a part at a time, while `wanted`. */
async function readCatalogue(a: Api, name: string, wanted: () => boolean): Promise<void> {
  const get = () => catalogues.value[name] ?? NOTHING;
  const set = (c: Partial<Catalogue>) => (catalogues.value = { ...catalogues.value, [name]: { ...get(), ...c } });
  if (get().loading) return;
  set({ loading: true, failed: false });
  try {
    for (let from = get().next; from !== null && wanted(); from = get().next) {
      const r = await a.externalArtistSongs(name, from);
      logLookups(r.lookups ?? [], 'your server');
      set({ songs: [...get().songs, ...r.songs], next: r.next });
    }
  } catch (e) {
    // An older server doesn't know the question: the page does with what the services find.
    if (e instanceof ApiError && (e.status === 404 || e.status === 405)) set({ next: null });
    else set({ failed: true });
  } finally {
    set({ loading: false });
  }
}

/** Where songs from a catalogue turned out to play, by their page there. */
const places = new Map<string, ExternalHit>();

/** Finds a song from the catalogue on your services, or says it isn't there. */
async function findSong(x: ArtistSong): Promise<ExternalHit | null> {
  const s = x.song;
  if (x.hit || !s) return x.hit ?? null;
  const known = places.get(s.url);
  if (known) return known;
  const req = externalRequest(settings.value, `${s.artist} ${plainTitle(s.title)}`, 12);
  const a = api.value;
  if (!a || !req) return null;
  try {
    const r = await a.externalSearch(req);
    logLookups(r.lookups ?? [], 'your server');
    const hit = matchHit(s, r.results);
    if (hit) places.set(s.url, hit);
    else showToast(`Couldn't find “${s.title}” on your services`);
    return hit ?? null;
  } catch {
    showToast(`Couldn't look for “${s.title}”. Check your connection and try again.`);
    return null;
  }
}

/** Rows shown at first, and added with each Show more. */
const ROWS = 50;

/** Everything by an artist, still growing while `loading`. */
export function useArtistSongs(name: string, owned: Track[]) {
  const a = api.value;
  const { free, ext, notes, freeOn, req } = useArtistOnline(name, owned);
  const mineOf = useOwned();
  const [again, setAgain] = useState(0);
  // The same switches as looking for their songs: the services in Settings › Sources.
  const services = !inDecoy.value && internet.value && !!req;
  useEffect(() => {
    if (!a || !services) return;
    let live = true;
    // One that's still on its way from an earlier visit stops at its next part, so look again then.
    void (async () => {
      while (live && catalogues.value[name]?.loading) await new Promise((r) => setTimeout(r, 200));
      if (live) await readCatalogue(a, name, () => live);
    })();
    return () => {
      live = false;
    };
  }, [a, name, services, again]);
  const cat = catalogues.value[name] ?? NOTHING;
  const list = useMemo(
    () => artistSongs(services ? cat.songs : [], owned, ext ?? [], free ?? [], mineOf),
    [cat.songs, services, owned, ext === null, ext?.length, free],
  );
  const reading = services && !cat.failed && cat.next !== null;
  return {
    list,
    notes,
    /** There's nowhere to look. */
    off: inDecoy.value || !internet.value || (!freeOn && !req),
    failed: services && cat.failed,
    loading: free === null || ext === null || reading,
    retry: () => setAgain((n) => n + 1),
  };
}

export function ArtistSongs({ name, owned }: { name: string; owned: Track[] }) {
  const { list, notes, off, failed, loading, retry } = useArtistSongs(name, owned);
  const [f, setF] = useState<SongFilter>(ALL_SONGS);
  const [rows, setRows] = useState(ROWS);
  const pick = usePicker();
  const anyInstrumental = useMemo(() => list.some(instrumentalSong), [list]);
  const shown = useMemo(() => pickSongs(list, f), [list, f]);
  const pickable = useMemo(() => (pick.on ? shown.map(toPick).filter((x) => x !== null) : []), [shown, pick.on]);
  if (off) return null;
  const change = (x: Partial<SongFilter>) => {
    setF({ ...f, ...x });
    setRows(ROWS);
  };
  const filtered = !!f.words.trim() || f.show !== 'All' || f.originals || !!f.vocals;
  const count = filtered ? `${shown.length.toLocaleString()} of ${plural(list.length, 'song')}` : plural(list.length, 'song');
  return (
    <section class="all-songs">
      <div class="sec-h">
        <h2>All songs</h2>
        <span class="sec-s" aria-live="polite">
          {list.length > 0 && count}
          {loading && `${list.length ? ' so far. ' : ''}Looking for more…`}
        </span>
        {canDownload() && list.some((x) => toGet(x)) && (
          <span class="sec-acts">
            <DownloadArtist name={name} owned={owned} />
            {!pick.on && (
              <button class="b lnk" onClick={pick.start}>
                Select songs
              </button>
            )}
          </span>
        )}
      </div>
      {list.length > 0 && (
        <div class="as-bar">
          <label class="as-find">
            <Icon name="search" size={14} />
            <input
              type="search"
              placeholder="Find a song, album or year"
              aria-label={`Find in ${name}'s songs`}
              value={f.words}
              onInput={(e) => change({ words: (e.target as HTMLInputElement).value })}
            />
          </label>
          <div class="seg" role="group" aria-label="Sort songs">
            {SORTS.map((s) => (
              <button class={`b seg-i${f.sort === s ? ' on' : ''}`} aria-pressed={f.sort === s} onClick={() => change({ sort: s })}>
                {s}
              </button>
            ))}
          </div>
          <div class="chips" role="group" aria-label="Show">
            {SHOWS.map((s) => (
              <button class={`b chip-b${f.show === s ? ' on' : ''}`} aria-pressed={f.show === s} onClick={() => change({ show: s })}>
                {s}
              </button>
            ))}
            <button class={`b chip-b${f.originals ? ' on' : ''}`} aria-pressed={f.originals} onClick={() => change({ originals: !f.originals })}>
              Hide remixes and live
            </button>
          </div>
          <VocalsChips any={anyInstrumental} value={f.vocals} onChange={(v) => change({ vocals: v })} />
        </div>
      )}
      {notes.map((n) => (
        <p class="muted">{n}</p>
      ))}
      {failed && (
        <p class="muted">
          Some of {name}'s songs couldn't be loaded.{' '}
          <button class="b lnk" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {!loading && !list.length && <p class="muted">No songs by {name} turned up.</p>}
      {list.length > 0 && !shown.length && !loading && (
        <p class="muted">
          No songs match.{' '}
          <button class="b lnk" onClick={() => change({ ...ALL_SONGS, sort: f.sort })}>
            Clear filters
          </button>
        </p>
      )}
      {shown.length > 0 && (
        <div class="tracks with-album" role="table" aria-label={`All songs by ${name}`}>
          <div class="tr head" role="row">
            <span role="columnheader">#</span>
            <span role="columnheader">Title</span>
            <span role="columnheader" class="c-album">
              Album
            </span>
            <span role="columnheader" class="c-fmt" />
            <span role="columnheader" class="c-time">
              Time
            </span>
            <span />
          </div>
          {shown.slice(0, rows).map((x, i) => (
            <SongRow key={x.key} x={x} n={i + 1} pick={pick} />
          ))}
        </div>
      )}
      {shown.length > rows && (
        <button class="b lnk see-more" onClick={() => setRows(rows + 2 * ROWS)}>
          Show more ({(shown.length - rows).toLocaleString()} left)
        </button>
      )}
      <PickBar p={pick} all={pickable} />
    </section>
  );
}

const toPick = (x: ArtistSong): [string, SongToGet] | null => {
  const s = toGet(x);
  return s && [x.key, s];
};

/** "Download all songs": asks first, once it knows how many there are. */
export function DownloadArtist({ name, owned, cls = 'lnk' }: { name: string; owned: Track[]; cls?: string }) {
  const [open, setOpen] = useState(false);
  if (!canDownload()) return null;
  return (
    <>
      <button class={`b ${cls}`} aria-haspopup="dialog" onClick={() => downloaderOn() && setOpen(true)}>
        {cls !== 'lnk' && <Icon name="download" size={15} />} Download all songs
      </button>
      {open && <DownloadArtistDialog name={name} owned={owned} onClose={() => setOpen(false)} />}
    </>
  );
}

function DownloadArtistDialog({ name, owned, onClose }: { name: string; owned: Track[]; onClose: () => void }) {
  const { list, loading, failed, retry } = useArtistSongs(name, owned);
  const [originals, setOriginals] = useState(false);
  const [busy, setBusy] = useState(false);
  const all = useMemo(() => allToGet(list, false), [list]);
  const fewer = useMemo(() => allToGet(list, true), [list]);
  const get = originals ? fewer : all;
  const n = Math.min(get.length, SONGS_MAX);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const start = async () => {
    if (!api.value) return;
    setBusy(true);
    const ok = await startSongsDownload(api.value, get, toYourLibrary);
    setBusy(false);
    if (ok) onClose();
  };
  return createPortal(
    <>
      <div class="scrim del-scrim" onClick={onClose} />
      <div class="modal del-dialog" role="dialog" aria-modal="true" aria-labelledby="dla-t">
        <h2 id="dla-t">Download every song by {name}?</h2>
        <p aria-live="polite">
          {loading
            ? `Finding their songs… ${all.length ? `${all.length.toLocaleString()} so far` : ''}`
            : !all.length
              ? `There are no songs by ${name} to download that you don't have.`
              : `${plural(n, 'song')} will download into your library, one after the other. Songs you have are skipped. You can keep using the app, and stop them any time in Your Library.`}
        </p>
        {!loading && get.length > n && <p>That's the first {n.toLocaleString()} of {get.length.toLocaleString()}. Do this again afterwards for the rest.</p>}
        {!loading && failed && (
          <p>
            Some of their songs couldn't be loaded.{' '}
            <button class="b lnk" onClick={retry}>
              Try again
            </button>
          </p>
        )}
        {!loading && all.length > fewer.length && (
          <label class="check">
            <input type="checkbox" checked={originals} onChange={(e) => setOriginals(e.currentTarget.checked)} />
            <span>Leave out remixes and live versions ({(all.length - fewer.length).toLocaleString()})</span>
          </label>
        )}
        <div class="upd-btns">
          <button class="b btn" onClick={onClose}>
            Cancel
          </button>
          <button class="b btn primary" disabled={loading || !n || busy} onClick={() => void start()}>
            {busy ? 'Starting…' : loading || !n ? 'Download' : `Download ${plural(n, 'song')}`}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

function SongRow({ x, n, pick }: { x: ArtistSong; n: number; pick: Picker }) {
  const [busy, setBusy] = useState(false);
  const [hit, setHit] = useState(x.hit ?? (x.song && places.get(x.song.url)));
  const at = x.hit ?? hit;
  /** Finds where it plays first, when that isn't known yet. */
  const then = async (f: (h: ExternalHit) => void) => {
    if (at) return f(at);
    if (busy) return;
    setBusy(true);
    const h = await findSong(x);
    setBusy(false);
    if (!h) return;
    setHit(h);
    f(h);
  };
  const local = x.mine ?? x.free;
  const play = () => (local ? playTracks([local]) : void then(playExternal));
  // While picking songs to download, pressing one picks it.
  const song = pick.on ? toPick(x) : null;
  const on = !!song && pick.picked.has(song[0]);
  const coming = !x.mine && x.song && jobForPage(x.song.url);
  const cur = !!x.mine && nowPlaying.value?.id === x.mine.id;
  // One that's only on a service says which; the others when they came out.
  const from = x.date ? cameOut(x.date) : x.mine ? null : x.free ? x.free.external?.source : at && (EXTERNAL_NAMES[at.service] ?? at.service);
  return (
    <div
      class={`tr row${cur ? ' cur' : ''}${on ? ' picked' : ''}`}
      role="row"
      onClick={song ? () => pick.flip(...song) : undefined}
      onDblClick={pick.on ? undefined : play}
    >
      <span class="c-n" role="cell">
        {song ? (
          <button class="b pick-b" role="checkbox" aria-checked={on} aria-label={`Select ${x.title}`}>
            <PickBox on={on} />
          </button>
        ) : (
          <>
            <span class="rn">{n}</span>
            <button class="b rp" aria-label={`Play ${x.title}`} disabled={busy} onClick={play}>
              <Icon name="play" size={13} fill />
            </button>
          </>
        )}
      </span>
      <span class="c-title" role="cell">
        {local ? <TrackCover t={local} size={40} /> : <Cover src={pictures([x.image])} trackId={null} seed={x.title} size={40} />}
        <span class="tt">
          <span class="tn" title={x.title}>
            {x.title}
          </span>
          <span class="ta">
            {instrumentalSong(x) && <InstrumentalTag song={{ title: x.title, artist: x.artist, album: x.release }} />}
            {busy ? 'Finding it…' : <ArtistNames name={x.artist} rest={[from]} />}
          </span>
        </span>
      </span>
      <span class="c-album" role="cell" title={x.release ?? undefined}>
        {x.release}
      </span>
      <span class="c-fmt" role="cell">
        {x.mine ? (
          <span class="as-have">
            <Icon name="check" size={12} /> In library
          </span>
        ) : song ? null : at ? (
          canSave(at.service) && <SaveSong url={at.url} page={x.song?.url} />
        ) : coming && coming.state !== 'failed' ? (
          <Saving j={coming} />
        ) : (
          x.song &&
          canSave('youtube') && (
            <button class="b lnk" disabled={busy} onClick={() => void then((h) => save(h, false))}>
              Save song
            </button>
          )
        )}
      </span>
      <span class="c-time" role="cell">
        {x.duration_ms ? fmtTime(x.duration_ms / 1000) : ''}
      </span>
      <span class="c-more" role="cell">
        {song ? null : local ? <SongMore t={local} /> : at ? <FoundMore h={at} /> : <CatalogueMore x={x} play={play} then={then} />}
      </span>
    </div>
  );
}

function save(h: ExternalHit, video: boolean): void {
  if (canSave(h.service)) void startSiteDownload(api.value!, h.url, video);
  else showToast(`Songs from ${EXTERNAL_NAMES[h.service] ?? h.service} can't be saved`);
}

/** The three dots on a song that hasn't been looked up on your services yet. */
function CatalogueMore({ x, play, then }: { x: ArtistSong; play: () => void; then: (f: (h: ExternalHit) => void) => Promise<void> }) {
  const [from, setFrom] = useState<HTMLElement | null>(null);
  const act = (f: () => void) => () => {
    setFrom(null);
    f();
  };
  return (
    <>
      <button class="b hv round sm ra" aria-label={`More for ${x.title}`} aria-haspopup="menu" aria-expanded={!!from} onClick={(e) => setFrom(from ? null : e.currentTarget)}>
        <Icon name="more" size={18} stroke={3} />
      </button>
      {from && (
        <FloatMenu
          from={from}
          onClose={() => setFrom(null)}
          head={
            <>
              <Cover src={pictures([x.image])} trackId={null} seed={x.title} size={48} />
              <span class="tt">
                <span class="tn">{x.title}</span>
                <span class="ta">{[x.artist, x.release].filter(Boolean).join(' · ')}</span>
              </span>
            </>
          }
        >
          <button role="menuitem" class="b hv menu-i" onClick={act(play)}>
            Play
          </button>
          <button role="menuitem" class="b hv menu-i" onClick={act(() => void then(openHitInfo))}>
            {tr('info.open')}
          </button>
          {canSave('youtube') && (
            <button role="menuitem" class="b hv menu-i" onClick={act(() => void then((h) => save(h, false)))}>
              Save song
            </button>
          )}
          {nameParts(x.artist).map((p) =>
            p.to ? (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => openArtist(p.to!))}>
                Go to {p.to.name}
              </button>
            ) : null,
          )}
          {x.song && (
            <a role="menuitem" class="b hv menu-i" href={x.song.url} target="_blank" rel="noreferrer noopener" onClick={() => setFrom(null)}>
              Open on Deezer
            </a>
          )}
        </FloatMenu>
      )}
    </>
  );
}
