// Home: tiles to get back to what you play, then sideways shelves of cards,
// laid out the same way whether you have one song or thousands. Shelves only
// appear when they have something in them, so Home fills up as the library
// grows. With no songs it shows where to add music.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Cover, TrackCover } from '../components/Cover';
import { ItemCard, Shelf, Tile, libItems } from '../components/LibItems';
import { TrackList } from '../components/Lists';
import { MusicSources } from '../components/MusicSources';
import { RewindCard } from '../components/Rewind';
import { NewFromFollowed } from '../components/Follow';
import { RecommendedFromYouTube } from '../components/Recommended';
import { suggestionTrack, type Station } from '../lib/api';
import { STARTER_GENRES, discoveryAllowed, genreMix, loadSuggestions, mixes, suggestions } from '../lib/discovery';
import { greeting, plural } from '../lib/format';
import { visibleTracks } from '../lib/library';
import { history } from '../lib/listening';
import { playsOf } from '../lib/discovery';
import { playTracks, shufflePlay } from '../lib/player';
import { subscriptions } from '../lib/podcasts';
import { favourites, playStation, radioAllowed, searchStations, stationImages } from '../lib/radio';
import { inDecoy } from '../lib/profiles';
import { homeTiles, jumpBackIn, libSize, sortItems, topArtists } from '../lib/shelves';
import { go, libraryLoaded, me, overlay, refreshLibrary, serverStatus } from '../lib/store';
import { NET_TEXT, netState } from '../lib/net';
import { EmptyDecoy, Loading, Offline } from './Library';

type Chip = 'all' | 'music' | 'podcasts' | 'radio';

function Hello() {
  const name = me.value?.name && me.value.name !== 'admin' ? `, ${me.value.name}` : '';
  return (
    <h1 class="hello">
      {greeting(new Date().getHours())}
      {name}
    </h1>
  );
}

