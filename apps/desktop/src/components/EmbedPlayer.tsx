// YouTube, Spotify and SoundCloud results play right here. Nothing is
// downloaded or saved: YouTube videos stream through your server (yt-dlp
// finds the stream) into a video player, since YouTube's own embedded player
// refuses to run inside the desktop app (its error 153). Spotify, SoundCloud,
// and YouTube when the server can't stream it, use the service's own player.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { ExternalHit, WatchStream } from '../lib/api';
import { playing, toggle } from '../lib/player';
import { EXTERNAL_NAMES, copyQuery } from '../lib/services';
import { api, go } from '../lib/store';

export const embedOpen = signal<ExternalHit | null>(null);

type Watch = 'loading' | { stream: WatchStream } | { failed: string } | { embed: null };

/** Streams a YouTube result through the server. YouTube's own player is only a
 * choice after that fails, since it shows error 153 inside the desktop app. */
function useWatch(h: ExternalHit | null): [Watch, { fail: (why: string) => void; retry: () => void; embed: () => void }] {
  const [n, setN] = useState(0);
  const key = h ? `${h.service}:${h.id}:${n}` : '';
  const [w, setW] = useState<{ key: string; w: Watch } | null>(null);
  useEffect(() => {
    const a = api.value;
    if (!h || h.service !== 'youtube' || !a) return;
    let live = true;
    a.watchYoutube(h.id).then(
      (stream) => live && setW({ key, w: { stream } }),
      // Older server, downloads off, or YouTube said no.
      (e: Error) => live && setW({ key, w: { failed: e?.message || 'Your server couldn’t reach YouTube.' } }),
    );
    return () => {
      live = false;
    };
  }, [key]);
  const cur: Watch = h?.service !== 'youtube' || !api.value ? { embed: null } : w?.key === key ? w.w : 'loading';
  return [
    cur,
    {
      fail: (why) => setW({ key, w: { failed: why } }),
      retry: () => setN((x) => x + 1),
      embed: () => setW({ key, w: { embed: null } }),
    },
  ];
}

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
  const [w, act] = useWatch(h);
  if (!h?.embed) return null;
  const name = EXTERNAL_NAMES[h.service] ?? h.service;
  const close = () => (embedOpen.value = null);
  const tall = h.service === 'soundcloud';
  const a = api.value;
  const poster = h.image && a ? a.mediaImageUrl(h.image) : undefined;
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
        {w === 'loading' ? (
          <div class="embed-frame embed-wait" style={poster ? { backgroundImage: `url("${poster}")` } : undefined} aria-busy="true">
            <span class="embed-wait-l">Getting it from {name}, this takes a few seconds…</span>
          </div>
        ) : 'stream' in w && a ? (
          <video
            key={w.stream.id}
            class={`embed-frame${w.stream.video ? '' : ' embed-audio'}`}
            src={a.watchStreamUrl(w.stream.id)}
            poster={poster}
            controls
            autoplay
            playsInline
            onError={() => act.fail('Your server couldn’t stream this one.')}
          />
        ) : 'failed' in w ? (
          <div class="embed-frame embed-wait embed-failed" style={poster ? { backgroundImage: `url("${poster}")` } : undefined} role="alert">
            <div class="embed-failed-box">
              <p>Can’t play this here: {w.failed.replace(/\.$/, '')}.</p>
              <div class="embed-failed-acts">
                <button class="b btn sm primary" onClick={act.retry}>
                  Try again
                </button>
                <button class="b btn sm" onClick={act.embed}>
                  Use YouTube’s player
                </button>
              </div>
            </div>
          </div>
        ) : (
          <iframe
            class={`embed-frame${tall ? ' tall' : ''}`}
            src={h.embed}
            title={`${name} player`}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            referrerpolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        )}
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
