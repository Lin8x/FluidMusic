// Home: tiles to get back to what you play, then shelves of cards. The same
// layout from one song to thousands: each shelf shows what the library has,
// and a shelf with nothing in it is left out.
import { useEffect, useState } from 'preact/hooks';
import { Icon, type IconName } from '../components/Icon';
import { Cover, TrackCover } from '../components/Cover';
import { ItemCard, Shelf, Tile, libItems } from '../components/LibItems';
import { MusicSources } from '../components/MusicSources';
import { RewindCard } from '../components/Rewind';
import { suggestionTrack } from '../lib/api';
import { discoveryAllowed, loadSuggestions, mixes, suggestions } from '../lib/discovery';
import { greeting, plural } from '../lib/format';
import { visibleTracks } from '../lib/library';
import { history } from '../lib/listening';
import { playTracks, shufflePlay } from '../lib/player';
import { subscriptions } from '../lib/podcasts';
import { GENRES, favourites, playStation, radioAllowed, searchStations, stationImages } from '../lib/radio';
import { inDecoy } from '../lib/profiles';
import { homeTiles, jumpBackIn, libSize, sortItems, topArtists } from '../lib/shelves';
import { go, libraryLoaded, me, serverStatus } from '../lib/store';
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
  // Decoy mode shows only its chosen albums, so an empty decoy stays plain.
  if (size === 'empty' && inDecoy.value) return <EmptyDecoy />;
  const empty = size === 'empty';

  const pods = subscriptions.value;
  const stations = favourites.value;
  const chips: [Chip, string][] = [
    ['all', 'All'],
    ['music', 'Music'],
  ];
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
        {!empty && (
          <button class="b btn sm" onClick={() => shufflePlay(songs)}>
            <Icon name="shuffle" size={14} /> {songs.length > 1 ? `Shuffle all ${plural(songs.length, 'song')}` : 'Shuffle'}
          </button>
        )}
      </div>
      {show('music') && empty && <StartHere />}
      {show('music') && !empty && tiles.length > 0 && (
        <div class={`tiles n${Math.min(tiles.length, 8)}`}>
          {tiles.map((x) => (
            <Tile x={x} key={x.key} />
          ))}
        </div>
      )}
      {show('music') && !empty && <Shelves />}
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
      {chip === 'all' && !inDecoy.value && !empty && (
        <section>
          <div class="sec-h">
            <h2>{size === 'many' ? 'Where your music comes from' : 'Add more music'}</h2>
            {size !== 'many' && <span class="sec-s">Home fills up as your library grows</span>}
          </div>
          <MusicSources variant="compact" />
        </section>
      )}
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
            {/* Four covers need four songs; a smaller mix shows its first cover whole. */}
            {m.tracks.length >= 4 ? (
              <span class="card-art mix-art">
                {m.tracks.slice(0, 4).map((t) => (
                  <TrackCover t={t} radius={0} />
                ))}
              </span>
            ) : (
              <span class="card-art">
                <TrackCover t={m.tracks[0]} radius={8} />
              </span>
            )}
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

/** Shelves of what you played, mixes, what's new and your artists, at any library size. */
function Shelves() {
  const items = libItems.value;
  const back = jumpBackIn(items, 14);
  const added = sortItems(
    items.filter((x) => x.kind === 'album' || x.kind === 'song'),
    'added',
  ).slice(0, 14);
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
      {libSize(visibleTracks.value.length) !== 'many' && <RadioToTry />}
    </>
  );
}

/**
 * No songs yet: still a full Home. Ways in at the top, radio and free songs to
 * try, and where to add your own music.
 */
function StartHere() {
  const starts: [IconName, string, () => void][] = [
    ['folder', 'Add your music', () => document.getElementById('home-add')?.scrollIntoView({ behavior: 'smooth' })],
    ['search', 'Search', () => go({ name: 'search' })],
    ['radio', 'Live radio', () => go({ name: 'radio' })],
    ['podcast', 'Podcasts', () => go({ name: 'podcasts' })],
  ];
  return (
    <>
      <div class="tiles n4">
        {starts.map(([icon, label, run]) => (
          <div class="tile">
            <button class="b tile-main" onClick={run}>
              <span class="tile-ic" aria-hidden="true">
                <Icon name={icon} size={24} />
              </span>
              <span class="tile-t">{label}</span>
            </button>
          </div>
        ))}
      </div>
      <section id="home-add">
        <div class="sec-h">
          <h2>Add your music</h2>
          <span class="sec-s">Home fills up with your albums, artists and mixes as soon as there's a song</span>
        </div>
        <MusicSources variant="empty" />
      </section>
      <RadioToTry />
      <NewToYou />
    </>
  );
}

/** Live radio by genre: a tap plays the top station for it. Fills out a small Home. */
function RadioToTry() {
  const [busy, setBusy] = useState<string | null>(null);
  const tune = async (tag: string) => {
    setBusy(tag);
    try {
      const [first] = await searchStations({ tag });
      if (first) await playStation(first);
    } finally {
      setBusy(null);
    }
  };
  if (!radioAllowed.value) return null;
  return (
    <Shelf title="Radio to try" sub="Live stations, one tap to play">
      {GENRES.map(([name, tag]) => (
        <div class="card shelf-card">
          <button class="b card-main" onClick={() => void tune(tag)} aria-label={`Play ${name} radio`} disabled={busy === tag}>
            <span class="card-art">
              <Cover trackId={null} seed={name + ' radio'} radius={8} />
            </span>
            <span class="card-t">{name}</span>
            <span class="card-s">{busy === tag ? 'Tuning in…' : 'Radio'}</span>
          </button>
        </div>
      ))}
    </Shelf>
  );
}
