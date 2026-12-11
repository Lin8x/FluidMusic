// Settings › Server for admins: the server's music folders and its backup
// copies (destinations). Only shown to admin tokens, never in decoy mode.
import { BrowserFolders } from '../components/BrowserLibrary';
import { canUseThisComputer, pickFolder } from '../lib/local';
import { useEffect, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Icon } from '../components/Icon';
import { errText } from '../components/InfoPanel';
import type { BackupTarget, Destination, FolderListing, LibraryFolder, Retention, TargetBody } from '../lib/api';
import { formatAgo, plural } from '../lib/format';
import { t } from '../lib/i18n';
import { api, conn, refreshLibrary, showToast } from '../lib/store';

// ---------- music folders ----------

/** Servers from before these routes answer 404. */
function OldServer({ title, children }: { title: string; children?: preact.ComponentChildren }) {
  return (
    <div class="set-block">
      <div class="set-t">{title}</div>
      <div class="set-s">{t('admin.oldServer')}</div>
      {children}
    </div>
  );
}

export function FolderPicker({ onPick, onClose }: { onPick: (path: string) => void; onClose: () => void }) {
  const [at, setAt] = useState<FolderListing | null>(null);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const open = async (path?: string) => {
    setErr('');
    try {
      const l = await api.value!.browse(path);
      setAt(l);
      setTyped(l.path);
    } catch (e) {
      setErr(errText(e));
    }
  };
  useEffect(() => {
    void open();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // On <body>: the settings page scrolls inside a container that would clip a fixed dialog.
  return createPortal(
    <>
      <div class="scrim" onClick={onClose} />
      <div class="modal scr" role="dialog" aria-label={t('folders.pickTitle')}>
        <div class="modal-h">
          <h2>{t('folders.pickTitle')}</h2>
          <button class="b hv round" aria-label={t('common.close')} onClick={onClose}>
            <Icon name="close" size={16} stroke={2.2} />
          </button>
        </div>
        <form
          class="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void open(typed.trim());
          }}
        >
          <input class="mono" value={typed} spellcheck={false} aria-label={t('folders.path')} onInput={(e) => setTyped((e.target as HTMLInputElement).value)} />
          <button class="b btn" type="submit">
            {t('folders.go')}
          </button>
        </form>
        {err && (
          <p class="err" role="alert">
            {err}
          </p>
        )}
        {at && (
          <div class="fs-list">
            {at.parent && (
              <button class="b hv fs-i" onClick={() => void open(at.parent!)}>
                <Icon name="back" size={15} />
                <span>{t('folders.up')}</span>
              </button>
            )}
            {at.folders.map((f) => (
              <button class="b hv fs-i" onClick={() => void open(f.path)}>
                <Icon name="folder" size={15} />
                <span class="ellip">{f.name}</span>
                {f.songs > 0 && <span class="muted fs-n">{plural(f.songs, 'song')}</span>}
              </button>
            ))}
            {!at.folders.length && <div class="muted fs-empty">{t('folders.noSub')}</div>}
          </div>
        )}
        <div class="modal-foot">
          <span class="mono ellip muted">{at?.path}</span>
          <button class="b btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button class="b btn primary" disabled={!at} onClick={() => at && onPick(at.path)}>
            {t('folders.useThis')}
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

export function MusicFolders() {
  if (conn.value?.browser) return <BrowserFolders />;
  return <ServerFolders />;
}

function ServerFolders() {
  const [st, setSt] = useState<{ libraries: LibraryFolder[]; watching: boolean } | null>(null);
  const [err, setErr] = useState('');
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [old, setOld] = useState(false);
  const load = async () => {
    try {
      setSt(await api.value!.libraries());
      setErr('');
    } catch (e) {
      if ((e as { status?: number }).status === 404) setOld(true);
      else setErr(errText(e));
    }
  };
  useEffect(() => void load(), []);
  const add = async (path: string) => {
    setPicking(false);
    try {
      const r = await api.value!.addLibrary(path);
      showToast(t('folders.added', { path: r.path }));
      await load();
      // The server scans the new folder in the background.
      setTimeout(() => void refreshLibrary().then(load), 4000);
    } catch (e) {
      setErr(errText(e));
    }
  };
  const remove = async (f: LibraryFolder) => {
    if (!confirm(t('folders.removeConfirm', { path: f.path, songs: plural(f.songs, 'song') }))) return;
    try {
      const r = await api.value!.removeLibrary(f.path);
      showToast(t('folders.removed', { path: f.path, songs: plural(r.removed_songs, 'song') }));
      await load();
      await refreshLibrary();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const rescan = async () => {
    setScanning(true);
    try {
      const r = await api.value!.scan();
      const sum = r.libraries.reduce((a, l) => ({ added: a.added + l.added, removed: a.removed + l.removed, updated: a.updated + l.updated }), {
        added: 0,
        removed: 0,
        updated: 0,
      });
      showToast(t('folders.scanned', { added: plural(sum.added, 'new song'), updated: sum.updated, removed: sum.removed }));
      await refreshLibrary();
      await load();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setScanning(false);
    }
  };
  if (old)
    return (
      <OldServer title={t('folders.title')}>
        <div class="row-btns">
          <button class="b btn" onClick={() => void rescan()} disabled={scanning}>
            <Icon name="refresh" size={15} /> {scanning ? t('folders.scanning') : t('folders.rescan')}
          </button>
        </div>
      </OldServer>
    );
  return (
    <div class="set-block">
      <div class="set-t">{t('folders.title')}</div>
      <div class="set-s">{t('folders.sub')}</div>
      {st?.libraries.map((f) => (
        <div class="dev-row">
          <span class="dev-n">
            <Icon name="folder" size={15} />
            <span class="mono ellip">{f.path}</span>
            {f.from_config && <span class="tag">{t('folders.config')}</span>}
            {!f.exists && <span class="tag bad">{t('folders.missing')}</span>}
            {f.exists && !f.writable && <span class="tag">{t('folders.readOnly')}</span>}
          </span>
          <span class="muted dev-s">{plural(f.songs, 'song')}</span>
          {!f.from_config && (
            <button class="b btn danger sm" onClick={() => void remove(f)}>
              {t('folders.remove')}
            </button>
          )}
        </div>
      ))}
      {st && !st.libraries.length && <p class="muted">{t('folders.none')}</p>}
      {st && <p class="set-s">{st.watching ? t('folders.watching') : t('folders.notWatching')}</p>}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      <div class="row-btns">
        <button
          class="b btn"
          onClick={() => {
            // This computer's library: the system's own folder picker.
            if (conn.value?.local && canUseThisComputer) void pickFolder().then((p) => (p ? add(p) : undefined));
            else setPicking(true);
          }}
          disabled={!st}
        >
          <Icon name="plus" size={15} /> {t('folders.add')}
        </button>
        <button class="b btn" onClick={() => void rescan()} disabled={scanning}>
          <Icon name="refresh" size={15} /> {scanning ? t('folders.scanning') : t('folders.rescan')}
        </button>
      </div>
      {picking && <FolderPicker onPick={(p) => void add(p)} onClose={() => setPicking(false)} />}
    </div>
  );
}

// ---------- backup copies ----------

export const S3_PRESETS: { name: string; endpoint: string; region: string; path_style: boolean }[] = [
  { name: 'AWS', endpoint: 'https://s3.us-east-1.amazonaws.com', region: 'us-east-1', path_style: false },
  { name: 'Backblaze B2', endpoint: 'https://s3.us-west-004.backblazeb2.com', region: 'us-west-004', path_style: false },
  { name: 'Cloudflare R2', endpoint: 'https://ACCOUNT_ID.r2.cloudflarestorage.com', region: 'auto', path_style: false },
  { name: 'Wasabi', endpoint: 'https://s3.wasabisys.com', region: 'us-east-1', path_style: false },
  { name: 'MinIO', endpoint: 'http://minio.home.lan:9000', region: 'us-east-1', path_style: true },
];

type Kind = Destination['kind'];
const KINDS: [Kind, string][] = [
  ['folder', 'targets.kind.folder'],
  ['s3', 'targets.kind.s3'],
  ['webdav', 'targets.kind.webdav'],
  ['sftp', 'targets.kind.sftp'],
] as const as [Kind, string][];

type When = 'hourly' | 'daily' | 'weekly' | 'manual' | 'custom';
const WHENS: When[] = ['hourly', 'daily', 'weekly', 'manual', 'custom'];

export function scheduleLabel(s: string): string {
  const k = s.trim();
  if (k === 'hourly' || k === 'daily' || k === 'weekly' || k === 'manual') return t(`targets.when.${k}Long`);
  return t('targets.when.customLong', { cron: k });
}

const DEFAULT_RETENTION: Retention = { last: 3, daily: 7, weekly: 4, monthly: 6 };

interface FormState {
  name: string;
  kind: Kind;
  f: Record<string, string>;
  path_style: boolean;
  when: When;
  cron: string;
  retention: Retention;
  encrypt: boolean;
  password: string;
}

function stateOf(x?: BackupTarget): FormState {
  const f: Record<string, string> = { port: '22' };
  if (x) for (const [k, v] of Object.entries(x.dest)) if (typeof v === 'string' || typeof v === 'number') f[k] = String(v);
  const sched = x?.schedule ?? 'daily';
  const when = (WHENS as string[]).includes(sched) ? (sched as When) : 'custom';
  return {
    name: x?.name ?? '',
    kind: x?.dest.kind ?? 'folder',
    f,
    path_style: x?.dest.kind === 's3' ? x.dest.path_style : false,
    when,
    cron: when === 'custom' ? sched : '30 3 * * *',
    retention: x?.retention ?? DEFAULT_RETENTION,
    encrypt: x ? x.encrypted : true,
    password: '',
  };
}

/** The destination as the server takes it; blank secrets keep the stored ones when editing. */
export function destOf(s: Pick<FormState, 'kind' | 'f' | 'path_style'>): Destination {
  const v = (k: string) => (s.f[k] ?? '').trim();
  switch (s.kind) {
    case 'folder':
      return { kind: 'folder', path: v('path') };
    case 's3':
      return {
        kind: 's3',
        endpoint: v('endpoint'),
        region: v('region'),
        bucket: v('bucket'),
        access_key: v('access_key'),
        secret_key: s.f.secret_key ?? '',
        prefix: v('prefix'),
        path_style: s.path_style,
      };
    case 'webdav':
      return { kind: 'webdav', url: v('url'), username: v('username'), password: s.f.password ?? '' };
    case 'sftp':
      return {
        kind: 'sftp',
        host: v('host'),
        port: Number(v('port')) || 22,
        username: v('username'),
        password: s.f.password ?? '',
        private_key: s.f.private_key ?? '',
        passphrase: s.f.passphrase ?? '',
        path: v('path'),
      };
  }
}

/** Checks the backup password rule: 8 to 64 characters. */
export const passwordOk = (p: string) => [...p].length >= 8 && [...p].length <= 64;

function TargetForm({ initial, onDone }: { initial?: BackupTarget; onDone: () => void }) {
  const [s, setS] = useState<FormState>(() => stateOf(initial));
  const [busy, setBusy] = useState<'' | 'test' | 'save'>('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const editing = !!initial;
  const set = (patch: Partial<FormState>) => setS({ ...s, ...patch });
  const setF = (k: string, v: string) => setS({ ...s, f: { ...s.f, [k]: v } });
  const field = (k: string, label: string, o: { placeholder?: string; secret?: boolean; mono?: boolean; area?: boolean } = {}) => {
    const keep = editing && o.secret && initial?.dest.kind === s.kind;
    const props = {
      value: s.f[k] ?? '',
      placeholder: keep ? t('targets.keepSecret') : o.placeholder,
      spellcheck: false,
      autoComplete: o.secret ? 'new-password' : 'off',
      onInput: (e: Event) => setF(k, (e.target as HTMLInputElement).value),
    };
    return (
      <label class="field">
        <span>{label}</span>
        {o.area ? (
          <textarea class="mono" rows={4} {...props} />
        ) : o.secret ? (
          <input type="password" {...props} />
        ) : (
          <input class={o.mono ? 'mono' : ''} type="text" {...props} />
        )}
      </label>
    );
  };
  const schedule = s.when === 'custom' ? s.cron.trim() : s.when;
  const body = (): TargetBody => ({ name: s.name.trim(), dest: destOf(s), schedule, retention: s.retention, password: s.encrypt ? s.password : '', encrypt: s.encrypt });
  const check = (): string | null => {
    if (!s.name.trim()) return t('targets.needName');
    if (s.when === 'custom' && s.cron.trim().split(/\s+/).length !== 5) return t('targets.badCron');
    if (s.encrypt && (s.password || !editing || !initial?.encrypted) && !passwordOk(s.password)) return t('targets.passwordRule');
    return null;
  };
  const test = async () => {
    setErr('');
    setOk('');
    setBusy('test');
    try {
      const r = await api.value!.testTarget(destOf(s));
      setOk(r.fingerprint ? t('targets.testOkKey', { key: r.fingerprint }) : t('targets.testOk'));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy('');
    }
  };
  const save = async (e: Event) => {
    e.preventDefault();
    setOk('');
    const bad = check();
    if (bad) return setErr(bad);
    setErr('');
    setBusy('save');
    try {
      if (initial) await api.value!.updateTarget(initial.id, body());
      else await api.value!.createTarget(body());
      showToast(t('targets.saved', { name: s.name.trim() }));
      onDone();
    } catch (ex) {
      setErr(errText(ex));
    } finally {
      setBusy('');
    }
  };
  const num = (k: keyof Retention, label: string) => (
    <label class="field small">
      <span>{label}</span>
      <input
        type="number"
        min={k === 'last' ? 1 : 0}
        max={999}
        value={s.retention[k]}
        onInput={(e) => set({ retention: { ...s.retention, [k]: Math.max(0, Math.floor(Number((e.target as HTMLInputElement).value) || 0)) } })}
      />
    </label>
  );
  return (
    <form class="target-form" onSubmit={save}>
      <div class="set-t">{editing ? t('targets.editTitle', { name: initial!.name }) : t('targets.addTitle')}</div>
      <label class="field">
        <span>{t('targets.name')}</span>
        <input value={s.name} maxLength={60} placeholder={t('targets.namePh')} onInput={(e) => set({ name: (e.target as HTMLInputElement).value })} />
      </label>
      <div class="field">
        <span>{t('targets.where')}</span>
        <div class="seg" role="group" aria-label={t('targets.where')}>
          {KINDS.map(([k, label]) => (
            <button type="button" class={`b seg-i${s.kind === k ? ' on' : ''}`} aria-pressed={s.kind === k} onClick={() => set({ kind: k })}>
              {t(label as 'targets.kind.folder')}
            </button>
          ))}
        </div>
      </div>
      {s.kind === 'folder' && (
        <>
          {field('path', t('targets.folderPath'), { placeholder: '/backups/fluidmusic', mono: true })}
          <p class="set-s">{t('targets.folderHint')}</p>
        </>
      )}
      {s.kind === 's3' && (
        <>
          <div class="field">
            <span>{t('targets.preset')}</span>
            <div class="row-btns tight">
              {S3_PRESETS.map((p) => (
                <button
                  type="button"
                  class={`b pill${s.f.endpoint === p.endpoint ? ' on' : ''}`}
                  onClick={() => setS({ ...s, path_style: p.path_style, f: { ...s.f, endpoint: p.endpoint, region: p.region } })}
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
          {field('endpoint', t('targets.endpoint'), { placeholder: 'https://s3.us-east-1.amazonaws.com', mono: true })}
          {s.f.endpoint?.includes('ACCOUNT_ID') && <p class="set-s">{t('targets.r2Hint')}</p>}
          <div class="form-2">
            {field('region', t('targets.region'), { placeholder: 'us-east-1' })}
            {field('bucket', t('targets.bucket'), { placeholder: 'fluid-backups' })}
          </div>
          <div class="form-2">
            {field('access_key', t('targets.accessKey'))}
            {field('secret_key', t('targets.secretKey'), { secret: true })}
          </div>
          {field('prefix', t('targets.prefix'), { placeholder: 'fluidmusic/', mono: true })}
          <label class="check">
            <input type="checkbox" checked={s.path_style} onChange={() => set({ path_style: !s.path_style })} />
            <span>{t('targets.pathStyle')}</span>
          </label>
        </>
      )}
      {s.kind === 'webdav' && (
        <>
          {field('url', t('targets.webdavUrl'), { placeholder: 'https://cloud.example.com/remote.php/dav/files/sam/FluidMusic', mono: true })}
          <p class="set-s">{t('targets.nextcloudHint')}</p>
          <div class="form-2">
            {field('username', t('targets.username'))}
            {field('password', t('targets.password'), { secret: true })}
          </div>
        </>
      )}
      {s.kind === 'sftp' && (
        <>
          <div class="form-2">
            {field('host', t('targets.host'), { placeholder: 'backup.example.org' })}
            {field('port', t('targets.port'), { placeholder: '22' })}
          </div>
          <div class="form-2">
            {field('username', t('targets.username'))}
            {field('password', t('targets.password'), { secret: true })}
          </div>
          {field('private_key', t('targets.privateKey'), { secret: true, area: true, placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' })}
          {field('passphrase', t('targets.passphrase'), { secret: true })}
          {field('path', t('targets.remotePath'), { placeholder: '/srv/backups/fluidmusic', mono: true })}
          <p class="set-s">{t('targets.sftpHint')}</p>
        </>
      )}
      {editing && <p class="set-s">{t('targets.secretsBlank')}</p>}

      <div class="field">
        <span>{t('targets.when')}</span>
        <div class="seg" role="group" aria-label={t('targets.when')}>
          {WHENS.map((w) => (
            <button type="button" class={`b seg-i${s.when === w ? ' on' : ''}`} aria-pressed={s.when === w} onClick={() => set({ when: w })}>
              {t(`targets.when.${w}`)}
            </button>
          ))}
        </div>
      </div>
      {s.when === 'custom' && (
        <label class="field">
          <span>{t('targets.cron')}</span>
          <input class="mono" value={s.cron} spellcheck={false} onInput={(e) => set({ cron: (e.target as HTMLInputElement).value })} />
        </label>
      )}
      <p class="set-s">{s.when === 'custom' ? t('targets.utcCron') : t(`targets.when.${s.when}Long`) + '. ' + t('targets.utc')}</p>

      <div class="set-t sm">{t('targets.keep')}</div>
      <div class="form-4">
        {num('last', t('targets.keepLast'))}
        {num('daily', t('targets.keepDaily'))}
        {num('weekly', t('targets.keepWeekly'))}
        {num('monthly', t('targets.keepMonthly'))}
      </div>
      <p class="set-s">{t('targets.keepHint')}</p>

      <div class="set-t sm">{t('targets.encryption')}</div>
      <label class="check">
        <input type="checkbox" checked={!s.encrypt} onChange={() => set({ encrypt: !s.encrypt })} />
        <span>{t('targets.noEncrypt')}</span>
      </label>
      {s.encrypt ? (
        <>
          <label class="field">
            <span>{t('targets.backupPassword')}</span>
            <input
              type="password"
              value={s.password}
              maxLength={64}
              autoComplete="new-password"
              placeholder={editing && initial?.encrypted ? t('targets.keepPassword') : ''}
              onInput={(e) => set({ password: (e.target as HTMLInputElement).value })}
            />
          </label>
          <p class={`set-s${s.password && !passwordOk(s.password) ? ' warn' : ''}`}>{t('targets.passwordHint')}</p>
        </>
      ) : (
        <p class="warn" role="status">
          {t('targets.noEncryptWarn')}
        </p>
      )}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      {ok && (
        <p class="ok-t" role="status">
          {ok}
        </p>
      )}
      <div class="row-btns">
        <button type="submit" class="b btn primary" disabled={!!busy}>
          {busy === 'save' ? t('targets.testingSaving') : t('targets.save')}
        </button>
        <button type="button" class="b btn" onClick={() => void test()} disabled={!!busy}>
          {busy === 'test' ? t('targets.testing') : t('targets.test')}
        </button>
        <button type="button" class="b btn" onClick={onDone} disabled={!!busy}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}

const RESTORE = [
  'fluidmusic-server --data-dir /path/to/data restore fluidmusic-server-<date>.fmbackup --dry-run',
  'fluidmusic-server --data-dir /path/to/data restore fluidmusic-server-<date>.fmbackup',
].join('\n');

/** "in 3 hours" for times ahead, "5 minutes ago" for times past. */
function relative(ms: number, now = Date.now()): string {
  if (ms <= now + 30_000) return formatAgo(ms, now);
  const m = Math.round((ms - now) / 60000);
  if (m < 60) return t('targets.inTime', { time: plural(m, 'minute') });
  const h = Math.round(m / 60);
  if (h < 48) return t('targets.inTime', { time: plural(h, 'hour') });
  return t('targets.inTime', { time: plural(Math.round(h / 24), 'day') });
}

const when = (s: number | null) => (s ? `${new Date(s * 1000).toLocaleString()} (${relative(s * 1000)})` : null);
const fmtSize = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);

function TargetCard({ x, onEdit, reload }: { x: BackupTarget; onEdit: () => void; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api.value!.runTarget(x.id);
      if (r.run.ok) showToast(t('targets.copied', { name: x.name, note: r.run.note || fmtSize(r.run.size) }));
      else setErr(r.run.note);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
      reload();
    }
  };
  const del = async () => {
    if (!confirm(t('targets.deleteConfirm', { name: x.name }))) return;
    try {
      await api.value!.deleteTarget(x.id);
      showToast(t('targets.deleted', { name: x.name }));
      reload();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const next = x.schedule.trim() === 'manual' ? t('targets.manualNext') : when(x.next) ? t('targets.next', { when: when(x.next)! }) : null;
  return (
    <div class="target">
      <div class="target-h">
        <Icon name={x.dest.kind === 'folder' ? 'folder' : 'server'} size={18} />
        <span class="target-n">{x.name}</span>
        <span class="tag">{x.kind}</span>
        {x.failing && <span class="tag bad">{t('targets.failing')}</span>}
        {!x.encrypted && <span class="tag warn-tag">{t('targets.unencrypted')}</span>}
      </div>
      <div class="set-s">
        {scheduleLabel(x.schedule)} · {x.last_ok ? t('targets.lastOk', { when: when(x.last_ok)! }) : t('targets.never')}
        {next ? ` · ${next}` : ''}
      </div>
      <div class="set-s muted">
        {t('targets.keepSummary', { last: x.retention.last, daily: x.retention.daily, weekly: x.retention.weekly, monthly: x.retention.monthly })}
      </div>
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      <div class="row-btns tight">
        <button class="b btn sm primary" onClick={() => void run()} disabled={busy}>
          {busy ? t('targets.copying') : t('targets.copyNow')}
        </button>
        <button class="b btn sm" onClick={onEdit}>
          {t('targets.edit')}
        </button>
        {x.history.length > 0 && (
          <button class="b btn sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t('targets.runs', { n: x.history.length })}
          </button>
        )}
        <button class="b btn sm danger" onClick={() => void del()}>
          {t('targets.delete')}
        </button>
      </div>
      {open && (
        <ul class="runs">
          {x.history.slice(0, 20).map((r) => (
            <li class={r.ok ? '' : 'bad'}>
              <span class="run-at">{new Date(r.at * 1000).toLocaleString()}</span>
              <span class="run-ok">{r.ok ? t('targets.runOk') : t('targets.runFailed')}</span>
              <span class="run-note">{[r.note, r.ok && r.size ? fmtSize(r.size) : ''].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BackupCopies() {
  const [list, setList] = useState<BackupTarget[] | null>(null);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<BackupTarget | 'new' | null>(null);
  const [old, setOld] = useState(false);
  const load = async () => {
    try {
      setList((await api.value!.targets()).targets);
      setErr('');
    } catch (e) {
      if ((e as { status?: number }).status === 404) setOld(true);
      else setErr(errText(e));
    }
  };
  useEffect(() => void load(), []);
  if (old) return <OldServer title={t('targets.title')} />;
  return (
    <div class="set-block">
      <div class="set-head">
        <div class="set-t">{t('targets.title')}</div>
        {!editing && list && (
          <button class="b btn sm" onClick={() => setEditing('new')}>
            <Icon name="plus" size={14} /> {t('targets.add')}
          </button>
        )}
      </div>
      <div class="set-s">{t('targets.sub')}</div>
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      {editing && (
        <TargetForm
          key={editing === 'new' ? 'new' : editing.id}
          initial={editing === 'new' ? undefined : editing}
          onDone={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
      {list?.map((x) => (
        <TargetCard x={x} onEdit={() => setEditing(x)} reload={() => void load()} />
      ))}
      {list && !list.length && !editing && <p class="muted">{t('targets.none')}</p>}
      <div class="restore-box">
        <div class="set-t sm">{t('targets.restoreTitle')}</div>
        <div class="set-s">{t('targets.restoreHow')}</div>
        <pre class="mono sel">{RESTORE}</pre>
        <div class="set-s">
          {t('targets.restoreAfter')}{' '}
          <a href="https://github.com/Lin8x/FluidMusic/blob/main/docs/backups.md" target="_blank" rel="noreferrer noopener">
            {t('targets.restoreDocs')}
          </a>
        </div>
      </div>
    </div>
  );
}
