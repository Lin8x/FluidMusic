// Settings › Server › Connect away from home. The order and words follow
// mockups/connections; the steps themselves come from the server.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { errText } from '../components/InfoPanel';
import { Group, Row } from '../components/SettingsUi';
import { awayAsked, markAwayAsked, type AwayLeft, type AwayRows, type AwayState, type Guide, type GuideStep, type Method, type Way } from '../lib/away';
import { t } from '../lib/i18n';
import { api, conn, me } from '../lib/store';
import { CopyRow, LinkADevice, Problem, Sheet, TestRows } from './LinkedDevices';

/** Reads the state; `null` on servers and connections that can't set it up. */
function useAway(): [AwayState | null, () => Promise<void>] {
  const [st, setSt] = useState<AwayState | null>(null);
  const load = async () => setSt(await api.value!.away().catch(() => null));
  useEffect(() => void load(), []);
  return [st, load];
}

const Out = ({ to, primary, onClick, children }: { to: string; primary?: boolean; onClick?: () => void; children: preact.ComponentChildren }) => (
  <a class={`b btn wide${primary ? ' primary' : ''}`} href={to} target="_blank" rel="noreferrer noopener" onClick={onClick}>
    {children}
  </a>
);

const Count = ({ n, of }: { n: number; of: number }) => <p class="muted">{t('away.step', { n, of })}</p>;
const Why = ({ s }: { s: GuideStep }) => (s.why ? <p class="muted">{s.why}</p> : null);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A field for a secret: hidden, and emptied once the server has it. */
function SecretField({ label, value, onInput }: { label: string; value: string; onInput: (v: string) => void }) {
  return (
    <label class="field">
      <span>{label}</span>
      <input type="password" value={value} spellcheck={false} autoComplete="off" onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
    </label>
  );
}

// ---------- Cloudflare, the easy way ----------

type EasyStep = 'account' | 'create' | 'paste' | 'domain' | 'key' | 'list' | 'making' | 'test' | 'clean';

