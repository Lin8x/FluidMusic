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
import { InstrumentalTag } from './Instrumental';
import { openHitInfo } from '../lib/info';
import { t as tr } from '../lib/i18n';
import { SaveButtons, canSave } from './PasteLink';
import { PickBox, pickHit, type Picker } from './PickSongs';
import { startSiteDownload } from '../lib/siteDownloads';

/** Your songs, to tell which results you already have. Recomputed when the library changes. */
export function useOwned() {
  const idx = useMemo(() => ownedIndex(visibleTracks.value), [visibleTracks.value]);
  return (h: { url?: string | null; title: string | null; artist?: string | null; duration_ms?: number | null }) => ownedCopy(idx, h);
}

/** `play`: what pressing it does, when it isn't playing just this song. */
export function FoundRow({ h, mine, extra, play, pick }: { h: ExternalHit; mine: Track | null; extra?: string; play?: () => void; pick?: Picker }) {
  const name = EXTERNAL_NAMES[h.service] ?? h.service;
  // While picking songs to download, pressing one picks it.
  const song = pick?.on ? pickHit(h, mine) : null;
  const on = !!song && pick!.picked.has(song[0]);
  return (
    <div class={`found-row${mine ? ' have' : ''}${on ? ' picked' : ''}`}>
      <button
        class="b hv found-main"
        role={song ? 'checkbox' : undefined}
        aria-checked={song ? on : undefined}
        onClick={song ? () => pick!.flip(...song) : (play ?? (() => (mine ? playTracks([mine]) : playExternal(h))))}
        aria-label={song ? `Select ${h.title}` : mine ? `Play your copy of ${h.title}` : `Play ${h.title} from ${name}`}
      >
        {song && <PickBox on={on} />}
        <span class="st-art">
          <Cover src={h.image ? (api.value?.mediaImageUrl(h.image) ?? null) : null} trackId={null} seed={h.title} radius={8} />
        </span>
        <span class="tt">
          <span class="tn" title={h.title}>{h.title}</span>
          <span class="ta">
            <InstrumentalTag song={h} />
            <ArtistNames name={h.artist} rest={[name, h.duration_ms ? fmtTime(h.duration_ms / 1000) : null, extra]} />
          </span>
        </span>
      </button>
      <span class="found-acts">
        {mine ? (
          <span class="tag have-tag" title="You already have this song, so it won't be downloaded again">
            <Icon name="check" size={12} /> In your library
          </span>
        ) : song ? null : (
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
export function FoundList({ list, first = 8, open, onOpen, pick }: { list: ExternalHit[]; first?: number; pick?: Picker; open: boolean; onOpen: (v: boolean) => void }) {
  const owned = useOwned();
  const shown = open ? list : list.slice(0, first);
  return (
    <>
      <div class="found-list">
        {shown.map((h) => (
          <FoundRow key={`${h.service}:${h.id}`} h={h} mine={owned(h)} pick={pick} />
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
