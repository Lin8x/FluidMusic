// Settings › Following: the artists you follow, how often FluidMusic looks
// for their new songs, and where it looks.
import { useState } from 'preact/hooks';
import { Group, Row, Seg, Toggle } from '../components/SettingsUi';
import {
  FOLLOW_EVERY,
  FOLLOW_SOURCES,
  checkFollowed,
  checkedLine,
  checking,
  followPrefs,
  setFollow,
  toggleFollow,
  type FollowEvery,
} from '../lib/following';
import { inSearch, serviceOf } from '../lib/services';
import { discoveryAllowed } from '../lib/discovery';
import { go, settings } from '../lib/store';

export function FollowingSection() {
  const p = followPrefs(settings.value);
  const [name, setName] = useState('');
  const add = () => {
    const n = name.trim();
    if (n && !p.artists.some((a) => a.toLowerCase() === n.toLowerCase())) toggleFollow(n);
    setName('');
  };
  const usable = (id: string) => (id === 'free' ? discoveryAllowed.value : inSearch(settings.value, id));
  return (
    <>
      <Group
        title="New from artists you follow"
        foot="Only the artists' names are sent, through your server. Songs you already have are left out. Home shows what's found."
      >
        <Row title="Look for new songs" sub={`Never each time the app opens. ${checkedLine()}.`}>
          <Seg<FollowEvery> label="How often" value={p.every} options={FOLLOW_EVERY} onPick={(v) => setFollow((x) => ({ ...x, every: v }))} />
        </Row>
        <Row title="Look now" sub="Checks every artist you follow right away.">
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
      <Group title={`Artists you follow (${p.artists.length})`} foot="Follow an artist from their page, or from Search.">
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
          <Row title={a}>
            <button class="b btn sm" onClick={() => toggleFollow(a)}>
              Unfollow
            </button>
          </Row>
        ))}
      </Group>
    </>
  );
}