function Easy({ g, onClose, onOther, onDone }: { g: Guide; onClose: () => void; onOther: () => void; onDone: () => void }) {
  const [step, setStep] = useState<EasyStep>('account');
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [token, setToken] = useState('');
  const [domains, setDomains] = useState<string[]>([]);
  const [more, setMore] = useState(false);
  const [domain, setDomain] = useState('');
  const [host, setHost] = useState('');
  const [small, setSmall] = useState('');
  const [tooMuch, setTooMuch] = useState(false);
  const [gate, setGate] = useState(true);
  const [st, setSt] = useState<AwayState | null>(null);
  const [rows, setRows] = useState<AwayRows | null>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setErr('');
    try {
      await f();
    } catch (e) {
      const s = (e as { status?: number }).status;
      if (s === 410) setStep('paste');
      if (s !== 428) setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const to = (s: EasyStep) => {
    setOpened(false);
    setErr('');
    setStep(s);
  };
  const close = () => {
    // The server forgets the token now, not in an hour.
    if (step !== 'making') void api.value?.awayForget().catch(() => undefined);
    onClose();
  };

  const giveToken = () =>
    act(async () => {
      const r = await api.value!.awayToken(token.trim());
      setToken('');
      setDomains(r.domains);
      setDomain(r.domains[0]!);
      setMore(r.more);
      to('domain');
    });
  const pickDomain = () =>
    act(async () => {
      setHost((await api.value!.awayDomain(domain)).host);
      to('key');
    });
  const giveSmall = (anyway: boolean) =>
    act(async () => {
      const r = await api.value!.awayKey(domain, small.trim(), anyway);
      if (r.more && !anyway) return setTooMuch(true);
      setSmall('');
      setTooMuch(false);
      setGate(true);
      to('list');
    });
  const make = () =>
    act(async () => {
      await api.value!.awayStart(domain, host, gate);
      to('making');
    });
  useEffect(() => {
    if (step !== 'making') return;
    void (async () => {
      while (alive.current) {
        const s = await api.value!.away().catch(() => null);
        if (s && alive.current) setSt(s);
        if (s?.job?.done || s?.job?.problem) return;
        await wait(1000);
      }
    })();
  }, [step]);
  const test = () =>
    act(async () => {
      setRows(null);
      setRows(await api.value!.awayTest('cloudflare', true));
    });

  if (step === 'account')
    return (
      <Sheet title={g.easy[0]!.title} onClose={close}>
        <Count n={1} of={4} />
        <p>{g.easy[0]!.text}</p>
        <Why s={g.easy[0]!} />
        <Out to={g.links.account} primary={!opened} onClick={() => setOpened(true)}>
          {t('away.openCloudflare')}
        </Out>
        <button class={`b btn wide${opened ? ' primary' : ''}`} onClick={() => to('create')}>
          {t('away.passkeyOn')}
        </button>
        <button class="b btn wide" onClick={onOther}>
          {t('away.moreOptions')}
        </button>
      </Sheet>
    );
  if (step === 'create')
    return (
      <Sheet title={g.easy[1]!.title} onClose={close}>
        <Count n={2} of={4} />
        <p>{g.easy[1]!.text}</p>
        <ul class="link-rows">
          {g.token.map((x) => (
            <li class="ok">
              <span aria-hidden="true">✓</span>
              <div>{x.what}</div>
            </li>
          ))}
        </ul>
        <Why s={g.easy[1]!} />
        <details>
          <summary>{t('away.technical')}</summary>
          {g.token.map((x) => (
            <p class="muted">{x.name}</p>
          ))}
        </details>
        <Out to={g.links.setup} primary={!opened} onClick={() => setOpened(true)}>
          {t('away.openTokens')}
        </Out>
        <button class={`b btn wide${opened ? ' primary' : ''}`} onClick={() => to('paste')}>
          {t('away.copied')}
        </button>
      </Sheet>
    );
  if (step === 'paste')
    return (
      <Sheet title={t('away.paste')} onClose={close}>
        <Count n={3} of={4} />
        <form
          class="you-form"
          onSubmit={(e) => {
            e.preventDefault();
            void giveToken();
          }}
        >
          <SecretField label={t('away.setupToken')} value={token} onInput={setToken} />
          <p class="muted">{t('away.pasteWhy')}</p>
          <Problem text={err} />
          <button class="b btn primary wide" type="submit" disabled={busy || !token.trim()}>
            {t(busy ? 'away.checking' : 'link.continue')}
          </button>
        </form>
        {err && <Out to={g.links.setup}>{t('away.newToken')}</Out>}
      </Sheet>
    );
  if (step === 'domain')
    return (
      <Sheet title={t('away.whichDomain')} onClose={close}>
        <Count n={3} of={4} />
        {more && (
          <p class="warn" role="status">
            {t('away.tooMuchSetup')}
          </p>
        )}
        <div role="radiogroup" aria-label={t('away.whichDomain')} class="away-opts">
          {domains.map((d) => (
            <button class={`b away-opt${d === domain ? ' on' : ''}`} role="radio" aria-checked={d === domain} onClick={() => setDomain(d)}>
              <b>{d}</b>
              <small class="muted">{t('away.appsUse', { host: `music-api.${d}` })}</small>
            </button>
          ))}
        </div>
        <Problem text={err} />
        {err && <Out to={g.links.setup}>{t('away.newToken')}</Out>}
        {err && (
          <button class="b btn wide" onClick={() => to('paste')}>
            {t('away.pasteOther')}
          </button>
        )}
        <button class="b btn primary wide" disabled={busy} onClick={pickDomain}>
          {t(busy ? 'away.checking' : 'link.continue')}
        </button>
      </Sheet>
    );
  if (step === 'key')
    return (
      <Sheet title={t('away.smallKey')} onClose={close}>
        <Count n={3} of={4} />
        <p>{t('away.smallKeyText', { domain })}</p>
        <p class="muted">{t('away.smallKeyWhy')}</p>
        <Out to={g.links.small} primary={!small} onClick={() => setOpened(true)}>
          {t('away.openTokens')}
        </Out>
        <form
          class="you-form"
          onSubmit={(e) => {
            e.preventDefault();
            void giveSmall(tooMuch);
          }}
        >
          <SecretField
            label={t('away.smallKeyField')}
            value={small}
            onInput={(v) => {
              setSmall(v);
              setTooMuch(false);
            }}
          />
          {tooMuch && (
            <p class="warn" role="alert">
              {t('away.tooMuchKey')}
            </p>
          )}
          <Problem text={err} />
          <button class={`b btn wide${tooMuch ? '' : ' primary'}`} type="submit" disabled={busy || !small.trim()}>
            {busy ? t('away.checking') : tooMuch ? t('away.keepAnyway') : t('link.continue')}
          </button>
        </form>
        <button
          class="b btn wide"
          onClick={() => {
            setGate(false);
            setSmall('');
            to('list');
          }}
        >
          {t('away.noGate')}
        </button>
      </Sheet>
    );
  if (step === 'list')
    return (
      <Sheet title={t('away.willAdd')} onClose={close}>
        <Count n={3} of={4} />
        <dl class="link-facts away-list">
          <Adds gate={gate} host={host} />
        </dl>
        <p>{t('away.nothingElse')}</p>
        <Problem text={err} />
        <button class="b btn primary wide" disabled={busy} onClick={make}>
          {t('away.make')}
        </button>
      </Sheet>
    );
  if (step === 'making') {
    const job = st?.job;
    const steps = (['tunnel', 'gate', 'address', 'connect'] as const).filter((s) => s !== 'gate' || gate);
    const at = job ? steps.indexOf(job.step as (typeof steps)[number]) : 0;
    const name = { tunnel: t('away.tunnel'), gate: t('away.gate'), address: host, connect: t('away.connecting') };
    const failed = job?.problem;
    // The setup itself worked; only the first connection is late.
    const late = failed && job.step === 'connect';
    return (
      <Sheet title={job?.done ? t('away.allSet') : failed && !late ? t('away.failed') : t('away.making')} onClose={close}>
        <Count n={3} of={4} />
        <ul class="link-rows" aria-live="polite">
          {steps.map((s, i) => (
            <li class={job?.done || i < at ? 'ok' : failed && i === at ? 'bad' : ''}>
              <span aria-hidden="true">{job?.done || i < at ? '✓' : i === at ? (failed ? '✗' : '…') : '–'}</span>
              <div>
                <b>{name[s]}</b>
              </div>
            </li>
          ))}
        </ul>
        <Problem text={failed ?? ''} />
        {failed && !late && <p>{t('away.takenBack')}</p>}
        {(job?.done || late) && (
          <button
            class="b btn primary wide"
            onClick={() => {
              to('test');
              void test();
            }}
          >
            {t('away.testIt')}
          </button>
        )}
        {failed && !late && (
          <button class="b btn primary wide" onClick={() => to('list')}>
            {t('away.tryAgain')}
          </button>
        )}
      </Sheet>
    );
  }
  if (step === 'test') {
    const good = !!rows?.length && rows.every((r) => r.ok);
    return (
      <Sheet title={busy ? t('test.running') : good ? t('test.works') : t('test.problem')} onClose={close}>
        <Count n={4} of={4} />
        <p>{busy ? t('away.testLong') : t('away.testHow')}</p>
        <Problem text={err} />
        <TestRows rows={rows} />
        {!busy && (
          <button class={`b btn wide${good ? '' : ' primary'}`} onClick={test}>
            {t('test.again')}
          </button>
        )}
        {!busy && (
          <button class={`b btn wide${good ? ' primary' : ''}`} onClick={() => to('clean')}>
            {t(good ? 'link.continue' : 'away.later')}
          </button>
        )}
      </Sheet>
    );
  }
  return (
    <Sheet title={t('away.deleteToken')} onClose={close}>
      <Count n={4} of={4} />
      <p>{t('away.deleteTokenWhy')}</p>
      {gate && (
        <details>
          <summary>{t('away.technical')}</summary>
          <p class="muted">{t('away.keepsSmall')}</p>
        </details>
      )}
      <Out to={g.links.tokens} primary={!opened} onClick={() => setOpened(true)}>
        {t('away.openTokens')}
      </Out>
      <button
        class={`b btn wide${opened ? ' primary' : ''}`}
        onClick={() => {
          void api.value?.awayForget().catch(() => undefined);
          onDone();
        }}
      >
        {t(opened ? 'away.deleted' : 'away.deleteLater')}
      </button>
    </Sheet>
  );
}

const Adds = ({ gate, host }: { gate: boolean; host: string }) => {
  const rows = [
    [t('away.tunnel'), t('away.tunnelWhy')],
    [host, t('away.addressWhy')],
    gate ? [t('away.gate'), t('away.gateWhy')] : [t('away.withoutGate'), t('away.withoutGateWhy')],
  ];
  return (
    <>
      {rows.map(([a, b]) => (
        <div>
          <dt>{a}</dt>
          <dd>{b}</dd>
        </div>
      ))}
    </>
  );
};

// ---------- the other ways ----------

function ByHand({ m, onClose, onBack, onDone }: { m: Method; onClose: () => void; onBack: () => void; onDone: () => void }) {
  /** -1 is the overview; after the last step comes the address. */
  const [n, setN] = useState(-1);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const steps = m.steps ?? [];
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
  if (n < 0)
    return (
      <Sheet title={m.name} onClose={onClose}>
        <p>{m.line}</p>
        {m.warn && <p class="warn">{m.warn}</p>}
        <dl class="link-facts">
          <div>
            <dt>{t('away.need')}</dt>
            <dd>{m.need}</dd>
          </div>
          <div>
            <dt>{t('away.takes')}</dt>
            <dd>{m.time}</dd>
          </div>
        </dl>
        <Problem text={err} />
        <button
          class="b btn primary wide"
          disabled={busy}
          // A tunnel or proxy needs the server's remote listener; a VPN doesn't.
          onClick={() => act(async () => (m.kind === 'vpn' || (await api.value!.awayReady()), setN(0)))}
        >
          {t('away.start')}
        </button>
        <button class="b btn wide" onClick={onBack}>
          {t('link.back')}
        </button>
      </Sheet>
    );
  const s = steps[n];
  if (s)
    return (
      <Sheet title={s.title} onClose={onClose}>
        <Count n={n + 1} of={steps.length + 1} />
        <p>{s.text}</p>
        {s.copy?.map(([k, v]) => <CopyRow label={k} value={v} />)}
        <Why s={s} />
        {s.open && <Out to={s.open[1]}>{s.open[0]}</Out>}
        <button class="b btn primary wide" onClick={() => setN(n + 1)}>
          {t('away.next')}
        </button>
        <button class="b btn wide" onClick={() => setN(n - 1)}>
          {t('link.back')}
        </button>
      </Sheet>
    );
  return (
    <Sheet title={t('away.giveAddress')} onClose={onClose}>
      <Count n={steps.length + 1} of={steps.length + 1} />
      <p>{t('away.giveAddressWhy')}</p>
      <form
        class="you-form"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await api.value!.awayAdd(m.kind!, url.trim());
            onDone();
          });
        }}
      >
        <label class="field">
          <span>{t('link.address')}</span>
          <input value={url} spellcheck={false} autoCapitalize="none" placeholder={m.address} onInput={(e) => setUrl((e.target as HTMLInputElement).value)} />
        </label>
        <Problem text={err} />
        <button class="b btn primary wide" type="submit" disabled={busy || !url.trim()}>
          {t(busy ? 'away.checking' : 'away.check')}
        </button>
      </form>
      <button class="b btn wide" onClick={() => setN(n - 1)}>
        {t('link.back')}
      </button>
    </Sheet>
  );
}

