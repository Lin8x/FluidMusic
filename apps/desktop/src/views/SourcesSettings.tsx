// Settings › Sources: everything FluidMusic can use besides your own music,
// in one list grouped by what it does. Services (switches in your profile)
// and plugins (run by your server) used to be two pages that overlapped;
// here each is one row, with its own page behind Settings.
import { useEffect, useState } from 'preact/hooks';
import { Toggle } from '../components/SettingsUi';
import type { PluginView } from '../lib/api';
import { loadPlugins, pluginList, pluginsError, pluginStatus } from '../lib/plugins';
import { inDecoy } from '../lib/profiles';
import { prefs, serviceOf, setService, type Service } from '../lib/services';
import { GROUPED_PLUGINS, SOURCE_GROUPS } from '../lib/sourceGroups';
import { api, conn, health, me, settings, showToast } from '../lib/store';
import { FromFile, PluginPage, PluginTile, act } from './PluginsSettings';
import { ServicePage, Status, Tile } from './ServicesSettings';
import { DownloadList } from '../components/PasteLink';
import { dlJobs, dlTool, loadSiteDownloads } from '../lib/siteDownloads';

const isAdmin = () => !!conn.value?.local || me.value?.role === 'admin';

function ServiceRow({ s, open }: { s: Service; open: () => void }) {
  const p = prefs(settings.value, s.id);
  if (!p.added)
    return (
      <div class="svc-row">
        <Tile s={s} />
        <div class="svc-l">
          <div class="set-t">{s.name}</div>
          <div class="set-s">{s.line}</div>
        </div>
        <button
          class="b btn primary sm"
          onClick={() => {
            setService(s.id, (x) => ({ ...x, added: true, on: true }));
            showToast(`${s.name} added`);
            open();
          }}
        >
          Add
        </button>
      </div>
    );
  return (
    <div class="svc-row">
      <Tile s={s} />
      <button class="b svc-l" style={{ textAlign: 'left' }} onClick={open} aria-label={`${s.name} settings`}>
        <div class="set-t">{s.name}</div>
        <div class="set-s">
          {s.line} · {s.caps.join(', ')}
        </div>
        <Status s={s} />
      </button>
      <Toggle on={p.on} label={`Use ${s.name}`} onFlip={() => setService(s.id, (x) => ({ ...x, on: !x.on }))} />
    </div>
  );
}

function PluginRow({ p, installed, open }: { p: PluginView; installed: boolean; open: () => void }) {
  const admin = isAdmin();
  if (!installed)
    return (
      <div class="svc-row">
        <PluginTile p={p} />
        <div class="svc-l">
          <div class="set-t">{p.name}</div>
          <div class="set-s">{p.about}</div>
        </div>
        {admin ? (
          <button
            class="b btn primary sm"
            onClick={() =>
              void act(() => api.value!.installPlugin(p.id), `${p.name} added`).then(() => {
                if (p.settings.length && pluginList.value?.installed.some((x) => x.id === p.id)) open();
              })
            }
          >
            Add
          </button>
        ) : (
          <span class="muted">Ask an admin</span>
        )}
      </div>
    );
  const st = pluginStatus(p);
  return (
    <div class="svc-row">
      <PluginTile p={p} />
      <button class="b svc-l" style={{ textAlign: 'left' }} onClick={open} aria-label={`${p.name} settings`}>
        <div class="set-t">{p.name}</div>
        <div class="set-s">{p.perms.join(' · ')}</div>
        <div class={st.kind === 'ok' ? 'svc-ok' : st.kind === 'off' ? 'muted' : 'svc-wait'}>{st.text}</div>
      </button>
      <Toggle on={p.on} label={`Use ${p.name}`} onFlip={() => admin && void act(() => api.value!.setPlugin(p.id, { on: !p.on }))} />
      {st.kind === 'err' && admin && (
        <button class="b btn sm" onClick={() => void act(() => api.value!.setPlugin(p.id, { on: true }), `${p.name} is on again`)}>
          Try again
        </button>
      )}
    </div>
  );
}

