import { canUseThisComputer, startThisComputer } from '../lib/local';
import { useEffect, useState } from 'preact/hooks';
import { Logo } from '../components/Icon';
import { Api, normaliseUrl } from '../lib/api';
import { conn, refreshLibrary } from '../lib/store';
import { NearbyServers } from '../components/NearbyServers';

/** Shown until this device is connected to a FluidMusic server. */
export function Connect() {
  const sameOrigin = typeof location !== 'undefined' && location.protocol.startsWith('http') && !location.port.startsWith('1420');
  const [url, setUrl] = useState(sameOrigin ? location.origin : '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [found, setFound] = useState<string | null>(null);

  // When the web app is served by the server itself, check it's there.
  useEffect(() => {
    if (!sameOrigin) return;
    new Api({ url: location.origin, token: '' })
      .health()
      .then((h) => setFound(h.name))
      .catch(() => undefined);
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

  const submit = async (e: Event) => {
    e.preventDefault();
    setErr('');
    const u = normaliseUrl(url);
    if (!u) return setErr('Enter your server’s address, for example fluid.home.lan:8920.');
    const t = token.trim();
    if (!/^fm_[0-9a-f]{64}$/.test(t)) return setErr('That doesn’t look like a FluidMusic token. It starts with fm_.');
    setBusy(true);
    try {
      const api = new Api({ url: u, token: t });
      const h = await api.health();
      await api.me();
      conn.value = { url: u, token: t, name: h.name };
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
              No server needed. FluidMusic reads your Music folder and any folder you add. Add a server later to sync
              between devices.
            </p>
          </>
        )}
        <h1>{canUseThisComputer ? 'Or connect to your server' : 'Connect to your server'}</h1>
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
        <p class="fine">Your server address and token stay on this device. FluidMusic has no accounts with us.</p>
      </form>
    </div>
  );
}
