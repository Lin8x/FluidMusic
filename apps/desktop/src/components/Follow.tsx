// Follow an artist, and Home's "New from artists you like".
import { useEffect, useState } from 'preact/hooks';
import type { Track } from '../lib/api';
import { artistPhoto, canLook, checkFollowed, checkedLine, checking, feedItems, followed, hideArtist, isFollowing, pictureIds, releasedLine, toggleFollow, type FeedItem } from '../lib/following';
import { visibleArtists } from '../lib/library';
import { openArtist } from '../lib/artistPages';
import { playTracks } from '../lib/player';
import { inDecoy } from '../lib/profiles';
import { EXTERNAL_NAMES } from '../lib/services';
import { go, showToast, synced } from '../lib/store';
import { ArtistLink, TrackArtists } from './ArtistLink';
import { Cover, TrackCover, pictures } from './Cover';
import { playExternal } from './EmbedPlayer';
import { FloatMenu } from './FloatMenu';
import { openHitInfo, openInfo } from '../lib/info';
import { t as tr } from '../lib/i18n';
import { SongMore } from './Lists';
import { Icon } from './Icon';
import { Shelf } from './LibItems';
import { SaveIcon } from './PasteLink';

export function FollowButton({ name, sm = false }: { name: string; sm?: boolean }) {
  if (inDecoy.value) return null;
  const on = isFollowing(name);
  return (
    <button
      class={`b btn${sm ? ' sm' : ''} follow-btn${on ? ' on' : ''}`}
      aria-pressed={on}
      title={on ? 'New songs show up on Home. Press to hide them' : 'Show new songs on Home'}
      onClick={() => {
        toggleFollow(name);
        showToast(on ? `Hidden: new songs by ${name} no longer show up on Home` : `Following ${name}. New songs show up on Home`);
      }}
    >
      {on ? <Icon name="check" size={13} /> : <Icon name="plus" size={13} />} {on ? 'Following' : 'Follow'}
    </button>
  );
}

const manage = () => go({ name: 'settings', section: 'following' });

/** Home shelf: what artists you like released lately and you don't have yet, as cards like every other shelf. */
export function NewFromFollowed() {
  // Also when an artist is added, and once the library is there to tell who you like.
  useEffect(() => void checkFollowed(), [followed.value.length, visibleArtists.value.length, canLook.value, synced.value]);
  if (inDecoy.value || !followed.value.length) return null;
  const items = feedItems.value;
  if (!items.length) return null;
  const free = items.filter((x) => x.free).map((x) => x.free!);
  const n = followed.value.length;
  return (
    <Shelf
      title="New from artists you like"
      sub={`${checking.value ? 'Looking…' : checkedLine()} · ${n} artist${n === 1 ? '' : 's'}`}
      acts={
        <>
          <button class="b lnk see" disabled={checking.value} onClick={() => void checkFollowed(true)} aria-label="Look for new songs now">
            <Icon name="refresh" size={13} /> Refresh
          </button>
          <button class="b lnk see" onClick={manage}>
            Manage
          </button>
        </>
      }
    >
      {items.map((x) => (
        <NewCard key={x.key} x={x} onPlayFree={() => playTracks(free, free.indexOf(x.free!))} />
      ))}
    </Shelf>
  );
}

