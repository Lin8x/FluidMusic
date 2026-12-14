// YouTube, Spotify and SoundCloud results play in the service's own embedded
// player. Nothing is downloaded or saved.
import { signal } from '@preact/signals';
import { createPortal } from 'preact/compat';
import type { ExternalHit } from '../lib/api';
import { playing, toggle } from '../lib/player';
import { EXTERNAL_NAMES, copyQuery } from '../lib/services';
import { go } from '../lib/store';

export const embedOpen = signal<ExternalHit | null>(null);

const HOSTS = ['https://www.youtube-nocookie.com/embed/', 'https://open.spotify.com/embed/', 'https://w.soundcloud.com/player/'];

/** Plays a result in its service's player (pausing your music), or opens its page. */
export function playExternal(h: ExternalHit): void {
  if (h.embed && HOSTS.some((p) => h.embed!.startsWith(p))) {
    if (playing.value) toggle();
    embedOpen.value = h;
  } else {
    window.open(h.url, '_blank', 'noopener');
  }
}

export function EmbedPlayer() {
  const h = embedOpen.value;
  if (!h?.embed) return null;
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
        <div class="muted">{[h.artist, name].filter(Boolean).join(' · ')}</div>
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
