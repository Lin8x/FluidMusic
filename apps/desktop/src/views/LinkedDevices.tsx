// Settings › Server: devices and servers linked with their own key, linking
// a new one, and this computer's own encrypted connection. The words and the
// order are the ones in mockups/connections.
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { Icon } from '../components/Icon';
import { errText } from '../components/InfoPanel';
import { NearbyServers } from '../components/NearbyServers';
import { Group, Row, Toggle } from '../components/SettingsUi';
import type { LinkCode, LinkEvent, LinkPermission, LinkRequest, LinkedDevice, ServerConn } from '../lib/api';
import { formatAgo } from '../lib/format';
import { t } from '../lib/i18n';
import { beginLink, canLink, connection, deviceName, finishLink, openLinked, setNeverPublic, testConnection, upgradeLink, type Connection, type TestRow } from '../lib/linking';
import { ConnectAway } from './Away';
import { api, conn, me, refreshLibrary, showToast } from '../lib/store';

const ago = (at: number) => formatAgo(at * 1000);
const PERMISSION: Record<LinkPermission, () => string> = {
  full: () => t('link.full'),
  listen: () => t('link.listen'),
  sync: () => t('link.sync'),
  backups: () => t('link.backups'),
};
/** The kinds that never get the full app. */
const helper = (kind: string) => kind === 'server' || kind === 'script';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: preact.ComponentChildren }) {
  const h = useRef<HTMLHeadingElement>(null);
  // Each step says its title to a screen reader.
  useEffect(() => h.current?.focus(), [title]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // On <body>: the settings page scrolls inside a container that would clip a fixed dialog.
  return createPortal(
    <>
      <div class="scrim" onClick={onClose} />
      <div class="modal scr link-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div class="modal-h">
          <h2 ref={h} tabIndex={-1}>
            {title}
          </h2>
          <button class="b hv round" aria-label={t('common.close')} onClick={onClose}>
            <Icon name="close" size={16} stroke={2.2} />
          </button>
        </div>
        {children}
      </div>
    </>,
    document.body,
  );
}

export const Problem = ({ text }: { text: string }) =>
  text ? (
    <p class="err" role="alert">
      {text}
    </p>
  ) : null;

/** Drawn dark on white whatever the theme, with the border scanners need. */
export function Qr({ rows }: { rows: string[] }) {
  const n = rows.length + 8;
  const d = rows.map((r, y) => [...r].map((c, x) => (c === '1' ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')).join('');
  return (
    <svg class="qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label={t('link.qrLabel')} shape-rendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

export const CopyRow = ({ label, value }: { label: string; value: string }) => (
  <div class="link-copy">
    <div>
      <small class="muted">{label}</small>
      <code class="mono sel">{value}</code>
    </div>
    <button class="b btn" onClick={() => void navigator.clipboard?.writeText(value).then(() => showToast(t('link.copied')))}>
      {t('link.copy')}
    </button>
  </div>
);

// ---------- linking a new device, on this side ----------

/** Shows a code, then asks to approve the device that used it. */
export function LinkADevice({ onClose, onLinked }: { onClose: () => void; onLinked: () => void }) {
  const [code, setCode] = useState<LinkCode | null>(null);
  const [asks, setAsks] = useState<LinkRequest | null>(null);
  const [step, setStep] = useState<'start' | 'done' | 'no'>('start');
  const [homeOnly, setHomeOnly] = useState(false);
  const [away, setAway] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // While the code is up, look for the device that used it.
  useEffect(() => {
    if (!code || asks || step !== 'start') return;
    let stop = false;
    const end = Date.now() + code.seconds * 1000;
    let before: Set<string> | null = null;
    const look = async () => {
      if (stop) return;
      if (Date.now() > end) {
        setCode(null);
        return setErr(t('link.ranOut'));
      }
      try {
        const list = await api.value!.linkRequests();
        // Ones that were waiting before belong to another code.
        before ??= new Set(list.map((r) => r.id));
        const fresh = list.find((r) => !before!.has(r.id));
        if (fresh && !stop) return setAsks(fresh);
      } catch {
        /* asked again in a moment */
      }
      if (!stop) setTimeout(look, 1500);
    };
    void look();
    return () => void (stop = true);
  }, [code, asks, step]);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await f();
    } catch (e) {
      if ((e as { status?: number }).status !== 428) setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const show = () => act(async () => setCode(await api.value!.newLinkCode()));
  const again = () => {
    setAsks(null);
    setCode(null);
    setStep('start');
  };

  // Without one from the server: where this app reaches it, unless only this computer can.
  const here = conn.value?.linked ? '' : (conn.value?.url ?? '');
  const address = code?.addresses[0] ?? (/^https?:\/\/(localhost|127\.|\[::1\])/.test(here) ? '' : here);

  if (away) return <ConnectAway onClose={onClose} />;
  if (step === 'done')
    return (
      <Sheet title={t('link.isLinked', { name: asks!.name })} onClose={onClose}>
        <p>{PERMISSION[asks!.wants]()}</p>
        <button class="b btn primary wide" onClick={onClose}>
          {t('link.done')}
        </button>
        {/* It only works at home so far. */}
        {homeOnly && (
          <button class="b btn wide" onClick={() => setAway(true)}>
            {t('away.setUpLong')}
          </button>
        )}
      </Sheet>
    );
  if (step === 'no')
    return (
      <Sheet title={t('link.stopped')} onClose={onClose}>
        <p>{t('link.stoppedWhy')}</p>
        <button class="b btn primary wide" onClick={again}>
          {t('link.again')}
        </button>
      </Sheet>
    );
  if (asks)
    return (
      <Sheet title={t('link.ask', { name: asks.name })} onClose={onClose}>
        <p>{t('link.check')}</p>
        <div class="link-digits">{asks.digits}</div>
        <p class="muted">{t('link.itMay', { what: PERMISSION[asks.wants]() })}</p>
        <Problem text={err} />
        <button
          class="b btn primary wide"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await api.value!.approveLink(asks.id, asks.wants);
              setStep('done');
              onLinked();
              void api.value!.away().then((s) => setHomeOnly(!s.ways.length), () => undefined);
            })
          }
        >
          {t('link.same')}
        </button>
        <button
          class="b btn danger wide"
          disabled={busy}
          onClick={() =>
            act(async () => {
              await api.value!.denyLink(asks.id);
              setStep('no');
            })
          }
        >
          {t('link.different')}
        </button>
      </Sheet>
    );
  if (code)
    return (
      <Sheet title={t('link.typeThis')} onClose={onClose}>
        <p>{t('link.pick')}</p>
        {address ? <CopyRow label={t('link.address')} value={address} /> : <p>{t('link.noAddress')}</p>}
        <CopyRow label={t('link.code')} value={code.code} />
        <p class="muted">{t('link.once')}</p>
        <details>
          <summary>{t('link.qrMore')}</summary>
          <Qr rows={code.qr_rows} />
        </details>
        <p class="muted" role="status">
          {t('link.waiting')}
        </p>
      </Sheet>
    );
  return (
    <Sheet title={t('link.openThere')} onClose={onClose}>
      <p>{t('link.openThereWhy')}</p>
      <Problem text={err} />
      <button class="b btn primary wide" disabled={busy} onClick={show}>
        {t('link.showCode')}
      </button>
    </Sheet>
  );
}

// ---------- the list ----------

function DeviceSheet({ d, mine, onClose, onChange }: { d: LinkedDevice; mine: boolean; onClose: () => void; onChange: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [err, setErr] = useState('');
  const act = async (f: () => Promise<unknown>) => {
    setErr('');
    try {
      await f();
      onChange();
    } catch (e) {
      if ((e as { status?: number }).status !== 428) setErr(errText(e));
    }
  };
  if (gone)
    return (
      <Sheet title={t('link.cutOff', { name: d.name })} onClose={onClose}>
        <p>{t('link.cutOffWhy')}</p>
        <Problem text={err} />
        <button class="b btn primary wide" onClick={onClose}>
          {t('link.done')}
        </button>
        <button
          class="b btn wide"
          onClick={() =>
            act(async () => {
              await api.value!.restoreLinked(d.id);
              showToast(t('link.again2'));
              onClose();
            })
          }
        >
          {t('link.undo')}
        </button>
      </Sheet>
    );
  const facts: [string, string][] = [
    [t('link.allowed'), PERMISSION[d.permission]()],
    [t('link.through'), d.route ? t(`link.route.${d.route}`) : t('link.never')],
    [t('link.key'), d.key === 'Security chip' ? t('link.keyChip') : t('link.keyFile')],
    [t('link.by'), d.approved_by === 'this server' ? t('link.byServer') : d.approved_by],
    [t('link.seen'), d.last_seen ? ago(d.last_seen) : t('link.never')],
  ];
  return (
    <Sheet title={d.name} onClose={onClose}>
      <dl class="link-facts">
        {facts.map(([k, v]) => (
          <div>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <Problem text={err} />
      {name !== null ? (
        <form
          class="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              await api.value!.renameLinked(d.id, name.trim());
              onClose();
            });
          }}
        >
          <input value={name} maxLength={60} aria-label={t('link.newName')} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
          <button class="b btn primary" type="submit" disabled={!name.trim()}>
            {t('link.saveName')}
          </button>
        </form>
      ) : (
        <button class="b btn wide" onClick={() => setName(d.name)}>
          {t('link.rename')}
        </button>
      )}
      {!mine && (
        <button
          class="b btn danger wide"
          onClick={() =>
            act(async () => {
              await api.value!.removeLinked(d.id);
              setGone(true);
            })
          }
        >
          {helper(d.kind) ? t('link.remove') : t('link.lost')}
        </button>
      )}
    </Sheet>
  );
}

/** Admins and linked devices with the full app. */
export function LinkedDevices() {
  const [list, setList] = useState<LinkedDevice[] | null>(null);
  const [state, setState] = useState<'ok' | 'old' | 'away'>('ok');
  const [mine, setMine] = useState('');
  const [open, setOpen] = useState<LinkedDevice | null>(null);
  const [adding, setAdding] = useState(false);
  const load = async () => {
    try {
      setList(await api.value!.linkedDevices());
    } catch (e) {
      const s = (e as { status?: number }).status;
      if (s === 404) setState('old');
      if (s === 403) setState('away');
    }
  };
  useEffect(() => {
    void load();
    if (conn.value?.linked) void connection(conn.value).then((c) => setMine(c.device), () => undefined);
  }, []);
  if (state === 'old') return null;
  return (
    <div class="set-block">
      <div class="set-t">{t('link.title')}</div>
      <div class="set-s">{state === 'away' ? t('link.onlyHome') : t('link.sub')}</div>
      {state === 'ok' && (
        <button class="b btn link-add" onClick={() => setAdding(true)}>
          <Icon name="plus" size={15} /> {t('link.add')}
        </button>
      )}
      {list?.map((d) => (
        <button class="b hv dev-row link-row" onClick={() => setOpen(d)}>
          <span class="dev-n">
            {d.name}
            {d.id === mine && <span class="tag">{t('link.thisDevice')}</span>}
          </span>
          <span class="muted dev-s">
            {PERMISSION[d.permission]()}
            {d.last_seen ? ` · ${t('link.lastSeen', { ago: ago(d.last_seen) })}` : ''}
          </span>
          <Icon name="fwd" size={14} />
        </button>
      ))}
      {open && <DeviceSheet d={open} mine={open.id === mine} onClose={() => setOpen(null)} onChange={() => void load()} />}
      {adding && <LinkADevice onClose={() => setAdding(false)} onLinked={() => void load()} />}
    </div>
  );
}

/** Says what other devices did away from home, when the app opens and when its window comes back. */
export function LinkNews() {
  const [news, setNews] = useState<LinkEvent[]>([]);
  const c = conn.value;
  useEffect(() => {
    if (!c?.linked) return;
    // Servers from before this, and devices without the full app, have none.
    const look = () => void api.value?.linkNews().then((n) => n.length && setNews((old) => [...old, ...n]), () => undefined);
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [c?.url]);
  if (!news.length) return null;
  const close = () => setNews([]);
  return (
    <Sheet title={t('link.news')} onClose={close}>
      <ul class="link-rows">
        {news.map((n) => (
          <li>
            <div>
              <b>{t('link.newsLine', { who: n.who, what: n.what })}</b>
              <small class="muted">{ago(n.at)}</small>
            </div>
          </li>
        ))}
      </ul>
      <p class="muted">{t('link.newsWhy')}</p>
      <button class="b btn wide primary" onClick={close}>
        {t('link.done')}
      </button>
    </Sheet>
  );
}

// ---------- this computer's own link ----------

/** The rows of a connection test. */
export const TestRows = ({ rows }: { rows: TestRow[] | null }) => (
  <ul class="link-rows" aria-live="polite">
    {rows?.map((r) => (
      <li class={r.ok === true ? 'ok' : r.ok === false ? 'bad' : ''}>
        <span aria-label={r.ok === true ? t('test.ok') : r.ok === false ? t('test.bad') : t('test.idle')} role="img">
          {r.ok === true ? '✓' : r.ok === false ? '✗' : '–'}
        </span>
        <div>
          <b>{r.what}</b>
          {r.note && <small class="muted">{r.note}</small>}
        </div>
      </li>
    ))}
  </ul>
);

/** What the server calls the row for the public address. */
const AWAY_ROW = 'Away-from-home address';

export function TestConnection({ c, onClose }: { c: ServerConn; onClose: () => void }) {
  const [rows, setRows] = useState<TestRow[] | null>(null);
  const [err, setErr] = useState('');
  const [away, setAway] = useState(false);
  const canSetUp = me.value?.role === 'admin';
  const run = () => {
    setRows(null);
    setErr('');
    testConnection(c).then(setRows, (e) => setErr(errText(e)));
  };
  useEffect(run, []);
  if (away) return <ConnectAway onClose={onClose} />;
  const works = !!rows?.some((r) => r.what.startsWith('Connected through'));
  return (
    <Sheet title={!rows ? t('test.running') : works ? t('test.works') : t('test.problem')} onClose={onClose}>
      <Problem text={err} />
      <TestRows rows={rows} />
      {canSetUp && !rows?.some((r) => r.ok !== null && r.what === AWAY_ROW) && !!rows && (
        <button class="b btn wide" onClick={() => setAway(true)}>
          {t('away.setUpLong')}
        </button>
      )}
      <button class={`b btn wide${works ? '' : ' primary'}`} disabled={!rows && !err} onClick={run}>
        {t('test.again')}
      </button>
    </Sheet>
  );
}

/** How this computer reaches its server, or the offer to link it properly. */
export function ThisConnection() {
  const c = conn.value;
  const [st, setSt] = useState<Connection | null>(null);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = () => {
    if (conn.value?.linked) void connection(conn.value).then(setSt, () => setSt(null));
  };
  useEffect(load, [c?.url]);
  if (!c || !canLink || c.local || c.browser) return null;
  if (!c.linked) {
    if (me.value?.role !== 'admin') return null;
    return (
      <Group title={t('conn.title')}>
        <Row title={t('conn.upgrade')} sub={t('conn.upgradeWhy')}>
          <button
            class="b btn primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setErr('');
              try {
                conn.value = await upgradeLink(api.value!);
                showToast(t('conn.upgraded'));
                void refreshLibrary();
              } catch (e) {
                const s = (e as { status?: number }).status;
                setErr(s === 404 ? t('conn.oldServer') : s === 403 ? t('conn.upgradeHome') : errText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t(busy ? 'conn.upgrading' : 'conn.upgrade')}
          </button>
        </Row>
        <Problem text={err} />
      </Group>
    );
  }
  return (
    <Group title={t('conn.title')} foot={t('conn.foot')}>
      <Row title={t('test.title')} sub={st?.route ? t('conn.through', { route: st.route }) : t('conn.not')}>
        <button class="b btn" onClick={() => setTesting(true)}>
          {t('test.go')}
        </button>
      </Row>
      <Row title={t('conn.never')} sub={t('conn.neverWhy')}>
        <Toggle
          label={t('conn.never')}
          on={!!st?.never_public}
          onFlip={() => void setNeverPublic(c, !st?.never_public).then(load, (e) => showToast(errText(e)))}
        />
      </Row>
      {testing && (
        <TestConnection
          c={c}
          onClose={() => {
            setTesting(false);
            load();
          }}
        />
      )}
    </Group>
  );
}

/** First connection of the desktop app: address and code, then the number. */
export function LinkThisComputer({ onBack, onToken }: { onBack: () => void; onToken?: () => void }) {
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // From the list there's no code: someone still has to approve it.
  const go = async (to: string, withCode: string) => {
    setErr('');
    setBusy(true);
    try {
      setDigits((await beginLink(to.trim(), withCode, await deviceName())).digits);
      const name = await finishLink();
      conn.value = await openLinked(name);
      void refreshLibrary();
    } catch (ex) {
      setDigits('');
      setErr(errText(ex));
    } finally {
      setBusy(false);
    }
  };
  if (digits)
    return (
      <div class="setup-card">
        <h1>{t('link.matches')}</h1>
        <div class="link-digits">{digits}</div>
        <p class="muted" role="status">
          {t('link.matchesWhy')}
        </p>
      </div>
    );
  return (
    <form
      class="setup-card"
      onSubmit={(e) => {
        e.preventDefault();
        void go(address, code);
      }}
    >
      <h1>{t('link.toServer')}</h1>
      <p class="muted">{t('link.toServerWhy')}</p>
      <NearbyServers onPick={(s) => (setAddress(s.url), void go(s.url, ''))} />
      <label class="field">
        <span>{t('link.address')}</span>
        <input value={address} spellcheck={false} placeholder="192.168.1.20" onInput={(e) => setAddress((e.target as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span>{t('link.code')}</span>
        <input value={code} spellcheck={false} autoComplete="off" autoCapitalize="characters" placeholder="K7MQ-4XRD" onInput={(e) => setCode((e.target as HTMLInputElement).value)} />
      </label>
      <Problem text={err} />
      <button class="b btn primary wide" type="submit" disabled={busy || !address.trim() || !code.trim()}>
        {t(busy ? 'link.connecting' : 'link.continue')}
      </button>
      <button class="b btn wide" type="button" onClick={onBack}>
        {t('link.back')}
      </button>
      {onToken && (
        <button class="b lnk" type="button" onClick={onToken}>
          {t('link.orToken')}
        </button>
      )}
    </form>
  );
}
