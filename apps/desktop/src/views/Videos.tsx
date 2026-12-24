import { ArtistNames } from '../components/ArtistLink';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { videoTitle } from '../components/VideoPlayer';
import { fmtTime, plural } from '../lib/format';
import { t } from '../lib/i18n';
import { visibleVideos, watching } from '../lib/videos';

export function VideosPage() {
  const list = visibleVideos.value;
  return (
    <div class="page">
      <h1>{t('videos.title')}</h1>
      <p class="muted">{list.length ? `${plural(list.length, 'music video')} · ${t('videos.sub')}` : t('videos.none')}</p>
      <div class="grid">
        {list.map((v) => (
          <button class="b card video-card" onClick={() => (watching.value = v)} aria-label={t('videos.watch', { title: videoTitle(v) })}>
            <span class="card-art video-art">
              <Cover trackId={v.track_id} seed={v.title ?? '?'} radius={8} />
              <span class="video-play">
                <Icon name="play" size={18} fill />
              </span>
              {v.duration_ms > 0 && <span class="video-dur">{fmtTime(v.duration_ms / 1000)}</span>}
            </span>
            <span class="card-t">{videoTitle(v)}</span>
            <span class="card-s">{v.artist ? <ArtistNames name={v.artist} /> : t('videos.unknownArtist')}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
