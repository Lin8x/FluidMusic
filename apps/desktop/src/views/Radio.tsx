import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import type { Station } from '../lib/api';
import { t } from '../lib/i18n';
import { nowPlaying, playing, toggle } from '../lib/player';
import { GENRES, favourites, isFavourite, playStation, radioAllowed, searchStations, stationImages, toggleFavourite } from '../lib/radio';
import type { SavedStation } from '../lib/profiles';
import { api, synced } from '../lib/store';

type Any = Station | SavedStation;

function StationCard({ s }: { s: Any }) {
  const a = api.value;
  const img = 'image' in s ? s.image : (stationImages.value[s.uuid] ?? null);
  const fav = isFavourite(s.uuid);
  const on = nowPlaying.value?.radio?.uuid === s.uuid;
  const live = on && playing.value;
  const sub = [s.country, s.bitrate ? t('radio.kbps', { n: s.bitrate }) : s.codec].filter(Boolean).join(' · ');
  return (
    <div class={`card station${on ? ' on' : ''}`}>
      <button class="b card-main" aria-label={t('radio.play', { name: s.name })} onClick={() => (on ? toggle() : void playStation(s))}>
        <span class="card-art station-art">
          <Cover src={img && a ? a.mediaImageUrl(img) : null} trackId={null} seed={s.name} radius={10} />
          <span class={`live-badge${live ? ' playing' : ''}`}>{live ? t('live.playing').toUpperCase() : t('live.badge')}</span>
        </span>
        <span class="card-t">{s.name}</span>
        <span class="card-s">{sub || (s.tags ?? []).slice(0, 2).join(', ')}</span>
      </button>
      <button
        class={`b round st-fav${fav ? ' on' : ''}`}
        aria-label={fav ? t('radio.unfav') : t('radio.fav')}
        aria-pressed={fav}
        title={fav ? t('radio.unfav') : t('radio.fav')}
        onClick={() => toggleFavourite(s)}
      >
        <Icon name="heart" size={16} fill={fav} stroke={2} />
      </button>
    </div>
  );
}

function Grid({ list }: { list: Any[] }) {
  return (
    <div class="grid">
      {list.map((s) => (
        <StationCard key={s.uuid} s={s} />
      ))}
    </div>
  );
}

export function RadioPage() {
  const [q, setQ] = useState('');
  const [genre, setGenre] = useState<string | null>(null);
  const [list, setList] = useState<Station[] | null>(null);
  const [failed, setFailed] = useState(false);
  const allowed = radioAllowed.value;
  const searching = q.trim().length > 0;
  const favOnly = genre === 'fav' && !searching;

  useEffect(() => {
    if (!allowed || favOnly) return;
    let gone = false;
    setFailed(false);
    const timer = setTimeout(
      () => {
        searchStations(searching ? { q } : { tag: genre ?? undefined })
          .then((r) => !gone && setList(r))
          .catch(() => {
            if (gone) return;
            setFailed(true);
            setList([]);
          });
      },
      searching ? 400 : 0,
    );
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [q, genre, allowed, synced.value]);

  if (!allowed) {
    return (
      <div class="page">
        <h1>{t('radio.title')}</h1>
        <p class="empty-s">{t('radio.decoy')}</p>
      </div>
    );
  }

  const favs = favourites.value;
  const favSet = new Set(favs.map((f) => f.uuid));
  // Favourites first.
  const results = (list ?? []).slice().sort((x, y) => Number(favSet.has(y.uuid)) - Number(favSet.has(x.uuid)));
  const genreName = GENRES.find(([, tag]) => tag === genre)?.[0];
  return (
    <div class="page radio">
      <div class="page-h">
        <h1>{t('radio.title')}</h1>
      </div>
      <label class="searchbox wide">
        <Icon name="search" size={15} stroke={2.2} />
        <input value={q} placeholder={t('radio.search')} aria-label={t('radio.search')} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        {q && (
          <button class="b clear" aria-label="Clear search" onClick={() => setQ('')}>
            <Icon name="close" size={14} stroke={2.4} />
          </button>
        )}
      </label>
      {!searching && (
        <div class="chips" role="group" aria-label="Genres">
          <button class={`b hv chip-b${genre === null ? ' on' : ''}`} aria-pressed={genre === null} onClick={() => setGenre(null)}>
            {t('radio.genre.all')}
          </button>
          <button class={`b hv chip-b${genre === 'fav' ? ' on' : ''}`} aria-pressed={genre === 'fav'} onClick={() => setGenre('fav')}>
            {t('radio.genre.favourites')}
          </button>
          {GENRES.map(([label, tag]) => (
            <button class={`b hv chip-b${genre === tag ? ' on' : ''}`} aria-pressed={genre === tag} onClick={() => setGenre(tag)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {(favOnly || (!searching && genre === null)) && (
        <section>
          <div class="sec-h">
            <h2>{t('radio.favourites')}</h2>
          </div>
          {favs.length ? <Grid list={favs} /> : <p class="empty-s">{t('radio.noFavourites')}</p>}
        </section>
      )}
      {!favOnly && (
        <section>
          <div class="sec-h">
            <h2>{searching ? t('radio.results') : (genreName ?? t('radio.popular'))}</h2>
          </div>
          {list === null ? (
            <p class="empty-s">{t('radio.loading')}</p>
          ) : failed ? (
            <p class="empty-s">{t('radio.offline')}</p>
          ) : results.length ? (
            <Grid list={results} />
          ) : (
            <p class="empty-s">{t('radio.none')}</p>
          )}
        </section>
      )}
      <p class="footnote">{t('radio.footnote')}</p>
    </div>
  );
}
