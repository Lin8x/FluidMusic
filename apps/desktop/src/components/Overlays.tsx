import { TrackArtists } from './ArtistLink';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from './Icon';
import { TrackCover } from './Cover';
import { SavePill } from './SaveSong';
import { onlineFrom } from '../lib/saveSong';
import { LiveBar, PodcastButtons, Slider } from './PlayerBar';
import { fmtFormat, fmtTime, trackArtist, trackTitle } from '../lib/format';
import {
  duration,
  nextTrack,
  nowPlaying,
  outputId,
  outputs,
  outputsSupported,
  playTracks,
  playing,
  position,
  prevTrack,
  refreshOutputs,
  remote,
  seek,
  selectRemote,
  setOutput,
  toggle,
  toggleShuffle,
  type Output,
} from '../lib/player';
import { visibleAlbums as albums, visibleArtists as artists, visibleTracks as tracks } from '../lib/library';
import {
  conn,
  disconnect,
  go,
  health,
  overlay,
  refreshLibrary,
  settings,
  toast,
  updateSettings,
  visualSetting,
  type Route,
  type Settings as S,
} from '../lib/store';
import { isLibraryTrack, publishedMs } from '../lib/api';
import { t } from '../lib/i18n';
import { lyricsOpen } from '../lib/lyrics';
import { Visualiser } from './Visualiser';
import { LyricsCard, LyricsPanel, currentLines, useLyrics } from './Lyrics';
import { THEMES } from '../lib/theme';
import { coverVars, useCoverLook } from '../lib/coverColors';
import { FAMILIES } from '../lib/instruments/families';
import { heard } from '../lib/instruments/listen';
import { activeProfile, inDecoy, lockNow, switchProfile } from '../lib/profiles';
import { otherPlayers, refreshPlayers } from '../lib/remote';
import { Avatar } from '../views/Profiles';
import { openInfo } from '../lib/info';
import { videoByTrack, watching, visibleVideos } from '../lib/videos';
import { privateSession } from '../lib/store';
import { history } from '../lib/listening';

function useEscape(close: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const close = () => (overlay.value = null);

/**
 * Closes a popup on a click anywhere outside it. The click still does its own
 * job, so pressing Home closes the popup and goes Home. The popup's own button
 * (marked data-opens) is left out: it already opens and closes it.
 */
function useClickAway(name: 'playon' | 'profile') {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const at = e.target as Element;
      if (!box.current?.contains(at) && !at.closest(`[data-opens="${name}"]`)) close();
    };
    // Before the click reaches its target, which may open something else.
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, []);
  return box;
}

// ---------- Play on ----------

const OUT_ICON: Record<Output['kind'], IconName> = {
  default: 'computer',
  bluetooth: 'bluetooth',
  headphones: 'headphones',
  speaker: 'speaker',
  hdmi: 'tv',
  other: 'speaker',
};

