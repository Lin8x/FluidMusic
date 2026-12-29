// Playing results from other services. YouTube songs and videos play in
// FluidMusic's own player: your server downloads just the sound to a
// temporary file (yt-dlp, server listen.rs) and nothing is kept in your
// library. Spotify and SoundCloud play in the service's own player here.
import { ArtistNames } from './ArtistLink';
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import { suggestionTrack, type ExternalHit, type Track } from '../lib/api';
import { playTracks, playing, toggle } from '../lib/player';
import { EXTERNAL_NAMES, copyQuery } from '../lib/services';
import { dlTool } from '../lib/siteDownloads';
import { go, showToast } from '../lib/store';

export const embedOpen = signal<ExternalHit | null>(null);

/** A YouTube result as a song for the player (id `yt-<video>` on the server). */
export function youtubeTrack(h: Pick<ExternalHit, 'id' | 'title' | 'artist' | 'duration_ms' | 'url'>): Track {
  return {
    ...suggestionTrack({
      id: `yt-${h.id}`,
      title: h.title,
      artist: h.artist ?? 'YouTube',
      source: 'YouTube',
      license: 'Not saved',
      duration_ms: h.duration_ms ?? 0,
      page: h.url,
      genres: [],
      because: 'From YouTube',
      has_cover: true,
    }),
    codec: 'AAC',
  };
}

/** A song from YouTube played without saving it. */
export const isYoutubeTrack = (t: Track | null | undefined) => !!t?.external?.id.startsWith('yt-');

const HOSTS = ['https://open.spotify.com/embed/', 'https://w.soundcloud.com/player/'];

/** Says so when a list can't start because YouTube needs the downloader and it's off. */
export function needsDownloader(list: Track[]): boolean {
  const tool = dlTool.value;
  if (!tool || tool.ready || !list.some(isYoutubeTrack)) return false;
  showToast('To listen to YouTube here, turn on the YouTube downloader in Settings › Services.');
  return true;
}

/** Plays a result: YouTube in FluidMusic's player, the others in their own player, or opens its page. */
export function playExternal(h: ExternalHit): void {
  if (h.service === 'youtube') {
    const list = [youtubeTrack(h)];
    if (needsDownloader(list)) return;
    playTracks(list);
    showToast('Getting it from YouTube. This takes a few seconds.');
    return;
  }
  if (h.embed && HOSTS.some((p) => h.embed!.startsWith(p))) {
    if (playing.value) toggle();
    embedOpen.value = h;
  } else {
    window.open(h.url, '_blank', 'noopener');
  }
}

export function EmbedPlayer() {
  const h = embedOpen.value;
  if (!h?.embed || h.service === 'youtube') return null;
  const name = EXTERNAL_NAMES[h.service] ?? h.service;
  const close = () => (embedOpen.value = null);
  const tall = h.service === 'soundcloud';
  return createPortal(
    <>
      <div class="scrim" onClick={close} />
      <div class="modal embed-modal" role="dialog" aria-modal="true" aria-label={`${h.title} on ${name}`}>
        <div class="modal-h">
          <h2>{h.title}</h2>
          <button class="b btn sm" onClick={close}>
            Close
          </button>
        </div>
        <div class="muted">
          <ArtistNames name={h.artist} rest={[name]} onOpen={close} />
        </div>
        <iframe
          class={`embed-frame${tall ? ' tall' : ''}`}
          src={h.embed}
          title={`${name} player`}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          referrerpolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
        {h.service === 'spotify' && <div class="muted embed-note">Spotify plays a short preview here unless you're signed in to Spotify.</div>}
        <div class="modal-foot">
          <span />
          <button
            class="b btn"
            onClick={() => {
              close();
              go({ name: 'search', q: copyQuery(h) });
            }}
          >
            Find a copy
          </button>
          <button class="b btn" onClick={() => window.open(h.url, '_blank', 'noopener')}>
            Open in {name}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
