import { artistsOf } from '../lib/credits';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { kindOf } from '../lib/fileKinds';
import { KIND_GROUPS, canHideFiles, moveOutOfMusic, putBackSong } from '../lib/hidden';
import { ArtistCover, Cover, TrackCover } from './Cover';
import { isLibraryTrack, type Album, type Artist, type Track } from '../lib/api';
import { fmtFormat, fmtTime, trackArtist, trackTitle } from '../lib/format';
import { addNext, addToQueue, nowPlaying, playTracks, playing } from '../lib/player';
import { api, go, showToast } from '../lib/store';
import { songMix } from '../lib/discovery';
import { addToPlaylist, createPlaylist, isLiked, toggleLike, viewData, active } from '../lib/profiles';
import { downloading, songProgress } from '../lib/downloads';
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

/** The three dots on a song, and the menu they open. */
export function SongMore({ t, cls = 'ra', size = 18, onRemove }: { t: Track; cls?: string; size?: number; onRemove?: () => void }) {
  // Where the button was when it was pressed: the menu floats over the page
  // there, so a shelf that hides what doesn't fit can't cut it off.
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button
        class={`b hv round sm ${cls}`}
        aria-label={`More for ${trackTitle(t)}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          e.stopPropagation();
          setAt(at ? null : (e.currentTarget as HTMLElement).getBoundingClientRect());
        }}
      >
        <Icon name="more" size={size} stroke={3} />
      </button>
      {at && <RowMenu t={t} at={at} onClose={() => setAt(null)} onRemove={onRemove} />}
    </>
  );
}

/** Under the button when there's more room below it, else above; never off the side. */
function menuPlace(at: DOMRect) {
  const below = window.innerHeight - at.bottom;
  const room = Math.max(below, at.top) - 16;
  return {
    position: 'fixed' as const,
    right: 'auto',
    left: Math.max(8, Math.min(at.right, window.innerWidth - 8) - 250),
    maxHeight: Math.min(460, room),
    ...(below >= at.top ? { top: at.bottom + 4, bottom: 'auto' } : { top: 'auto', bottom: window.innerHeight - at.top + 4 }),
  };
}

function RowMenu({ t, at, onClose, onRemove }: { t: Track; at: DOMRect; onClose: () => void; onRemove?: () => void }) {
  // One level at a time: the menu, the playlists, or "Move out of music".
  const [sub, setSub] = useState<'menu' | 'playlist' | 'hide'>('menu');
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const act = (f: () => void) => () => {
    onClose();
    f();
  };
  const mine = !active.value?.preview && !t.external;
  const marked = mine && kindOf(t) !== 'song';
  const video = videoByTrack.value.get(t.id);
  const back = (title: string) => (
    <button role="menuitem" class="b hv menu-i menu-back" onClick={() => setSub('menu')}>
      <Icon name="back" size={14} stroke={2.4} /> {title}
    </button>
  );
  return (
    <>
      <div class="scrim clear" onClick={onClose} />
      <div class="pop rowmenu" role="menu" style={menuPlace(at)} onDblClick={(e) => e.stopPropagation()}>
        {sub === 'playlist' && (
          <>
            {back('Add to playlist')}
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
          </>
        )}
        {sub === 'hide' && (
          <>
            {back(`${trackTitle(t)} isn't a song?`)}
            <p class="menu-note">It leaves Home, mixes and your music, and goes to Your Library › Hidden. Nothing is deleted.</p>
            {KIND_GROUPS.map(([k]) => (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => void moveOutOfMusic(t, k))}>
                {KIND_PHRASE[k]}
              </button>
            ))}
          </>
        )}
        {sub === 'menu' && (
          <>
            <button role="menuitem" class="b hv menu-i" onClick={act(() => addNext([t]))}>Play next</button>
            <button role="menuitem" class="b hv menu-i" onClick={act(() => addToQueue([t]))}>Add to queue</button>
            {mine && (
              <button role="menuitem" class="b hv menu-i" aria-haspopup="menu" onClick={() => setSub('playlist')}>
                Add to playlist <span class="menu-arrow"><Icon name="fwd" size={14} stroke={2.2} /></span>
              </button>
            )}
            <button
              role="menuitem"
              class="b hv menu-i"
              onClick={act(async () => {
                const list = await songMix(t);
                playTracks(list, 0);
                showToast(`Playing a mix from ${trackTitle(t)}`);
              })}
            >
              Start a mix from this song
            </button>
            {onRemove && (
              <button role="menuitem" class="b hv menu-i" onClick={act(onRemove)}>Remove from this playlist</button>
            )}
            <div class="menu-sep" role="separator" />
            {artistsOf(t).map((a, _, all) => (
              <button key={a.id} role="menuitem" class="b hv menu-i" onClick={act(() => go({ name: 'artist', id: a.id }))}>
                {all.length > 1 ? `Go to ${a.name}` : 'Go to artist'}
              </button>
            ))}
            {t.album_id != null && (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => go({ name: 'album', id: t.album_id! }))}>Go to album</button>
            )}
            {t.external?.page && (
              <a role="menuitem" class="b hv menu-i" href={t.external.page} target="_blank" rel="noreferrer noopener" onClick={onClose}>
                Open on {t.external.source}
              </a>
            )}
            {video && (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => (watching.value = video))}>
                {tr('videos.watchVideo')}
              </button>
            )}
            <button role="menuitem" class="b hv menu-i" onClick={act(() => openInfo(t))}>
              {isLibraryTrack(t) ? 'Song info and edit' : tr('info.open')}
            </button>
            {isLibraryTrack(t) && (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => openInfo(t, 'lyrics'))}>
                {tr('lyrics.findOrEdit')}
              </button>
            )}
            {mine && (
              <>
                <div class="menu-sep" role="separator" />
                {marked ? (
                  <button role="menuitem" class="b hv menu-i" onClick={act(() => putBackSong(t))}>
                    It's a song: put it back in my music
                  </button>
                ) : (
                  <button role="menuitem" class="b hv menu-i" aria-haspopup="menu" onClick={() => setSub('hide')}>
                    Move out of music <span class="menu-arrow"><Icon name="fwd" size={14} stroke={2.2} /></span>
                  </button>
                )}
                {canHideFiles.value && (
                  <button role="menuitem" class="b hv menu-i bad" onClick={act(() => void moveOutOfMusic(t, 'hide'))}>
                    Remove from library
                  </button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

const KIND_PHRASE: Record<string, string> = {
  podcast: "It's a podcast episode",
  audiobook: "It's an audiobook",
  memo: "It's a voice memo",
  sound: "It's a sound or ringtone",
};

/** Rows drawn at first, and added each time you near the end. */
const ROWS = 200;

/** A song's bar while it's being kept on this device (its own part, so only it redraws). */
function KeepBar({ t }: { t: Track }) {
  if (!downloading.value) return null;
  const p = songProgress(t);
  if (p === null) return null;
  const pct = Math.round(p * 100);
  return (
    <span class="keep-bar" role="progressbar" aria-label={`Downloading ${trackTitle(t)}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={{ width: `${pct}%` }} />
    </span>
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
  // A big library draws as you scroll; playing still queues the whole list.
  const [rows, setRows] = useState(typeof IntersectionObserver === 'undefined' ? Infinity : ROWS);
  const end = useRef<HTMLDivElement>(null);
  const more = list.length > rows;
  useEffect(() => {
    if (!more || !end.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setRows((n) => n + ROWS), { rootMargin: '1200px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, rows]);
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
      {(more ? list.slice(0, rows) : list).map((t, i) => {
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
                <KeepBar t={t} />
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
              <SongMore t={t} onRemove={onRemove ? () => onRemove(i) : undefined} />
            </span>
          </div>
        );
      })}
      {more && <div ref={end} aria-hidden="true" />}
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
            <ArtistCover id={a.id} name={a.name} trackId={coverFor(a.id)} />
          </span>
          <span class="card-t">{a.name}</span>
          <span class="card-s">Artist</span>
        </button>
      ))}
    </div>
  );
}