export function PlayOn() {
  useEscape(close);
  const box = useClickAway('playon');
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    void refreshOutputs();
    void refreshPlayers();
    const poll = setInterval(() => void refreshPlayers(), 8000);
    const onChange = () => void refreshOutputs();
    navigator.mediaDevices?.addEventListener?.('devicechange', onChange);
    return () => {
      clearInterval(poll);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onChange);
    };
  }, []);
  const outs = outputs.value;
  const named = outs.some((o) => o.id !== 'default' && !o.label.startsWith('Output '));
  const cur = outputId.value;
  const bt = outs.filter((o) => o.kind === 'bluetooth');
  const wired = outs.filter((o) => o.kind !== 'bluetooth' && o.id !== 'default');
  const curOut = outs.find((o) => o.id === cur);
  const item = (o: Output, name: string, sub: string) => {
    const on = !remote.value && cur === o.id;
    return (
      <button
        class={`b hv out${on ? ' on' : ''}`}
        aria-pressed={on}
        onClick={() => {
          if (remote.value) void selectRemote(null);
          void setOutput(o.id);
        }}
      >
        <span class="out-ic">
          <Icon name={OUT_ICON[o.kind]} size={18} />
        </span>
        <span class="out-text">
          <span class="out-n">{name}</span>
          <span class="out-s">{sub}</span>
        </span>
        {on && <Icon name="check" size={18} stroke={2.4} />}
      </button>
    );
  };
  return (
    <div ref={box} role="dialog" aria-label="Play on" class="pop playon scr">
      <div class="pop-h">Play on</div>
      <div class="grp">This device</div>
      {item({ id: 'default', label: 'System default', kind: 'default' }, 'This computer', 'Speakers or headphones plugged in here')}
      {wired.map((o) => item(o, o.label, o.kind === 'hdmi' ? 'Display or TV' : 'Output on this computer'))}
      {bt.length > 0 && <div class="grp">Bluetooth</div>}
      {bt.map((o) => item(o, o.label, 'Bluetooth'))}
      {otherPlayers.value.length > 0 && <div class="grp">FluidMusic on your server</div>}
      {otherPlayers.value.map((p) => {
        const on = remote.value?.id === p.id;
        return (
          <button
            class={`b hv out${on ? ' on' : ''}`}
            aria-pressed={on}
            onClick={() => void selectRemote(on ? null : { id: p.id, name: p.name })}
          >
            <span class="out-ic">
              <Icon name={p.kind === 'tv' ? 'tv' : p.kind === 'phone' || p.kind === 'tablet' ? 'speaker' : 'computer'} size={18} />
            </span>
            <span class="out-text">
              <span class="out-n">{p.name}</span>
              <span class="out-s">
                {p.state.playing && p.state.title ? `Playing ${p.state.title}` : 'FluidMusic on your server'}
              </span>
            </span>
            {on && <Icon name="check" size={18} stroke={2.4} />}
          </button>
        );
      })}
      {remote.value && (
        <p class="note">Your controls here change what plays on {remote.value.name}. Each device keeps its own volume.</p>
      )}
      {!outputsSupported.value && (
        <p class="note">This browser can't choose an output. Pick one in your system's sound settings.</p>
      )}
      {outputsSupported.value && !named && !asked && navigator.mediaDevices?.getUserMedia && (
        <button
          class="b hv pill"
          onClick={async () => {
            setAsked(true);
            // Browsers only reveal output names after a media permission.
            try {
              const s = await navigator.mediaDevices.getUserMedia({ audio: true });
              s.getTracks().forEach((t) => t.stop());
            } catch {
              /* declined */
            }
            await refreshOutputs();
          }}
        >
          Show device names
        </button>
      )}
      {curOut?.kind === 'bluetooth' && (
        <p class="note">
          Bluetooth sends a compressed copy, so lossless files won’t sound lossless on {curOut.label}.
        </p>
      )}
      <p class="note">
        To pair a new Bluetooth device, use your system's Bluetooth settings; it shows up here once connected.
      </p>
    </div>
  );
}

// ---------- Command palette ----------

interface Cmd {
  id: string;
  label: string;
  sub?: string;
  icon: IconName;
  run: () => void;
}

