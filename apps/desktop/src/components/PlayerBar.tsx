import { artistsOf, creditParts } from '../lib/credits';
import { Icon, type IconName } from './Icon';
import { TrackCover } from './Cover';
import { LikeButton } from './Lists';
import { fmtFormat, fmtTime, trackArtist, trackTitle } from '../lib/format';
import {
  buffering,
  cycleRepeat,
  duration,
  muted,
  nextTrack,
  nowPlaying,
  outputId,
  outputs,
  playing,
  position,
  prevTrack,
  queue,
  remote,
  seek,
  shuffleMode,
  setVolume,
  toggle,
  toggleMute,
  toggleShuffle,
  isPodcast,
  skipBy,
} from '../lib/player';
import { go, overlay, route, settings, updateSettings } from '../lib/store';
import { isLibraryTrack, type Track } from '../lib/api';
import { t as tr } from '../lib/i18n';
import { lyricsOpen } from '../lib/lyrics';
import { useCoverLook } from '../lib/coverColors';
import { nextSpeed, speedLabel } from '../lib/playback';

function openSource(t: Track): void {
  if (t.radio) go({ name: 'radio' });
  else if (t.podcast) go({ name: 'podcast', feed: t.podcast.feed });
  else if (t.album_id != null) go({ name: 'album', id: t.album_id });
}

export function outputName(): string {
  if (remote.value) return remote.value.name;
  const o = outputs.value.find((x) => x.id === outputId.value);
  return !o || o.id === 'default' ? 'This computer' : o.label;
}

export function Slider({
  value,
  max,
  onChange,
  label,
  class: cls = '',
}: {
  value: number;
  max: number;
  onChange: (v: number) => void;
  label: string;
  class?: string;
}) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <input
      class={`slider ${cls}`}
      type="range"
      min={0}
      max={max || 1}
      step="any"
      value={value}
      aria-label={label}
      style={{ '--pct': `${pct}%` }}
      onInput={(e) => onChange(Number((e.target as HTMLInputElement).value))}
    />
  );
}

/** Speed, −15 s and +30 s for podcast episodes. */
export function PodcastButtons({ which }: { which: 'before' | 'after' }) {
  if (!isPodcast.value) return null;
  const sp = settings.value.podcastSpeed;
  if (which === 'before')
    return (
      <>
        <button
          class="b hv speed"
          aria-label={`${tr('playback.speed')}: ${speedLabel(sp)}`}
          title={tr('playback.speed')}
          onClick={() => updateSettings({ podcastSpeed: nextSpeed(sp) })}
        >
          {speedLabel(sp)}
        </button>
        <button class="b hv round skip" aria-label={tr('playback.back15')} title={tr('playback.back15')} onClick={() => skipBy(-15)}>
          <Icon name="back15" size={20} />
          <span>15</span>
        </button>
      </>
    );
  return (
    <button class="b hv round skip" aria-label={tr('playback.fwd30')} title={tr('playback.fwd30')} onClick={() => skipBy(30)}>
      <Icon name="fwd30" size={20} />
      <span>30</span>
    </button>
  );
}

/** The red "Live" bar that replaces the seek bar for radio. */
export function LiveBar({ big = false }: { big?: boolean }) {
  return (
    <div class={`seek live${big ? ' big' : ''}`}>
      <span class="live-pill">{tr('live.badge')}</span>
      <span class="live-line" />
    </div>
  );
}

