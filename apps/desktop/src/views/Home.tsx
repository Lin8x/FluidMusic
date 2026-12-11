// Home: tiles to get back to what you play, then shelves of cards. It grows
// with the library: nothing (add music), one song (that song, big), a few
// songs (all of them, listed) or many (shelves).
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Cover, TrackCover } from '../components/Cover';
import { LikeButton, TrackList } from '../components/Lists';
import { ItemCard, Shelf, Tile, libItems } from '../components/LibItems';
import { MusicSources } from '../components/MusicSources';
import { RewindCard } from '../components/Rewind';
import { suggestionTrack } from '../lib/api';
import { discoveryAllowed, loadSuggestions, mixes, suggestions } from '../lib/discovery';
import { greeting, plural, trackArtist, trackTitle } from '../lib/format';
import { visibleTracks } from '../lib/library';
import { history } from '../lib/listening';
import { nowPlaying, playTracks, playing, shufflePlay, toggle } from '../lib/player';
import { subscriptions } from '../lib/podcasts';
import { favourites, playStation, stationImages } from '../lib/radio';
import { inDecoy } from '../lib/profiles';
import { homeTiles, jumpBackIn, libSize, sortItems, topArtists } from '../lib/shelves';
import { go, libraryLoaded, me, serverStatus } from '../lib/store';
import { EmptyDecoy, EmptyLibrary, Loading, Offline } from './Library';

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
  if (size === 'empty') return inDecoy.value ? <EmptyDecoy /> : <EmptyLibrary />;
  if (size === 'one') return <OneSong />;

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
      {show('music') && (size === 'few' ? <FewShelves /> : <ManyShelves />)}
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
            <h2>{size === 'few' ? 'Add more music' : 'Where your music comes from'}</h2>
            {size === 'few' && <span class="sec-s">Home fills up with shelves as your library grows</span>}
          </div>
          <MusicSources variant="compact" />
        </section>
      )}
    </div>
  );
}

/** One song: show it big, with a way to add more. */
function OneSong() {
  const t = visibleTracks.value[0];
  const here = nowPlaying.value?.id === t.id;
  const oneAlbum = libItems.value.filter((x) => x.kind === 'album');
  return (
    <div class="page home">
      <div class="home-glow" aria-hidden="true" />
      <Hello />
      <div class="spot">
        <div class="spot-art">
          <TrackCover t={t} radius={12} />
        </div>
        <div class="spot-info">
          <div class="eyebrow">Your first song</div>
          <h2 class="spot-t">{trackTitle(t)}</h2>
          <div class="spot-a">
            {trackArtist(t)}
            {t.album ? ` · ${t.album}` : ''}
          </div>
          <div class="row-btns">
            <button class="b btn primary" onClick={() => (here ? toggle() : playTracks([t]))}>
              <Icon name={here && playing.value ? 'pause' : 'play'} size={15} fill /> {here && playing.value ? 'Pause' : 'Play'}
            </button>
            <LikeButton t={t} size={18} />
          </div>
          <p class="muted spot-note">Home fills up as you add music: your albums, artists and mixes show up here on their own.</p>
        </div>
      </div>
      {oneAlbum.length > 0 && (
        <Shelf title={oneAlbum[0].sub.startsWith('Single') ? 'Your single' : 'Your album'} onAll={() => go({ name: 'albums' })}>
          {oneAlbum.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
      {!inDecoy.value && (
        <section>
          <div class="sec-h">
            <h2>Add more music</h2>
          </div>
          <MusicSources variant="empty" />
        </section>
      )}
    </div>
  );
}

/** A few songs: list them all, then their albums and artists if there's more than one. */
function FewShelves() {
  const songs = visibleTracks.value;
  const items = libItems.value;
  const albums = sortItems(items.filter((x) => x.kind === 'album'), 'added');
  const artists = items.filter((x) => x.kind === 'artist');
  return (
    <>
      <section>
        <div class="sec-h">
          <h2>Your songs</h2>
          <span class="sec-s">{plural(songs.length, 'song')}</span>
        </div>
        <TrackList list={[...songs].sort((a, b) => b.id - a.id)} showAlbum={albums.length > 0} />
      </section>
      {albums.length > 0 && (
        <Shelf title={albums.length > 1 ? 'Your albums' : 'Your album'} onAll={() => go({ name: 'albums' })}>
          {albums.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
      {artists.length > 1 && (
        <Shelf title="Your artists" round onAll={() => go({ name: 'artists' })}>
          {artists.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
    </>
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

/** A big library: shelves of what you played, mixes, what's new and your artists. */
function ManyShelves() {
  const items = libItems.value;
  const back = jumpBackIn(items, 14);
  const added = sortItems(items.filter((x) => x.kind === 'album' || x.kind === 'song'), 'added').slice(0, 14);
  const artists = topArtists(items, history.value, visibleTracks.value, 14);
  return (
    <>
      <RewindCard />
      {back.length > 0 && (
        <Shelf title="Jump back in" sub="What you played lately">
          {back.map((x) => (
            <ItemCard x={x} key={x.key} />
          ))}
        </Shelf>
      )}
      <MadeForYou />
      {added.length > 0 && (
        <Shelf title="Recently added" onAll={() => go({ name: 'library' })}>
          {added.map((x) => (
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
      <NewToYou />
    </>
  );
}
