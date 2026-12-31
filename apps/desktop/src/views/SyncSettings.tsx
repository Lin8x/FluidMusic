import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { Api, normaliseUrl, type ServerConn } from '../lib/api';
import { data } from '../lib/profiles';
import {
  approveLink,
  deviceName,
  disableSync,
  enableSync,
  isRecovery,
  leaveSync,
  listDevices,
  lookUpLink,
  revokeDevice,
  startLinking,
  syncNow,
  syncStatus,
  type PendingLink,
} from '../lib/sync';
import {
  backupBusy,
  backupToFile,
  backupToServer,
  defaultConf,
  openBackup,
  restore,
  setConf,
  summarize,
  type Opened,
} from '../lib/backups';
import { backupServers, conn, health, isOnDevice, refreshLibrary, showToast, syncApi, syncConn, syncServer, usingBackup } from '../lib/store';
import { PASSWORD_MAX, PASSWORD_MIN, isVaultError } from '../lib/vault';
import { Connect } from './Connect';
import { NearbyServers } from '../components/NearbyServers';
import { t } from '../lib/i18n';
import { canUseThisComputer, startThisComputer } from '../lib/local';
import { canSyncNearby, forgetNearby, leaveNearby } from '../lib/nearby';
import { NearbySync } from './NearbySync';
import { RecoveryWords, UseWords } from './RecoveryWords';

function ago(t?: number): string {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
}

