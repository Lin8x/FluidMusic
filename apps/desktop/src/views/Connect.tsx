import { canUseThisComputer, startThisComputer } from '../lib/local';
import { startBrowserLibrary } from '../lib/browserlib/connect';
import { canImport, canPickFolders } from '../lib/browserlib/storage';
import { useEffect, useState } from 'preact/hooks';
import { Logo } from '../components/Icon';
import { Api, normaliseUrl } from '../lib/api';
import { conn, refreshLibrary } from '../lib/store';
import { NearbyServers } from '../components/NearbyServers';
import { SignIn } from './BrowserSignIns';
import { LinkThisComputer } from './LinkedDevices';
import { t } from '../lib/i18n';
import { canLink } from '../lib/linking';

const sameOrigin = typeof location !== 'undefined' && location.protocol.startsWith('http') && !location.port.startsWith('1420');
/** The page may come from a FluidMusic server, which then has the music. */
export const servedByServer = sameOrigin && !canUseThisComputer;

/**
 * Shown when nothing is connected: play this device's music, or (behind a
 * link, or straight away with `server`) connect to a server.
 */
export function Connect({ server = false, onBack }: { server?: boolean; onBack?: () => void }) {
  const canLocal = canUseThisComputer || canPickFolders || canImport;
  const [toServer, setToServer] = useState(server || !canLocal);
  const [typed, setTyped] = useState(!canLink);
  const [url, setUrl] = useState(sameOrigin ? location.origin : '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [found, setFound] = useState<string | null>(null);
  const [password, setPassword] = useState(false);

  // When the web app is served by the server itself, check it's there.
  useEffect(() => {
    if (!sameOrigin) return;
    new Api({ url: location.origin, token: '' })
      .health()
      .then((h) => {
        setFound(h.name);
        setPassword(!!h.signin);
      })
      // Away from home the server doesn't say what it is; people sign in there.
      .catch((ex) => setPassword((ex as { status?: number }).status === 401));
  }, []);

  const useThisComputer = async () => {
    setErr('');
    setBusy(true);
    try {
      conn.value = await startThisComputer();
      void refreshLibrary();
    } catch (ex) {
      setErr(`Couldn’t start the library on this computer: ${String(ex)}`);
    } finally {
      setBusy(false);
    }
  };

  const [progress, setProgress] = useState('');
  const useThisBrowser = async (files?: File[]) => {
    setErr('');
    setBusy(true);
    try {
      const c = await startBrowserLibrary(files, (d, n) => setProgress(`Reading your music: ${d} of ${n}`));
      if (c) {
        conn.value = c;
        void refreshLibrary();
      }
    } catch (ex) {
      setErr(`Couldn’t read that music: ${String(ex)}`);
    } finally {
      setBusy(false);
      setProgress('');
    }
  };

  const submit = async (e: Event) => {
    e.preventDefault();
    setErr('');
    const u = normaliseUrl(url);
    if (!u) return setErr('Enter your server’s address, for example fluid.home.lan:8920.');
    const tok = token.trim();
    if (!/^fm_[0-9a-f]{64}$/.test(tok)) return setErr('That doesn’t look like a FluidMusic token. It starts with fm_.');
    setBusy(true);
    try {
      const api = new Api({ url: u, token: tok });
      const h = await api.health();
      await api.me();
      conn.value = { url: u, token: tok, name: h.name };
      void refreshLibrary();
    } catch (ex) {
      const status = (ex as { status?: number }).status;
      setErr(
        status === 401
          ? 'The server didn’t accept that token. Copy it again, or ask the server’s owner for a new one.'
          : 'Can’t reach a FluidMusic server at that address. Check the address and that the server is running.',
      );
    } finally {
      setBusy(false);
    }
  };

  const back = onBack ?? (canLocal ? () => setToServer(false) : undefined);
  if (toServer && !typed)
    return (
      <div class="setup scr">
        <LinkThisComputer onBack={back ?? (() => setTyped(true))} onToken={() => setTyped(true)} />
      </div>
    );
  if (password) return <SignIn url={location.origin} name={found} onToken={() => setPassword(false)} />;
  if (!toServer)
    return (
      <div class="setup scr">
        <div class="setup-card">
          <Logo size={64} />
          <h1>{t('start.title')}</h1>
          {canUseThisComputer || canPickFolders ? (
            <button type="button" class="b btn primary wide" disabled={busy} onClick={() => void (canUseThisComputer ? useThisComputer() : useThisBrowser())}>
              {progress || t('start.go')}
            </button>
          ) : (
            <label class={`b btn primary wide${busy ? ' disabled' : ''}`}>
              {progress || t('start.go')}
              <input
                type="file"
                multiple
                hidden
                {...{ webkitdirectory: '' }}
                disabled={busy}
                onChange={(e) => void useThisBrowser(Array.from((e.target as HTMLInputElement).files ?? []))}
              />
            </label>
          )}
          {err && (
            <p class="err" role="alert">
              {err}
            </p>
          )}
          <button type="button" class="b lnk" disabled={busy} onClick={() => setToServer(true)}>
            {t('start.useServer')}
          </button>
        </div>
      </div>
    );
  return (
    <div class="setup scr">
      <form class="setup-card" onSubmit={submit}>
        <Logo size={64} />
        <h1>{t('start.useServer')}</h1>
        <p class="muted">
          {t('start.serverHow')}
          {found ? ` Found ${found} at this address.` : ''}
        </p>
        <NearbyServers
          onPick={(s) => {
            setUrl(s.url);
            setErr('');
          }}
        />
        <label class="field">
          <span>Server address</span>
          <input
            value={url}
            onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
            placeholder="fluid.home.lan:8920"
            autoComplete="url"
            spellcheck={false}
          />
        </label>
        <label class="field">
          <span>Token</span>
          <input
            type="password"
            value={token}
            onInput={(e) => setToken((e.target as HTMLInputElement).value)}
            placeholder="fm_…"
            autoComplete="off"
            spellcheck={false}
          />
        </label>
        <details class="hint">
          <summary>{t('start.serverNew')}</summary>
          <p>
            The first token is in the file <code>admin-token</code> in the server’s data folder. Make a separate token
            for each device in Settings › Server.
          </p>
        </details>
        {err && (
          <p class="err" role="alert">
            {err}
          </p>
        )}
        <button class="b btn primary wide" type="submit" disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        {sameOrigin && !canLink && (
          <button type="button" class="b btn wide" onClick={() => setPassword(true)}>
            {t('signin.usePassword')}
          </button>
        )}
        {(back || canLink) && (
          <button type="button" class="b lnk" onClick={canLink ? () => setTyped(false) : back}>
            {t('link.back')}
          </button>
        )}
        <p class="fine">Your server address and token stay on this device. FluidMusic has no accounts with us.</p>
      </form>
    </div>
  );
}
