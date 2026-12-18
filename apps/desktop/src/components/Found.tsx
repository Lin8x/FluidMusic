// A song found online (YouTube, SoundCloud, Spotify) as a row: play it in
// the service's player, save it into your library with yt-dlp, or, when you
// already have it, play your own copy instead of downloading it again.
import { useMemo } from 'preact/hooks';
import type { ExternalHit, Track } from '../lib/api';
import { fmtTime } from '../lib/format';
import { visibleTracks } from '../lib/library';
import { ownedCopy, ownedIndex } from '../lib/owned';
import { playTracks } from '../lib/player';
import { EXTERNAL_NAMES, copyQuery } from '../lib/services';
import { api, go } from '../lib/store';
import { Cover } from './Cover';
import { playExternal } from './EmbedPlayer';
import { Icon } from './Icon';
import { SaveButtons } from './PasteLink';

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
          <span class="tn">{h.title}</span>
          <span class="ta">{[h.artist, name, h.duration_ms ? fmtTime(h.duration_ms / 1000) : null, extra].filter(Boolean).join(' · ')}</span>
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