export function CommandPalette() {
  useEscape(close);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const commands: Cmd[] = useMemo(() => {
    const nav = (label: string, r: Route, icon: IconName): Cmd => ({ id: 'go:' + label, label: `Go to ${label}`, icon, run: () => go(r) });
    const s = settings.value;
    return [
      { id: 'play', label: playing.value ? 'Pause' : 'Play', icon: playing.value ? 'pause' : 'play', run: toggle },
      { id: 'next', label: 'Next song', icon: 'next', run: nextTrack },
      { id: 'prev', label: 'Previous song', icon: 'prev', run: prevTrack },
      { id: 'shuffle', label: 'Turn shuffle on or off', icon: 'shuffle', run: toggleShuffle },
      { id: 'all', label: 'Shuffle all songs', icon: 'shuffle', run: () => tracks.value.length && playTracks([...tracks.value].sort(() => Math.random() - 0.5)) },
      nav('Home', { name: 'home' }, 'home'),
      nav('Your Library', { name: 'library' }, 'library'),
      nav('Albums', { name: 'albums' }, 'album'),
      nav('Artists', { name: 'artists' }, 'artist'),
      nav('Songs', { name: 'songs' }, 'songs'),
      nav('Queue', { name: 'queue' }, 'queue'),
      ...(inDecoy.value
        ? []
        : [
            { id: 'go:radio', label: t('palette.radio'), icon: 'radio' as IconName, run: () => go({ name: 'radio' }) },
            { id: 'go:podcasts', label: t('palette.podcasts'), icon: 'podcast' as IconName, run: () => go({ name: 'podcasts' }) },
          ]),
      ...(nowPlaying.value && isLibraryTrack(nowPlaying.value)
        ? [{ id: 'lyrics', label: t('palette.lyrics'), icon: 'lyrics' as IconName, run: () => setTimeout(() => ((lyricsOpen.value = true), (overlay.value = 'nowplaying'))) }]
        : []),
      nav('Settings', { name: 'settings' }, 'settings'),
      { id: 'playon', label: 'Play on…', icon: 'cast', run: () => setTimeout(() => (overlay.value = 'playon')) },
      {
        id: 'appear',
        label: s.appear === 'Light' ? 'Switch to dark mode' : 'Switch to light mode',
        icon: 'sun',
        run: () => updateSettings({ appear: s.appear === 'Light' ? 'Dark' : 'Light' }),
      },
      ...THEMES.map((t) => ({ id: 'theme:' + t.id, label: `Theme: ${t.n}`, icon: 'palette' as IconName, run: () => updateSettings({ theme: t.id, themeCustom: {} }) })),
      { id: 'refresh', label: 'Refresh library', icon: 'refresh', run: () => void refreshLibrary() },
      ...(inDecoy.value
        ? []
        : [
            {
              id: 'private',
              label: privateSession.value ? t('palette.privateOff') : t('palette.privateOn'),
              icon: 'eye' as IconName,
              run: () => (privateSession.value = !privateSession.value),
            },
            { id: 'import', label: t('palette.import'), icon: 'upload' as IconName, run: () => go({ name: 'settings', section: 'library' }) },
            ...(history.value.length
              ? [{ id: 'rewind', label: t('palette.rewind'), icon: 'sparkle' as IconName, run: () => setTimeout(() => (overlay.value = 'rewind')) }]
              : []),
            ...(visibleVideos.value.length ? [{ id: 'go:videos', label: t('palette.videos'), icon: 'video' as IconName, run: () => go({ name: 'videos' }) }] : []),
          ]),
      ...(nowPlaying.value ? [{ id: 'info', label: t('palette.info'), icon: 'info' as IconName, run: () => openInfo(nowPlaying.value!) }] : []),
    ];
  }, [playing.value, settings.value, inDecoy.value, nowPlaying.value, privateSession.value, history.value.length, visibleVideos.value.length]);

  const items: Cmd[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return commands;
    const hit = (s: string | null | undefined) => !!s && s.toLowerCase().includes(needle);
    const cmds = commands.filter((c) => hit(c.label));
    const al = albums.value
      .filter((a) => hit(a.title) || hit(a.album_artist))
      .slice(0, 5)
      .map((a) => ({ id: 'al:' + a.id, label: a.title, sub: `Album · ${a.album_artist ?? 'Unknown artist'}`, icon: 'album' as IconName, run: () => go({ name: 'album', id: a.id }) }));
    const ar = artists.value
      .filter((a) => hit(a.name))
      .slice(0, 4)
      .map((a) => ({ id: 'ar:' + a.id, label: a.name, sub: 'Artist', icon: 'artist' as IconName, run: () => go({ name: 'artist', id: a.id }) }));
    const tr = tracks.value
      .filter((t) => hit(t.title))
      .slice(0, 6)
      .map((t) => ({ id: 'tr:' + t.id, label: trackTitle(t), sub: `Song · ${trackArtist(t)}`, icon: 'songs' as IconName, run: () => playTracks([t]) }));
    return [...cmds, ...tr, ...al, ...ar];
  }, [q, commands]);

  useEffect(() => setSel(0), [q]);
  const runAt = (i: number) => {
    const c = items[i];
    if (!c) return;
    close();
    c.run();
  };
  return (
    <>
      <div class="scrim" onClick={close} />
      <div role="dialog" aria-label="Command palette" class="palette">
        <label class="pal-in">
          <Icon name="search" size={16} />
          <input
            ref={input}
            value={q}
            placeholder="Type a command, song, album or artist"
            aria-label="Command"
            aria-controls="pal-list"
            aria-activedescendant={items[sel] ? `pal-${sel}` : undefined}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runAt(sel);
              }
            }}
          />
        </label>
        <div id="pal-list" role="listbox" class="pal-list scr">
          {items.length === 0 && <div class="empty-s">Nothing matches “{q}”</div>}
          {items.map((c, i) => (
            <button
              id={`pal-${i}`}
              role="option"
              aria-selected={i === sel}
              class={`b pal-item${i === sel ? ' sel' : ''}`}
              onMouseMove={() => setSel(i)}
              onClick={() => runAt(i)}
            >
              <Icon name={c.icon} size={16} />
              <span class="pal-l">{c.label}</span>
              {c.sub && <span class="pal-s">{c.sub}</span>}
            </button>
          ))}
        </div>
        <div class="pal-foot">↑↓ to choose · Enter to run · Esc to close</div>
      </div>
    </>
  );
}