/** One new song, with a menu that can hide its artist from the shelf. */
function NewCard({ x, onPlayFree }: { x: FeedItem; onPlayFree: () => void }) {
  const h = x.ext;
  const title = x.song?.title ?? h?.title ?? x.free?.title ?? '';
  const photo = artistPhoto(x.artist);
  const source = h ? (EXTERNAL_NAMES[h.service] ?? h.service) : x.song ? 'On Deezer' : x.free?.external?.source;
  const open = () => (h ? playExternal(h) : x.free ? onPlayFree() : window.open(x.song!.url, '_blank', 'noopener'));
  const on = x.song && x.song.kind !== 'single' ? `${title}, from ${x.song.release}` : title;
  return (
    <div class="card shelf-card found-card new-card has-more">
      <button class="b card-main" onClick={open} aria-label={h || x.free ? `Play ${title} by ${x.artist}` : `Open ${title} by ${x.artist} on Deezer`} title={on}>
        <span class="card-art">
          {x.free ? <TrackCover t={x.free} radius={8} /> : <Cover src={pictures(pictureIds(x))} trackId={null} seed={title} radius={8} />}
          {x.song && <span class="card-src card-when">{releasedLine(x.song.date)}</span>}
          {source && <span class={`card-src${h ? ` src-${h.service}` : ''}`}>{source}</span>}
        </span>
        <span class="card-t">{title}</span>
        <span class="card-s">
          {photo && <Cover src={pictures([photo])} trackId={null} seed={x.artist} size={18} round />}
          <ArtistLink to={{ name: x.artist }} />
        </span>
      </button>
      {(h || x.free) && (
        <span class="cp static" aria-hidden="true">
          <Icon name="play" size={15} fill />
        </span>
      )}
      {h && <SaveIcon service={h.service} url={h.url} title={title} />}
      <NewMore x={x} title={title} open={open} />
    </div>
  );
}

/** The three dots on a new song. */
function NewMore({ x, title, open }: { x: FeedItem; title: string; open: () => void }) {
  const [from, setFrom] = useState<HTMLElement | null>(null);
  const act = (f: () => void) => () => {
    setFrom(null);
    f();
  };
  return (
    <>
      <button
        class="b hv round sm card-more"
        aria-label={`More for ${title}`}
        aria-haspopup="menu"
        aria-expanded={!!from}
        onClick={(e) => setFrom(from ? null : e.currentTarget)}
      >
        <Icon name="more" size={17} stroke={3} />
      </button>
      {from && (
        <FloatMenu from={from} onClose={() => setFrom(null)}>
          {(x.ext || x.free) && (
            <button role="menuitem" class="b hv menu-i" onClick={act(open)}>
              Play
            </button>
          )}
          {(x.ext || x.free) && (
            <button role="menuitem" class="b hv menu-i" onClick={act(() => (x.ext ? openHitInfo(x.ext) : openInfo(x.free!)))}>
              {tr('info.open')}
            </button>
          )}
          <button role="menuitem" class="b hv menu-i" onClick={act(() => openArtist({ name: x.artist }))}>
            Go to {x.artist}
          </button>
          {x.song && (
            <a role="menuitem" class="b hv menu-i" href={x.song.url} target="_blank" rel="noreferrer noopener" onClick={() => setFrom(null)}>
              Open on Deezer
            </a>
          )}
          <div class="menu-sep" role="separator" />
          <button
            role="menuitem"
            class="b hv menu-i"
            onClick={act(() => {
              hideArtist(x.artist);
              showToast(`${x.artist} is hidden from this list. Bring them back with Manage`);
            })}
          >
            Hide {x.artist} from this list
          </button>
          <button role="menuitem" class="b hv menu-i" onClick={act(manage)}>
            Choose artists
          </button>
        </FloatMenu>
      )}
    </>
  );
}

/** A free song (Openverse and the like) as a shelf card. */
export function FreeCard({ t, onPlay }: { t: Track; onPlay: () => void }) {
  return (
    <div class="card shelf-card has-more">
      <button class="b card-main" onClick={onPlay} aria-label={`Play ${t.title}`}>
        <span class="card-art">
          <TrackCover t={t} radius={8} />
          {t.external?.source && <span class="card-src">{t.external.source}</span>}
        </span>
        <span class="card-t">{t.title}</span>
        <span class="card-s">
          <TrackArtists t={t} />
        </span>
      </button>
      <span class="cp static" aria-hidden="true">
        <Icon name="play" size={15} fill />
      </span>
      <SongMore t={t} cls="card-more" size={17} />
    </div>
  );
}