export function Home() {
  const [chip, setChip] = useState<Chip>('all');
  if (!libraryLoaded.value) return serverStatus.value === 'checking' ? <Loading /> : <Offline />;
  const songs = visibleTracks.value;
  const size = libSize(songs.length);
  if (size === 'empty') return inDecoy.value ? <EmptyDecoy /> : <EmptyHome />;

  const pods = subscriptions.value;
  const stations = favourites.value;
  const chips: [Chip, string][] = [['all', 'All'], ['music', 'Music']];
  if (pods.length) chips.push(['podcasts', 'Podcasts']);
  if (stations.length) chips.push(['radio', 'Radio']);
  const show = (c: Chip) => chip === 'all' || chip === c;
  const items = libItems.value;
  const tiles = homeTiles(items, 8);

  return (
    <div class="page home">
      <div class="home-glow" aria-hidden="true" />
      <Hello />
      <NetBanner />
      <div class="home-bar">
        <div class="chips" role="group" aria-label="Show on Home">
          {chips.map(([c, label]) => (
            <button class={`b chip-b${chip === c ? ' on' : ''}`} aria-pressed={chip === c} onClick={() => setChip(c)}>
              {label}
            </button>
          ))}
        </div>
        <button class="b btn sm" onClick={() => shufflePlay(songs)}>
          <Icon name="shuffle" size={14} /> Shuffle all {plural(songs.length, 'song')}
        </button>
      </div>
      {show('music') && tiles.length > 0 && (
        <div class={`tiles n${Math.min(tiles.length, 8)}`}>
          {tiles.map((x) => (
            <Tile x={x} key={x.key} />
          ))}
        </div>
      )}
      {show('music') && <Shelves />}
      {show('podcasts') && pods.length > 0 && (
        <Shelf title="Your podcasts" onAll={() => go({ name: 'podcasts' })}>
          {pods.map((p) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => go({ name: 'podcast', feed: p.feed })}>
                <span class="card-art">
                  <Cover trackId={null} seed={p.title} radius={8} />
                </span>
                <span class="card-t">{p.title}</span>
                <span class="card-s">{p.author ?? 'Podcast'}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
      {show('radio') && stations.length > 0 && (
        <Shelf title="Your stations" onAll={() => go({ name: 'radio' })}>
          {stations.map((s) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => void playStation(s)} aria-label={`Play ${s.name}`}>
                <span class="card-art">
                  <Cover src={stationImages.value[s.uuid] ?? null} trackId={null} seed={s.name} radius={8} />
                </span>
                <span class="card-t">{s.name}</span>
                <span class="card-s">{s.tags.slice(0, 2).join(', ') || s.country || 'Radio'}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
      {/* Decoy mode shows only its chosen albums, so it never lists the real folders. */}
      {chip === 'all' && !inDecoy.value && (
        <section>
          <div class="sec-h">
            <h2>{size === 'many' ? 'Where your music comes from' : 'Add more music'}</h2>
          </div>
          {size !== 'many' && <p class="sec-lead">Home fills up with more shelves as your library grows.</p>}
          <MusicSources variant="compact" />
          <button class="b btn" onClick={() => (overlay.value = 'addmusic')}>
            <span aria-hidden="true">+</span> More ways to add music
          </button>
        </section>
      )}
    </div>
  );
}

/** No internet, or the server out of reach: says what still works, and that it comes back on its own. */
export function NetBanner() {
  const st = netState.value;
  if (st === 'ok') return null;
  return (
    <div class={`net-banner ${st}`} role="status">
      <span>{NET_TEXT[st]}</span>
      <button class="b btn sm" onClick={() => void refreshLibrary()}>
        Try again
      </button>
    </div>
  );
}

function MadeForYou() {
  const list = mixes.value;
  if (!list.length) return null;
  return (
    <Shelf title="Made for you" sub={discoveryAllowed.value ? "Mixes from what you play, with a few songs you don't have yet" : 'Mixes from what you play'}>
      {list.map((m) => (
        <div class="card shelf-card">
          <button class="b card-main" onClick={() => playTracks(m.tracks)} aria-label={`Play ${m.name}`}>
            <span class="card-art mix-art">
              {m.tracks.slice(0, 4).map((t) => (
                <TrackCover t={t} radius={0} />
              ))}
            </span>
            <span class="card-t">{m.name}</span>
            <span class="card-s">{m.sub}</span>
            {m.newToYou > 0 && <span class="tag new">{m.newToYou} new to you</span>}
          </button>
        </div>
      ))}
    </Shelf>
  );
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function NewToYou() {
  useEffect(() => void loadSuggestions(), [discoveryAllowed.value]);
  if (!discoveryAllowed.value || !suggestions.value.length) return null;
  const list = suggestions.value.map(suggestionTrack);
  return (
    <section>
      <div class="sec-h">
        <h2>{WEEKDAYS[new Date().getDay()]} drops picked for you</h2>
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

/** Shelves of what you played, mixes, what's new and your artists; each one shows up once it has a card. */
function Shelves() {
  const items = libItems.value;
  const back = jumpBackIn(items, 14);
  const added = sortItems(items.filter((x) => x.kind === 'album' || x.kind === 'song'), 'added').slice(0, 14);
  const artists = topArtists(items, history.value, visibleTracks.value, 14);
  const lists = items.filter((x) => x.kind === 'playlist' || (x.kind === 'liked' && x.count > 0));
  const songs = visibleTracks.value;
  // Your songs: the ones you play most, then the newest, each with a heart.
  const yours = [...songs].sort((a, b) => (playsOf(b) - playsOf(a)) || b.id - a.id).slice(0, 8);
  // Music from your top artists: needs some listening and more than one artist.
  const topNames = history.value.length ? artists.slice(0, 3).map((a) => a.title) : [];
  const fromTop = topNames.length >= 2 ? songs.filter((t) => topNames.includes(t.artist ?? t.album_artist ?? '')).sort((a, b) => playsOf(b) - playsOf(a)).slice(0, 14) : [];
  // New releases from an artist you play: suggestions by that same artist.
  const fresh = discoveryAllowed.value ? suggestions.value.map(suggestionTrack) : [];
  const relArtist = artists.map((a) => a.title).find((n) => fresh.some((t) => t.artist === n));
  const releases = relArtist ? fresh.filter((t) => t.artist === relArtist) : [];
  return (
    <>
      <RewindCard />
      <section>
        <div class="sec-h">
          <h2>Your songs</h2>
          {songs.length > yours.length && (
            <button class="b lnk see" onClick={() => go({ name: 'songs' })}>
              Show all
            </button>
          )}
        </div>
        <TrackList list={yours} />
      </section>
      <NewFromFollowed />
      {back.length > 0 && (
        <Shelf title="Jump back in" sub="What you played lately">
          {back.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
      <MadeForYou />
      <RecommendedFromYouTube />
      {added.length > 0 && (
        <Shelf title="Recently added" onAll={() => go({ name: 'library' })}>
          {added.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
      {lists.length > 0 && (
        <Shelf title="Your playlists" onAll={() => go({ name: 'library', filter: 'playlists' })}>
          {lists.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
      {artists.length > 0 && (
        <Shelf title={history.value.length ? 'Your top artists' : 'Your artists'} round onAll={() => go({ name: 'artists' })}>
          {artists.map((x) => (
            <ItemCard x={x} key={x.key} sub={`Artist · ${plural(x.count, 'song')}`} />
          ))}
        </Shelf>
      )}
      {releases.length > 0 && (
        <Shelf title={`New releases from ${relArtist}`} sub="Free to play, through your server">
          {releases.map((t, i) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => playTracks(releases, i)} aria-label={`Play ${t.title}`}>
                <span class="card-art">
                  <TrackCover t={t} radius={8} />
                </span>
                <span class="card-t">{t.title}</span>
                <span class="card-s">{t.external?.source ?? 'Free'}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
      {fromTop.length > 0 && (
        <Shelf title="Music from your top artists" sub={topNames.join(', ')}>
          {fromTop.map((t, i) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => playTracks(fromTop, i)} aria-label={`Play ${t.title}`}>
                <span class="card-art">
                  <TrackCover t={t} radius={8} />
                </span>
                <span class="card-t">{t.title}</span>
                <span class="card-s">{t.artist}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
      <NewToYou />
    </>
  );
}

const GENRE_LOOK: Record<string, [string, string]> = {
  pop: ['Pop', '#E8115B'],
  electronic: ['Electronic', '#7A5CFF'],
  folk: ['Folk', '#B06239'],
  jazz: ['Jazz', '#1E3264'],
  'hip hop': ['Hip hop', '#BA5D07'],
  rock: ['Rock', '#E91429'],
  ambient: ['Ambient', '#148A08'],
  classical: ['Classical', '#8D67AB'],
};

/**
 * No songs yet: still a Home to explore, like a streaming app's. Free songs to
 * play (Openverse), genres to dip into, popular radio, and how to add music.
 */
function EmptyHome() {
  const [stations, setStations] = useState<Station[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => void loadSuggestions(), [discoveryAllowed.value]);
  useEffect(() => {
    if (!radioAllowed.value) return;
    searchStations({}).then((s) => setStations(s.slice(0, 14)), () => setStations([]));
  }, [radioAllowed.value]);
  const free = discoveryAllowed.value ? suggestions.value.map(suggestionTrack) : [];
  const pods = subscriptions.value;
  const playGenre = async (g: string) => {
    setBusy(g);
    try {
      const list = await genreMix(g);
      if (list.length) playTracks(list);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div class="page home">
      <div class="home-glow" aria-hidden="true" />
      <Hello />
      <section class="start-card">
        <div class="start-text">
          <div class="eyebrow">Your library is empty</div>
          <h2>Bring your music in</h2>
          <p class="muted">Add the folder you keep music in, or put songs in one of these. Home fills up with your albums, artists and mixes as you do.</p>
        </div>
        <MusicSources variant="compact" />
      </section>
      {free.length > 0 && (
        <Shelf title="Free songs to start with" sub="Creative Commons music from Openverse, through your server">
          {free.map((t, i) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => playTracks(free, i)} aria-label={`Play ${t.title}`}>
                <span class="card-art">
                  <TrackCover t={t} radius={8} />
                </span>
                <span class="card-t">{t.title}</span>
                <span class="card-s">{t.artist}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
      {discoveryAllowed.value && (
        <section>
          <div class="sec-h">
            <h2>Browse by genre</h2>
            <span class="sec-s">Plays free songs in that genre</span>
          </div>
          <div class="genre-grid">
            {STARTER_GENRES.map((g) => {
              const [label, color] = GENRE_LOOK[g] ?? [g, '#555'];
              return (
                <button class="b genre-card" style={{ background: color }} onClick={() => void playGenre(g)} disabled={busy === g} aria-label={`Play free ${label} songs`}>
                  <span>{label}</span>
                  {busy === g ? <span class="genre-busy">…</span> : <Icon name="play" size={18} fill />}
                </button>
              );
            })}
          </div>
        </section>
      )}
      {stations.length > 0 && (
        <Shelf title="Popular radio" onAll={() => go({ name: 'radio' })}>
          {stations.map((s) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => void playStation(s)} aria-label={`Play ${s.name}`}>
                <span class="card-art">
                  <Cover src={stationImages.value[s.uuid] ?? s.image} trackId={null} seed={s.name} radius={8} />
                </span>
                <span class="card-t">{s.name}</span>
                <span class="card-s">{s.tags.slice(0, 2).join(', ') || s.country || 'Radio'}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
      {pods.length > 0 && (
        <Shelf title="Your podcasts" onAll={() => go({ name: 'podcasts' })}>
          {pods.map((p) => (
            <div class="card shelf-card">
              <button class="b card-main" onClick={() => go({ name: 'podcast', feed: p.feed })}>
                <span class="card-art">
                  <Cover trackId={null} seed={p.title} radius={8} />
                </span>
                <span class="card-t">{p.title}</span>
                <span class="card-s">{p.author ?? 'Podcast'}</span>
              </button>
            </div>
          ))}
        </Shelf>
      )}
    </div>
  );
}