// ---------- Profile / server menu ----------

export function ProfileMenu() {
  useEscape(close);
  const box = useClickAway('profile');
  const h = health.value;
  const p = activeProfile.value;
  return (
    <div ref={box} role="dialog" aria-label="Account and profiles" class="pop profile">
      <div class="pm-head">
        {p && <Avatar p={p} size={44} />}
        <div>
          <div class="pm-n">{p?.name ?? 'FluidMusic'}</div>
          <div class="pm-s">{h?.name ?? conn.value?.url}</div>
        </div>
      </div>
      <button class="b hv menu-i" onClick={() => { close(); switchProfile(); }}>
        <Icon name="users" size={16} /> Switch profile
      </button>
      {p?.lock && (
        <button class="b hv menu-i" onClick={() => { close(); lockNow(); }}>
          <Icon name="lock" size={16} /> Lock FluidMusic
        </button>
      )}
      <button class="b hv menu-i" onClick={() => { close(); go({ name: 'settings', section: 'profile' }); }}>
        <Icon name="settings" size={16} /> Profile and lock
      </button>
      <button class="b hv menu-i" onClick={() => { close(); go({ name: 'settings', section: 'server' }); }}>
        <Icon name="server" size={16} /> Server
      </button>
      {!inDecoy.value && (
        <button class="b hv menu-i" onClick={() => { close(); disconnect(); }}>
          <Icon name="logout" size={16} /> Sign out of this server
        </button>
      )}
    </div>
  );
}

// ---------- Now playing ----------

const VISUALS: S['visual'][] = ['Auto', 'Waves', 'Bars', 'Pulse', 'Orbit', 'Off'];

