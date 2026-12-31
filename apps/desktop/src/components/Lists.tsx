import { openArtist, trackTargets } from '../lib/artistPages';
import { TrackArtists } from './ArtistLink';
import { InstrumentalTag } from './Instrumental';
import type { RefObject } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FloatMenu } from './FloatMenu';
import { Icon } from './Icon';
import { kindOf } from '../lib/fileKinds';
import { askDeleteSong } from '../lib/deleteSong';
import { KIND_GROUPS, canHideFiles, hideAsk, moveOutOfMusic, putBackSong } from '../lib/hidden';
import { ArtistCover, Cover, TrackCover } from './Cover';
import { isLibraryTrack, type Album, type Artist, type Track } from '../lib/api';
import { fmtFormat, fmtTime, plural, trackArtist, trackTitle } from '../lib/format';
import { addNext, addToQueue, nowPlaying, playTracks, playing } from '../lib/player';
import { api, go, showToast } from '../lib/store';
import { fold } from '../lib/searchFilters';
import { songMix } from '../lib/discovery';
import { addToPlaylist, createPlaylist, isLiked, toggleLike, viewData, active } from '../lib/profiles';
import { downloading, songProgress } from '../lib/downloads';
import { openInfo } from '../lib/info';
import { videoByTrack, watching } from '../lib/videos';
import { t as tr } from '../lib/i18n';
import { SaveIconButton, SaveMenuItems } from './SaveSong';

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
export function SongMore({ t, cls = 'ra', size = 18, onRemove, onFix }: { t: Track; cls?: string; size?: number; onRemove?: () => void; onFix?: () => void }) {
  // The button, while its menu is open beside it.
  const [from, setFrom] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        class={`b hv round sm ${cls}`}
        aria-label={`More for ${trackTitle(t)}`}
        aria-haspopup="menu"
        aria-expanded={!!from}
        onClick={(e) => {
          e.stopPropagation();
          setFrom(from ? null : e.currentTarget);
        }}
      >
        <Icon name="more" size={size} stroke={3} />
      </button>
      {from && <RowMenu t={t} from={from} onClose={() => setFrom(null)} onRemove={onRemove} onFix={onFix} />}
    </>
  );
}

