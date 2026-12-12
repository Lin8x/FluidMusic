import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { FILE_KINDS, kindName, kindOf, setKind } from '../lib/fileKinds';
import { Cover, TrackCover } from './Cover';
import { isLibraryTrack, type Album, type Artist, type Track } from '../lib/api';
import { fmtFormat, fmtTime, trackArtist, trackTitle } from '../lib/format';
import { addNext, addToQueue, nowPlaying, playTracks, playing } from '../lib/player';
import { api, go, showToast } from '../lib/store';
import { songMix } from '../lib/discovery';
import { addToPlaylist, createPlaylist, isLiked, toggleLike, viewData, active } from '../lib/profiles';
import { openInfo } from '../lib/info';
import { videoByTrack, watching } from '../lib/videos';
import { t as tr } from '../lib/i18n';

export function LikeButton({ t, size = 16 }: { t: Track; size?: number }) {
  const liked = isLiked(t);
  if (active.value?.preview || !isLibraryTrack(t)) return null;
  return (
    <button
      class={`b hv round sm like${liked ? ' on' : ''}`}
      aria-label={liked ? `Remove ${trackTitle(t)} from Liked songs` : `Like ${trackTitle(t)}`}
      aria-pressed={liked}
      onClick={() => toggleLike(t)}
    >
      <Icon name="heart" size={size} fill={liked} stroke={2} />
    </button>
  );
}

function RowMenu({ t, onClose, onRemove }: { t: Track; onClose: () => void; onRemove?: () => void }) {
  const [sub, setSub] = useState(false);
  const [kinds, setKinds] = useState(false);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const act = (f: () => void) => () => {
    onClose();
    f();
  };
  return (
    <>
      <div class="scrim clear" onClick={onClose} />
      <div class="pop rowmenu" role="menu">
        <button role="menuitem" class="b hv menu-i" onClick={act(() => addNext([t]))}>Play next</button>
        <button role="menuitem" class="b hv menu-i" onClick={act(() => addToQueue([t]))}>Add to queue</button>
        <button
          role="menuitem"
          class="b hv menu-i"
          onClick={act(async () => {
            const list = await songMix(t);
            playTracks(list, 0);
            showToast(`Playing a mix from ${trackTitle(t)}`);
          })}
        >
          Mix from this song
        </button>
        {t.external?.page && (
          <a role="menuitem" class="b hv menu-i" href={t.external.page} target="_blank" rel="noreferrer noopener" onClick={onClose}>
            Open on {t.external.source}
          </a>
        )}
        {!active.value?.preview && !t.external && (
          <button role="menuitem" class="b hv menu-i" aria-expanded={sub} onClick={() => setSub(!sub)}>
            Add to playlist…
          </button>
        )}
        {sub && (
          <div class="submenu">
            <button
              role="menuitem"
              class="b hv menu-i"
              onClick={act(() => {
                const name = prompt('Name the new playlist', 'New playlist');
                if (name !== null) createPlaylist(name, [t]);
              })}
            >
              <Icon name="plus" size={14} /> New playlist
            </button>
            {viewData.value.playlists.map((p) => (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => addToPlaylist(p.id, [t]))}>
                {p.name}
              </button>
            ))}
          </div>
        )}
        {onRemove && (
          <button role="menuitem" class="b hv menu-i" onClick={act(onRemove)}>Remove from this playlist</button>
        )}
        {!active.value?.preview && !t.external && (
          <button role="menuitem" class="b hv menu-i" aria-expanded={kinds} onClick={() => setKinds(!kinds)}>
            What is this? · {kindName(kindOf(t))}
          </button>
        )}
        {kinds && (
          <div class="submenu">
            {FILE_KINDS.map(([k, label]) => (
              <button
                role="menuitemradio"
                aria-checked={kindOf(t) === k}
                class="b hv menu-i"
                onClick={act(() => {
                  setKind(t, k);
                  showToast(k === 'song' ? `${trackTitle(t)} is a song again` : `${trackTitle(t)} is now a ${label.toLowerCase()}, so it's left out of your music`);
                })}
              >
                {kindOf(t) === k ? '✓ ' : ''}
                {label}
              </button>
            ))}
          </div>
        )}
        {t.album_id != null && (
          <button role="menuitem" class="b hv menu-i" onClick={act(() => go({ name: 'album', id: t.album_id! }))}>Go to album</button>
        )}
        {videoByTrack.value.get(t.id) && (
          <button role="menuitem" class="b hv menu-i" onClick={act(() => (watching.value = videoByTrack.value.get(t.id)!))}>
            {tr('videos.watchVideo')}
          </button>
        )}
        <button role="menuitem" class="b hv menu-i" onClick={act(() => openInfo(t))}>
          {tr('info.open')}
        </button>
        {t.artist_id != null && (
          <button role="menuitem" class="b hv menu-i" onClick={act(() => go({ name: 'artist', id: t.artist_id! }))}>Go to artist</button>
        )}
      </div>
    </>
  );
}

