import { DownloadButton } from '../components/DownloadButton';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { AlbumGrid, ArtistGrid, TrackList } from '../components/Lists';
import type { AlbumDetail, ArtistDetail, SearchResults } from '../lib/api';
import { fmtFormat, fmtLength, greeting, plural } from '../lib/format';
import { jumpTo, nowPlaying, playTracks, queue, removeFromQueue, shufflePlay } from '../lib/player';
import { upNext } from '../lib/queue';
import { api, conn, go, isOnDevice, libraryLoaded, me, serverStatus } from '../lib/store';
import { albumVisible, filterAlbums, filterSearch, filterTracks, visibleAlbums, visibleArtists, visibleTracks } from '../lib/library';
import { inDecoy } from '../lib/profiles';
import { discoveryAllowed, loadSuggestions, mixes, suggestions } from '../lib/discovery';
import { suggestionTrack } from '../lib/api';
import { TrackCover } from '../components/Cover';
import { RewindCard } from '../components/Rewind';
import { MusicSources } from '../components/MusicSources';

function useCoverForArtist() {
  return useMemo(() => {
    const m = new Map<number, number>();
    for (const a of visibleAlbums.value) if (a.album_artist_id != null && a.cover_track_id != null && !m.has(a.album_artist_id)) m.set(a.album_artist_id, a.cover_track_id);
    for (const t of visibleTracks.value) if (t.artist_id != null && !m.has(t.artist_id)) m.set(t.artist_id, t.id);
    return (id: number) => m.get(id) ?? null;
  }, [visibleAlbums.value, visibleTracks.value]);
}

function Loading() {
  return (
    <div class="page">
      <div class="skel h1" />
      <div class="grid">
        {Array.from({ length: 8 }, () => (
          <div class="skel card-skel" />
        ))}
      </div>
    </div>
  );
}

