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
