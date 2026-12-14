// Settings › Services: every outside service with its own switch, a page of
// settings for each, and Add a service. Same rules as the Android app.
import { useState } from 'preact/hooks';
import { Row, Toggle } from '../components/SettingsUi';
import { inDecoy } from '../lib/profiles';
import { conn, go, health, settings, showToast } from '../lib/store';
import { FreeDownloads } from './PluginsSettings';
import { addedServices, hasKey, prefs, servicesToAdd, serviceOf, setService, type Service, type ServicePrefs } from '../lib/services';

function Tile({ s, big }: { s: Service; big?: boolean }) {
  const size = big ? 44 : 32;
  return (
    <span class="svc-tile" style={{ background: s.color, width: `${size}px`, height: `${size}px` }} aria-hidden="true">
      {s.name[0]}
    </span>
  );
}

function status(s: Service): [string, 'ok' | 'wait' | 'off'] {
  const p = prefs(settings.value, s.id);
  if (!p.on) return ['Off', 'off'];
  if (s.keyHelp && !hasKey(p)) return ['Needs its client ID and secret', 'wait'];
  return ['Ready', 'ok'];
}

function Status({ s }: { s: Service }) {
  const [text, kind] = status(s);
  return <div class={kind === 'ok' ? 'svc-ok' : kind === 'wait' ? 'svc-wait' : 'muted'}>{text}</div>;
}