function MadeForYou() {
  const list = mixes.value;
  if (!list.length) return null;
  return (
    <section>
      <div class="sec-h">
        <h2>Made for you</h2>
        <span class="sec-s">Mixes from what you play{discoveryAllowed.value ? ", with a few songs you don't have yet" : ''}</span>
      </div>
      <div class="mixes">
        {list.map((m) => (
          <button class="b mix" onClick={() => playTracks(m.tracks)} aria-label={`Play ${m.name}`}>
            <span class="mix-art">
              {m.tracks.slice(0, 4).map((t) => (
                <TrackCover t={t} radius={0} />
              ))}
            </span>
            <span class="mix-t">{m.name}</span>
            <span class="mix-s">{m.sub}</span>
            {m.newToYou > 0 && <span class="tag new">{m.newToYou} new to you</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

function NewToYou() {
  useEffect(() => void loadSuggestions(), [discoveryAllowed.value]);
  if (!discoveryAllowed.value || !suggestions.value.length) return null;
  const list = suggestions.value.map(suggestionTrack);
  return (
    <section>
      <div class="sec-h">
        <h2>New to you</h2>
        <span class="sec-s">Free and Creative Commons songs from Openverse, through your server</span>
      </div>
      <div class="newlist">
        {list.slice(0, 8).map((t, i) => (
          <button class="b hv new-i" onClick={() => playTracks(list, i)}>
            <TrackCover t={t} size={48} />
            <span class="tt">
              <span class="tn">{t.title}</span>
              <span class="ta">
                {t.artist} · {t.external!.source} · {t.external!.license}
              </span>
              <span class="ta">{t.external!.because}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Home() {
  if (!libraryLoaded.value) return serverStatus.value === 'checking' ? <Loading /> : <Offline />;
  const al = visibleAlbums.value;
  const recent = [...al].sort((a, b) => b.id - a.id);
  const quick = recent.slice(0, 6);
  const name = me.value?.name && me.value.name !== 'admin' ? `, ${me.value.name}` : '';
  if (!al.length && !visibleTracks.value.length) return inDecoy.value ? <EmptyDecoy /> : <EmptyLibrary />;
  return (
    <div class="page">
      <h1 class="hello">
        {greeting(new Date().getHours())}
        {name}
      </h1>
      <div class="quick">
        {quick.map((a) => (
          <button class="b hv quick-i" onClick={() => go({ name: 'album', id: a.id })}>
            <Cover trackId={a.cover_track_id} seed={a.title} size={56} radius={0} />
            <span>{a.title}</span>
          </button>
        ))}
      </div>
      <RewindCard />
      <MadeForYou />
      <NewToYou />
      <section>
        <div class="sec-h">
          <h2>Recently added</h2>
          <button class="b lnk see" onClick={() => go({ name: 'albums' })}>
            See all
          </button>
        </div>
        <AlbumGrid list={recent.slice(0, 12)} />
      </section>
      <section>
        <div class="sec-h">
          <h2>Jump back in</h2>
          <span class="sec-s">
            {plural(visibleTracks.value.length, 'song')} {isOnDevice(conn.value) ? 'in your library' : 'on your server'}
          </span>
        </div>
        <div class="row-btns">
          <button class="b btn primary" onClick={() => shufflePlay(visibleTracks.value)} disabled={!visibleTracks.value.length}>
            <Icon name="shuffle" size={16} /> Shuffle everything
          </button>
          <button class="b btn" onClick={() => go({ name: 'songs' })}>
            All songs
          </button>
        </div>
      </section>
      {/* Decoy mode shows only its chosen albums, so it never lists the real folders. */}
      {!inDecoy.value && (
        <section>
          <div class="sec-h">
            <h2>Where your music comes from</h2>
          </div>
          <MusicSources variant="compact" />
        </section>
      )}
    </div>
  );
}

function EmptyDecoy() {
  return (
    <div class="page center-msg">
      <h1>Nothing here yet</h1>
      <p class="muted">Add some music to get started.</p>
    </div>
  );
}

function EmptyLibrary() {
  return (
    <div class="page empty-lib">
      <div class="empty-art" aria-hidden="true">
        <Icon name="folder" size={34} />
      </div>
      <h1>No music yet</h1>
      <p class="muted">
        FluidMusic shows the songs in the folders below. Add the folder where you keep your music, or put music files in
        one of these. New songs show up on their own.
      </p>
      <MusicSources variant="empty" />
    </div>
  );
}

function Offline() {
  const denied = serverStatus.value === 'denied';
  return (
    <div class="page center-msg">
      <h1>{denied ? 'Sign in to your server again' : "Can't reach your server"}</h1>
      <p class="muted">
        {denied
          ? 'The server no longer accepts this device’s token. It may have been revoked.'
          : 'Check that the server is running and that this device is on the same network or VPN.'}
      </p>
      <button class="b btn primary" onClick={() => go({ name: 'settings', section: 'server' })}>
        Server settings
      </button>
    </div>
  );
}

export function Search({ q }: { q?: string }) {
  const [res, setRes] = useState<SearchResults | null>(null);
  const query = (q ?? '').trim();
  useEffect(() => {
    if (!query) {
      setRes(null);
      return;
    }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.value?.search(query, 30);
        if (live && r) setRes(filterSearch(r));
      } catch {
        if (live) setRes({ tracks: [], albums: [], artists: [] });
      }
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);
  const coverFor = useCoverForArtist();
  if (!query) {
    return (
      <div class="page">
        <h1>Search</h1>
        <p class="muted">Find songs, albums and artists on your server. Press / to search from anywhere.</p>
        <div class="sec-h">
          <h2>Browse</h2>
        </div>
        <div class="row-btns">
          <button class="b btn" onClick={() => go({ name: 'albums' })}>Albums</button>
          <button class="b btn" onClick={() => go({ name: 'artists' })}>Artists</button>
          <button class="b btn" onClick={() => go({ name: 'songs' })}>Songs</button>
        </div>
      </div>
    );
  }
  if (!res) return <div class="page muted">Searching…</div>;
  const none = !res.tracks.length && !res.albums.length && !res.artists.length;
  return (
    <div class="page">
      <h1>Results for “{query}”</h1>
      {none && <p class="muted">No songs, albums or artists match. Check the spelling or try fewer words.</p>}
      {res.tracks.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Songs</h2>
          </div>
          <TrackList list={res.tracks.slice(0, 10)} showAlbum />
        </section>
      )}
      {res.albums.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Albums</h2>
          </div>
          <AlbumGrid list={res.albums} />
        </section>
      )}
      {res.artists.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Artists</h2>
          </div>
          <ArtistGrid list={res.artists} coverFor={coverFor} />
        </section>
      )}
    </div>
  );
}

type Sort = 'Recently added' | 'Title' | 'Artist' | 'Year';

export function Albums() {
  const [sort, setSort] = useState<Sort>('Recently added');
  if (!libraryLoaded.value) return <Loading />;
  const list = [...visibleAlbums.value].sort((a, b) =>
    sort === 'Title'
      ? a.title.localeCompare(b.title)
      : sort === 'Artist'
        ? (a.album_artist ?? '').localeCompare(b.album_artist ?? '') || a.title.localeCompare(b.title)
        : sort === 'Year'
          ? (b.year ?? 0) - (a.year ?? 0)
          : b.id - a.id,
  );
  return (
    <div class="page">
      <div class="page-h">
        <h1>Albums</h1>
        <div class="seg" role="group" aria-label="Sort albums">
          {(['Recently added', 'Title', 'Artist', 'Year'] as Sort[]).map((s) => (
            <button class={`b seg-i${sort === s ? ' on' : ''}`} aria-pressed={sort === s} onClick={() => setSort(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
      <AlbumGrid list={list} />
    </div>
  );
}

export function AlbumPage({ id }: { id: number }) {
  const [d, setD] = useState<AlbumDetail | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    setD(null);
    setErr(false);
    if (!albumVisible(id)) {
      setErr(true);
      return;
    }
    api.value?.album(id).then(setD, () => setErr(true));
  }, [id, inDecoy.value]);
  if (err) return <div class="page center-msg"><h1>Album not found</h1><p class="muted">It may have been removed from the server.</p></div>;
  if (!d) return <Loading />;
  const a = d.album;
  const first = d.tracks[0];
  const genre = d.tracks.find((t) => t.genre)?.genre;
  const formats = [...new Set(d.tracks.map((t) => fmtFormat(t)))];
  return (
    <div class="page">
      <div class="hero">
        <div class="hero-art">
          <Cover trackId={a.cover_track_id} seed={a.title} radius={10} />
        </div>
        <div class="hero-info">
          <div class="eyebrow">Album</div>
          <h1 class="hero-t">{a.title}</h1>
          {a.album_artist_id != null ? (
            <button class="b lnk hero-a" onClick={() => go({ name: 'artist', id: a.album_artist_id! })}>
              {a.album_artist}
            </button>
          ) : (
            <div class="hero-a">{a.album_artist ?? 'Unknown artist'}</div>
          )}
          <div class="hero-m">
            {[a.year, genre, `${plural(a.track_count, 'song')}, ${fmtLength(a.duration_ms)}`].filter(Boolean).join(' · ')}
          </div>
          <div class="tags">
            {formats.slice(0, 3).map((f) => (
              <span class="tag">{f}</span>
            ))}
          </div>
          <div class="row-btns">
            <button class="b btn primary" onClick={() => playTracks(d.tracks)} disabled={!first}>
              <Icon name="play" size={15} fill /> Play
            </button>
            <button class="b btn" onClick={() => shufflePlay(d.tracks)} disabled={!first}>
              Shuffle
            </button>
            <DownloadButton list={d.tracks} />
          </div>
        </div>
      </div>
      <TrackList list={d.tracks} numbered showCover={false} />
    </div>
  );
}

export function Artists() {
  const coverFor = useCoverForArtist();
  if (!libraryLoaded.value) return <Loading />;
  return (
    <div class="page">
      <h1>Artists</h1>
      <ArtistGrid list={visibleArtists.value} coverFor={coverFor} />
    </div>
  );
}

export function ArtistPage({ id }: { id: number }) {
  const [d, setD] = useState<ArtistDetail | null>(null);
  const [err, setErr] = useState(false);
  const coverFor = useCoverForArtist();
  useEffect(() => {
    setD(null);
    setErr(false);
    api.value?.artist(id).then(
      (r) => {
        const tracks = filterTracks(r.tracks);
        const albums = filterAlbums(r.albums);
        if (!tracks.length && !albums.length) setErr(true);
        else setD({ ...r, tracks, albums });
      },
      () => setErr(true),
    );
  }, [id, inDecoy.value]);
  if (err) return <div class="page center-msg"><h1>Artist not found</h1></div>;
  if (!d) return <Loading />;
  const appearsOn = visibleAlbums.value.filter(
    (al) => al.album_artist_id !== id && d.tracks.some((t) => t.album_id === al.id),
  );
  return (
    <div class="page">
      <div class="hero">
        <div class="hero-art round">
          <Cover trackId={coverFor(id)} seed={d.artist.name} round />
        </div>
        <div class="hero-info">
          <div class="eyebrow">Artist</div>
          <h1 class="hero-t">{d.artist.name}</h1>
          <div class="hero-m">
            {plural(d.albums.length, 'album')} · {plural(d.tracks.length, 'song')}
          </div>
          <div class="row-btns">
            <button class="b btn primary" onClick={() => playTracks(d.tracks)} disabled={!d.tracks.length}>
              <Icon name="play" size={15} fill /> Play
            </button>
            <button class="b btn" onClick={() => shufflePlay(d.tracks)} disabled={!d.tracks.length}>
              Shuffle
            </button>
            <DownloadButton list={d.tracks} />
          </div>
        </div>
      </div>
      {d.tracks.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Songs</h2>
          </div>
          <TrackList list={d.tracks.slice(0, 10)} showAlbum />
        </section>
      )}
      {d.albums.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Albums</h2>
          </div>
          <AlbumGrid list={d.albums} />
        </section>
      )}
      {appearsOn.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Appears on</h2>
          </div>
          <AlbumGrid list={appearsOn} />
        </section>
      )}
    </div>
  );
}

export function Songs() {
  if (!libraryLoaded.value) return <Loading />;
  const list = visibleTracks.value;
  return (
    <div class="page">
      <div class="page-h">
        <h1>Songs</h1>
        <div class="row-btns">
          <button class="b btn primary" onClick={() => playTracks(list)} disabled={!list.length}>
            <Icon name="play" size={15} fill /> Play
          </button>
          <button class="b btn" onClick={() => shufflePlay(list)} disabled={!list.length}>
            Shuffle
          </button>
        </div>
      </div>
      <p class="muted">{plural(list.length, 'song')}</p>
      <TrackList list={list} showAlbum />
    </div>
  );
}

export function QueuePage() {
  const cur = nowPlaying.value;
  const next = upNext(queue.value);
  return (
    <div class="page">
      <h1>Queue</h1>
      {!cur && <p class="muted">Nothing is playing. Play an album or a song and it shows up here.</p>}
      {cur && (
        <section>
          <div class="sec-h">
            <h2>Now playing</h2>
          </div>
          <TrackList list={[cur]} />
        </section>
      )}
      {next.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Next up</h2>
            <span class="sec-s">{plural(next.length, 'song')}</span>
          </div>
          <div class="qlist">
            {next.map((t, i) => (
              <div class="qrow">
                <button class="b hv qmain" onClick={() => jumpTo(i)}>
                  <TrackCover t={t} size={36} />
                  <span class="tt">
                    <span class="tn">{t.title ?? 'Unknown song'}</span>
                    <span class="ta">{t.artist ?? 'Unknown artist'}</span>
                  </span>
                </button>
                <button class="b hv round sm" aria-label={`Remove ${t.title} from the queue`} onClick={() => removeFromQueue(i)}>
                  <Icon name="close" size={14} stroke={2.4} />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
