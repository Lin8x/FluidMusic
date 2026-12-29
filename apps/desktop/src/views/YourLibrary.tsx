// Your Library: what's still downloading, your playlists, albums and artists,
// then every song you have, with filter chips, a search box, a sort
// and three ways to show it.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { TrackList } from '../components/Lists';
import { ItemCard, ItemRow, libItems } from '../components/LibItems';
import { LibDownloads } from '../components/LibDownloads';
import { MusicSources } from '../components/MusicSources';
import { SameArtistPrompt } from '../components/ArtistEdit';
import { VocalsChips } from '../components/Instrumental';
import { plural } from '../lib/format';
import { isInstrumentalTrack, pickVocals, type Vocals } from '../lib/instrumental';
import { visibleTracks } from '../lib/library';
import { history } from '../lib/listening';
import { active, createPlaylist, inDecoy } from '../lib/profiles';
import { SORT_LABELS, availableFilters, filterItems, sortItems, sortSongs, type LibFilter, type LibSort } from '../lib/shelves';
import { loadJson, saveJson } from '../lib/storage';
import { go, libraryLoaded } from '../lib/store';
import { hiddenCount, loadHidden } from '../lib/hidden';
import { EmptyDecoy, EmptyLibrary, Loading } from './Library';

type View = 'list' | 'compact' | 'grid';

const FILTER_LABELS: Record<Exclude<LibFilter, 'all'>, string> = {
  playlists: 'Playlists',
  albums: 'Albums',
  artists: 'Artists',
  songs: 'Songs',
};

const VIEWS: [View, string][] = [
  ['list', 'List'],
  ['compact', 'Compact'],
  ['grid', 'Grid'],
];

/** Playlists, albums and artists shown before "Show all", so the songs are never far down. */
const FIRST_ITEMS = 6;

interface Prefs {
  sort: LibSort;
  view: View;
}