function Toggle({ on, onFlip, label, disabled }: { on: boolean; onFlip: () => void; label: string; disabled?: boolean }) {
  return (
    <button class={`b toggle${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onFlip}>
      <span />
    </button>
  );
}

// ---------- Sync ----------

function LinkAnother() {
  const [code, setCode] = useState('');
  const [link, setLink] = useState<PendingLink | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (link) {
    return (
      <div class="token-box" role="status">
        <div>
          Linking <b>{link.name}</b>. Check that it shows this code:
        </div>
        <div class="verify-code">{link.verification}</div>
        <div class="set-s">
          If the codes match, the other device gets your sync key. If they don't, cancel: someone may be in the way.
        </div>
        <div class="row-btns">
          <button
            class="b btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await approveLink(link);
                showToast(`${link.name} is linked`);
                setLink(null);
                setCode('');
              } catch (e) {
                setErr((e as Error).message || 'Could not link');
              } finally {
                setBusy(false);
              }
            }}
          >
            The codes match
          </button>
          <button class="b btn" onClick={() => setLink(null)}>
            Cancel
          </button>
        </div>
        {err && <p class="err">{err}</p>}
      </div>
    );
  }
  return (
    <form
      class="inline-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setErr('');
        try {
          setLink(await lookUpLink(code));
        } catch {
          setErr('That code isn’t waiting on your server. Codes last 10 minutes.');
        }
      }}
    >
      <input
        value={code}
        maxLength={12}
        placeholder="Code from the other device, e.g. K7Q2-M9XD"
        aria-label="Link code"
        spellcheck={false}
        onInput={(e) => setCode((e.target as HTMLInputElement).value)}
      />
      <button class="b btn" type="submit" disabled={code.trim().length < 8}>
        Link
      </button>
      {err && <p class="err wide">{err}</p>}
    </form>
  );
}

/** For music on this device: the server that carries sync, server backups and Play on. */
function SyncServerPicker({ quiet = false }: { quiet?: boolean }) {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const cur = syncServer.value;
  return (
    <div class="set-block">
      {!quiet && <div class="set-t">Sync server</div>}
      <div class="set-s">
        Your music lives on this device. To sync, back up to a server and use Play on, connect a FluidMusic server
        here. Your music stays where it is.
      </div>
      {cur ? (
        <div class="dev-row">
          <span class="dev-n">{cur.name ?? cur.url}</span>
          <span class="muted dev-s">{cur.url}</span>
          <button
            class="b btn danger sm"
            disabled={!!data.value.sync}
            title={data.value.sync ? 'Turn off sync first' : undefined}
            onClick={() => (syncServer.value = null)}
          >
            Remove
          </button>
        </div>
      ) : (
        <>
          <NearbyServers exclude={[]} onPick={(s) => setUrl(s.url)} />
          <form
            class="inline-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setErr('');
              const u = normaliseUrl(url);
              const t = token.trim();
              if (!u || !/^fm_[0-9a-f]{64}$/.test(t)) return setErr('Enter the server’s address and a token from it.');
              setBusy(true);
              try {
                const h = await new Api({ url: u, token: t }).health();
                await new Api({ url: u, token: t }).me();
                syncServer.value = { url: u, token: t, name: h.name };
                setUrl('');
                setToken('');
              } catch {
                setErr('Could not connect');
              } finally {
                setBusy(false);
              }
            }}
          >
            <input value={url} placeholder="nas.home.lan:8920" aria-label="Sync server address" onInput={(e) => setUrl((e.target as HTMLInputElement).value)} />
            <input type="password" value={token} placeholder="Token from that server" aria-label="Sync server token" onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
            <button class="b btn" type="submit" disabled={busy}>
              {busy ? 'Testing…' : 'Connect'}
            </button>
          </form>
          {err && <p class="err">{err}</p>}
        </>
      )}
    </div>
  );
}

export function SyncSection() {
  const info = data.value.sync;
  const onDevice = isOnDevice(conn.value);
  const waiting = syncStatus.value === 'waiting';
  const [devices, setDevices] = useState<Awaited<ReturnType<typeof listDevices>> | null>(null);
  const [busy, setBusy] = useState(false);
  const near = syncServer.value;
  const nearby = canSyncNearby() && (near ? !!(near.self || near.nearby) : !info);
  const load = () => listDevices().then(setDevices, () => setDevices([]));
  useEffect(() => {
    if (info) void load();
  }, [info?.id, info?.epoch]);

  return (
    <>
      {nearby && !near?.nearby && <NearbySync onChange={load} />}
      {near?.nearby && (
        <div class="set-row">
          <div class="set-l">
            <div class="set-t">{t('near.with', { name: near.name ?? '' })}</div>
            <div class="set-s">{t('near.withWhy')}</div>
          </div>
          <button
            class="b btn danger"
            onClick={async () => {
              if (!confirm(t('near.stopAsk', { name: near.name ?? '' }))) return;
              leaveSync();
              await leaveNearby().catch(() => undefined);
            }}
          >
            {t('near.stop')}
          </button>
        </div>
      )}
      {onDevice && !nearby && <SyncServerPicker />}
      {nearby && !near && (
        <details class="set-block">
          <summary>{t('near.server')}</summary>
          <SyncServerPicker quiet />
        </details>
      )}
      {!(nearby && !info && !near) && !(near?.nearby && info) && <div class="set-row">
        <div class="set-l">
          <div class="set-t">Sync this profile</div>
          <div class="set-s">
            Likes, playlists and settings, on every device you link. Sync is end-to-end encrypted with X25519 and
            ML-KEM-768, so your servers store them but can't read them. Decoy mode never syncs.
          </div>
        </div>
        <Toggle
          label="Sync this profile"
          on={!!info}
          disabled={!info && !syncApi.value}
          onFlip={async () => {
            setBusy(true);
            try {
              if (info) {
                if (!confirm('Stop syncing? Your data stays on this device; the copy on the server is deleted.')) return;
                await disableSync();
                if (near?.self) syncServer.value = null;
              } else await enableSync();
            } catch (e) {
              showToast((e as Error).message || 'Couldn’t change sync');
            } finally {
              setBusy(false);
            }
          }}
        />
      </div>}
      {info && (
        <>
          <div class="set-row">
            <div class="set-l">
              <div class="set-t">
                {syncStatus.value === 'syncing' ? 'Syncing…' : waiting ? t('near.waiting', { name: near?.name ?? '' }) : info.lastError ? 'Sync needs attention' : 'Synced'}
              </div>
              <div class="set-s">{waiting ? `${t('near.waitingWhy')} Last synced ${ago(info.lastSynced)}.` : info.lastError ?? `Last synced ${ago(info.lastSynced)}`}</div>
            </div>
            <button class="b btn" disabled={busy || syncStatus.value === 'syncing'} onClick={() => void syncNow().then(load)}>
              <Icon name="refresh" size={15} /> Sync now
            </button>
          </div>
          <div class="set-block">
            {!!devices?.length && <div class="set-t">Linked devices</div>}
            {devices?.map((d) => (
              <div class="dev-row">
                <span class="dev-n">
                  {d.name}
                  {d.id === info.device && <span class="tag">This device</span>}
                </span>
                <span class="muted dev-s">{d.last_seen ? `Seen ${ago(d.last_seen * 1000)}` : 'Not seen yet'}</span>
                {d.id !== info.device && !near?.nearby && (
                  <button
                    class="b btn danger sm"
                    onClick={async () => {
                      if (!confirm(`Revoke ${d.name}? It stops syncing and your sync key is replaced.`)) return;
                      try {
                        await revokeDevice(d.id);
                        await forgetNearby(d.id);
                        void load();
                      } catch (e) {
                        showToast((e as Error).message || 'Couldn’t revoke');
                      }
                    }}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
            {!near?.nearby && <p class="set-s">Revoking a device stops it from syncing and rotates your sync keys.</p>}
            {!near?.self && !near?.nearby && (
              <>
                <div class="set-t">Link another device</div>
                <div class="set-s">
                  On the other device, choose “Add a profile”, then “Get it from another device”, and type the code it
                  shows.
                </div>
                <LinkAnother />
              </>
            )}
          </div>
          {/* The words need a server that's still there when every device is gone. */}
          {devices && !near?.self && !near?.nearby && <RecoveryWords has={devices.some((d) => isRecovery(d.id))} onChange={() => void load()} />}
        </>
      )}
    </>
  );
}

/** On a new device: shows a code and waits for an existing device to approve. */
export function LinkFromDevice({ onCancel }: { onCancel: () => void }) {
  const [state, setState] = useState<{ code: string; verification: string } | null>(null);
  const [err, setErr] = useState('');
  const abort = useRef(new AbortController());
  // The desktop app first looks for the other device itself.
  const [manual, setManual] = useState(false);
  const [words, setWords] = useState(false);
  const nearby = canUseThisComputer && !manual && (!conn.value || !!conn.value.local) && !syncServer.value;
  useEffect(() => {
    if (nearby && !conn.value)
      void startThisComputer().then(
        (c) => {
          conn.value = c;
          void refreshLibrary();
        },
        () => setManual(true),
      );
  }, [nearby]);
  useEffect(() => {
    const a = syncApi.value;
    if (nearby || !a) return;
    let live = true;
    startLinking(a)
      .then(async (l) => {
        if (!live) return;
        setState({ code: l.code, verification: l.verification });
        await l.wait(abort.current.signal);
      })
      .catch((e) => live && setErr((e as Error).message === 'Cancelled' ? '' : 'Linking stopped. Try again.'));
    return () => {
      live = false;
      abort.current.abort();
    };
  }, [syncConn.value?.url, nearby]);
  if (nearby || (conn.value?.local && !syncApi.value))
    return (
      <div class="setup scr" role="dialog" aria-label="Get your profile from another device">
        <div class="setup-card">
          <h1>Get your profile from another device</h1>
          {!nearby ? (
            <SyncServerPicker quiet />
          ) : (
            <>
              {conn.value && <NearbySync fresh />}
              <button class="b btn wide" onClick={() => setManual(true)}>
                {t('near.useServer')}
              </button>
            </>
          )}
          <button class="b btn wide" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    );
  if (!conn.value) return <Connect server onBack={onCancel} />;
  if (words)
    return (
      <div class="setup scr" role="dialog" aria-label={t('words.title')}>
        <div class="setup-card">
          <h1>{t('words.title')}</h1>
          <UseWords onBack={() => setWords(false)} />
        </div>
      </div>
    );
  return (
    <div class="setup scr" role="dialog" aria-label="Get your profile from another device">
      <div class="setup-card">
        <h1>Get your profile from another device</h1>
        <p class="muted">
          On a device where you already use FluidMusic, open Settings › Sync, turn on sync, and type this code under
          “Link another device”.
        </p>
        {state ? (
          <>
            <div class="link-code">{state.code}</div>
            <p class="muted">The other device then shows a check code. It should be:</p>
            <div class="verify-code">{state.verification}</div>
            <p class="hint center">Waiting for the other device… The code works for 10 minutes.</p>
          </>
        ) : (
          !err && <p class="muted">Getting a code from your server…</p>
        )}
        {err && <p class="err">{err}</p>}
        <div class="row-btns center">
          <button class="b btn" onClick={() => setWords(true)}>
            {t('words.use')}
          </button>
          <button class="b btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
        <p class="fine">Shown as “{deviceName()}” on your other devices.</p>
      </div>
    </div>
  );
}

// ---------- Backups ----------

function Restore({ opened, onDone }: { opened: Opened; onDone: () => void }) {
  return (
    <div class="token-box" role="status">
      <div>
        Backup from <b>{new Date(opened.created).toLocaleString()}</b>
        {opened.encrypted ? ' · encrypted' : ' · not encrypted'}
      </div>
      <div class="set-s">{summarize(opened.payload)}</div>
      <div class="row-btns">
        <button
          class="b btn primary"
          onClick={async () => {
            await restore(opened.payload);
            onDone();
          }}
        >
          Restore
        </button>
        <button class="b btn" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function BackupsSection() {
  const c = data.value.backups;
  const [pw, setPw] = useState('');
  const [list, setList] = useState<{ name: string; size: number; created_at: number }[] | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [askPw, setAskPw] = useState<{ bytes: Uint8Array } | null>(null);
  const [restorePw, setRestorePw] = useState('');
  const [err, setErr] = useState('');
  const fileIn = useRef<HTMLInputElement>(null);
  const load = () => (c && syncApi.value ? syncApi.value.backupList(c.ns).then(setList, () => setList([])) : setList(null));
  useEffect(() => void load(), [c?.ns, c?.lastBackup]);

  const tryOpen = (bytes: Uint8Array, password: string | null) => {
    setErr('');
    try {
      setOpened(openBackup(bytes, password));
      setAskPw(null);
      setRestorePw('');
    } catch (e) {
      if (isVaultError(e) && e.code === 'needs_password') setAskPw({ bytes });
      else if (isVaultError(e) && e.code === 'wrong_password') setErr('Wrong backup password.');
      else if (isVaultError(e) && e.code === 'damaged') setErr('This backup is incomplete or damaged.');
      else if (isVaultError(e) && e.code === 'not_a_backup') setErr('That file isn’t a FluidMusic backup.');
      else setErr((e as Error).message || 'Couldn’t open the backup.');
    }
  };

  if (!c) {
    return (
      <div class="set-row">
        <div class="set-l">
          <div class="set-t">Backups</div>
          <div class="set-s">Keep copies of your likes, playlists and settings on your server, encrypted with a password.</div>
        </div>
        <button class="b btn primary" onClick={() => setConf(defaultConf())}>
          Set up backups
        </button>
      </div>
    );
  }
  const pwOk = [...pw].length >= PASSWORD_MIN && [...pw].length <= PASSWORD_MAX;
  return (
    <>
      <div class="set-block">
        <div class="set-t">Encryption</div>
        <div class="set-s">
          {c.password
            ? 'On · XChaCha20-Poly1305 with a key from your backup password (Argon2id). Without the password nobody can read a backup, including you.'
            : 'Off · backups can be read by anyone who has the file.'}
        </div>
        <div class="inline-form">
          <div class="secret">
            <input
              type="password"
              class="secret-in"
              maxLength={PASSWORD_MAX}
              value={pw}
              placeholder={c.password ? 'New backup password' : 'Backup password'}
              aria-label="Backup password"
              onInput={(e) => setPw((e.target as HTMLInputElement).value)}
            />
            <div class="counter">
              {[...pw].length} / {PASSWORD_MAX}
            </div>
          </div>
          <button
            class="b btn primary"
            disabled={!pwOk}
            onClick={() => {
              setConf({ password: pw });
              setPw('');
              showToast('Backups are encrypted again');
            }}
          >
            Save
          </button>
        </div>
        {pw && !pwOk && <p class="err">Use at least 8 characters</p>}
        {c.password && (
          <button
            class="b lnk danger-lnk"
            onClick={() => {
              if (confirm('Backups will not be encrypted. Anyone who gets the file can read it.')) setConf({ password: null });
            }}
          >
            Turn off encryption
          </button>
        )}
      </div>

      <div class="set-row">
        <div class="set-l">
          <div class="set-t">Schedule</div>
          <div class="set-s">Runs while FluidMusic is open. If a backup was due while it was closed, it runs when you open it.</div>
        </div>
        <div class="seg" role="group" aria-label="Schedule">
          {(['Off', 'Daily', 'Weekly'] as const).map((o) => (
            <button class={`b seg-i${c.schedule === o ? ' on' : ''}`} aria-pressed={c.schedule === o} onClick={() => setConf({ schedule: o })}>
              {o}
            </button>
          ))}
        </div>
      </div>
      <div class="set-row">
        <div class="set-l">
          <div class="set-t">Keep</div>
          <div class="set-s">Older backups on your server are deleted after a new one is made.</div>
        </div>
        <label class="keep">
          <input
            type="number"
            min={1}
            max={100}
            value={c.keep}
            aria-label="Backups to keep"
            onChange={(e) => setConf({ keep: Math.min(100, Math.max(1, Number((e.target as HTMLInputElement).value) || 1)) })}
          />
          backups
        </label>
      </div>
      <div class="set-row">
        <div class="set-l">
          <div class="set-t">Back up now</div>
          <div class="set-s">
            {c.lastError ? `Last try failed: ${c.lastError}` : c.lastBackup ? `Last backup ${ago(c.lastBackup)}` : 'Never backed up'}
          </div>
        </div>
        <div class="row-btns tight">
          <button
            class="b btn primary"
            disabled={backupBusy.value}
            onClick={async () => {
              try {
                await backupToServer();
                showToast(`Backed up to ${health.value?.name ?? 'your server'}`);
              } catch {
                showToast('Backup failed');
              }
            }}
          >
            {backupBusy.value ? 'Backing up…' : 'Back up to server'}
          </button>
          <button
            class="b btn"
            onClick={async () => {
              try {
                const where = await backupToFile();
                showToast(`Saved ${where}`);
              } catch {
                showToast('Couldn’t save the file');
              }
            }}
          >
            Save to a file
          </button>
        </div>
      </div>

      <div class="set-block">
        <div class="set-head">
          <div class="set-t">Recent backups</div>
          <button class="b btn sm" onClick={() => fileIn.current?.click()}>
            Restore from a file…
          </button>
          <input
            ref={fileIn}
            type="file"
            accept=".fmbackup"
            hidden
            onChange={async (e) => {
              const f = (e.target as HTMLInputElement).files?.[0];
              (e.target as HTMLInputElement).value = '';
              if (f) tryOpen(new Uint8Array(await f.arrayBuffer()), c.password);
            }}
          />
        </div>
        <div class="set-s">What's in a backup: your likes, playlists and settings, compressed with zstd. Decoy mode is never included.</div>
        {askPw && (
          <form
            class="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              tryOpen(askPw.bytes, restorePw);
            }}
          >
            <input
              type="password"
              value={restorePw}
              placeholder="This backup's password"
              aria-label="Backup password"
              onInput={(e) => setRestorePw((e.target as HTMLInputElement).value)}
            />
            <button class="b btn" type="submit">
              Open
            </button>
          </form>
        )}
        {err && <p class="err">{err}</p>}
        {opened && <Restore opened={opened} onDone={() => setOpened(null)} />}
        {list?.length === 0 && <p class="muted">No backups yet.</p>}
        {list?.map((b) => (
          <div class="dev-row">
            <span class="dev-n">{new Date(b.created_at * 1000).toLocaleString()}</span>
            <span class="muted dev-s">{(b.size / 1024).toFixed(1)} KB</span>
            <button
              class="b btn sm"
              onClick={async () => {
                try {
                  tryOpen(await syncApi.value!.backupGet(c.ns, b.name), c.password);
                } catch {
                  setErr('Couldn’t download that backup.');
                }
              }}
            >
              Restore…
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

// ---------- backup servers ----------

export function BackupServers() {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div class="set-block">
      <div class="set-t">Backup servers</div>
      <div class="set-s">
        Other FluidMusic servers that mirror this one (set <code>[[mirror]]</code> in the server config). When the main
        server can't be reached, FluidMusic uses the first one that answers.
        {usingBackup.value ? ` Now using ${usingBackup.value.name ?? usingBackup.value.url}.` : ''}
      </div>
      <div class="dev-row">
        <span class="dev-n">
          {health.value?.name ?? conn.value?.url}
          <span class="tag">Main</span>
        </span>
        {!conn.value?.linked && <span class="muted dev-s">{conn.value?.url}</span>}
      </div>
      {backupServers.value.map((s: ServerConn) => (
        <div class="dev-row">
          <span class="dev-n">
            {s.name ?? s.url}
            <span class="tag">Backup</span>
          </span>
          <span class="muted dev-s">{s.url}</span>
          <button class="b btn danger sm" onClick={() => (backupServers.value = backupServers.value.filter((x) => x.url !== s.url))}>
            Remove
          </button>
        </div>
      ))}
      <NearbyServers
        exclude={[conn.value?.url ?? '', ...backupServers.value.map((x) => x.url)]}
        onPick={(s) => setUrl(s.url)}
      />
      <form
        class="inline-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          const u = normaliseUrl(url);
          const t = token.trim();
          if (!u || !/^fm_[0-9a-f]{64}$/.test(t)) return setErr('Enter the server’s address and a token from it.');
          setBusy(true);
          try {
            const h = await new Api({ url: u, token: t }).health();
            await new Api({ url: u, token: t }).me();
            backupServers.value = [...backupServers.value.filter((x) => x.url !== u), { url: u, token: t, name: h.name }];
            setUrl('');
            setToken('');
          } catch {
            setErr('Could not connect');
          } finally {
            setBusy(false);
          }
        }}
      >
        <input value={url} placeholder="nas.home.lan:8920" aria-label="Backup server address" onInput={(e) => setUrl((e.target as HTMLInputElement).value)} />
        <input type="password" value={token} placeholder="Token from that server" aria-label="Backup server token" onInput={(e) => setToken((e.target as HTMLInputElement).value)} />
        <button class="b btn" type="submit" disabled={busy}>
          {busy ? 'Testing…' : 'Add'}
        </button>
      </form>
      {err && <p class="err">{err}</p>}
    </div>
  );
}
