// A song found online (YouTube, SoundCloud, Spotify) as a row: play it in
// the service's player, save it into your library with yt-dlp, or, when you
// already have it, play your own copy instead of downloading it again.
import { nameParts, openArtist } from '../lib/artistPages';
import { ArtistNames } from './ArtistLink';
import { useMemo, useState } from 'preact/hooks';
import type { ExternalHit, Track } from '../lib/api';
import { fmtTime } from '../lib/format';
import { visibleTracks } from '../lib/library';
import { ownedCopy, ownedIndex } from '../lib/owned';
import { playTracks } from '../lib/player';
import { EXTERNAL_NAMES, copyQuery } from '../lib/services';
import { api, go } from '../lib/store';
import { Cover } from './Cover';
import { playExternal } from './EmbedPlayer';
import { FloatMenu } from './FloatMenu';
import { Icon } from './Icon';
import { openHitInfo } from '../lib/info';
import { t as tr } from '../lib/i18n';
import { SaveButtons, SaveSong, canSave } from './PasteLink';
import { startSiteDownload } from '../lib/siteDownloads';

/** Your songs, to tell which results you already have. Recomputed when the library changes. */
export function useOwned() {
  const idx = useMemo(() => ownedIndex(visibleTracks.value), [visibleTracks.value]);
  return (h: { url?: string | null; title: string | null; artist?: string | null; duration_ms?: number | null }) => ownedCopy(idx, h);
}

export function FoundRow({ h, mine, extra }: { h: ExternalHit; mine: Track | null; extra?: string }) {
  const name = EXTERNAL_NAMES[h.service] ?? h.service;
  return (
    <div class={`found-row${mine ? ' have' : ''}`}>
      <button class="b hv found-main" onClick={() => (mine ? playTracks([mine]) : playExternal(h))} aria-label={mine ? `Play your copy of ${h.title}` : `Play ${h.title} from ${name}`}>
        <span class="st-art">
          <Cover src={h.image ? (api.value?.mediaImageUrl(h.image) ?? null) : null} trackId={null} seed={h.title} radius={8} />
        </span>
        <span class="tt">
          <span class="tn" title={h.title}>{h.title}</span>
          <span class="ta">
            <ArtistNames name={h.artist} rest={[name, h.duration_ms ? fmtTime(h.duration_ms / 1000) : null, extra]} />
          </span>
        </span>
      </button>
      <span class="found-acts">
        {mine ? (
          <span class="tag have-tag" title="You already have this song, so it won't be downloaded again">
            <Icon name="check" size={12} /> In your library
          </span>
        ) : (
          <>
            <SaveButtons service={h.service} url={h.url} />
            {h.service === 'spotify' && (
              <button class="b lnk" onClick={() => go({ name: 'search', q: copyQuery(h) })}>
                Find a copy
              </button>
            )}
          </>
        )}
      </span>
      <FoundMore h={h} cls="found-more" />
    </div>
  );
}

/** A list of found songs that shows the first `first` and a See more button for the rest. */
export function FoundList({ list, first = 8, open, onOpen }: { list: ExternalHit[]; first?: number; open: boolean; onOpen: (v: boolean) => void }) {
  const owned = useOwned();
  const shown = open ? list : list.slice(0, first);
  return (
    <>
      <div class="found-list">
        {shown.map((h) => (
          <FoundRow key={`${h.service}:${h.id}`} h={h} mine={owned(h)} />
        ))}
      </div>
      {list.length > first && (
        <button class="b lnk see-more" onClick={() => onOpen(!open)}>
          {open ? 'Show fewer' : `See ${list.length - first} more`}
        </button>
      )}
    </>
  );
}

