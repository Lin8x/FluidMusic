// Follow an artist, and Home's "New from artists you follow".
import { useEffect } from 'preact/hooks';
import type { ExternalHit, Track } from '../lib/api';
import { fmtTime } from '../lib/format';
import { checkFollowed, checkedLine, checking, feedItems, followed, isFollowing, toggleFollow } from '../lib/following';
import { playTracks } from '../lib/player';
import { inDecoy } from '../lib/profiles';
import { EXTERNAL_NAMES } from '../lib/services';
import { api, go, showToast } from '../lib/store';
import { Cover, TrackCover } from './Cover';
import { playExternal } from './EmbedPlayer';
import { Icon } from './Icon';
import { Shelf } from './LibItems';
import { SaveIcon } from './PasteLink';

export function FollowButton({ name }: { name: string }) {
  if (inDecoy.value) return null;
  const on = isFollowing(name);
  return (
    <button
      class={`b btn sm follow-btn${on ? ' on' : ''}`}
      aria-pressed={on}
      onClick={() => {
        toggleFollow(name);
        showToast(on ? `Stopped following ${name}` : `Following ${name}. New songs show up on Home`);
      }}
    >
      {on ? <Icon name="check" size={13} /> : <Icon name="plus" size={13} />} {on ? 'Following' : 'Follow'}
    </button>
  );
}

/** Home shelf: songs by artists you follow that you don't have yet, as cards like every other shelf. */
export function NewFromFollowed() {
  useEffect(() => void checkFollowed(), [followed.value.length]);
  if (inDecoy.value || !followed.value.length) return null;
  const items = feedItems.value;
  if (!items.length) return null;
  const free = items.filter((x) => x.free).map((x) => x.free!);
  const n = followed.value.length;
  return (
    <Shelf
      title="New from artists you follow"
      sub={`${checking.value ? 'Looking…' : checkedLine()} · ${n} artist${n === 1 ? '' : 's'}`}
      acts={
        <>
          <button class="b lnk see" disabled={checking.value} onClick={() => void checkFollowed(true)} aria-label="Look for new songs now">
            <Icon name="refresh" size={13} /> Refresh
          </button>
          <button class="b lnk see" onClick={() => go({ name: 'settings', section: 'following' })}>
            Manage
          </button>
        </>
      }
    >
      {items.map((x) => (x.ext ? <FoundCard key={x.key} h={x.ext} /> : <FreeCard key={x.key} t={x.free!} onPlay={() => playTracks(free, free.indexOf(x.free!))} />))}
    </Shelf>
  );
}

/** A song found on YouTube or SoundCloud as a shelf card: plays in the service's player, saves on the corner button. */
export function FoundCard({ h }: { h: ExternalHit }) {
  const name = EXTERNAL_NAMES[h.service] ?? h.service;
  return (
    <div class="card shelf-card found-card">
      <button class="b card-main" onClick={() => playExternal(h)} aria-label={`Play ${h.title} from ${name}`}>
        <span class="card-art">
          <Cover src={h.image ? (api.value?.mediaImageUrl(h.image) ?? null) : null} trackId={null} seed={h.title} radius={8} />
          <span class={`card-src src-${h.service}`}>{name}</span>
        </span>
        <span class="card-t">{h.title}</span>
        <span class="card-s">{[h.artist, h.duration_ms ? fmtTime(h.duration_ms / 1000) : null].filter(Boolean).join(' · ')}</span>
      </button>
      <span class="cp static" aria-hidden="true">
        <Icon name="play" size={15} fill />
      </span>
      <SaveIcon service={h.service} url={h.url} title={h.title} />
    </div>
  );
}

/** A free song (Openverse and the like) as a shelf card. */
export function FreeCard({ t, onPlay }: { t: Track; onPlay: () => void }) {
  return (
    <div class="card shelf-card">
      <button class="b card-main" onClick={onPlay} aria-label={`Play ${t.title}`}>
        <span class="card-art">
          <TrackCover t={t} radius={8} />
          {t.external?.source && <span class="card-src">{t.external.source}</span>}
        </span>
        <span class="card-t">{t.title}</span>
        <span class="card-s">{t.artist}</span>
      </button>
      <span class="cp static" aria-hidden="true">
        <Icon name="play" size={15} fill />
      </span>
    </div>
  );
}
