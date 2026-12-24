// Settings › Following: whose new songs Home shows, whether artists you like
// are added on their own, how often FluidMusic looks, and where.
import { ArtistLink } from '../components/ArtistLink';
import { useState } from 'preact/hooks';
import { ArtistCover, Cover, pictures } from '../components/Cover';
import { Group, Row, Seg, Toggle } from '../components/SettingsUi';
import { visibleArtists, visibleTracks } from '../lib/library';
import { artistKey } from '../lib/owned';
import {
  artistPictureIds,
  FOLLOW_EVERY,
  FOLLOW_SOURCES,
  checkFollowed,
  checkedLine,
  checking,
  followArtist,
  followPrefs,
  setFollow,
  hideArtist,
  isFollowing,
  type FollowEvery,
} from '../lib/following';
import { inSearch, serviceOf } from '../lib/services';
import { discoveryAllowed } from '../lib/discovery';
import { go, settings } from '../lib/store';

/** The artist's picture as in your library, or else the cover of a new song of theirs. */
function ArtistArt({ name }: { name: string }) {
  const mine = visibleArtists.value.find((a) => artistKey(a.name) === artistKey(name));
  if (mine) return <ArtistCover id={mine.id} name={name} trackId={visibleTracks.value.find((t) => t.artist_id === mine.id)?.id} size={36} />;
  return <Cover src={pictures(artistPictureIds(name))} trackId={null} seed={name} size={36} round />;
}

export function FollowingSection() {
  const p = followPrefs(settings.value);
  const [name, setName] = useState('');
  const add = () => {
    const n = name.trim();
    if (n && !isFollowing(n)) followArtist(n);
    setName('');
  };
  const usable = (id: string) => (id === 'free' ? discoveryAllowed.value : inSearch(settings.value, id));
  return (
    <>
      <Group
        title="New from artists you like"
        foot="Artist names go to Deezer to see what's new, and artist names and song titles to the services above to find each song, all through your server. Songs you already have are left out. Home shows what's found."
      >
        <Row
          title="Add artists I like on their own"
          sub="Artists whose songs you like, play or have a few of. Turn it off to choose every artist yourself; the ones already here stay."
        >
          <Toggle label="Add artists I like on their own" on={p.auto} onFlip={() => setFollow((x) => ({ ...x, auto: !x.auto }))} />
        </Row>
        <Row title="Look for new songs" sub={`Never each time the app opens. ${checkedLine()}.`}>
          <Seg<FollowEvery> label="How often" value={p.every} options={FOLLOW_EVERY} onPick={(v) => setFollow((x) => ({ ...x, every: v }))} />
        </Row>
        <Row title="Look now" sub="Checks every artist below right away.">
          <button class="b btn" disabled={checking.value || !p.artists.length} onClick={() => void checkFollowed(true)}>
            {checking.value ? 'Looking…' : 'Refresh'}
          </button>
        </Row>
        {FOLLOW_SOURCES.map(([id, label]) => {
          const on = p.sources.includes(id);
          const ok = usable(id);
          return (
            <Row title={label} sub={ok ? (serviceOf(id)?.line ?? '') : 'Turn it on in Settings › Sources first.'}>
              {ok ? (
                <Toggle
                  label={`Look on ${label}`}
                  on={on}
                  onFlip={() => setFollow((x) => ({ ...x, sources: on ? x.sources.filter((s) => s !== id) : [...x.sources, id] }))}
                />
              ) : (
                <button class="b btn sm" onClick={() => go({ name: 'settings', section: 'services' })}>
                  Sources
                </button>
              )}
            </Row>
          );
        })}
      </Group>
      <Group title={`Artists on the list (${p.artists.length})`} foot="You can also press Follow on an artist's page or in Search, or hide an artist from the three dots on their song on Home.">
        <form
          class="follow-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input value={name} placeholder="Add an artist by name" aria-label="Artist to follow" onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button class="b btn sm" disabled={!name.trim()}>
            Follow
          </button>
        </form>
        {p.artists.map((a) => (
          <Row title={<ArtistLink to={{ name: a }} />} art={<ArtistArt name={a} />}>
            <button class="b btn sm" aria-label={`Hide ${a}`} onClick={() => hideArtist(a)}>
              Hide
            </button>
          </Row>
        ))}
      </Group>
      {p.hidden.length > 0 && (
        <Group title={`Hidden artists (${p.hidden.length})`} foot="Never added on their own.">
          {p.hidden.map((a) => (
            <Row title={<ArtistLink to={{ name: a }} />} art={<ArtistArt name={a} />}>
              <button class="b btn sm" aria-label={`Show ${a} again`} onClick={() => followArtist(a)}>
                Show again
              </button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
}