/** Found songs in the same rows as your own, for the artist's page. Where each one is from stands in for the album. */
export function FoundTracks({ list }: { list: ExternalHit[] }) {
  return (
    <div class="tracks with-album" role="table" aria-label="Songs found online">
      <div class="tr head" role="row">
        <span role="columnheader">#</span>
        <span role="columnheader">Title</span>
        <span role="columnheader" class="c-album">From</span>
        <span role="columnheader" class="c-fmt" />
        <span role="columnheader" class="c-time">Time</span>
        <span />
      </div>
      {list.map((h, i) => (
        <div class="tr row" role="row" key={`${h.service}:${h.id}`} onDblClick={() => playExternal(h)}>
          <span class="c-n" role="cell">
            <span class="rn">{i + 1}</span>
            <button class="b rp" aria-label={`Play ${h.title} from ${EXTERNAL_NAMES[h.service] ?? h.service}`} onClick={() => playExternal(h)}>
              <Icon name="play" size={13} fill />
            </button>
          </span>
          <span class="c-title" role="cell">
            <Cover src={h.image ? (api.value?.mediaImageUrl(h.image) ?? null) : null} trackId={null} seed={h.title} size={40} />
            <span class="tt">
              <span class="tn" title={h.title}>{h.title}</span>
              <span class="ta">
                <ArtistNames name={h.artist} />
              </span>
            </span>
          </span>
          <span class="c-album" role="cell">{EXTERNAL_NAMES[h.service] ?? h.service}</span>
          <span class="c-fmt" role="cell">{canSave(h.service) && <SaveSong url={h.url} />}</span>
          <span class="c-time" role="cell">{h.duration_ms ? fmtTime(h.duration_ms / 1000) : ''}</span>
          <span class="c-more" role="cell">
            <FoundMore h={h} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** The three dots on a found song. */
export function FoundMore({ h, cls = 'ra', size = 18 }: { h: ExternalHit; cls?: string; size?: number }) {
  const [from, setFrom] = useState<HTMLElement | null>(null);
  const act = (f: () => void) => () => {
    setFrom(null);
    f();
  };
  const save = (video: boolean) => act(() => void startSiteDownload(api.value!, h.url, video));
  return (
    <>
      <button class={`b hv round sm ${cls}`} aria-label={`More for ${h.title}`} aria-haspopup="menu" aria-expanded={!!from} onClick={(e) => setFrom(from ? null : e.currentTarget)}>
        <Icon name="more" size={size} stroke={3} />
      </button>
      {from && (
        <FloatMenu
          from={from}
          onClose={() => setFrom(null)}
          head={
            <>
              <Cover src={h.image ? (api.value?.mediaImageUrl(h.image) ?? null) : null} trackId={null} seed={h.title} size={48} />
              <span class="tt">
                <span class="tn">{h.title}</span>
                <span class="ta">{[h.artist, EXTERNAL_NAMES[h.service] ?? h.service].filter(Boolean).join(' · ')}</span>
              </span>
            </>
          }
        >
          <button role="menuitem" class="b hv menu-i" onClick={act(() => playExternal(h))}>
            Play
          </button>
          <button role="menuitem" class="b hv menu-i" onClick={act(() => openHitInfo(h))}>
            {tr('info.open')}
          </button>
          {canSave(h.service) && (
            <button role="menuitem" class="b hv menu-i" onClick={save(false)}>
              Save song
            </button>
          )}
          {canSave(h.service) && h.service === 'youtube' && (
            <button role="menuitem" class="b hv menu-i" onClick={save(true)}>
              Save video
            </button>
          )}
          {nameParts(h.artist).map((p, _, all) =>
            p.to ? (
              <button role="menuitem" class="b hv menu-i" onClick={act(() => openArtist(p.to!))}>
                {all.length > 1 ? `Go to ${p.to.name}` : 'Go to artist'}
              </button>
            ) : null,
          )}
          <button role="menuitem" class="b hv menu-i" onClick={act(() => go({ name: 'search', q: copyQuery(h) }))}>
            Find a copy
          </button>
          <button role="menuitem" class="b hv menu-i" onClick={act(() => window.open(h.url, '_blank', 'noopener'))}>
            Open on {EXTERNAL_NAMES[h.service] ?? h.service}
          </button>
        </FloatMenu>
      )}
    </>
  );
}
