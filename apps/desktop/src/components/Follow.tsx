// Follow an artist, and Home's "New from artists you follow".
import { useEffect } from 'preact/hooks';
import { checkFollowed, checkedLine, checking, feedItems, followed, isFollowing, toggleFollow } from '../lib/following';
import { playTracks } from '../lib/player';
import { inDecoy } from '../lib/profiles';
import { go, showToast } from '../lib/store';
import { FoundList, useOwned } from './Found';
import { Icon } from './Icon';
import { TrackList } from './Lists';
import { useState } from 'preact/hooks';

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

/** Home shelf: songs by artists you follow that you don't have yet. */
export function NewFromFollowed() {
  const [open, setOpen] = useState(false);
  const owned = useOwned();
  useEffect(() => void checkFollowed(), [followed.value.length]);
  if (inDecoy.value || !followed.value.length) return null;
  const items = feedItems.value;
  const ext = items.filter((x) => x.ext && !owned(x.ext)).map((x) => x.ext!);
  const free = items.filter((x) => x.free).map((x) => x.free!);
  return (
    <section class="follow-feed">
      <div class="sec-h">
        <h2>New from artists you follow</h2>
        <span class="sec-s">
          {checking.value ? 'Looking…' : checkedLine()} · {followed.value.length} artist{followed.value.length === 1 ? '' : 's'}
        </span>
        <span class="sec-acts">
          <button class="b lnk" disabled={checking.value} onClick={() => void checkFollowed(true)}>
            <Icon name="refresh" size={13} /> Refresh
          </button>
          <button class="b lnk" onClick={() => go({ name: 'settings', section: 'following' })}>
            Manage
          </button>
        </span>
      </div>
      {!ext.length && !free.length && (
        <p class="muted">{checking.value ? 'Looking for new songs…' : "Nothing new that you don't already have. Refresh to look again."}</p>
      )}
      {ext.length > 0 && <FoundList list={ext} first={6} open={open} onOpen={setOpen} />}
      {free.length > 0 && (
        <>
          <TrackList list={free.slice(0, open ? 30 : 4)} />
          <button class="b lnk see-more" onClick={() => playTracks(free)}>
            Play all {free.length} free songs
          </button>
        </>
      )}
    </section>
  );
}
