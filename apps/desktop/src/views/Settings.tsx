import { BrowserSignIns } from './BrowserSignIns';
import { plural } from '../lib/format';
import { downloaded, removeAllDownloads } from '../lib/downloads';
import { useEffect, useState } from 'preact/hooks';
import { VISUAL_REACTS, type VisualReact } from '../lib/reactivity';
import { Icon, type IconName } from '../components/Icon';
import { Group, Row, Seg, Toggle } from '../components/SettingsUi';
import { AboutUpdates } from './AboutUpdates';
import { LockSection, ProfileSection } from './ProfileSettings';
import { AwayFromHome } from './Away';
import { LinkedDevices, ThisConnection } from './LinkedDevices';
import { inDecoy } from '../lib/profiles';
import { BackupServers, BackupsSection, SyncSection } from './SyncSettings';
import { clearLog, discoveryAllowed, loadSuggestions, logLookups } from '../lib/discovery';
import { activeProfile, data, viewData } from '../lib/profiles';
import { BackupCopies, MusicFolders } from './ServerAdmin';
import { openImport } from '../components/BringMusic';
import { canHideFiles, hiddenCount } from '../lib/hidden';
import { MusicSources } from '../components/MusicSources';
import { LibraryFileSection } from '../components/LibraryFile';
import { clearSearches, forgetSearch, searches } from '../lib/searchHistory';
import { deleteHistoryEverywhere, flushListens, setListenBrainzToken } from '../lib/listening';
import { looksLikeToken } from '../lib/listenbrainz';
import { buildExport, downloadText, exportFileName } from '../lib/exportData';
import { APP_ICONS, appIcon, iconNote, iconPlatform, setAppIcon } from '../lib/appIcon';
import { errText } from '../components/InfoPanel';
import type { StreamQuality, TokenInfo } from '../lib/api';
import { t } from '../lib/i18n';
import { speedLabel } from '../lib/playback';
import {
  CROSSFADES,
  DISCOVER_LEVELS,
  PODCAST_SPEEDS,
  api,
  privateSession,
  tracks,
  go,
  conn,
  disconnect,
  health,
  me,
  refreshLibrary,
  settings,
  showToast,
  updateSettings,
  visualSetting,
  type Settings as S,
} from '../lib/store';
import { APPEARANCES, THEMES, THEME_PARTS, contrast, hexToHsl, hslToHex, isHex, themeColors, type ThemePart } from '../lib/theme';
import { SourcesSection } from './SourcesSettings';
import { FollowingSection } from './FollowingSettings';

type SectionId = 'profile' | 'lock' | 'sync' | 'backups' | 'appearance' | 'playback' | 'following' | 'library' | 'privacy' | 'services' | 'server' | 'keys' | 'about';

type SectionDef = {
  id: SectionId;
  label: string;
  /** One line under the title, like the subtitle in system settings. */
  sub: string;
  icon: IconName;
  /** Colour of the icon tile, the way macOS, iOS and Android settings colour-code their rows. */
  tile: string;
  /** Extra words the search box matches, so "crossfade" finds Playback. */
  words: string;
};