// ---------- the whole guide ----------

/** `ask`: starts with the question, as after the first setup. */
export function ConnectAway({ ask, onClose }: { ask?: boolean; onClose: () => void }) {
  const [g, setG] = useState<Guide | null>(null);
  const [st, setSt] = useState<AwayState | null>(null);
  const [err, setErr] = useState('');
  const [at, setAt] = useState<'ask' | 'methods' | 'easy' | 'done' | 'link' | string>(ask ? 'ask' : '');
  const [pick, setPick] = useState('cloudflare');
  useEffect(() => {
    Promise.all([api.value!.awayGuide(), api.value!.away()]).then(
      ([a, b]) => {
        setG(a);
        setSt(b);
        // Straight to the easy setup, unless it can't run or something is set up already.
        const other = b.no_easy || b.ways.length > 0;
        if (b.no_easy) setPick('cfmanual');
        setAt((x) => x || (other ? 'methods' : 'easy'));
      },
      (e) => setErr(errText(e)),
    );
  }, []);
  const easy = st?.no_easy ? 'methods' : 'easy';
  if (at === 'ask')
    return (
      <Sheet title={t('away.ask')} onClose={onClose}>
        <p>{t('away.askWhy')}</p>
        <Problem text={err} />
        <button class="b btn primary wide" disabled={!g} onClick={() => setAt(easy)}>
          {t('away.yes')}
        </button>
        <button class="b btn wide" onClick={onClose}>
          {t('away.notNow')}
        </button>
      </Sheet>
    );
  if (!g || !st || !at)
    return (
      <Sheet title={t('away.title')} onClose={onClose}>
        <Problem text={err} />
      </Sheet>
    );
  if (at === 'link') return <LinkADevice onClose={onClose} onLinked={() => undefined} />;
  if (at === 'done')
    return (
      <Sheet title={t('away.anywhere')} onClose={onClose}>
        <p>{t('away.anywhereWhy')}</p>
        <button class="b btn primary wide" onClick={onClose}>
          {t('link.done')}
        </button>
        <button class="b btn wide" onClick={() => setAt('link')}>
          {t('link.add')}
        </button>
      </Sheet>
    );
  if (at === 'easy') return <Easy g={g} onClose={onClose} onOther={() => setAt('methods')} onDone={() => setAt('done')} />;
  if (at === 'methods') {
    const list = g.methods.filter((m) => m.id !== 'cloudflare' || !st.no_easy);
    return (
      <Sheet title={t('away.choose')} onClose={onClose}>
        {st.no_easy && <p class="muted">{t('away.noEasy', { why: st.no_easy })}</p>}
        <div role="radiogroup" aria-label={t('away.choose')} class="away-opts">
          {list.map((m) => (
            <button class={`b away-opt${m.id === pick ? ' on' : ''}`} role="radio" aria-checked={m.id === pick} onClick={() => setPick(m.id)}>
              <b>
                {m.name} {m.tag && <span class="tag">{m.tag}</span>}
              </b>
              <small class="muted">{m.line}</small>
            </button>
          ))}
        </div>
        <button class="b btn primary wide" onClick={() => (pick === 'home' ? onClose() : setAt(pick === 'cloudflare' ? 'easy' : pick))}>
          {t('link.continue')}
        </button>
      </Sheet>
    );
  }
  return <ByHand m={g.methods.find((m) => m.id === at)!} onClose={onClose} onBack={() => setAt('methods')} onDone={() => setAt('done')} />;
}

