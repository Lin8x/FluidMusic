// One service's row parts and its own page, for Settings › Sources
// (SourcesSettings.tsx). Same rules as the Android app.
import { useState } from 'preact/hooks';
import { Row, Toggle } from '../components/SettingsUi';
import { go, settings, showToast } from '../lib/store';
import { hasKey, prefs, setService, type Service, type ServicePrefs } from '../lib/services';

export function Tile({ s, big }: { s: Service; big?: boolean }) {
  const size = big ? 44 : 32;
  return (
    <span class="svc-tile" style={{ backgroundColor: s.color, width: `${size}px`, height: `${size}px` }} aria-hidden="true">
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

export function Status({ s }: { s: Service }) {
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

export function ServicePage({ s, back, backTo = 'Sources' }: { s: Service; back: () => void; backTo?: string }) {
  const p = prefs(settings.value, s.id);
  const set = (f: (x: ServicePrefs) => ServicePrefs) => setService(s.id, f);
  return (
    <>
      <button class="b lnk" onClick={back}>
        ‹ {backTo}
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
      <Row title="Remove from your list" sub="Turns it off and moves it to the bottom of its group, where you can add it back.">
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