// Grouped the way system settings are: who you are, how it sounds and looks,
// where your data goes, and the app itself.
const GROUPS: { title: string; items: SectionDef[] }[] = [
  {
    title: 'You',
    items: [
      {
        id: 'profile',
        label: 'Profile',
        sub: 'Your name, colour and photo, and the other profiles on this computer.',
        icon: 'artist',
        tile: '#5E5CE6',
        words: 'name photo avatar colour switch remove',
      },
      {
        id: 'lock',
        label: 'Lock and decoy',
        sub: 'A PIN or password for your profile, and a decoy mode that shows only the music you pick.',
        icon: 'lock',
        tile: '#8E8E93',
        words: 'pin password decoy lock now',
      },
    ],
  },
  {
    title: 'Listening',
    items: [
      {
        id: 'playback',
        label: 'Playback',
        sub: 'Streaming quality, gapless playback, crossfade and the visualiser.',
        icon: 'play',
        tile: '#FF375F',
        words: 'quality gapless crossfade volume normalize podcast speed visual react reactive intensity calm motion downloads offline autoplay next back previous similar loop start over',
      },
      {
        id: 'following',
        label: 'Following',
        sub: 'Whose new songs Home shows, and how often to look for them.',
        icon: 'artist',
        tile: '#FF6B2C',
        words: 'follow artists like hide hidden add automatically new releases release radar refresh youtube soundcloud',
      },
      {
        id: 'appearance',
        label: 'Appearance',
        sub: 'Light or dark, the theme, your own colours and the app icon.',
        icon: 'palette',
        tile: '#BF5AF2',
        words: 'theme dark light colour color accent contrast app icon logo dock taskbar',
      },
      {
        id: 'library',
        label: 'Library and import',
        sub: 'Your music folders, adding songs, the library file, and likes and playlists from other services.',
        icon: 'library',
        tile: '#FF9F0A',
        words: 'import spotify playlists likes music folders add folder add songs upload scan rescan local files library file metadata backup reinstall synced delete deleted remove hidden block',
      },
    ],
  },
  {
    title: 'Your data',
    items: [
      {
        id: 'sync',
        label: 'Sync',
        sub: 'Keep your likes, playlists and history the same on every device.',
        icon: 'sync',
        tile: '#0A84FF',
        words: 'devices link pair',
      },
      {
        id: 'backups',
        label: 'Backups',
        sub: 'Encrypted copies of your profile, so nothing is lost.',
        icon: 'backup',
        tile: '#30D158',
        words: 'restore encryption password export',
      },
      {
        id: 'privacy',
        label: 'Privacy',
        sub: 'Private sessions, search history, suggestions, lyrics lookups, ListenBrainz, and what left this computer.',
        icon: 'shield',
        tile: '#64D2FF',
        words: 'private session recent searches search history clear suggestions discovery lyrics listenbrainz history export delete log',
      },
      {
        id: 'services',
        label: 'Sources',
        sub: 'Everything besides your own music: online search, radio, podcasts, free downloads, playlist import, lyrics and your own servers.',
        icon: 'sparkle',
        tile: '#00B8A9',
        words: 'sources services plugins radio podcasts free music lyrics youtube spotify soundcloud audius jamendo ccmixter archive nextcloud playlist link import wasm install search add remove',
      },
    ],
  },
  {
    title: 'Server and app',
    items: [
      {
        id: 'server',
        label: 'Server',
        sub: 'The server you play from, its devices and folders, and backup servers.',
        icon: 'server',
        tile: '#636366',
        words: 'sign out token devices folders transcoding onion backup servers refresh',
      },
      {
        id: 'keys',
        label: 'Keyboard shortcuts',
        sub: 'Keys that work anywhere in FluidMusic.',
        icon: 'keyboard',
        tile: '#A2845E',
        words: 'shortcuts keys hotkeys',
      },
      {
        id: 'about',
        label: 'About and updates',
        sub: 'Version, release notes and updates.',
        icon: 'info',
        tile: '#3D7DD8',
        words: 'version update release notes licence',
      },
    ],
  },
];

const ALL_SECTIONS = GROUPS.flatMap((g) => g.items);

/** Panels laid out as several titled cards; the rest sit in one card. */
const GROUPED = new Set<SectionId>(['appearance', 'playback', 'following', 'privacy', 'server']);