export function NowPlaying() {
  useEscape(close);
  const tr = nowPlaying.value;
  const lib = !!tr && isLibraryTrack(tr);
  // Lyrics load while Now playing is open (for the line under the title too).
  const lyr = useLyrics(lib ? tr : null);
  const body = useRef<HTMLDivElement>(null);
  // Opening or closing the full lyrics starts from the top, not where the card was.
  useEffect(() => void body.current?.scrollTo({ top: 0 }), [lyricsOpen.value]);
  const { look, light, vis: colors } = useCoverLook(tr);
  if (!tr) return null;
  const vis = visualSetting(settings.value);
  const songKey = `${tr.id}|${tr.title}`;
  const mix = heard.value?.song === songKey ? heard.value.mix : null;
  const hearing = mix && FAMILIES.filter((f) => mix[f] > 0).sort((a, b) => mix[b] - mix[a]).map((f) => t(`instrument.${f}`)).join(', ');
  const live = !!tr.radio;
  const showLyrics = lib && lyricsOpen.value;
  const lines = showLyrics ? null : currentLines(lyr);
  // Lyrics sit under the cover: scroll down for them, or open them in full.
  const hasCard = lib && !showLyrics && lyr?.status === 'ok';
  const top = tr.radio ? t('radio.liveRadio') : tr.podcast ? tr.podcast.show : (tr.album ?? '');
  const video = lib ? videoByTrack.value.get(tr.id) : undefined;
  return (
    <div role="dialog" aria-label="Now playing" class={`nowplaying${showLyrics ? ' with-lyrics' : ''}${hasCard ? ' has-card' : ''}`}
      style={coverVars(look)}
    >
      <div class="np-bg">
        <TrackCover t={tr} radius={0} />
      </div>
      <div class="np-wash" />
      <div class="np-vis">
        <Visualiser style={vis} playing={playing.value} song={{ id: songKey, genre: tr.genre, colors, light }} bpm={live ? 104 : 100} />
      </div>
      <div class="np-shade" />
      <div class="np-top">
        <button class="b hv round np-x" aria-label="Close" onClick={close}>
          <Icon name="close" size={18} stroke={2.2} />
        </button>
        <div class="np-top-t">{top}</div>
        <div class="np-pick" role="group" aria-label={t('visual.title')}>
          <span>{t('visual.title')}</span>
          {VISUALS.map((v) => (
            <button class={`b${vis === v ? ' on' : ''}`} aria-pressed={vis === v} title={v === 'Auto' && vis === 'Auto' && hearing ? t('visual.hearing', { list: hearing }) : undefined} onClick={() => updateSettings({ visual: v, visualPicked: true })}>
              {t(`visual.${v}`)}
            </button>
          ))}
        </div>
        {video && (
          <button class="b hv np-watch" onClick={() => (watching.value = video)}>
            <Icon name="video" size={16} /> {t('videos.watchVideo')}
          </button>
        )}
        <button class="b hv round np-x" aria-label={t('info.open')} title={t('info.open')} onClick={() => openInfo(tr)}>
          <Icon name="info" size={18} />
        </button>
        {lib && (
          <button
            class={`b hv round np-x${lyricsOpen.value ? ' on' : ''}`}
            aria-label={lyricsOpen.value ? t('lyrics.hide') : t('lyrics.show')}
            aria-pressed={lyricsOpen.value}
            title={t('lyrics.title')}
            onClick={() => (lyricsOpen.value = !lyricsOpen.value)}
          >
            <Icon name="lyrics" size={18} />
          </button>
        )}
      </div>
      <div ref={body} class="np-body scr">
        <div class="np-main">
          <div class="np-art">
            <TrackCover t={tr} radius={14} />
          </div>
          <div class="np-info">
            <div class="np-big">{trackTitle(tr)}</div>
            <div class="np-sub">
              {live ? (
                <span class="live-tag">
                  <span class="live-dot" />
                  {playing.value ? t('live.playing') : t('live')}
                </span>
              ) : null}
              <TrackArtists t={tr} />
              {!live && !tr.podcast && tr.album ? ` · ${tr.album}` : ''}
            </div>
            {lines && (
              <div class="np-line" aria-live="off">
                <div class="np-line-now">{lines.now}</div>
                {lines.next && <div class="np-line-next">{lines.next}</div>}
              </div>
            )}
            {live ? (
              <LiveBar big />
            ) : (
              <div class="seek big">
                <span class="t">{fmtTime(position.value)}</span>
                <Slider value={position.value} max={duration.value} onChange={seek} label="Seek" />
                <span class="t">{fmtTime(duration.value)}</span>
              </div>
            )}
            <div class="ctl-row big">
              <PodcastButtons which="before" />
              <button class="b hv round" aria-label="Previous" onClick={prevTrack} disabled={live}>
                <Icon name="prev" size={24} fill />
              </button>
              <button class="b playbtn big" aria-label={playing.value ? 'Pause' : 'Play'} onClick={toggle}>
                <Icon name={playing.value ? 'pause' : 'play'} size={26} fill />
              </button>
              <button class="b hv round" aria-label="Next" onClick={nextTrack} disabled={live}>
                <Icon name="next" size={24} fill />
              </button>
              <PodcastButtons which="after" />
            </div>
            {tr.external && (
              <div class="np-save">
                <SavePill t={tr} />
              </div>
            )}
            <div class="np-tech">
              {tr.radio
                ? [tr.radio.codec, tr.radio.bitrate ? t('radio.kbps', { n: tr.radio.bitrate }) : null, tr.genre].filter(Boolean).join(' · ')
                : tr.podcast
                  ? [publishedMs(tr.podcast.published) ? new Date(publishedMs(tr.podcast.published)!).toLocaleDateString() : null, tr.album].filter(Boolean).join(' · ')
                  : (
                    <>
                      {tr.external ? onlineFrom(tr) : fmtFormat(tr)}
                      {tr.sample_rate ? ` · ${(tr.sample_rate / 1000).toLocaleString()} kHz` : ''}
                      {tr.year ? ` · ${tr.year}` : ''}
                      {tr.genre ? ` · ${tr.genre}` : ''}
                    </>
                  )}
            </div>
          </div>
          {showLyrics && <LyricsPanel tr={tr} onCollapse={() => (lyricsOpen.value = false)} />}
        </div>
        {hasCard && <LyricsCard key={tr.id} st={lyr} onExpand={() => (lyricsOpen.value = true)} />}
      </div>
    </div>
  );
}

export function Toast() {
  const t = toast.value;
  if (!t) return null;
  return (
    <div class="toast" role="status" key={t.id}>
      {t.text}
      {t.action && (
        <button
          class="b toast-act"
          onClick={() => {
            toast.value = null;
            void t.action!.run();
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}
