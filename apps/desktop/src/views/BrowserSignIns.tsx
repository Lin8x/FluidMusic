// Signing in from a browser with a password and an authenticator code, and
// (in Settings › Server) who can.
import { useEffect, useState } from 'preact/hooks';
import { CodeField } from '../components/ConfirmYou';
import { Icon, Logo } from '../components/Icon';
import { Api, type BrowserPerson } from '../lib/api';
import { t } from '../lib/i18n';
import { api, conn, refreshLibrary, showToast } from '../lib/store';
import { CopyRow, Problem, Qr, Sheet } from './LinkedDevices';

const said = (ex: unknown, otherwise: string) => ((ex as { status?: number }).status ? (ex as Error).message : otherwise);

/** The web page's first screen, once someone can sign in. */
export function SignIn({ url, name: server, onToken }: { url: string; name: string | null; onToken: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const { token } = await new Api({ url, token: '' }).signIn(name, password, code);
      const h = await new Api({ url, token }).health();
      conn.value = { url, token, name: h.name };
      void refreshLibrary();
    } catch (ex) {
      setCode('');
      setErr(said(ex, t('signin.offline')));
      setBusy(false);
    }
  };
  return (
    <div class="setup scr">
      <form class="setup-card" onSubmit={(e) => void submit(e)}>
        <Logo size={64} />
        <h1>{t('signin.title')}</h1>
        {server && <p class="muted">{server}</p>}
        <p class="muted">{t('signin.why')}</p>
        <label class="field">
          <span>{t('signin.name')}</span>
          <input value={name} autoComplete="username" spellcheck={false} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <label class="field">
          <span>{t('signin.password')}</span>
          <input type="password" value={password} autoComplete="current-password" onInput={(e) => setPassword(e.currentTarget.value)} />
        </label>
        <CodeField label={t('signin.code')} value={code} onInput={setCode} />
        <Problem text={err} />
        <button class="b btn primary wide" type="submit" disabled={busy || !name.trim() || !password || !code}>
          {t(busy ? 'signin.busy' : 'signin.go')}
        </button>
        <button class="b btn wide" type="button" onClick={onToken}>
          {t('signin.useToken')}
        </button>
        <p class="fine">{t('signin.stay')}</p>
      </form>
    </div>
  );
}

export function BrowserSignIns() {
  const [list, setList] = useState<BrowserPerson[]>([]);
  const [away, setAway] = useState(true);
  const [old, setOld] = useState(false);
  const [adding, setAdding] = useState(false);
  const load = () =>
    api.value?.browserPeople().then(
      (r) => {
        setList(r.people);
        setAway(r.away);
      },
      // A server from before this has nothing to show.
      (ex) => setOld((ex as { status?: number }).status === 404),
    );
  useEffect(() => void load(), []);
  if (old) return null;
  const remove = async (p: BrowserPerson) => {
    if (!confirm(t('signins.removeAsk', { name: p.name }))) return;
    await api.value?.removeBrowserPerson(p.id).catch((ex) => showToast(said(ex, t('signins.failed'))));
    void load();
  };
  return (
    <div class="set-block">
      <div class="set-t">{t('signins.title')}</div>
      <div class="set-s">{t('signins.sub')}</div>
      {list.length > 0 && !away && <div class="set-s">{t('signins.home')}</div>}
      <div class="inline-form">
        <button class="b btn" onClick={() => setAdding(true)}>
          <Icon name="plus" size={15} /> {t('signins.add')}
        </button>
      </div>
      {list.map((p) => (
        <div class="dev-row" key={p.id}>
          <span class="dev-n">
            {p.name}
            {p.role === 'admin' && <span class="tag">Admin</span>}
          </span>
          <span class="muted dev-s">
            {p.browsers === 0 ? t('signins.none') : p.browsers === 1 ? t('signins.one') : t('signins.many', { n: p.browsers })}
          </span>
          <button class="b btn danger sm" onClick={() => void remove(p)}>
            {t('signins.remove')}
          </button>
        </div>
      ))}
      {adding && <AddPerson onClose={() => setAdding(false)} onDone={() => void load()} />}
    </div>
  );
}

function AddPerson({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [admin, setAdmin] = useState(false);
  const [made, setMade] = useState<{ id: number; secret: string; qr_rows: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      if (!made) setMade(await api.value!.addBrowserPerson(name.trim(), password, admin));
      else {
        await api.value!.readyBrowserPerson(made.id, code);
        showToast(t('signins.done', { name: name.trim() }));
        onDone();
        onClose();
      }
    } catch (ex) {
      setCode('');
      setErr(said(ex, t('signins.failed')));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={made ? t('signins.scan') : t('signins.add')} onClose={onClose}>
      <form class="you-form" onSubmit={(e) => void run(e)}>
        <small class="muted">{t('signins.step', { n: made ? 2 : 1 })}</small>
        {!made ? (
          <>
            <label class="field">
              <span>{t('signin.name')}</span>
              <input value={name} maxLength={64} autoComplete="off" spellcheck={false} onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <label class="field">
              <span>{t('signin.password')}</span>
              <input type="password" value={password} maxLength={64} autoComplete="new-password" onInput={(e) => setPassword(e.currentTarget.value)} />
            </label>
            <p class="hint">{t('signins.passwordHint')}</p>
            <label class="signin-admin">
              <input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.currentTarget.checked)} /> {t('signins.admin')}
            </label>
          </>
        ) : (
          <>
            <p class="muted">{t('signins.scanWhy')}</p>
            <Qr rows={made.qr_rows} />
            <CopyRow label={t('signins.typed')} value={made.secret} />
            <CodeField label={t('signins.first')} value={code} onInput={setCode} />
          </>
        )}
        <Problem text={err} />
        <button class="b btn primary wide" type="submit" disabled={busy || (made ? !code : !name.trim() || [...password].length < 8)}>
          {t(made ? 'signins.finish' : 'signins.next')}
        </button>
      </form>
    </Sheet>
  );
}
