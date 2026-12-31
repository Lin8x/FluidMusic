// The page of an artist you have no songs by: their photo, songs of theirs to
// play or save, and what they released. It turns into their page in your
// library as soon as you save one.
import { useEffect, useState } from 'preact/hooks';
import type { ArtistProfile, Track } from '../lib/api';
import { discoveryAllowed, logLookups } from '../lib/discovery';
import { artistPictureIds } from '../lib/following';
import { internet } from '../lib/net';
import { inDecoy } from '../lib/profiles';
import { externalRequest } from '../lib/services';
import { api, go, settings } from '../lib/store';
import { canManage } from './ArtistAdd';
import { MergeInto } from './ArtistEdit';
import { ArtistSongs, DownloadArtist } from './ArtistSongs';
import { Cover, pictures } from './Cover';
import { FollowButton } from './Follow';
import { Icon } from './Icon';

/** Answers from this session, so going back to an artist doesn't ask again. */
const seen = new Map<string, ArtistProfile>();
/** You have no songs by them; the same list each time, so nothing is worked out again. */
const NONE: Track[] = [];
const KIND: Record<string, string> = { single: 'Single', ep: 'EP', album: 'Album' };

export function ArtistOnline({ name }: { name: string }) {
  const a = api.value;
  // The same switches as looking for their songs: the services in Settings › Sources.
  const services = !inDecoy.value && internet.value && !!externalRequest(settings.value, name);
  const [p, setP] = useState<ArtistProfile | null>(seen.get(name) ?? null);
  const [all, setAll] = useState(false);
  const [merging, setMerging] = useState(false);
  useEffect(() => {
    if (!a || !services || seen.has(name)) return;
    let live = true;
    a.externalArtist(name).then(
      (r) => {
        logLookups(r.lookups ?? [], 'your server');
        seen.set(name, r);
        if (live) setP(r);
      },
      // An older server, or Deezer is away: the page does without.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [name, a, services]);
  const albums = p?.albums ?? [];
  const canFind = services || (discoveryAllowed.value && internet.value);
  return (
    <div class="page">
      <div class="hero">
        <div class="hero-art round">
          <Cover src={pictures([p?.picture, ...artistPictureIds(name)])} trackId={null} seed={name} round />
        </div>
        <div class="hero-info">
          <div class="eyebrow">Artist</div>
          <h1 class="hero-t">{name}</h1>
          <div class="hero-m">No songs in your library</div>
          <div class="row-btns">
            {canFind && <DownloadArtist name={name} owned={NONE} cls="btn primary" />}
            <FollowButton name={name} />
            {canFind && (
              <button class="b btn" onClick={() => go({ name: 'search', q: name })}>
                <Icon name="search" size={14} /> Search
              </button>
            )}
            {canManage() && (
              <button class="b btn" title="The same artist as one in your library, under another name or from another platform? Merge them" onClick={() => setMerging(true)}>
                <Icon name="merge" size={14} /> Merge artists
              </button>
            )}
          </div>
        </div>
      </div>
      {merging && <MergeInto name={name} onClose={() => setMerging(false)} />}
      {!canFind && !inDecoy.value && (
        <section>
          {internet.value ? (
            <>
              <p class="muted">Turn on YouTube, SoundCloud or Free music in Settings › Sources to see {name}'s songs here. Only the artist's name is sent.</p>
              <button class="b btn" onClick={() => go({ name: 'settings', section: 'services' })}>
                Open Sources
              </button>
            </>
          ) : (
            <p class="muted">You're offline. Connect to the internet to see {name}'s songs.</p>
          )}
        </section>
      )}
      <ArtistSongs name={name} owned={NONE} />
      {albums.length > 0 && (
        <section>
          <div class="sec-h">
            <h2>Albums and singles</h2>
            <span class="sec-s">From Deezer. Press one to search for it</span>
            {albums.length > 12 && (
              <button class="b lnk" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${albums.length}`}
              </button>
            )}
          </div>
          <div class="grid">
            {(all ? albums : albums.slice(0, 12)).map((x) => (
              <div class="card" key={x.url}>
                <button class="b card-main" aria-label={`Search for ${x.title} by ${name}`} onClick={() => go({ name: 'search', q: `${name} ${x.title}` })}>
                  <span class="card-art">
                    <Cover src={pictures([x.image])} trackId={null} seed={x.title} radius={8} />
                  </span>
                  <span class="card-t">{x.title}</span>
                  <span class="card-s">{[KIND[x.kind] ?? 'Album', x.date.slice(0, 4)].join(' · ')}</span>
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
