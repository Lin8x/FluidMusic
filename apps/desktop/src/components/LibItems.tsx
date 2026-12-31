// The pieces Home and Your Library are built from: tiles, cards, rows and
// sideways-scrolling shelves, all for one kind of thing (`LibItem`).
import { TrackArtists } from './ArtistLink';
import { isByArtist } from '../lib/credits';
import { computed } from '@preact/signals';
import { toChildArray, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { ArtistCover, Cover } from './Cover';
import { SongMore } from './Lists';
import type { Track } from '../lib/api';
import { visibleAlbums, visibleArtists, visibleTracks } from '../lib/library';
import { isMissing, playerOf } from '../lib/bring';
import { EXTERNAL_NAMES } from '../lib/services';
import { playlistRows, playsOnYoutube } from './EmbedPlayer';
import { history } from '../lib/listening';
import { nowPlaying, playTracks, playing, toggle } from '../lib/player';
import { resolveKeys, viewData } from '../lib/profiles';
import { libraryItems, type LibItem } from '../lib/shelves';
import { go } from '../lib/store';

export const likedTracks = computed(() => resolveKeys(viewData.value.likes, visibleTracks.value));

/** Everything in the library, as Home and Your Library list it. */
export const libItems = computed(() =>
  libraryItems({
    albums: visibleAlbums.value,
    artists: visibleArtists.value,
    tracks: visibleTracks.value,
    playlists: viewData.value.playlists,
    liked: likedTracks.value,
    resolve: (keys) => resolveKeys(keys, visibleTracks.value),
    elsewhere: (p) => ({ songs: p.online?.songs.filter((s) => !s.key && !isMissing(s)).length ?? 0, service: EXTERNAL_NAMES[playerOf(p)?.service ?? ''] }),
    history: history.value,
    showLiked: true,
  }),
);

const byDisc = (a: Track, b: Track) => (a.disc_no ?? 1) - (b.disc_no ?? 1) || (a.track_no ?? 0) - (b.track_no ?? 0) || a.id - b.id;

/** The songs an item plays, in order. */
export function itemTracks(x: LibItem): Track[] {
  const all = visibleTracks.value;
  switch (x.kind) {
    case 'liked':
      return likedTracks.value;
    case 'playlist': {
      const p = viewData.value.playlists.find((p) => p.id === x.id);
      return p ? playlistRows(p, resolveKeys(p.tracks, all)).map((r) => r.t) : [];
    }
    case 'album':
      return all.filter((t) => t.album_id === x.id).sort(byDisc);
    case 'artist':
      return all.filter((t) => isByArtist(t, x.id));
    case 'song':
      return all.filter((t) => t.id === x.id);
  }
}

export function openItem(x: LibItem): void {
  switch (x.kind) {
    case 'liked':
      return go({ name: 'liked' });
    case 'playlist':
      return go({ name: 'playlist', id: x.id as string });
    case 'album':
      return go({ name: 'album', id: x.id as number });
    case 'artist':
      return go({ name: 'artist', id: x.id as number });
    case 'song': {
      // A song without an album has no page of its own: play it.
      const t = itemTracks(x);
      if (t.length) playTracks(t);
    }
  }
}

/** Is the song playing now from this item? */
function isPlayingFrom(x: LibItem): boolean {
  const t = nowPlaying.value;
  if (!t || t.external || t.radio || t.podcast) return false;
  switch (x.kind) {
    case 'album':
      return t.album_id === x.id;
    case 'artist':
      return isByArtist(t, x.id);
    case 'song':
      return t.id === x.id;
    default:
      return false;
  }
}

export function ItemCover({ x, size, radius = 6 }: { x: LibItem; size?: number; radius?: number }) {
  if (x.kind === 'liked') {
    return (
      <span class="liked-cover" style={{ width: size, height: size, borderRadius: radius }} aria-hidden="true">
        <Icon name="heart" size={size ? Math.max(14, Math.round(size * 0.38)) : 40} fill />
      </span>
    );
  }
  if (x.kind === 'artist') return <ArtistCover id={x.id as number} name={x.title} trackId={x.coverTrack} size={size} radius={radius} />;
  return <Cover trackId={x.coverTrack} seed={x.title} size={size} radius={radius} />;
}

function PlayBtn({ x, cls }: { x: LibItem; cls: string }) {
  const here = isPlayingFrom(x);
  const on = here && playing.value;
  const tracks = itemTracks(x);
  if (!tracks.length) return null;
  return (
    <button
      class={`b ${cls}${on ? ' on' : ''}`}
      aria-label={on ? `Pause ${x.title}` : `Play ${x.title}`}
      onClick={(e) => {
        e.stopPropagation();
        if (here) toggle();
        else if (!playsOnYoutube(tracks)) playTracks(tracks);
      }}
    >
      <Icon name={on ? 'pause' : 'play'} size={15} fill />
    </button>
  );
}

function Eq() {
  return (
    <span class="eq" aria-label="Playing">
      <i />
      <i />
      <i />
    </span>
  );
}

/** The three dots, when the item is a song. */
function ItemMore({ x }: { x: LibItem }) {
  const t = x.kind === 'song' ? itemTracks(x)[0] : undefined;
  return t ? <SongMore t={t} cls="card-more" size={17} /> : null;
}

/** A wide tile for the top of Home: small cover, title, and a play button on hover. */
export function Tile({ x }: { x: LibItem }) {
  const here = isPlayingFrom(x);
  return (
    <div class={`tile${here ? ' cur' : ''}${x.kind === 'song' ? ' has-more' : ''}`}>
      <button class="b tile-main" onClick={() => openItem(x)} title={x.title}>
        <ItemCover x={x} size={56} radius={0} />
        <span class="tile-t">{x.title}</span>
      </button>
      {here && playing.value ? <span class="tile-eq"><Eq /></span> : null}
      <PlayBtn x={x} cls="tile-p" />
      <ItemMore x={x} />
    </div>
  );
}

/** The line under an item's title. A song's or album's artists open their pages. */
function SubLine({ x }: { x: LibItem }) {
  if (!x.by) return <>{x.sub}</>;
  return (
    <>
      {x.kind === 'song' ? 'Song' : 'Album'} · <TrackArtists t={x.by} />
    </>
  );
}

/** A card on a shelf: big cover, title and one line under it. */
export function ItemCard({ x, sub }: { x: LibItem; sub?: string }) {
  return (
    <div class={`card shelf-card${x.kind === 'artist' ? ' artist-card' : ''}${x.kind === 'song' ? ' has-more' : ''}${isPlayingFrom(x) ? ' cur' : ''}`}>
      <button class="b card-main" onClick={() => openItem(x)}>
        <span class="card-art">
          <ItemCover x={x} radius={8} />
        </span>
        <span class="card-t">{x.title}</span>
        <span class="card-s">{sub ?? <SubLine x={x} />}</span>
      </button>
      <PlayBtn x={x} cls="cp" />
      <ItemMore x={x} />
    </div>
  );
}

/** A row in Your Library's list. `compact` drops the cover and puts the type on the same line. */
export function ItemRow({ x, compact = false }: { x: LibItem; compact?: boolean }) {
  const here = isPlayingFrom(x);
  return (
    <div class={`lrow${compact ? ' compact' : ''}${here ? ' cur' : ''}`} role="listitem">
      <button class="b hv lrow-main" onClick={() => openItem(x)}>
        {!compact && <ItemCover x={x} size={48} radius={x.kind === 'artist' ? 24 : 6} />}
        <span class="tt">
          <span class="tn">{x.title}</span>
          <span class="ta">
            {x.kind === 'liked' && <Icon name="heart" size={11} fill />} <SubLine x={x} />
          </span>
        </span>
        {here && playing.value && <Eq />}
      </button>
      <PlayBtn x={x} cls="lrow-p" />
    </div>
  );
}

/** A titled row of cards that scrolls sideways, with "Show all" when there's a page for it. */
/** Smallest card width and the gap between cards on a shelf (matches .rail in styles.css). */
const SHELF_MIN = 150;
const SHELF_GAP = 8;

export function Shelf({
  title,
  sub,
  onAll,
  children,
  round = false,
  acts,
}: {
  title: string;
  sub?: string;
  onAll?: () => void;
  children: ComponentChildren;
  round?: boolean;
  /** Extra header buttons, before Show all (Refresh, Manage). */
  acts?: ComponentChildren;
}) {
  const rail = useRef<HTMLDivElement>(null);
  // One row that fills the page, never a sideways scroll: what doesn't fit is
  // behind "Show all", which opens the full list (or expands the shelf in place).
  const [cols, setCols] = useState(99);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const check = () => setCols(Math.max(1, Math.floor((el.clientWidth + SHELF_GAP) / (SHELF_MIN + SHELF_GAP))));
    check();
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const more = toChildArray(children).length > cols;
  return (
    <section class={`shelf${round ? ' shelf-round' : ''}`}>
      <div class="sec-h">
        <span class="shelf-h">
          <h2>{title}</h2>
          {sub && <span class="sec-s">{sub}</span>}
        </span>
        <span class="shelf-nav">
          {acts}
          {onAll ? (
            <button class="b lnk see" onClick={onAll}>
              Show all
            </button>
          ) : (
            more && (
              <button class="b lnk see" aria-expanded={open} onClick={() => setOpen(!open)}>
                {open ? 'Show fewer' : 'Show all'}
              </button>
            )
          )}
        </span>
      </div>
      <div class={`rail${open ? ' open' : ''}`} ref={rail}>
        {children}
      </div>
    </section>
  );
}