function WaySheet({ w, onClose, onChange }: { w: Way; onClose: () => void; onChange: () => void }) {
  const [rows, setRows] = useState<AwayRows | null>(null);
  const [left, setLeft] = useState<AwayLeft | null | undefined>(undefined);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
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
  const test = () => act(async () => setRows(await api.value!.awayTest(w.kind, false)));
  if (left !== undefined)
    return (
      <Sheet title={t('away.isOff', { name: w.name })} onClose={onClose}>
        {left ? (
          <>
            <p>{t('away.left')}</p>
            <ul>
              <li>{t('away.leftTunnel', { name: left.tunnel })}</li>
              <li>{t('away.leftAddress', { name: left.address })}</li>
              {left.gate && <li>{t('away.leftGate')}</li>}
            </ul>
          </>
        ) : (
          <p>{t('away.offWhy')}</p>
        )}
        <button class="b btn primary wide" onClick={onClose}>
          {t('link.done')}
        </button>
      </Sheet>
    );
  return (
    <Sheet title={w.name} onClose={onClose}>
      <CopyRow label={t('link.address')} value={w.url} />
      {w.problem && <Problem text={w.problem} />}
      <Problem text={err} />
      <TestRows rows={rows} />
      {sure ? (
        <>
          <p>{t('away.offSure')}</p>
          <button
            class="b btn danger wide"
            disabled={busy}
            onClick={() =>
              act(async () => {
                setLeft((await api.value!.awayOff(w.kind)).left);
                onChange();
              })
            }
          >
            {t('away.off')}
          </button>
          <button class="b btn wide" onClick={() => setSure(false)}>
            {t('link.back')}
          </button>
        </>
      ) : (
        <>
          <button class="b btn primary wide" disabled={busy} onClick={test}>
            {t(busy ? 'test.running' : 'test.go')}
          </button>
          <button class="b btn wide" onClick={() => setSure(true)}>
            {t('away.off')}
          </button>
        </>
      )}
    </Sheet>
  );
}

