import { plural } from '../lib/format';
import { downloaded, removeAllDownloads } from '../lib/downloads';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Row, Seg, Toggle } from '../components/SettingsUi';
import { AboutUpdates } from './AboutUpdates';
import { LockSection, ProfileSection } from './ProfileSettings';
import { inDecoy } from '../lib/profiles';
import { BackupServers, BackupsSection, SyncSection } from './SyncSettings';
import { clearLog, discoveryAllowed, loadSuggestions, logLookups } from '../lib/discovery';
import { activeProfile, data, viewData } from '../lib/profiles';
import { BackupCopies, MusicFolders } from './ServerAdmin';
import { ImportSection } from './Import';
import { deleteHistoryEverywhere, flushListens, setListenBrainzToken } from '../lib/listening';
import { looksLikeToken } from '../lib/listenbrainz';
import { buildExport, downloadText, exportFileName } from '../lib/exportData';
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
  conn,
  disconnect,
  health,
  me,
  refreshLibrary,
  settings,
  showToast,
  updateSettings,
  type Settings as S,
} from '../lib/store';
import {
  APPEARANCES,
  THEMES,
  THEME_PARTS,
  contrast,
  hexToHsl,
  hslToHex,
  isHex,
  themeColors,
  type ThemePart,
} from '../lib/theme';

const SECTIONS = [
  ['profile', 'Profile'],
  ['lock', 'Lock'],
  ['sync', 'Sync'],
  ['backups', 'Backups'],
  ['appearance', 'Appearance'],
  ['playback', 'Playback'],
  ['library', 'Library'],
  ['privacy', 'Privacy'],
  ['server', 'Server'],
  ['keys', 'Keyboard'],
  ['about', 'About and updates'],
] as const;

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
      <Row title="Appearance" sub="Light and dark apply to every theme. The accent colour stays yours.">
        <Seg label="Appearance" value={s.appear} options={APPEARANCES} onPick={(v) => updateSettings({ appear: v })} />
      </Row>
      <div class="set-block">
        <div class="set-t">Theme</div>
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
      <div class="set-block">
        <div class="set-head">
          <div class="set-t">Custom colours</div>
          {customised && (
            <button class="b lnk" onClick={() => updateSettings({ themeCustom: {} })}>
              Reset to {THEMES.find((t) => t.id === s.theme)?.n ?? 'theme'}
            </button>
          )}
        </div>
        <div class="set-s">Change any part of the theme. Pick a colour, type a hex code, or adjust hue, saturation and lightness.</div>
        {THEME_PARTS.map(([p, label]) => (
          <ColorEditor part={p} label={label} />
        ))}
        {ratio < 4.5 && (
          <p class="warn" role="status">
            Text and background are hard to tell apart (contrast {ratio.toFixed(1)}:1). Aim for at least 4.5:1.
          </p>
        )}
      </div>
    </>
  );
}

const fadeName = (c: number) => (c === 0 ? t('playback.crossfadeOff') : t('playback.crossfadeSecs', { n: c }));

function Playback() {
  const s = settings.value;
  const canTranscode = health.value?.transcoding ?? false;
  return (
    <>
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
      <Row title={t('playback.podcastSpeed')} sub={t('playback.podcastSpeedSub')}>
        <Seg<string>
          label={t('playback.podcastSpeed')}
          value={speedLabel(s.podcastSpeed)}
          options={PODCAST_SPEEDS.map(speedLabel)}
          onPick={(v) => updateSettings({ podcastSpeed: PODCAST_SPEEDS.find((x) => speedLabel(x) === v) ?? 1 })}
        />
      </Row>
      <Row title={t('visual.title')} sub={t('visual.sub')}>
        <Seg<S['visual']> label={t('visual.title')} value={s.visual} options={['Off', 'Waves', 'Bars', 'Pulse', 'Orbit']} onPick={(v) => updateSettings({ visual: v })} />
      </Row>
      <Row title="Calm motion" sub="Fewer animations everywhere.">
        <Toggle label="Calm motion" on={s.calm} onFlip={() => updateSettings({ calm: !s.calm })} />
      </Row>
    </>
  );
}

