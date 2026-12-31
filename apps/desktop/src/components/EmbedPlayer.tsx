// Playing results from other services. YouTube songs and videos play in
// FluidMusic's own player: your server downloads just the sound to a
// temporary file (yt-dlp, server listen.rs) and nothing is kept in your
// library. Spotify and SoundCloud play in the service's own player here.
import { ArtistNames } from './ArtistLink';
import { signal } from '@preact/signals';
import { rowsOf, videoId, type Row } from '../lib/bring';
import type { Playlist } from '../lib/profiles';
import { createPortal } from 'preact/compat';
import { suggestionTrack, type ExternalHit, type Track } from '../lib/api';
import { playTracks, playing, toggle } from '../lib/player';
import { EXTERNAL_NAMES, copyQuery } from '../lib/services';
import { dlTool } from '../lib/siteDownloads';
import { conn, go, showToast } from '../lib/store';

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

/** A playlist's songs: `mine` are yours, and the rest play from YouTube. */
export const playlistRows = (p: Playlist, mine: Track[]): Row[] =>
  rowsOf(p, mine, (s, v) => youtubeTrack({ id: v, title: s.title!, artist: s.artist ?? null, duration_ms: s.ms ?? null, url: s.url }));

/** Songs playing one after the other in YouTube's own player. */
const youtubeOpen = signal<{ title: string; src: string } | null>(null);

/**
 * YouTube's own player for these videos, or null where it can't be shown. It
 * only plays inside a page with a web address: the web app has one, and in the
 * desktop app the library on this computer gives it one.
 */
export function youtubePlayer(ids: string[]): string | null {
  const web = /^https?:$/.test(location.protocol) && location.hostname !== 'tauri.localhost';
  if (web) return `https://www.youtube-nocookie.com/embed/${ids[0]}?autoplay=1${ids.length > 1 ? `&playlist=${ids.slice(1).join(',')}` : ''}`;
  const here = conn.value?.url;
  return here?.startsWith('http://127.0.0.1:') ? `${here}/player/youtube?v=${ids.join(',')}` : null;
}

/**
 * Plays a list with songs from YouTube when the downloader is off: from the
 * song at `at`, in YouTube's own player. False when FluidMusic can play it all.
 */
export function playsOnYoutube(list: Track[], at = 0): boolean {
  const tool = dlTool.value;
  if (!tool || tool.ready || !list.some(isYoutubeTrack)) return false;
  // Your own song plays here, with the rest of your own.
  if (!isYoutubeTrack(list[at])) {
    playTracks(list.filter((t) => !isYoutubeTrack(t)), list.slice(0, at).filter((t) => !isYoutubeTrack(t)).length);
    return true;
  }
  const ids = list.slice(at).filter(isYoutubeTrack).flatMap((t) => videoId(t.external!.page ?? '') ?? []).slice(0, 100);
  if (!ids.length) return true;
  const src = youtubePlayer(ids);
  if (playing.value) toggle();
  if (src) youtubeOpen.value = { title: list[at].title ?? 'YouTube', src };
  else window.open(list[at].external!.page!, '_blank', 'noopener');
  return true;
}

/** Plays a result: YouTube in FluidMusic's player, the others in their own player, or opens its page. */
export function playExternal(h: ExternalHit): void {
  if (h.service === 'youtube') {
    const list = [youtubeTrack(h)];
    if (playsOnYoutube(list)) return;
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
  const yt = youtubeOpen.value;
  if (yt)
    return createPortal(
      <>
        <div class="scrim" onClick={() => (youtubeOpen.value = null)} />
        <div class="modal embed-modal" role="dialog" aria-modal="true" aria-label="YouTube">
          <div class="modal-h">
            <h2>Playing on YouTube</h2>
            <button class="b btn sm" onClick={() => (youtubeOpen.value = null)}>
              Close
            </button>
          </div>
          <iframe
            class="embed-frame"
            src={yt.src}
            title="YouTube player"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            referrerpolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      </>,
      document.body,
    );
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
