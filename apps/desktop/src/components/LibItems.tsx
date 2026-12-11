// The pieces Home and Your Library are built from: tiles, cards, rows and
// sideways-scrolling shelves, all for one kind of thing (`LibItem`).
import { computed } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { Cover } from './Cover';
import type { Track } from '../lib/api';
import { visibleAlbums, visibleArtists, visibleTracks } from '../lib/library';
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
    case 'playlist':
      return resolveKeys(viewData.value.playlists.find((p) => p.id === x.id)?.tracks ?? [], all);
    case 'album':
      return all.filter((t) => t.album_id === x.id).sort(byDisc);
    case 'artist':
      return all.filter((t) => t.artist_id === x.id);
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
      return t.artist_id === x.id;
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
  return <Cover trackId={x.coverTrack} seed={x.title} size={size} radius={radius} round={x.kind === 'artist'} />;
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
        else playTracks(tracks);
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

/** A wide tile for the top of Home: small cover, title, and a play button on hover. */
export function Tile({ x }: { x: LibItem }) {
  const here = isPlayingFrom(x);
  return (
    <div class={`tile${here ? ' cur' : ''}`}>
      <button class="b tile-main" onClick={() => openItem(x)} title={x.title}>
        <ItemCover x={x} size={56} radius={0} />
        <span class="tile-t">{x.title}</span>
      </button>
      {here && playing.value ? <span class="tile-eq"><Eq /></span> : null}
      <PlayBtn x={x} cls="tile-p" />
    </div>
  );
}

/** A card on a shelf: big cover, title and one line under it. */
export function ItemCard({ x, sub }: { x: LibItem; sub?: string }) {
  return (
    <div class={`card shelf-card${x.kind === 'artist' ? ' artist-card' : ''}${isPlayingFrom(x) ? ' cur' : ''}`}>
      <button class="b card-main" onClick={() => openItem(x)}>
        <span class="card-art">
          <ItemCover x={x} radius={8} />
        </span>
        <span class="card-t">{x.title}</span>
        <span class="card-s">{sub ?? x.sub}</span>
      </button>
      <PlayBtn x={x} cls="cp" />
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
            {x.kind === 'liked' && <Icon name="heart" size={11} fill />} {x.sub}
          </span>
        </span>
        {here && playing.value && <Eq />}
      </button>
      <PlayBtn x={x} cls="lrow-p" />
    </div>
  );
}

/** A titled row of cards that scrolls sideways, with "Show all" when there's a page for it. */
export function Shelf({
  title,
  sub,
  onAll,
  children,
  round = false,
}: {
  title: string;
  sub?: string;
  onAll?: () => void;
  children: ComponentChildren;
  round?: boolean;
}) {
  const rail = useRef<HTMLDivElement>(null);
  // The arrows only show when the row is wider than the page.
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const check = () => setOver(el.scrollWidth > el.clientWidth + 4);
    check();
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scroll = (dir: number) => {
    const el = rail.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };
  return (
    <section class={`shelf${round ? ' shelf-round' : ''}`}>
      <div class="sec-h">
        <span class="shelf-h">
          <h2>{title}</h2>
          {sub && <span class="sec-s">{sub}</span>}
        </span>
        <span class="shelf-nav">
          {onAll && (
            <button class="b lnk see" onClick={onAll}>
              Show all
            </button>
          )}
          {over && (
            <>
              <button class="b hv round sm" aria-label={`Scroll ${title} back`} onClick={() => scroll(-1)}>
                <Icon name="back" size={15} stroke={2.4} />
              </button>
              <button class="b hv round sm" aria-label={`Scroll ${title} forward`} onClick={() => scroll(1)}>
                <Icon name="fwd" size={15} stroke={2.4} />
              </button>
            </>
          )}
        </span>
      </div>
      <div class="rail scr" ref={rail}>
        {children}
      </div>
    </section>
  );
}
