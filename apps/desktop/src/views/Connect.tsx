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
import { setFolderSetup } from '../lib/sources';

/** Shown until this device is connected to a FluidMusic server. */
export function Connect() {
  const sameOrigin = typeof location !== 'undefined' && location.protocol.startsWith('http') && !location.port.startsWith('1420');
  const [url, setUrl] = useState(sameOrigin ? location.origin : '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [linking, setLinking] = useState(false);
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
      // Next: show which folders it reads, and let them add more.
      setFolderSetup(true);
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
        setFolderSetup(true);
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

  if (linking)
    return (
      <div class="setup scr">
        <LinkThisComputer onBack={() => setLinking(false)} />
      </div>
    );
  if (password) return <SignIn url={location.origin} name={found} onToken={() => setPassword(false)} />;
  return (
    <div class="setup scr">
      <form class="setup-card" onSubmit={submit}>
        <Logo size={64} />
        {canUseThisComputer && (
          <>
            <h1>Welcome</h1>
            <button type="button" class="b btn primary wide" disabled={busy} onClick={() => void useThisComputer()}>
              Use music on this computer
            </button>
            <p class="muted">
              No server needed. Next, you’ll choose which folders FluidMusic reads. Add a server later to sync between
              devices.
            </p>
          </>
        )}
        {!canUseThisComputer && (canPickFolders || canImport) && (
          <>
            <h1>Welcome</h1>
            {canPickFolders ? (
              <button type="button" class="b btn primary wide" disabled={busy} onClick={() => void useThisBrowser()}>
                Use music on this device
              </button>
            ) : (
              <label class={`b btn primary wide${busy ? ' disabled' : ''}`}>
                Add music to this browser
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
            <p class="muted">
              {progress ||
                (canPickFolders
                  ? 'No server needed. Pick your music folder; FluidMusic reads it right here in the browser.'
                  : 'No server needed. Pick a music folder and FluidMusic keeps a copy in this browser’s own storage.')}
            </p>
          </>
        )}
        <h1>{canUseThisComputer || canPickFolders || canImport ? 'Or connect to your server' : 'Connect to your server'}</h1>
        {canLink && (
          <>
            <button type="button" class="b btn wide" disabled={busy} onClick={() => setLinking(true)}>
              {t('link.toServer')}
            </button>
            <p class="muted">{t('link.orToken')}</p>
          </>
        )}
        <p class="muted">
          FluidMusic plays music from your own FluidMusic server. Enter its address and a token from the server.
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
        <p class="hint">
          On a new server, the first token is in the file <code>admin-token</code> in the server’s data folder. Make a
          separate token for each device in Settings › Server.
        </p>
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
        <p class="fine">Your server address and token stay on this device. FluidMusic has no accounts with us.</p>
      </form>
    </div>
  );
}