function ColorEditor({ part, label }: { part: ThemePart; label: string }) {
  const s = settings.value;
  const colors = themeColors(s.theme, s.themeCustom);
  const value = colors[part];
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  useEffect(() => setText(value), [value]);
  const set = (hex: string) => updateSettings({ themeCustom: { ...s.themeCustom, [part]: hex.toUpperCase() } });
  const [h, sat, l] = hexToHsl(value);
  return (
    <div class="color-row">
      <button class="b hv color-main" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class="swatch" style={{ background: value }} />
        <span class="set-t">{label}</span>
        <span class="mono muted">{value}</span>
      </button>
      {open && (
        <div class="color-edit">
          <input type="color" value={value} aria-label={`${label} colour`} onInput={(e) => set((e.target as HTMLInputElement).value)} />
          <label class="hex">
            <span>Hex</span>
            <input
              value={text}
              maxLength={7}
              spellcheck={false}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value.trim();
                setText(v);
                const full = v.startsWith('#') ? v : '#' + v;
                if (isHex(full)) set(full);
              }}
            />
          </label>
          {(
            [
              ['Hue', h, 360, (v: number) => set(hslToHex(v, sat, l))],
              ['Saturation', sat, 100, (v: number) => set(hslToHex(h, v, l))],
              ['Lightness', l, 100, (v: number) => set(hslToHex(h, sat, v))],
            ] as const
          ).map(([name, v, max, f]) => (
            <label class="hsl">
              <span>{name}</span>
              <input type="range" min={0} max={max} value={v} onInput={(e) => f(Number((e.target as HTMLInputElement).value))} />
              <span class="mono">{v}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function Appearance() {
  const s = settings.value;
  const c = themeColors(s.theme, s.themeCustom);
  const ratio = contrast(c.ink, c.bg);
  const customised = Object.keys(s.themeCustom).length > 0;
  return (
    <>
      <Group>
        <Row title="Mode" sub="Light and dark apply to every theme. The accent colour stays yours.">
          <Seg label="Mode" value={s.appear} options={APPEARANCES} onPick={(v) => updateSettings({ appear: v })} />
        </Row>
      </Group>
      <Group title="Theme" foot="Picking a theme clears your custom colours.">
        <div class="set-block">
          <div class="themes">
            {THEMES.map((t) => (
              <button
                class={`b theme${s.theme === t.id ? ' on' : ''}`}
                aria-pressed={s.theme === t.id}
                onClick={() => updateSettings({ theme: t.id, themeCustom: {} })}
                style={{ background: t.c.bg, color: t.c.ink }}
              >
                <span class="theme-side" style={{ background: t.c.side }} />
                <span class="theme-card" style={{ background: t.c.card }}>
                  <span style={{ background: t.c.accent }} />
                </span>
                <span class="theme-n">{t.n}</span>
              </button>
            ))}
          </div>
        </div>
      </Group>
      <Group title="App icon" foot={iconNote(iconPlatform.value)}>
        <div class="set-block app-icons">
          {APP_ICONS.map(([id, name]) => (
            <button
              class={`b app-icon${appIcon.value === id ? ' on' : ''}`}
              aria-pressed={appIcon.value === id}
              onClick={() => void setAppIcon(id).catch(() => showToast('The icon couldn’t be changed'))}
            >
              <img src={`./icons/${id}.png`} width={64} height={64} alt="" />
              <span>{name}</span>
            </button>
          ))}
        </div>
      </Group>
      <Group title="Custom colours" foot="Change any part of the theme. Pick a colour, type a hex code, or adjust hue, saturation and lightness.">
        <div class="set-block">
          {THEME_PARTS.map(([p, label]) => (
            <ColorEditor part={p} label={label} />
          ))}
          {ratio < 4.5 && (
            <p class="warn" role="status">
              Text and background are hard to tell apart (contrast {ratio.toFixed(1)}:1). Aim for at least 4.5:1.
            </p>
          )}
          {customised && (
            <button class="b btn sm" onClick={() => updateSettings({ themeCustom: {} })}>
              Reset to {THEMES.find((t) => t.id === s.theme)?.n ?? 'theme'}
            </button>
          )}
        </div>
      </Group>
    </>
  );
}

const fadeName = (c: number) => (c === 0 ? t('playback.crossfadeOff') : t('playback.crossfadeSecs', { n: c }));

function Playback() {
  const s = settings.value;
  const canTranscode = health.value?.transcoding ?? false;
  return (
    <>
      <Group title="Quality">
        <Row
          title="Streaming quality"
          sub={
            canTranscode
              ? 'Original plays the file as it is. Lower settings use less data.'
              : 'Your server has no ffmpeg, so music always streams in its original format.'
          }
        >
          <Seg<StreamQuality>
            label="Streaming quality"
            value={canTranscode ? s.streamQ : 'Original'}
            options={['Original', 'High', 'Normal', 'Data saver']}
            onPick={(v) => canTranscode && updateSettings({ streamQ: v })}
          />
        </Row>
        {downloaded.value.size > 0 && (
          <Row title="Downloads" sub={`${plural(downloaded.value.size, 'song')} kept on this device for listening offline.`}>
            <button
              class="b btn danger"
              onClick={() => confirm('Remove every downloaded song from this device? They stay on your server.') && void removeAllDownloads()}
            >
              Remove all
            </button>
          </Row>
        )}
      </Group>
      <Group title="When the songs run out">
        <Row title="Play similar songs" sub="Go on with songs by the same or similar artists: first from your playlists with the last song, then the rest of your library (and a few you don't have, when suggestions are on).">
          <Toggle label="Play similar songs" on={s.autoplay !== false} onFlip={() => updateSettings({ autoplay: s.autoplay === false })} />
        </Row>
        <Row title="Download a new song" sub="Also download a song you don't have by the same or a similar artist in the background, and play it next. Needs the YouTube downloader, in Settings › Sources. Sends the artist's name to YouTube and Deezer through your server.">
          <Toggle label="Download a new song" on={s.nextDownload !== false} onFlip={() => updateSettings({ nextDownload: s.nextDownload === false })} />
        </Row>
        <Row title="Start over" sub="When there's nothing else to play, go back to the first song. Off stops the music there; the Next button still goes to the first song.">
          <Toggle label="Start over" on={s.nextLoop !== false} onFlip={() => updateSettings({ nextLoop: s.nextLoop === false })} />
        </Row>
      </Group>
      <Group title="Back button">
        <Row title="Start the song over first" sub="When a song is more than 3 seconds in, Back starts it over, and pressing it again goes to the previous song. Off always goes to the previous song.">
          <Toggle label="Start the song over first" on={!!s.backRestarts} onFlip={() => updateSettings({ backRestarts: !s.backRestarts })} />
        </Row>
      </Group>
      <Group title="Between songs">
        <Row title={t('playback.gapless')} sub={t('playback.gaplessSub')}>
          <Toggle label={t('playback.gapless')} on={s.gapless} onFlip={() => updateSettings({ gapless: !s.gapless })} />
        </Row>
        <Row title={t('playback.crossfade')} sub={t('playback.crossfadeSub')}>
          <Seg<string>
            label={t('playback.crossfade')}
            value={fadeName(s.crossfade)}
            options={CROSSFADES.map(fadeName)}
            onPick={(v) => updateSettings({ crossfade: CROSSFADES.find((c) => fadeName(c) === v) ?? 0 })}
          />
        </Row>
        <Row title={t('playback.normalize')} sub={t('playback.normalizeSub')}>
          <Toggle label={t('playback.normalize')} on={s.normalize} onFlip={() => updateSettings({ normalize: !s.normalize })} />
        </Row>
      </Group>
      <Group title="Podcasts">
        <Row title={t('playback.podcastSpeed')} sub={t('playback.podcastSpeedSub')}>
          <Seg<string>
            label={t('playback.podcastSpeed')}
            value={speedLabel(s.podcastSpeed)}
            options={PODCAST_SPEEDS.map(speedLabel)}
            onPick={(v) => updateSettings({ podcastSpeed: PODCAST_SPEEDS.find((x) => speedLabel(x) === v) ?? 1 })}
          />
        </Row>
      </Group>
      <Group title="Motion">
        <Row title={t('visual.title')} sub={t('visual.sub')}>
          <Seg<S['visual']>
            label={t('visual.title')}
            value={visualSetting(s)}
            options={['Auto', 'Waves', 'Bars', 'Pulse', 'Orbit', 'Off']}
            onPick={(v) => updateSettings({ visual: v, visualPicked: true })}
          />
        </Row>
        {s.visual !== 'Off' && (
          <Row title="Reacts to music" sub="How much the visual moves with the song. Steady keeps a calm beat instead.">
            <Seg<VisualReact> label="Reacts to music" value={s.visualReact} options={[...VISUAL_REACTS]} onPick={(v) => updateSettings({ visualReact: v })} />
          </Row>
        )}
        <Row title="Calm motion" sub="Fewer animations everywhere.">
          <Toggle label="Calm motion" on={s.calm} onFlip={() => updateSettings({ calm: !s.calm })} />
        </Row>
      </Group>
    </>
  );
}

function Devices() {
  const [list, setList] = useState<TokenInfo[] | null>(null);
  const [name, setName] = useState('');
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const load = () => api.value?.listTokens().then((l) => setList(l.filter((x) => !x.expires_at)), () => setList([]));
  useEffect(() => void load(), []);
  const create = async (e: Event) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    try {
      const r = await api.value!.createToken(n);
      setMade({ name: n, token: r.token });
      setName('');
      void load();
    } catch {
      showToast('Couldn’t create a token');
    }
  };
  return (
    <div class="set-block">
      <div class="set-t">Tokens</div>
      <div class="set-s">Each device signs in with its own token, so you can remove one without affecting the others.</div>
      {made && (
        <div class="token-box" role="status">
          <div>
            Token for <b>{made.name}</b>. Copy it now: it won’t be shown again.
          </div>
          <code class="mono sel">{made.token}</code>
          <div class="row-btns">
            <button class="b btn" onClick={() => navigator.clipboard?.writeText(made.token).then(() => showToast('Copied'))}>
              Copy
            </button>
            <button class="b btn" onClick={() => setMade(null)}>
              Done
            </button>
          </div>
        </div>
      )}
      <form class="inline-form" onSubmit={create}>
        <input
          value={name}
          maxLength={64}
          placeholder="Device name, e.g. Living room TV"
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          aria-label="Device name"
        />
        <button class="b btn" type="submit" disabled={!name.trim()}>
          <Icon name="plus" size={15} /> Add device
        </button>
      </form>
      {list?.map((t) => (
        <div class="dev-row">
          <span class="dev-n">
            {t.name}
            {t.id === me.value?.id && <span class="tag">This device</span>}
            {t.role === 'admin' && <span class="tag">Admin</span>}
          </span>
          <span class="muted dev-s">{t.last_used_at ? `Last used ${new Date(t.last_used_at * 1000).toLocaleDateString()}` : 'Never used'}</span>
          {t.id !== me.value?.id && (
            <button
              class="b btn danger sm"
              onClick={async () => {
                if (!confirm(`Remove ${t.name}? It will need a new token to connect again.`)) return;
                await api.value?.revokeToken(t.id);
                void load();
              }}
            >
              Remove
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Server() {
  const h = health.value;
  // Decoy mode can't manage the server or its devices.
  const admin = me.value?.role === 'admin' && !inDecoy.value;
  return (
    <>
      <Group title="Connected to">
        <Row title={h?.name ?? 'Server'} sub={[conn.value?.linked ? '' : conn.value?.url, h && `version ${h.version}`].filter(Boolean).join(' · ')}>
          <button class="b btn" onClick={() => void refreshLibrary()}>
            <Icon name="refresh" size={15} /> Refresh
          </button>
        </Row>
        <Row
          title="Transcoding"
          sub={h?.transcoding ? 'ffmpeg is installed: lower streaming qualities are available.' : 'Not available: install ffmpeg on the server.'}
        />
        {h?.onion_address && <Row title="Onion address" sub={h.onion_address} />}
      </Group>
      {!inDecoy.value && <ThisConnection />}
      {!inDecoy.value && admin && !conn.value?.local && !conn.value?.browser && <AwayFromHome />}
      {admin && (
        <Group title="Manage this server" foot="Only people with an admin token see this.">
          <MusicFolders />
          <BackupCopies />
          {!conn.value?.local && !conn.value?.browser && <LinkedDevices />}
          {!conn.value?.local && !conn.value?.browser && <BrowserSignIns />}
          <Devices />
        </Group>
      )}
      {!inDecoy.value && (
        <Group>
          <BackupServers />
        </Group>
      )}
      {!inDecoy.value && (
        <Group>
          <Row title="Sign out" sub="Forget this server on this device. Your music stays on the server.">
            <button class="b btn danger" onClick={disconnect}>
              Sign out
            </button>
          </Row>
        </Group>
      )}
    </>
  );
}

function ListenBrainz() {
  const s = settings.value;
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const waiting = data.value.listenbrainz_queue?.length ?? 0;
  if (inDecoy.value) return null;
  const check = async (e: Event) => {
    e.preventDefault();
    setErr('');
    if (!looksLikeToken(token)) return setErr(t('lb.badToken'));
    setBusy(true);
    try {
      const r = await api.value!.listenbrainzCheck(token.trim());
      logLookups(r.lookups ?? [], 'your server');
      if (!r.valid) return setErr(t('lb.notAccepted'));
      setListenBrainzToken(token.trim());
      setToken('');
      showToast(r.user ? t('lb.onAs', { user: r.user }) : t('lb.on'));
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="set-block">
      <div class="set-t">{t('lb.title')}</div>
      <div class="set-s">{t('lb.sub')}</div>
      {s.listenbrainzToken ? (
        <>
          <p class="set-s">
            {privateSession.value
              ? t('lb.pausedPrivate')
              : waiting
                ? t('lb.waiting', { n: waiting === 1 ? '1 listen is' : `${waiting} listens are` })
                : t('lb.upToDate')}
          </p>
          <div class="row-btns">
            {waiting > 0 && !privateSession.value && (
              <button
                class="b btn sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const r = await flushListens();
                  setBusy(false);
                  if (r.error) setErr(r.error);
                  else showToast(t('lb.sent', { n: r.sent === 1 ? '1 listen' : `${r.sent} listens` }));
                }}
              >
                {t('lb.sendNow')}
              </button>
            )}
            <button class="b btn danger sm" onClick={() => setListenBrainzToken('')}>
              {t('lb.turnOff')}
            </button>
          </div>
        </>
      ) : (
        <form class="inline-form" onSubmit={check}>
          <input
            type="password"
            value={token}
            maxLength={100}
            autoComplete="off"
            spellcheck={false}
            placeholder={t('lb.tokenPh')}
            aria-label={t('lb.token')}
            onInput={(e) => setToken((e.target as HTMLInputElement).value)}
          />
          <button class="b btn" type="submit" disabled={busy || !token.trim()}>
            {busy ? t('lb.checking') : t('lb.check')}
          </button>
        </form>
      )}
      {!s.listenbrainzToken && <p class="set-s">{t('lb.where')}</p>}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

function YourData() {
  if (inDecoy.value) return null;
  return (
    <Row title={t('data.title')} sub={t('data.sub')}>
      <div class="row-btns tight">
        <button
          class="b btn"
          onClick={() => {
            const d = data.value;
            const out = buildExport(d, tracks.value, activeProfile.value?.name ?? '');
            downloadText(exportFileName(), JSON.stringify(out, null, 2));
            showToast(t('data.exported', { file: exportFileName() }));
          }}
        >
          <Icon name="download" size={15} /> {t('data.export')}
        </button>
        <button
          class="b btn danger"
          onClick={() => {
            const n = (data.value.history ?? []).length;
            if (!confirm(t('data.deleteConfirm', { n: n === 1 ? '1 play' : `${n.toLocaleString()} plays` }))) return;
            deleteHistoryEverywhere();
            showToast(t('data.deleted'));
          }}
        >
          {t('data.delete')}
        </button>
      </div>
    </Row>
  );
}

/** Everything you searched for on this device. Pick one to search for it again. */
function SearchHistory() {
  const list = searches.value;
  return (
    <Group title={t('searches.title')}>
      <div class="set-block">
        <div class="set-head">
          <div class="set-t">{t('searches.recent')}</div>
          {list.length > 0 && (
            <button
              class="b lnk"
              onClick={() => {
                if (!confirm(t('searches.clearConfirm'))) return;
                clearSearches();
                showToast(t('searches.cleared'));
              }}
            >
              {t('searches.clear')}
            </button>
          )}
        </div>
        <div class="set-s">{t('searches.sub')}</div>
        {list.length === 0 && <p class="muted">{t('searches.none')}</p>}
        {list.length > 0 && (
          <div class="search-log">
            {list.map((e) => (
              <div class="recent-row" key={e.q}>
                <button class="b hv recent-q" aria-label={t('searches.again', { q: e.q })} onClick={() => go({ name: 'search', q: e.q })}>
                  <Icon name="clock" size={14} />
                  <span class="ellip">{e.q}</span>
                  <span class="recent-at">{new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</span>
                </button>
                <button class="b hv round xs" aria-label={t('searches.remove', { q: e.q })} onClick={() => forgetSearch(e.q)}>
                  <Icon name="close" size={12} stroke={2.4} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Group>
  );
}

const LEVEL_KEY = { Off: 'disc.level.off', 'A little': 'disc.level.little', Balanced: 'disc.level.balanced', Lots: 'disc.level.lots' } as const;

function Privacy() {
  const s = settings.value;
  const log = viewData.value.log ?? [];
  return (
    <>
      {!inDecoy.value && (
        <Group>
          <Row title={t('privacy.private')} sub={t('privacy.privateSub')}>
            <Toggle
              label={t('privacy.private')}
              on={privateSession.value}
              onFlip={() => {
                privateSession.value = !privateSession.value;
                showToast(privateSession.value ? t('privacy.privateOn') : t('privacy.privateOff'));
              }}
            />
          </Row>
        </Group>
      )}
      {!inDecoy.value && <SearchHistory />}
      <Group title="Suggestions">
        <Row
          title="Suggest new music"
          sub={
            inDecoy.value
              ? 'Off in this mode.'
              : 'New to you, the extra songs in your mixes and discovery shuffle. Your server asks Openverse (free and Creative Commons songs, no account) using only genre and artist names, never what you play or who you are.'
          }
        >
          <Toggle
            label="Suggest new music"
            on={s.discover && !inDecoy.value}
            onFlip={() => {
              if (inDecoy.value) return;
              updateSettings({ discover: !s.discover });
              if (!s.discover) setTimeout(() => void loadSuggestions(true), 50);
            }}
          />
        </Row>
        {!inDecoy.value && s.discover && (
          <Row title={t('disc.level')} sub={t(`${LEVEL_KEY[s.discoverLevel]}Sub` as 'disc.level.offSub')}>
            <Seg<string>
              label={t('disc.level')}
              value={t(LEVEL_KEY[s.discoverLevel])}
              options={DISCOVER_LEVELS.map((l) => t(LEVEL_KEY[l]))}
              onPick={(v) => updateSettings({ discoverLevel: DISCOVER_LEVELS.find((l) => t(LEVEL_KEY[l]) === v) ?? 'Balanced' })}
            />
          </Row>
        )}
        <Row title="Only free and Creative Commons songs" sub="Suggestions only come from catalogues that need no account and let you play songs in full." />
      </Group>
      <Group title="Online lookups">
        <Row title={t('privacy.lyrics')} sub={inDecoy.value ? t('privacy.offInDecoy') : t('privacy.lyricsSub')}>
          <Toggle
            label={t('privacy.lyrics')}
            on={s.lyricsOnline && !inDecoy.value}
            onFlip={() => !inDecoy.value && updateSettings({ lyricsOnline: !s.lyricsOnline })}
          />
        </Row>
        {!inDecoy.value && <Row title={t('privacy.radioPodcasts')} sub={t('privacy.radioPodcastsSub')} />}
      </Group>
      {!inDecoy.value && (
        <Group title="Your listening">
          <YourData />
          <ListenBrainz />
        </Group>
      )}
      <Group title="Activity">
        <div class="set-block">
          <div class="set-head">
            <div class="set-t">What left this computer</div>
            {log.length > 0 && (
              <button class="b lnk" onClick={clearLog}>
                Clear
              </button>
            )}
          </div>
          <div class="set-s">Every lookup FluidMusic made for this profile, newest first. There's no analytics and no crash reporting.</div>
          {log.length === 0 && <p class="muted">Nothing yet. Turn on suggestions or play a mix to see entries here.</p>}
          {log.slice(0, 100).map((l) => (
            <div class="log-row">
              <span class="log-at">{new Date(l.at).toLocaleString()}</span>
              <span class="log-to">{l.to}</span>
              <span class="log-what">{l.what}</span>
            </div>
          ))}
          {discoveryAllowed.value && (
            <button class="b btn sm" onClick={() => void loadSuggestions(true)}>
              Look for new songs now
            </button>
          )}
        </div>
      </Group>
    </>
  );
}

const KEYS: [string, string][] = [
  ['Space', 'Play or pause'],
  ['Ctrl/⌘ K', 'Command palette'],
  ['/', 'Search'],
  ['Ctrl/⌘ →', 'Next song'],
  ['Ctrl/⌘ ←', 'Previous song'],
  ['Alt ←  /  Alt →', 'Back and forward'],
  ['Esc', 'Close menus and panels'],
];

/** Sections that don't apply in decoy mode are left out of the list. */
const hidden = (id: SectionId) => inDecoy.value && (id === 'sync' || id === 'backups' || id === 'services' || id === 'following');

const matches = (d: SectionDef, q: string) => !q || `${d.label} ${d.sub} ${d.words}`.toLowerCase().includes(q);

export function SettingsPage({ section }: { section?: string }) {
  const pick = (id?: string): SectionId => ALL_SECTIONS.find((d) => d.id === (id === 'plugins' ? 'services' : id) && !hidden(d.id))?.id ?? 'appearance';
  const [cur, setCur] = useState<SectionId>(pick(section));
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (section) setCur(pick(section));
  }, [section]);
  const q = query.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((d) => !hidden(d.id) && matches(d, q)) })).filter((g) => g.items.length);
  const def = ALL_SECTIONS.find((d) => d.id === cur)!;
  return (
    <div class="page settings">
      <div class="set-layout">
        <nav class="set-nav" aria-label="Settings">
          <h1>Settings</h1>
          <label class="set-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              value={query}
              placeholder="Search settings"
              aria-label="Search settings"
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                // Enter opens the first match, like the search in system settings.
                if (e.key === 'Enter' && groups[0]) setCur(groups[0].items[0].id);
              }}
            />
          </label>
          <div class="set-nav-list" role="tablist" aria-orientation="vertical">
            {groups.map((g) => (
              <div class="set-nav-group" role="presentation">
                <div class="set-nav-h">{g.title}</div>
                {g.items.map((d) => (
                  <button
                    role="tab"
                    id={`set-tab-${d.id}`}
                    aria-selected={cur === d.id}
                    aria-controls="set-panel"
                    class={`b set-nav-i${cur === d.id ? ' on' : ''}`}
                    onClick={() => setCur(d.id)}
                  >
                    <span class="set-tile" style={{ '--tile': d.tile }}>
                      <Icon name={d.icon} size={14} stroke={2.2} />
                    </span>
                    <span class="set-nav-n">{d.label}</span>
                  </button>
                ))}
              </div>
            ))}
            {groups.length === 0 && <p class="muted set-none">No settings match “{query.trim()}”.</p>}
          </div>
        </nav>
        <section class="set-main" id="set-panel" role="tabpanel" aria-labelledby={`set-tab-${cur}`}>
          <header class="set-header">
            <span class="set-tile lg" style={{ '--tile': def.tile }}>
              <Icon name={def.icon} size={22} stroke={2.1} />
            </span>
            <div>
              <h2>{def.label}</h2>
              <p class="set-s">{def.sub}</p>
            </div>
          </header>
          <div class={`set-body set-${cur}${GROUPED.has(cur) ? '' : ' set-card'}`}>
            {cur === 'profile' && <ProfileSection />}
            {cur === 'lock' && <LockSection />}
            {cur === 'sync' && <SyncSection />}
            {cur === 'backups' && <BackupsSection />}
            {cur === 'appearance' && <Appearance />}
            {cur === 'playback' && <Playback />}
            {cur === 'following' && <FollowingSection />}
            {cur === 'library' && (
              <>
                {!inDecoy.value && (
                  <div class="set-block">
                    <div class="set-t">Music folders</div>
                    <div class="set-s">
                      The folders FluidMusic reads your music from. Files are read in place and never moved. Songs you add with Add song files are copied
                      into a music folder, filed by artist and album.
                    </div>
                    <MusicSources variant="settings" />
                  </div>
                )}
                {!inDecoy.value && <LibraryFileSection />}
                {!inDecoy.value && <NotMusic />}
                <div class="set-row">
                  <div class="set-l">
                    <div class="set-t">{t('bring.title')}</div>
                    <div class="set-s">{t('bring.sub')}</div>
                  </div>
                  <button class="b btn" onClick={openImport}>
                    {t('bring.go')}
                  </button>
                </div>
              </>
            )}
            {cur === 'server' && <Server />}
            {cur === 'privacy' && <Privacy />}
            {cur === 'services' && <SourcesSection />}
            {cur === 'keys' && (
              <div class="set-block">
                {KEYS.map(([k, d]) => (
                  <div class="key-row">
                    <span>{d}</span>
                    <kbd>{k}</kbd>
                  </div>
                ))}
              </div>
            )}
            {cur === 'about' && <AboutUpdates />}
          </div>
        </section>
      </div>
    </div>
  );
}

/** Files kept out of your music now live in Your Library › Hidden. */
function NotMusic() {
  const n = hiddenCount.value;
  return (
    <div class="set-block">
      <div class="set-t">Hidden and deleted songs</div>
      <div class="set-s">Voice memos, podcast episodes, audiobooks and sounds you moved out of your music, files you hid, songs you deleted in the last 30 days, and deleted songs kept from coming back are in Your Library › Hidden.</div>
      <Row title="Hidden" sub={n ? `${n} ${n === 1 ? 'item' : 'items'}` : 'Nothing hidden'}>
        <button class="b btn sm" onClick={() => go({ name: 'hidden' })}>
          Open
        </button>
      </Row>
      {canHideFiles.value && (
        <Row
          title="Keep deleted songs from coming back"
          sub="Ticks that box for you whenever you delete a song, so downloads and synced folders don't add it again. You're still asked before anything is deleted."
        >
          <Toggle
            label="Keep deleted songs from coming back"
            on={settings.value.blockDeleted === true}
            onFlip={() => updateSettings({ blockDeleted: settings.value.blockDeleted !== true })}
          />
        </Row>
      )}
    </div>
  );
}