export function SourcesSection() {
  const [svc, setSvc] = useState<string | null>(null);
  const [plugin, setPlugin] = useState<string | null>(null);
  const [file, setFile] = useState(false);
  useEffect(() => {
    if (!inDecoy.value) void loadPlugins(api.value);
  }, [api.value]);
  if (inDecoy.value) return <p class="muted">Sources aren't used in this mode.</p>;
  const st = settings.value;
  const list = pluginList.value;
  const admin = isAdmin();
  const s = svc ? serviceOf(svc) : undefined;
  if (s) return <ServicePage s={s} back={() => setSvc(null)} backTo="Sources" />;
  const cur = plugin ? list?.installed.find((p) => p.id === plugin) : undefined;
  if (cur) return <PluginPage p={cur} admin={admin} back={() => setPlugin(null)} backTo="Sources" />;
  if (file) return <FromFile back={() => setFile(false)} backTo="Sources" />;
  const installed = (id: string) => list?.installed.find((p) => p.id === id);
  const offered = (id: string) => list?.catalog.find((p) => p.id === id);
  const fromFile = (list?.installed ?? []).filter((p) => !GROUPED_PLUGINS.has(p.id));
  const oldServer = !list && pluginsError.value && /not found|404/i.test(pluginsError.value);
  return (
    <>
      <p class="set-s">
        Everything FluidMusic can use besides your own music, grouped by what it does. Each one goes through your server, and every lookup is listed in
        Privacy.
      </p>
      <div class="svc-row">
        <span class="svc-tile" style={{ background: 'var(--accent)' }}>
          F
        </span>
        <div class="svc-l">
          <div class="set-t">{conn.value?.local ? 'Music on this computer' : (health.value?.name ?? 'Your server')}</div>
          <div class="set-s">Your library · Play, Search, Sync</div>
        </div>
        <span class="muted">Always on</span>
      </div>
      {SOURCE_GROUPS.map((g) => {
        // Added services first, then ones you can add; the same for plugins.
        const services = g.services.map(serviceOf).filter((x): x is Service => !!x);
        const svcRows = [...services.filter((x) => prefs(st, x.id).added), ...services.filter((x) => !prefs(st, x.id).added)];
        const plugIn = g.plugins.map(installed).filter((x): x is PluginView => !!x);
        const plugOut = g.plugins.map(offered).filter((x): x is PluginView => !!x);
        if (!svcRows.length && !plugIn.length && !plugOut.length) return null;
        return (
          <section class="src-group" aria-label={g.title}>
            <div class="set-t src-group-t">{g.title}</div>
            <p class="set-s">{g.sub}</p>
            {svcRows.map((x) => (
              <ServiceRow s={x} open={() => setSvc(x.id)} />
            ))}
            {plugIn.map((p) => (
              <PluginRow p={p} installed open={() => setPlugin(p.id)} />
            ))}
            {plugOut.map((p) => (
              <PluginRow p={p} installed={false} open={() => setPlugin(p.id)} />
            ))}
          </section>
        );
      })}
      <DownloadTools />
      {(fromFile.length > 0 || admin) && list && (
        <section class="src-group" aria-label="Added from a file">
          <div class="set-t src-group-t">Added from a file</div>
          <p class="set-s">Plugins someone wrote for FluidMusic. Your server runs them in a sandbox, and each can only reach the sites it lists. They weren't reviewed here.</p>
          {fromFile.map((p) => (
            <PluginRow p={p} installed open={() => setPlugin(p.id)} />
          ))}
          {admin && (
            <div class="row-btns">
              <button class="b btn" onClick={() => setFile(true)}>
                Install from a file…
              </button>
            </div>
          )}
        </section>
      )}
      {oldServer && <p class="muted">Your server needs updating to list free download sources, lyrics sites and playlist links here.</p>}
      {!admin && list && <p class="set-s">Only an admin of this server can add or change the sources it runs, marked “Ask an admin”.</p>}
      <p class="set-s">Playlists and likes from Spotify, YouTube, Apple Music and others come in through Settings › Library and import.</p>
    </>
  );
}