export function TrackList({
  list,
  showAlbum = false,
  showCover = true,
  numbered = false,
  onRemove,
}: {
  list: Track[];
  showAlbum?: boolean;
  showCover?: boolean;
  numbered?: boolean;
  /** Shows "Remove from this playlist" in each row's menu. */
  onRemove?: (index: number) => void;
}) {
  const [menu, setMenu] = useState<number | null>(null);
  const cur = nowPlaying.value;
  if (!list.length) return <div class="empty-s">No songs here yet.</div>;
  return (
    <div class={`tracks${showAlbum ? ' with-album' : ''}`} role="table" aria-label="Songs">
      <div class="tr head" role="row">
        <span role="columnheader">#</span>
        <span role="columnheader">Title</span>
        {showAlbum && <span role="columnheader" class="c-album">Album</span>}
        <span role="columnheader" class="c-fmt">Format</span>
        <span role="columnheader" class="c-time">Time</span>
        <span />
      </div>
      {list.map((t, i) => {
        const isCur = cur?.id === t.id;
        return (
          <div
            class={`tr row${isCur ? ' cur' : ''}`}
            role="row"
            onDblClick={() => playTracks(list, i)}
            onKeyDown={(e) => e.key === 'Enter' && playTracks(list, i)}
          >
            <span class="c-n" role="cell">
              {isCur && playing.value ? (
                <span class="eq" aria-label="Playing">
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                <span class="rn">{numbered ? (t.track_no ?? i + 1) : i + 1}</span>
              )}
              <button class="b rp" aria-label={`Play ${trackTitle(t)}`} onClick={() => playTracks(list, i)}>
                <Icon name="play" size={13} fill />
              </button>
            </span>
            <span class="c-title" role="cell">
              {showCover && <TrackCover t={t} size={40} />}
              <span class="tt">
                <span class="tn">{trackTitle(t)}</span>
                <span class="ta">{trackArtist(t)}</span>
              </span>
            </span>
            {showAlbum && (
              <span class="c-album" role="cell">
                {t.album_id != null ? (
                  <button class="b lnk" onClick={() => go({ name: 'album', id: t.album_id! })}>
                    {t.album}
                  </button>
                ) : (
                  t.album
                )}
              </span>
            )}
            <span class="c-fmt" role="cell" title={t.external ? `${t.external.because} · ${t.external.license}` : undefined}>
              {t.external ? t.external.source : fmtFormat(t)}
              <LikeButton t={t} />
            </span>
            <span class="c-time" role="cell">{fmtTime(t.duration_ms / 1000)}</span>
            <span class="c-more" role="cell">
              <button
                class="b hv round sm ra"
                aria-label={`More for ${trackTitle(t)}`}
                aria-expanded={menu === t.id}
                onClick={() => setMenu(menu === t.id ? null : t.id)}
              >
                <Icon name="more" size={18} stroke={3} />
              </button>
              {menu === t.id && (
                <RowMenu t={t} onClose={() => setMenu(null)} onRemove={onRemove ? () => onRemove(i) : undefined} />
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function AlbumCard({ a }: { a: Album }) {
  return (
    <div class="card">
      <button class="b card-main" onClick={() => go({ name: 'album', id: a.id })}>
        <span class="card-art">
          <Cover trackId={a.cover_track_id} seed={a.title} radius={8} />
        </span>
        <span class="card-t">{a.title}</span>
        <span class="card-s">
          {a.album_artist ?? 'Unknown artist'}
          {a.year ? ` · ${a.year}` : ''}
        </span>
      </button>
      <button
        class="b cp"
        aria-label={`Play ${a.title}`}
        onClick={async () => {
          const d = await api.value?.album(a.id);
          if (d) playTracks(d.tracks);
        }}
      >
        <Icon name="play" size={16} fill />
      </button>
    </div>
  );
}

export function AlbumGrid({ list }: { list: Album[] }) {
  if (!list.length) return <div class="empty-s">No albums here yet.</div>;
  return (
    <div class="grid">
      {list.map((a) => (
        <AlbumCard a={a} key={a.id} />
      ))}
    </div>
  );
}

export function ArtistGrid({ list, coverFor }: { list: Artist[]; coverFor: (id: number) => number | null }) {
  if (!list.length) return <div class="empty-s">No artists here yet.</div>;
  return (
    <div class="grid">
      {list.map((a) => (
        <button class="b card artist-card" key={a.id} onClick={() => go({ name: 'artist', id: a.id })}>
          <span class="card-art">
            <Cover trackId={coverFor(a.id)} seed={a.name} round />
          </span>
          <span class="card-t">{a.name}</span>
          <span class="card-s">Artist</span>
        </button>
      ))}
    </div>
  );
}
