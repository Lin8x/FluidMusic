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
} from '../lib/player';
import { go, overlay, route, settings } from '../lib/store';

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

export function PlayerBar() {
  const t = nowPlaying.value;
  const q = queue.value;
  const away = outputId.value !== 'default' || !!remote.value;
  const sm = shuffleMode.value;
  const rep: IconName = 'repeat';
  return (
    <div class="playerwrap">
      <footer class="player" aria-label="Player">
        <div class="np">
          {t ? (
            <>
              <button class="b np-cover" aria-label="Open now playing" onClick={() => (overlay.value = 'nowplaying')}>
                <TrackCover t={t} size={52} radius={6} />
              </button>
              <div class="np-text">
                <button class="b lnk np-title" onClick={() => t.album_id != null && go({ name: 'album', id: t.album_id })}>
                  {trackTitle(t)}
                </button>
                <button class="b lnk np-artist" onClick={() => t.artist_id != null && go({ name: 'artist', id: t.artist_id })}>
                  {trackArtist(t)}
                </button>
              </div>
              <LikeButton t={t} size={18} />
            </>
          ) : (
            <div class="np-empty">Pick something to play</div>
          )}
        </div>
        <div class="ctl">
          <div class="ctl-row">
            <button
              class={`b hv round sm${sm !== 'off' ? ' on' : ''}`}
              aria-label={sm === 'discovery' ? 'Shuffle: discovery shuffle' : sm === 'on' ? 'Shuffle: on' : 'Shuffle: off'}
              title={sm === 'discovery' ? 'Discovery shuffle' : 'Shuffle'}
              onClick={toggleShuffle}
            >
              <Icon name="shuffle" size={17} />
              {sm === 'discovery' && <span class="rep1">+</span>}
            </button>
            <button class="b hv round" aria-label="Previous" onClick={prevTrack} disabled={!t}>
              <Icon name="prev" size={18} fill />
            </button>
            <button class="b playbtn" aria-label={playing.value ? 'Pause' : 'Play'} onClick={toggle} disabled={!t}>
              {buffering.value && playing.value ? <span class="spin" /> : <Icon name={playing.value ? 'pause' : 'play'} size={18} fill />}
            </button>
            <button class="b hv round" aria-label="Next" onClick={nextTrack} disabled={!t}>
              <Icon name="next" size={18} fill />
            </button>
            <button
              class={`b hv round sm${q.repeat !== 'off' ? ' on' : ''}`}
              aria-label={`Repeat: ${q.repeat}`}
              onClick={cycleRepeat}
            >
              <Icon name={rep} size={17} />
              {q.repeat === 'one' && <span class="rep1">1</span>}
            </button>
          </div>
          <div class="seek">
            <span class="t">{fmtTime(position.value)}</span>
            <Slider value={position.value} max={duration.value} onChange={seek} label="Seek" />
            <span class="t">{fmtTime(duration.value)}</span>
          </div>
        </div>
        <div class="right">
          {t && !t.external && (
            <span class="chip fmt" title={`${t.codec}${t.sample_rate ? ` · ${t.sample_rate / 1000} kHz` : ''}`}>
              {settings.value.streamQ === 'Original' ? fmtFormat(t) : `Opus · ${settings.value.streamQ}`}
            </span>
          )}
          <button
            class={`b hv sq${overlay.value === 'playon' || away ? ' on' : ''}`}
            aria-label={`Play on: ${outputName()}`}
            title={`Play on: ${outputName()}`}
            aria-expanded={overlay.value === 'playon'}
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
