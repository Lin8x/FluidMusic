// Home's "Recommended from YouTube": cards like every other shelf, each a
// song you don't have yet by an artist you play or one that sounds like them.
// Tapping one plays it in YouTube's own player; nothing is downloaded.
import { ArtistNames } from './ArtistLink';
import { useEffect } from 'preact/hooks';
import { loadRecs, recItems, recWhy, recsAllowed, recsBusy } from '../lib/recommend';
import { api, synced } from '../lib/store';
import { Cover } from './Cover';
import { playExternal } from './EmbedPlayer';
import { FoundMore } from './Found';
import { Shelf } from './LibItems';

export function RecommendedFromYouTube() {
  const allowed = recsAllowed.value;
  useEffect(() => void loadRecs(), [allowed, synced.value]);
  const list = recItems.value;
  if (!allowed || !list.length) return null;
  return (
    <Shelf title="Recommended from YouTube" sub={recsBusy.value ? 'Looking for more…' : 'From the artists you play and save, and ones that sound like them'}>
      {list.map((r) => (
        <div class="card shelf-card has-more" key={r.hit.url}>
          <button class="b card-main" onClick={() => playExternal(r.hit)} aria-label={`Play ${r.hit.title} on YouTube`} title={r.hit.title}>
            <span class="card-art">
              <Cover src={r.hit.image ? (api.value?.mediaImageUrl(r.hit.image) ?? null) : null} trackId={null} seed={r.hit.title} radius={8} />
            </span>
            <span class="card-t">{r.hit.title}</span>
            <span class="card-s">
              <ArtistNames name={r.artist} rest={[recWhy(r)]} />
            </span>
          </button>
          <FoundMore h={r.hit} cls="card-more" size={17} />
        </div>
      ))}
    </Shelf>
  );
}
