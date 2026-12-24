// Add music: one full-screen page with every way to add music. Search across
// everything, your own folders, and a grid of services you can use or connect.
// Anything that can't work right now stays visible, greyed out, with the reason
// and a button to fix it.
import { useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { MusicSources } from '../components/MusicSources';
import { PasteLink } from '../components/PasteLink';
import { needsInternetWhy } from '../lib/net';
import { inDecoy } from '../lib/profiles';
import { radioAllowed } from '../lib/radio';
import { go, overlay, settings, updateSettings } from '../lib/store';

interface Tile {
  n: string;
  role: string;
  color: string;
  btn: string;
  go: () => void;
  why: string;
  fix?: [string, () => void];
}

const close = () => (overlay.value = null);
const open = (r: Parameters<typeof go>[0]) => {
  close();
  go(r);
};

export function AddMusic() {
  const [q, setQ] = useState('');
  const net = needsInternetWhy.value;
  const decoy = inDecoy.value;
  const tiles: Tile[] = [
    {
      n: 'Free music',
      role: 'Free and Creative Commons songs from Openverse',
      color: '#34C759',
      btn: 'Search free music',
      go: () => open({ name: 'search', q: q || 'ambient' }),
      why: decoy ? 'Not in this mode' : !settings.value.discover ? 'Suggesting new music is turned off' : net,
      fix: !settings.value.discover && !decoy ? ['Turn it on', () => updateSettings({ discover: true })] : undefined,
    },
    { n: 'Radio Browser', role: 'Over 40,000 live radio stations', color: '#FF9F0A', btn: 'Browse stations', go: () => open({ name: 'radio' }), why: decoy ? 'Not in this mode' : !radioAllowed.value ? "Your server doesn't offer radio" : net },
    { n: 'Podcasts', role: 'Follow shows by name or RSS link', color: '#BF5AF2', btn: 'Find a show', go: () => open({ name: 'podcasts' }), why: decoy ? 'Not in this mode' : net },
    {
      n: 'Playlists from other apps',
      role: 'Spotify, YouTube, Apple Music and more: copies the song list and matches it to your music',
      color: '#1DB954',
      btn: 'Import',
      go: () => open({ name: 'settings', section: 'library' }),
      why: decoy ? 'Not in this mode' : '',
    },
  ];
  const ready = tiles.filter((x) => !x.why).length;
  return (
    <div class="addmusic" role="dialog" aria-label="Add music">
      <div class="am-in">
        <div class="am-h">
          <button class="b hv round" aria-label="Close" onClick={close}>
            <Icon name="close" size={18} />
          </button>
          <h1>Add music</h1>
        </div>
        <form
          class="am-search"
          onSubmit={(e) => {
            e.preventDefault();
            if (q.trim()) open({ name: 'search', q: q.trim() });
          }}
        >
          <Icon name="search" size={18} />
          <input value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} placeholder="Search your library, radio and free music" aria-label="Search for music" />
        </form>
        {!decoy && (
          <section>
            <div class="sec-h">
              <h2>From this computer</h2>
            </div>
            <MusicSources variant="compact" />
          </section>
        )}
        {!decoy && (
          <section>
            <div class="sec-h">
              <h2>From a link</h2>
            </div>
            <PasteLink />
          </section>
        )}
        <section>
          <div class="sec-h">
            <h2>From services</h2>
            <span class="sec-s">
              {ready} of {tiles.length} ready
            </span>
          </div>
          <div class="am-grid">
            {tiles.map((x) => (
              <div class={`am-tile${x.why ? ' off' : ''}`}>
                <div class="am-top">
                  <span class="am-ic" style={{ backgroundColor: x.color }}>
                    {x.n[0]}
                  </span>
                  <span class="tt">
                    <span class="tn">{x.n}</span>
                    <span class="ta">{x.role}</span>
                  </span>
                </div>
                <span class={`am-st${x.why ? ' warn' : ''}`}>{x.why || 'Ready'}</span>
                <button class={`b btn${x.why ? '' : ' primary'}`} disabled={!!x.why && !x.fix} onClick={() => (x.why ? x.fix?.[1]() : x.go())}>
                  {x.why ? (x.fix?.[0] ?? x.btn) : x.btn}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