/** In Settings › Server, for whoever may manage this server. */
export function AwayFromHome() {
  const [st, load] = useAway();
  const [open, setOpen] = useState<'' | 'add' | Way>('');
  if (!st) return null;
  const close = () => {
    setOpen('');
    void load();
  };
  return (
    <Group title={t('away.title')} foot={t('away.foot')}>
      {st.ways.map((w) => (
        <Row title={w.name} sub={w.working === false ? (w.problem ?? t('away.notWorking')) : w.url}>
          <button class="b btn" onClick={() => setOpen(w)}>
            {t('away.manage')}
          </button>
        </Row>
      ))}
      <Row title={t(st.ways.length ? 'away.another' : 'away.notSet')} sub={st.ways.length ? undefined : t('away.askWhy')}>
        <button class={`b btn${st.ways.length ? '' : ' primary'}`} onClick={() => setOpen('add')}>
          {t(st.ways.length ? 'away.add' : 'away.setUp')}
        </button>
      </Row>
      {open === 'add' && <ConnectAway onClose={close} />}
      {typeof open === 'object' && <WaySheet w={open} onClose={close} onChange={() => void load()} />}
    </Group>
  );
}

/** On Home, once: asks whether to set it up. */
export function AwayQuestion() {
  const c = conn.value;
  const may = !!c && !c.local && !c.browser && me.value?.role === 'admin' && !awayAsked();
  return may ? <Question /> : null;
}

function Question() {
  const [st] = useAway();
  const [state, setState] = useState<'' | 'open' | 'gone'>('');
  if (state === 'gone' || !st || st.ways.length) return null;
  const done = () => {
    markAwayAsked();
    setState('gone');
  };
  if (state === 'open') return <ConnectAway onClose={done} />;
  return (
    <div class="net-banner away-q">
      <span>
        <b>{t('away.ask')}</b> {t('away.askWhy')}
      </span>
      <button class="b btn sm" onClick={() => setState('open')}>
        {t('away.yes')}
      </button>
      <button class="b hv round" aria-label={t('away.notNow')} onClick={done}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