/** What you agree to before downloads turn on. */
export const DOWNLOAD_NOTE =
  'Only download what you have the right to keep: your own uploads, free and Creative Commons music, or songs the artist lets you download. Downloading from YouTube, SoundCloud and other sites can be against their terms, and in some countries against copyright law, and you are responsible for what you download. Protected (DRM) music, such as Spotify’s, can’t be downloaded.';

/**
 * yt-dlp downloads: off until an admin reads the note and turns them on.
 * Turning on fetches yt-dlp from its GitHub releases, checked against the
 * published checksum; the server looks for a newer one every day.
 */
function DownloadTools() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadSiteDownloads(api.value);
  }, [api.value]);
  const tool = dlTool.value;
  if (!tool) return null;
  const admin = isAdmin();
  const set = async (body: { on?: boolean; update?: boolean }, done: string) => {
    setBusy(true);
    try {
      dlTool.value = await api.value!.setDownloadTool(body);
      showToast(done);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'That didn’t work');
      void loadSiteDownloads(api.value);
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  const status = !tool.supported
    ? 'yt-dlp doesn’t run on this server’s computer'
    : busy || tool.installing
      ? 'Getting yt-dlp…'
      : tool.error && tool.on
        ? tool.error
        : tool.ready
          ? `Ready · yt-dlp ${tool.version ?? ''}`
          : 'Off';
  return (
    <section class="src-group" aria-label="Download tools">
      <div class="set-t src-group-t">Download tools</div>
      <p class="set-s">Save songs and videos from YouTube, SoundCloud, Bandcamp and about 1,800 other sites, from Search or by pasting a link in Add music.</p>
      <div class="svc-row">
        <span class="svc-tile" style={{ background: '#FF0033' }} aria-hidden="true">
          y
        </span>
        <div class="svc-l">
          <div class="set-t">Downloads with yt-dlp</div>
          <div class="set-s">Free, open-source downloader · Songs as M4A{tool.ffmpeg ? ', videos up to 1080p' : ', videos up to 360p (no ffmpeg)'}</div>
          <div class={tool.error && tool.on ? 'svc-wait' : tool.ready ? 'svc-ok' : 'muted'}>{status}</div>
        </div>
        {tool.supported && admin && (
          <Toggle
            on={tool.on}
            label="Use yt-dlp downloads"
            onFlip={() => {
              if (busy) return;
              if (tool.on) void set({ on: false }, 'Downloads off, yt-dlp removed');
              else setAsking(true);
            }}
          />
        )}
        {tool.supported && !admin && <span class="muted">Ask an admin</span>}
      </div>
      {asking && (
        <div class="warn-box" role="alertdialog" aria-label="Before you turn on downloads">
          <div class="set-t">Before you turn on downloads</div>
          <p class="set-s">{DOWNLOAD_NOTE}</p>
          <p class="set-s">
            FluidMusic fetches yt-dlp from its GitHub releases, checks it against the published checksum, keeps it with your server’s data, and looks for a
            newer one every day while this is on. Turning it off deletes it.
          </p>
          <div class="row-btns">
            <button class="b btn primary" disabled={busy} onClick={() => void set({ on: true }, 'Downloads are on')}>
              {busy ? 'Getting yt-dlp…' : 'I understand, turn it on'}
            </button>
            <button class="b btn" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {tool.on && admin && (
        <div class="row-btns">
          <button class="b btn sm" disabled={busy} onClick={() => void set({ update: true }, 'yt-dlp is up to date')}>
            Check for a newer yt-dlp
          </button>
          {tool.checked > 0 && <span class="muted">Last checked {new Date(tool.checked * 1000).toLocaleString()}</span>}
        </div>
      )}
      {dlJobs.value.length > 0 && <DownloadList />}
    </section>
  );
}