function Devices() {
  const [list, setList] = useState<TokenInfo[] | null>(null);
  const [name, setName] = useState('');
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const load = () => api.value?.listTokens().then(setList, () => setList([]));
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
      <div class="set-t">Devices</div>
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
        <input value={name} maxLength={64} placeholder="Device name, e.g. Living room TV" onInput={(e) => setName((e.target as HTMLInputElement).value)} aria-label="Device name" />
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
          <span class="muted dev-s">
            {t.last_used_at ? `Last used ${new Date(t.last_used_at * 1000).toLocaleDateString()}` : 'Never used'}
          </span>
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
      <Row title={h?.name ?? 'Server'} sub={`${conn.value?.url ?? ''}${h ? ` · version ${h.version}` : ''}`}>
        <button class="b btn" onClick={() => void refreshLibrary()}>
          <Icon name="refresh" size={15} /> Refresh
        </button>
      </Row>
      <Row title="Transcoding" sub={h?.transcoding ? 'ffmpeg is installed: lower streaming qualities are available.' : 'Not available: install ffmpeg on the server.'} />
      {h?.onion_address && <Row title="Onion address" sub={h.onion_address} />}
      {admin && <MusicFolders />}
      {admin && <BackupCopies />}
      {admin && <Devices />}
      {!inDecoy.value && <BackupServers />}
      {!inDecoy.value && (
        <Row title="Sign out" sub="Forget this server on this device. Your music stays on the server.">
          <button class="b btn danger" onClick={disconnect}>
            Sign out
          </button>
        </Row>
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
            {privateSession.value ? t('lb.pausedPrivate') : waiting ? t('lb.waiting', { n: waiting === 1 ? '1 listen is' : `${waiting} listens are` }) : t('lb.upToDate')}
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

const LEVEL_KEY = { Off: 'disc.level.off', 'A little': 'disc.level.little', Balanced: 'disc.level.balanced', Lots: 'disc.level.lots' } as const;

function Privacy() {
  const s = settings.value;
  const log = viewData.value.log ?? [];
  return (
    <>
      {!inDecoy.value && (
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
      )}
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
      <Row title={t('privacy.lyrics')} sub={inDecoy.value ? t('privacy.offInDecoy') : t('privacy.lyricsSub')}>
        <Toggle
          label={t('privacy.lyrics')}
          on={s.lyricsOnline && !inDecoy.value}
          onFlip={() => !inDecoy.value && updateSettings({ lyricsOnline: !s.lyricsOnline })}
        />
      </Row>
      {!inDecoy.value && <Row title={t('privacy.radioPodcasts')} sub={t('privacy.radioPodcastsSub')} />}
      <YourData />
      <ListenBrainz />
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

export function SettingsPage({ section }: { section?: string }) {
  const [cur, setCur] = useState(section ?? 'appearance');
  useEffect(() => {
    if (section) setCur(section);
  }, [section]);
  return (
    <div class="page settings">
      <h1>Settings</h1>
      <div class="tabs" role="tablist">
        {SECTIONS.filter(([id]) => !(inDecoy.value && (id === 'sync' || id === 'backups'))).map(([id, label]) => (
          <button role="tab" aria-selected={cur === id} class={`b tab${cur === id ? ' on' : ''}`} onClick={() => setCur(id)}>
            {label}
          </button>
        ))}
      </div>
      <div class="set-body" role="tabpanel">
        {cur === 'profile' && <ProfileSection />}
        {cur === 'lock' && <LockSection />}
        {cur === 'sync' && <SyncSection />}
        {cur === 'backups' && <BackupsSection />}
        {cur === 'appearance' && <Appearance />}
        {cur === 'playback' && <Playback />}
        {cur === 'library' && <ImportSection />}
        {cur === 'server' && <Server />}
        {cur === 'privacy' && <Privacy />}
        {cur === 'keys' && (
          <div class="set-block">
            {KEYS.map(([k, d]) => (
              <div class="key-row">
                <kbd>{k}</kbd>
                <span>{d}</span>
              </div>
            ))}
          </div>
        )}
        {cur === 'about' && <AboutUpdates />}
      </div>
    </div>
  );
}