function RowMenu({ t, from, onClose, onRemove, onFix }: { t: Track; from: HTMLElement; onClose: () => void; onRemove?: () => void; onFix?: () => void }) {
  // One level at a time: the menu, the playlists, or "Move out of music".
  const [sub, setSub] = useState<'menu' | 'playlist' | 'hide'>('menu');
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
    <FloatMenu
      from={from}
      onClose={onClose}
      head={
        <>
          <TrackCover t={t} size={48} />
          <span class="tt">
            <span class="tn">{trackTitle(t)}</span>
            <span class="ta">{trackArtist(t)}</span>
          </span>
        </>
      }
    >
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
            <button role="menuitem" class="b hv menu-i" onClick={act(() => moveOutOfMusic(t, k))}>
              {KIND_PHRASE[k]}
            </button>
          ))}
        </>
      )}
      {sub === 'menu' && (
        <>
          <SaveMenuItems t={t} act={act} />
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
          {onFix && (
            <button role="menuitem" class="b hv menu-i" onClick={act(onFix)}>{tr('bring.wrong')}</button>
          )}
          {onRemove && (
            <button role="menuitem" class="b hv menu-i" onClick={act(onRemove)}>Remove from this playlist</button>
          )}
          <div class="menu-sep" role="separator" />
          {trackTargets(t).map((a, _, all) => (
            <button key={a.name} role="menuitem" class="b hv menu-i" onClick={act(() => openArtist(a))}>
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
                <>
                  <button role="menuitem" class="b hv menu-i" aria-haspopup="dialog" onClick={act(() => (hideAsk.value = t))}>
                    Hide from library…
                  </button>
                  <button role="menuitem" class="b hv menu-i bad" aria-haspopup="dialog" onClick={act(() => askDeleteSong(t))}>
                    Delete song…
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
    </FloatMenu>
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

/** How many of `total` rows to draw, a few hundred more each time `end` comes near. */
export function useRows(total: number): { rows: number; end: RefObject<HTMLDivElement | null> | null } {
  const [rows, setRows] = useState(typeof IntersectionObserver === 'undefined' ? Infinity : ROWS);
  const end = useRef<HTMLDivElement>(null);
  const more = total > rows;
  useEffect(() => {
    if (!more || !end.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setRows((n) => n + ROWS), { rootMargin: '1200px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, rows]);
  return { rows, end: more ? end : null };
}

/** How long a list has to be to get a search. */
const FIND_FROM = 10;

/** The places of the songs with these words in their name, artist or album. */
export function songsWith(list: Track[], words: string): number[] {
  const want = fold(words).split(/\s+/).filter(Boolean);
  const out: number[] = [];
  list.forEach((t, i) => {
    const hay = want.length ? fold(`${trackTitle(t)} ${t.artist ?? ''} ${t.album ?? ''}`) : '';
    if (want.every((w) => hay.includes(w))) out.push(i);
  });
  return out;
}

export function TrackList({
  list,
  showAlbum = false,
  showCover = true,
  numbered = false,
  onRemove,
  onFix,
  play = (i) => playTracks(list, i),
  find = false,
}: {
  list: Track[];
  /** Has a search over a longer list, which stays in view while you scroll. */
  find?: boolean;
  showAlbum?: boolean;
  showCover?: boolean;
  numbered?: boolean;
  /** Shows "Remove from this playlist" in each row's menu. */
  onRemove?: (index: number) => void;
  /** "Wrong song?" in a row's menu, where there is one to choose. */
  onFix?: (index: number) => (() => void) | undefined;
  /** What pressing a song does, when it isn't playing the list from there. */
  play?: (index: number) => void;
}) {
  // A big library draws as you scroll; playing still queues the whole list.
  const [words, setWords] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => songsWith(list, words), [list, words]);
  const { rows, end } = useRows(shown.length);
  const cur = nowPlaying.value;
  if (!list.length) return <div class="empty-s">No songs here yet.</div>;
  const table = (
    <div class={`tracks${showAlbum ? ' with-album' : ''}`} role="table" aria-label="Songs">
      <div class="tr head" role="row">
        <span role="columnheader">#</span>
        <span role="columnheader">Title</span>
        {showAlbum && <span role="columnheader" class="c-album">Album</span>}
        <span role="columnheader" class="c-fmt">Format</span>
        <span role="columnheader" class="c-time">Time</span>
        <span />
      </div>
      {(end ? shown.slice(0, rows) : shown).map((i) => {
        const t = list[i];
        const isCur = cur?.id === t.id;
        return (
          <div
            class={`tr row${isCur ? ' cur' : ''}`}
            role="row"
            onDblClick={() => play(i)}
            onKeyDown={(e) => e.key === 'Enter' && play(i)}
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
              <button class="b rp" aria-label={`Play ${trackTitle(t)}`} onClick={() => play(i)}>
                <Icon name="play" size={13} fill />
              </button>
            </span>
            <span class="c-title" role="cell">
              {showCover && <TrackCover t={t} size={40} />}
              <span class="tt">
                <span class="tn" title={trackTitle(t)}>{trackTitle(t)}</span>
                <span class="ta">
                  <InstrumentalTag t={t} />
                  <TrackArtists t={t} />
                </span>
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
              <SaveIconButton t={t} />
            </span>
            <span class="c-time" role="cell">{fmtTime(t.duration_ms / 1000)}</span>
            <span class="c-more" role="cell">
              <SongMore t={t} onRemove={onRemove ? () => onRemove(i) : undefined} onFix={onFix?.(i)} />
            </span>
          </div>
        );
      })}
      {end && <div ref={end} aria-hidden="true" />}
    </div>
  );
  if (!find || list.length <= FIND_FROM) return table;
  return (
    <>
      <div class="list-find" ref={box}>
        <label class="as-find">
          <Icon name="search" size={14} />
          <input
            type="search"
            placeholder={tr('bring.missingFind')}
            aria-label={tr('bring.missingFind')}
            value={words}
            onInput={(e) => {
              setWords(e.currentTarget.value);
              // Far down the list, what's found starts under the search.
              const page = box.current?.closest('.content');
              const top = box.current?.nextElementSibling;
              if (page && top && top.getBoundingClientRect().top < page.getBoundingClientRect().top) top.scrollIntoView({ block: 'start' });
            }}
          />
        </label>
        {words.trim() && (
          <span class="sec-s" aria-live="polite">
            {shown.length ? `${shown.length.toLocaleString()} of ${plural(list.length, 'song')}` : 'No songs match.'}
          </span>
        )}
      </div>
      {table}
    </>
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
          <TrackArtists t={{ artist: a.album_artist, artist_id: a.album_artist_id, album_artist: null }} />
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