function Keys({ s, p }: { s: Service; p: ServicePrefs }) {
  const [id, setId] = useState(p.clientId);
  const [secret, setSecret] = useState(p.clientSecret);
  const save = (a: string, b: string) => {
    setService(s.id, (x) => ({ ...x, clientId: a.trim(), clientSecret: b.trim() }));
    showToast(a ? `${s.name} key saved` : `${s.name} key cleared`);
  };
  return (
    <div class="set-block">
      <div class="set-t">Client ID and secret</div>
      <div class="set-s">{s.keyHelp}</div>
      <label class="field">
        <span>Client ID</span>
        <input value={id} spellcheck={false} autoComplete="off" onInput={(e) => setId((e.target as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span>Client secret</span>
        <input type="password" value={secret} autoComplete="off" onInput={(e) => setSecret((e.target as HTMLInputElement).value)} />
      </label>
      <div class="row-btns">
        <button class="b btn primary" disabled={id === p.clientId && secret === p.clientSecret} onClick={() => save(id, secret)}>
          Save
        </button>
        {hasKey(p) && (
          <button
            class="b btn"
            onClick={() => {
              setId('');
              setSecret('');
              save('', '');
            }}
          >
            Clear
          </button>
        )}
      </div>
      <div class="set-s">Kept in your profile, encrypted, and synced to your other devices like your other settings. Sent only to your server, which uses it to search.</div>
    </div>
  );
}

function ServicePage({ s, back }: { s: Service; back: () => void }) {
  const p = prefs(settings.value, s.id);
  const set = (f: (x: ServicePrefs) => ServicePrefs) => setService(s.id, f);
  return (
    <>
      <button class="b lnk" onClick={back}>
        ‹ Services
      </button>
      <div class="svc-row">
        <Tile s={s} big />
        <div class="svc-l">
          <div class="set-t">{s.name}</div>
          <Status s={s} />
        </div>
      </div>
      <p class="set-s">{s.what}</p>
      <div class="svc-caps">
        {s.caps.map((c) => (
          <span>{c}</span>
        ))}
      </div>
      <Row title={`Use ${s.name}`} sub={p.on ? 'On' : 'Off. Nothing is looked up.'}>
        <Toggle on={p.on} label={`Use ${s.name}`} onFlip={() => set((x) => ({ ...x, on: !x.on }))} />
      </Row>
      {s.searchable && (
        <Row title="Use in search" sub="Include it when you search">
          <Toggle on={p.search} label="Use in search" onFlip={() => set((x) => ({ ...x, search: !x.search }))} />
        </Row>
      )}
      {s.homeShelves && (
        <Row title="Suggestions on Home" sub={s.id === 'radio' ? 'Your favourite and popular stations on Home' : 'New to you, and new songs in your mixes'}>
          <Toggle on={p.home} label="Suggestions on Home" onFlip={() => set((x) => ({ ...x, home: !x.home }))} />
        </Row>
      )}
      {s.keyHelp && <Keys s={s} p={p} />}
      <Row title="What it sends" sub={`${s.sends} It goes through your server, never straight from this app.`} />
      {s.searchable && (
        <Row title="Try it">
          <button class="b btn" onClick={() => go({ name: s.id === 'radio' ? 'radio' : 'search' })}>
            {s.id === 'radio' ? 'Open Radio' : 'Search'}
          </button>
        </Row>
      )}
      <Row title="Remove from your list" sub="Turns it off and hides it here. Add it back with Add a service.">
        <button
          class="b btn danger"
          onClick={() => {
            set((x) => ({ ...x, added: false, on: false }));
            showToast(`${s.name} removed`);
            back();
          }}
        >
          Remove
        </button>
      </Row>
    </>
  );
}

export function ServicesSection() {
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [plugin, setPlugin] = useState<string | null>(null);
  if (inDecoy.value) return <p class="muted">Services aren't used in this mode.</p>;
  const st = settings.value;
  const svc = open ? serviceOf(open) : undefined;
  if (svc) return <ServicePage s={svc} back={() => setOpen(null)} />;
  if (plugin) return <FreeDownloads open={plugin} setOpen={setPlugin} />;
  if (adding)
    return (
      <>
        <button class="b lnk" onClick={() => setAdding(false)}>
          ‹ Services
        </button>
        <p class="set-s">YouTube works straight away. Spotify and SoundCloud need a free client ID and secret from their developer sites, which you paste in after adding them.</p>
        {servicesToAdd(st).map((s) => (
          <div class="svc-row">
            <Tile s={s} />
            <div class="svc-l">
              <div class="set-t">{s.name}</div>
              <div class="set-s">
                {s.line} · {s.caps.join(', ')}
              </div>
            </div>
            <button
              class="b btn primary"
              onClick={() => {
                setService(s.id, (x) => ({ ...x, added: true, on: true }));
                showToast(`${s.name} added`);
                setAdding(false);
                setOpen(s.id);
              }}
            >
              Add
            </button>
          </div>
        ))}
      </>
    );
  return (
    <>
      <p class="set-s">What your server can use besides your own music. Each one goes through your server, and every lookup is listed in Privacy.</p>
      <div class="svc-row">
        <span class="svc-tile" style={{ background: 'var(--accent)' }}>F</span>
        <div class="svc-l">
          <div class="set-t">{conn.value?.local ? 'Music on this computer' : health.value?.name ?? 'Your server'}</div>
          <div class="set-s">Your library · Play, Search, Sync</div>
        </div>
        <span class="muted">Always on</span>
      </div>
      {addedServices(st).map((s) => (
        <div class="svc-row">
          <Tile s={s} />
          <button class="b svc-l" style={{ textAlign: 'left' }} onClick={() => setOpen(s.id)} aria-label={`${s.name} settings`}>
            <div class="set-t">{s.name}</div>
            <div class="set-s">
              {s.line} · {s.caps.join(', ')}
            </div>
            <Status s={s} />
          </button>
          <Toggle on={prefs(st, s.id).on} label={`Use ${s.name}`} onFlip={() => setService(s.id, (x) => ({ ...x, on: !x.on }))} />
          <button class="b btn sm" onClick={() => setOpen(s.id)}>
            Settings
          </button>
        </div>
      ))}
      <div class="row-btns" style={{ marginTop: '14px' }}>
        {servicesToAdd(st).length > 0 ? (
          <button class="b btn primary" onClick={() => setAdding(true)}>
            Add a service
          </button>
        ) : (
          <span class="muted">Every service FluidMusic offers is in your list.</span>
        )}
      </div>
      <FreeDownloads open={null} setOpen={setPlugin} />
      <p class="set-s">Playlists and likes from Spotify, YouTube, Apple Music and others come in through Settings › Library and import.</p>
    </>
  );
}
