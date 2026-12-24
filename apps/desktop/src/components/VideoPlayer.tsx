import { ArtistNames } from './ArtistLink';
import { useEffect, useRef } from 'preact/hooks';
import { Icon } from './Icon';
import { fmtTime } from '../lib/format';
import { t } from '../lib/i18n';
import { playing, toggle } from '../lib/player';
import { api } from '../lib/store';
import { watching } from '../lib/videos';
import type { Video } from '../lib/api';

export function videoTitle(v: Video): string {
  return v.title || t('videos.untitled');
}

/** Plays `watching` full window. Music pauses while a video plays. */
export function VideoPlayer() {
  const v = watching.value;
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!v) return;
    if (playing.value) toggle();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (watching.value = null);
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [v?.id]);
  const a = api.value;
  if (!v || !a) return null;
  return (
    <div class="video-ov" role="dialog" aria-label={t('videos.player', { title: videoTitle(v) })}>
      <video ref={ref} class="video-el" src={a.videoUrl(v.id)} controls autoPlay playsInline />
      <button class="b video-x" aria-label={t('videos.close')} onClick={() => (watching.value = null)}>
        <Icon name="close" size={16} stroke={2.4} />
      </button>
      <div class="video-cap">
        <b>{videoTitle(v)}</b>
        <span>
          {v.artist ? <ArtistNames name={v.artist} /> : t('videos.unknownArtist')}
          {v.duration_ms ? ` · ${fmtTime(v.duration_ms / 1000)}` : ''}
        </span>
      </div>
    </div>
  );
}