export function PlayerBar() {
  const t = nowPlaying.value;
  const q = queue.value;
  const away = outputId.value !== 'default' || !!remote.value;
  const sm = shuffleMode.value;
  const rep: IconName = 'repeat';
  const live = !!t?.radio;
  const { look } = useCoverLook(t);
  return (
    <div class="playerwrap">
      <footer class={`player${look ? ' tinted' : ''}`} style={look ? { '--cover-wash': look.wash } : undefined} aria-label="Player">
        <div class="np">
          {t ? (
            <>
              <button class="b np-cover" aria-label="Open now playing" onClick={() => (overlay.value = 'nowplaying')}>
                <TrackCover t={t} size={52} radius={6} />
              </button>
              <div class="np-text">
                <button class="b lnk np-title" onClick={() => openSource(t)}>
                  {trackTitle(t)}
                </button>
                <span class="np-artist">
                  {creditParts(trackArtist(t), artistsOf(t)).map((p) =>
                    p.artist ? (
                      <button class="b lnk" onClick={() => go({ name: 'artist', id: p.artist!.id })}>
                        {p.text}
                      </button>
                    ) : (
                      p.text
                    ),
                  )}
                </span>
              </div>
              <LikeButton t={t} size={18} />
            </>
          ) : (
            <div class="np-empty">Pick something to play</div>
          )}
        </div>
        <div class="ctl">
          <div class="ctl-row">
            <PodcastButtons which="before" />
            <button
              class={`b hv round sm${sm !== 'off' ? ' on' : ''}`}
              aria-label={sm === 'discovery' ? 'Shuffle: discovery shuffle' : sm === 'on' ? 'Shuffle: on' : 'Shuffle: off'}
              title={sm === 'discovery' ? 'Discovery shuffle' : 'Shuffle'}
              onClick={toggleShuffle}
              disabled={live}
            >
              <Icon name="shuffle" size={17} />
              {sm === 'discovery' && <span class="rep1">+</span>}
            </button>
            <button class="b hv round" aria-label="Previous" onClick={prevTrack} disabled={!t || live}>
              <Icon name="prev" size={18} fill />
            </button>
            <button class="b playbtn" aria-label={playing.value ? 'Pause' : 'Play'} onClick={toggle} disabled={!t}>
              {buffering.value && playing.value ? <span class="spin" /> : <Icon name={playing.value ? 'pause' : 'play'} size={18} fill />}
            </button>
            <button class="b hv round" aria-label="Next" onClick={nextTrack} disabled={!t || live}>
              <Icon name="next" size={18} fill />
            </button>
            <button
              class={`b hv round sm${q.repeat !== 'off' ? ' on' : ''}`}
              aria-label={`Repeat: ${q.repeat}`}
              onClick={cycleRepeat}
              disabled={live}
            >
              <Icon name={rep} size={17} />
              {q.repeat === 'one' && <span class="rep1">1</span>}
            </button>
            <PodcastButtons which="after" />
          </div>
          {live ? (
            <LiveBar />
          ) : (
            <div class="seek">
              <span class="t">{fmtTime(position.value)}</span>
              <Slider value={position.value} max={duration.value} onChange={seek} label="Seek" />
              <span class="t">{fmtTime(duration.value)}</span>
            </div>
          )}
        </div>
        <div class="right">
          {t && isLibraryTrack(t) && (
            <span class="chip fmt" title={`${t.codec}${t.sample_rate ? ` · ${t.sample_rate / 1000} kHz` : ''}`}>
              {settings.value.streamQ === 'Original' ? fmtFormat(t) : `Opus · ${settings.value.streamQ}`}
            </span>
          )}
          {t?.radio && (
            <span class="chip fmt live-chip" title={tr('radio.liveRadio')}>
              {[t.radio.codec, t.radio.bitrate ? tr('radio.kbps', { n: t.radio.bitrate }) : null].filter(Boolean).join(' · ') || tr('live')}
            </span>
          )}
          {t && isLibraryTrack(t) && (
            <button
              class={`b hv sq${overlay.value === 'nowplaying' && lyricsOpen.value ? ' on' : ''}`}
              aria-label={tr('lyrics.title')}
              title={tr('lyrics.title')}
              onClick={() => {
                lyricsOpen.value = true;
                overlay.value = 'nowplaying';
              }}
            >
              <Icon name="lyrics" size={17} />
            </button>
          )}
          <button
            class={`b hv sq${overlay.value === 'playon' || away ? ' on' : ''}`}
            aria-label={`Play on: ${outputName()}`}
            title={`Play on: ${outputName()}`}
            aria-expanded={overlay.value === 'playon'}
            data-opens="playon"
            onClick={() => (overlay.value = overlay.value === 'playon' ? null : 'playon')}
          >
            <Icon name="cast" size={17} />
          </button>
          <button
            class={`b hv sq${route.value.name === 'queue' ? ' on' : ''}`}
            aria-label="Queue"
            onClick={() => go({ name: 'queue' })}
          >
            <Icon name="queue" size={17} />
          </button>
          <button class="b hv sq" aria-label="Now playing" onClick={() => (overlay.value = 'nowplaying')} disabled={!t}>
            <Icon name="expand" size={16} />
          </button>
          <div class="vol">
            <button class="b hv sq" aria-label={muted.value ? 'Unmute' : 'Mute'} onClick={toggleMute}>
              <Icon name={muted.value || settings.value.volume === 0 ? 'mute' : 'volume'} size={17} />
            </button>
            <Slider value={muted.value ? 0 : settings.value.volume} max={1} onChange={setVolume} label="Volume" class="volslider" />
          </div>
        </div>
      </footer>
      {away && (
        <button class="b playing-on" onClick={() => (overlay.value = 'playon')}>
          <Icon name="cast" size={13} />
          Playing on {outputName()}
        </button>
      )}
    </div>
  );
}
