import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from './Icon';
import { TrackCover } from './Cover';
import { Slider } from './PlayerBar';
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
  type Route,
} from '../lib/store';
import { THEMES } from '../lib/theme';
import { activeProfile, inDecoy, lockNow, switchProfile } from '../lib/profiles';
import { otherPlayers, refreshPlayers } from '../lib/remote';
import { Avatar } from '../views/Profiles';

function useEscape(close: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const close = () => (overlay.value = null);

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
    <>
      <div class="scrim clear" onClick={close} />
      <div role="dialog" aria-label="Play on" class="pop playon scr">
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
    </>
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
      nav('Albums', { name: 'albums' }, 'album'),
      nav('Artists', { name: 'artists' }, 'artist'),
      nav('Songs', { name: 'songs' }, 'songs'),
      nav('Queue', { name: 'queue' }, 'queue'),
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
    ];
  }, [playing.value, settings.value]);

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
  const h = health.value;
  const p = activeProfile.value;
  return (
    <>
      <div class="scrim clear" onClick={close} />
      <div role="dialog" aria-label="Account and profiles" class="pop profile">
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
    </>
  );
}

// ---------- Now playing ----------

export function NowPlaying() {
  useEscape(close);
  const t = nowPlaying.value;
  if (!t) return null;
  const vis = settings.value.visual;
  return (
    <div role="dialog" aria-label="Now playing" class="nowplaying">
      <div class="np-bg">
        <TrackCover t={t} radius={0} />
      </div>
      <button class="b hv round np-close" aria-label="Close" onClick={close}>
        <Icon name="close" size={18} stroke={2.2} />
      </button>
      <div class="np-body scr">
        <div class={`np-art${playing.value && vis !== 'Off' && !settings.value.calm ? ` vis-${vis.toLowerCase()}` : ''}`}>
          <TrackCover t={t} radius={14} />
        </div>
        <div class="np-info">
          <div class="np-big">{trackTitle(t)}</div>
          <div class="np-sub">
            {trackArtist(t)}
            {t.album ? ` · ${t.album}` : ''}
          </div>
          <div class="seek big">
            <span class="t">{fmtTime(position.value)}</span>
            <Slider value={position.value} max={duration.value} onChange={seek} label="Seek" />
            <span class="t">{fmtTime(duration.value)}</span>
          </div>
          <div class="ctl-row big">
            <button class="b hv round" aria-label="Previous" onClick={prevTrack}>
              <Icon name="prev" size={24} fill />
            </button>
            <button class="b playbtn big" aria-label={playing.value ? 'Pause' : 'Play'} onClick={toggle}>
              <Icon name={playing.value ? 'pause' : 'play'} size={26} fill />
            </button>
            <button class="b hv round" aria-label="Next" onClick={nextTrack}>
              <Icon name="next" size={24} fill />
            </button>
          </div>
          <div class="np-tech">
            {t.external ? `${t.external.source} · ${t.external.license}` : fmtFormat(t)}
            {t.sample_rate ? ` · ${(t.sample_rate / 1000).toLocaleString()} kHz` : ''}
            {t.year ? ` · ${t.year}` : ''}
            {t.genre ? ` · ${t.genre}` : ''}
          </div>
        </div>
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
    </div>
  );
}