export function YourLibrary({ filter: initial }: { filter?: LibFilter }) {
  const [filter, setFilter] = useState<LibFilter>(initial ?? 'all');
  const [q, setQ] = useState('');
  const [prefs, setPrefsState] = useState<Prefs>(() => loadJson<Prefs>('fm.libraryView', { sort: 'recents', view: 'list' }));
  const [sortOpen, setSortOpen] = useState(false);
  const [allItems, setAllItems] = useState(false);
  const [vocals, setVocals] = useState<Vocals>(null);
  const anyInstrumental = useMemo(() => visibleTracks.value.some(isInstrumentalTrack), [visibleTracks.value]);
  const setPrefs = (p: Partial<Prefs>) => {
    const next = { ...prefs, ...p };
    setPrefsState(next);
    saveJson('fm.libraryView', next);
  };
  useEffect(() => {
    void loadHidden();
  }, []);
  if (!libraryLoaded.value) return <Loading />;
  const songs = visibleTracks.value;
  const all = libItems.value;
  if (!songs.length && !all.some((x) => x.kind === 'playlist')) {
    if (inDecoy.value) return <EmptyDecoy />;
    return (
      <>
        <div class="page dl-first">
          <LibDownloads />
        </div>
        <EmptyLibrary />
      </>
    );
  }

  const chips = availableFilters(all, songs.length);
  const f = filter !== 'all' && !chips.includes(filter) ? 'all' : filter;
  // Liked songs, All songs and Hidden sit in their own row while nothing is filtered.
  const pinRow = f === 'all' && !q.trim();
  const withSongs = f === 'all' || f === 'songs';
  // Songs have their own list below, so they aren't in this one too.
  const items = f === 'songs' ? [] : sortItems(filterItems(all, f, q), prefs.sort).filter((x) => x.kind !== 'song' && !(pinRow && x.kind === 'liked'));
  const shown = f === 'all' && !allItems ? items.slice(0, FIRST_ITEMS) : items;
  const shownSongs = withSongs ? sortSongs(pickVocals(songs, vocals), prefs.sort, history.value, q) : [];
  const count = items.length + shownSongs.length;

  return (
    <div class="page lib">
      <div class="page-h">
        <h1>Your Library</h1>
        {!active.value?.preview && (
          <button
            class="b btn sm"
            onClick={() => {
              const name = prompt('Name the new playlist', 'New playlist');
              if (name !== null) go({ name: 'playlist', id: createPlaylist(name) });
            }}
          >
            <Icon name="plus" size={14} stroke={2.4} /> New playlist
          </button>
        )}
      </div>
      {chips.length > 1 && (
        <div class="chips lib-chips" role="group" aria-label="Show">
          {f !== 'all' && (
            <button class="b chip-b x" aria-label="Show everything" onClick={() => setFilter('all')}>
              <Icon name="close" size={13} stroke={2.4} />
            </button>
          )}
          {chips
            .filter((c) => f === 'all' || c === f)
            .map((c) => (
              <button class={`b chip-b${f === c ? ' on' : ''}`} aria-pressed={f === c} onClick={() => setFilter(f === c ? 'all' : c)}>
                {FILTER_LABELS[c]}
              </button>
            ))}
        </div>
      )}
      {(f === 'all' || f === 'artists') && !q && !inDecoy.value && <SameArtistPrompt onMerged={(id) => go({ name: 'artist', id })} />}
      {pinRow && <Pinned liked={all.find((x) => x.kind === 'liked')?.count ?? null} songs={songs.length} />}
      {withSongs && !q.trim() && <LibDownloads />}
      <div class="lib-tools">
        <label class="lib-find">
          <Icon name="search" size={14} stroke={2.2} />
          <input value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} placeholder="Search in Your Library" aria-label="Search in Your Library" />
          {q && (
            <button class="b clear" aria-label="Clear" onClick={() => setQ('')}>
              <Icon name="close" size={12} stroke={2.4} />
            </button>
          )}
        </label>
        <span class="lib-count muted">{withSongs ? plural(shownSongs.length, 'song') : plural(count, 'item')}</span>
        <div class="lib-sort">
          <button class="b hv lib-sort-b" aria-haspopup="menu" aria-expanded={sortOpen} onClick={() => setSortOpen(!sortOpen)}>
            {SORT_LABELS[prefs.sort]} <Icon name="list" size={15} />
          </button>
          {sortOpen && (
            <>
              <div class="scrim clear" onClick={() => setSortOpen(false)} />
              <div class="pop lib-pop" role="menu">
                <div class="lib-pop-h">Sort by</div>
                {(Object.keys(SORT_LABELS) as LibSort[]).map((s) => (
                  <button
                    role="menuitemradio"
                    aria-checked={prefs.sort === s}
                    class={`b hv menu-i${prefs.sort === s ? ' on' : ''}`}
                    onClick={() => {
                      setPrefs({ sort: s });
                      setSortOpen(false);
                    }}
                  >
                    {SORT_LABELS[s]}
                    {prefs.sort === s && <Icon name="check" size={14} stroke={2.4} />}
                  </button>
                ))}
                {f !== 'songs' && (
                  <>
                    <div class="lib-pop-h">View as</div>
                    {VIEWS.map(([v, label]) => (
                      <button
                        role="menuitemradio"
                        aria-checked={prefs.view === v}
                        class={`b hv menu-i${prefs.view === v ? ' on' : ''}`}
                        onClick={() => {
                          setPrefs({ view: v });
                          setSortOpen(false);
                        }}
                      >
                        {label}
                        {prefs.view === v && <Icon name="check" size={14} stroke={2.4} />}
                      </button>
                    ))}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {count === 0 && !(withSongs && vocals) && <p class="empty-s">{q ? `Nothing in Your Library matches “${q.trim()}”.` : 'Nothing here yet.'}</p>}
      {shown.length === 0 ? null : prefs.view === 'grid' ? (
        <div class="grid lib-grid">
          {shown.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </div>
      ) : (
        <div class={`lrows${prefs.view === 'compact' ? ' compact' : ''}`} role="list">
          {shown.map((x) => (
            <ItemRow x={x} key={x.key} compact={prefs.view === 'compact'} />
          ))}
        </div>
      )}
      {items.length > shown.length || (f === 'all' && allItems && items.length > FIRST_ITEMS) ? (
        <button class="b lnk see lib-all" aria-expanded={allItems} onClick={() => setAllItems(!allItems)}>
          {allItems ? 'Show fewer' : `Show all ${items.length} playlists, albums and artists`}
        </button>
      ) : null}
      {(shownSongs.length > 0 || (withSongs && vocals)) && (
        <section class="lib-songs">
          {f === 'all' && (
            <div class="sec-h">
              <h2>Songs</h2>
              <span class="sec-s">{plural(shownSongs.length, 'song')}</span>
            </div>
          )}
          <VocalsChips any={anyInstrumental} value={vocals} onChange={setVocals} />
          <TrackList list={shownSongs} showAlbum />
        </section>
      )}
      {/* A small library gets a nudge to add more; decoy mode never lists the real folders. */}
      {songs.length < 12 && !inDecoy.value && !q && (
        <section>
          <div class="sec-h">
            <h2>Add more music</h2>
          </div>
          <MusicSources variant="compact" />
        </section>
      )}
    </div>
  );
}

function Pinned({ liked, songs }: { liked: number | null; songs: number }) {
  const hidden = hiddenCount.value;
  const pins: { title: string; sub: string; icon: 'heart' | 'songs' | 'eye'; color: string; go: () => void }[] = [];
  if (liked !== null) pins.push({ title: 'Liked songs', sub: plural(liked, 'song'), icon: 'heart', color: 'var(--accent)', go: () => go({ name: 'liked' }) });
  pins.push({ title: 'All songs', sub: plural(songs, 'song'), icon: 'songs', color: '#2F6A7A', go: () => go({ name: 'songs' }) });
  if (hidden > 0) pins.push({ title: 'Hidden', sub: plural(hidden, 'file'), icon: 'eye', color: '#4A4A52', go: () => go({ name: 'hidden' }) });
  return (
    <nav class="lib-pinned" aria-label="Pinned">
      {pins.map((p) => (
        <button class="b pin" onClick={p.go}>
          <span class="pin-ic" style={{ backgroundColor: p.color }} aria-hidden="true">
            <Icon name={p.icon} size={18} fill={p.icon === 'heart'} />
          </span>
          <span class="tt">
            <span class="tn">{p.title}</span>
            <span class="ta">{p.sub}</span>
          </span>
        </button>
      ))}
    </nav>
  );
}
