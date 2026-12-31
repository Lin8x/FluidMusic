// Settings › Sync, when the music is on this computer: sync with a phone,
// tablet or another computer on the same network. No server, address or token.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { errText } from '../components/InfoPanel';
import type { LinkRequest } from '../lib/api';
import { t } from '../lib/i18n';
import { deviceName } from '../lib/linking';
import { approveNearby, askNearby, beVisible, cancelNearby, findNearby, finishNearby, type NearbyDevice } from '../lib/nearby';
import { activeProfile } from '../lib/profiles';
import { apiFor, conn, showToast, syncServer } from '../lib/store';
import { Problem, Sheet } from './LinkedDevices';

/** How many times it looks before waiting for "Look again". */
const ROUNDS = 10;

/** `fresh`: on a new device, which has no profile to share yet and gets one from the other. */
export function NearbySync({ onChange, fresh = false }: { onChange?: () => void; fresh?: boolean }) {
  const [me, setMe] = useState('');
  const [list, setList] = useState<NearbyDevice[]>([]);
  const [looking, setLooking] = useState(true);
  const [again, setAgain] = useState(0);
  const [asks, setAsks] = useState<LinkRequest[]>([]);
  const [asked, setAsked] = useState<{ d: NearbyDevice; digits: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const seen = useRef(new Set<string>());
  // This computer already is the one the others sync through.
  const hub = !!syncServer.value?.self;

  // While this page is open, other devices can find this one.
  useEffect(() => {
    let stop = false;
    void (async () => {
      const name = await deviceName();
      setMe(name);
      while (!stop && !fresh) {
        const now = await beVisible(name).catch(() => []);
        if (!stop) setAsks(now.filter((r) => !seen.current.has(r.id)));
        await new Promise((r) => setTimeout(r, 1500));
      }
    })();
    return () => void (stop = true);
  }, []);

  useEffect(() => {
    if (hub) return;
    let stop = false;
    void (async () => {
      setLooking(true);
      for (let i = 0; i < ROUNDS && !stop; i++) {
        const found = await findNearby().catch(() => null);
        if (found && !stop) setList(found.filter((d) => d.app));
        await new Promise((r) => setTimeout(r, 2000));
      }
      if (!stop) setLooking(false);
    })();
    return () => void (stop = true);
  }, [hub, again]);

  const ask = async (d: NearbyDevice) => {
    setErr('');
    setBusy(d.id);
    try {
      setAsked({ d, digits: await askNearby(d) });
      const name = await finishNearby(fresh);
      showToast(t('near.syncing', { name }));
      onChange?.();
    } catch (e) {
      const why = errText(e);
      setErr(why === 'Cancelled' ? '' : why);
    } finally {
      setAsked(null);
      setBusy('');
    }
  };

  const r = asks[0];
  return (
    <div class="set-block">
      {!fresh && <div class="set-t">{t('near.title')}</div>}
      <div class="set-s">{fresh ? t('near.fresh') : hub ? t('near.more', { me }) : t('near.how')}</div>
      {!fresh && !hub && (
        <ol class="near-steps">
          <li>{t('near.step1')}</li>
          <li>{t('near.step2')}</li>
          <li>{t('near.step3')}</li>
        </ol>
      )}
      {!hub && (
        <div class="nearby" aria-live="polite">
          <div class="nearby-h">
            <span>{t('lan.title')}</span>
            {looking ? (
              <span class="muted">{t('lan.looking')}</span>
            ) : (
              <button type="button" class="b lnk" onClick={() => setAgain(again + 1)}>
                {t('lan.again')}
              </button>
            )}
          </div>
          {list.map((d) => (
            <button key={d.id} type="button" class="b hv nearby-i" disabled={!!busy || !d.reachable} onClick={() => void ask(d)}>
              <Icon name="computer" size={18} />
              <span class="nearby-t">
                <b>{d.name}</b>
                <span class="muted">{d.reachable ? t(busy === d.id ? 'near.asking' : 'near.tap') : t('near.blocked', { name: d.name, me })}</span>
              </span>
            </button>
          ))}
          {!list.length && <div class="muted nearby-none">{t(looking ? 'near.wait' : 'near.none')}</div>}
          <div class="muted nearby-none">{t('near.me', { me })}</div>
        </div>
      )}
      <Problem text={err} />
      {asked && (
        <Sheet title={t('near.same', { name: asked.d.name })} onClose={() => void cancelNearby()}>
          <div class="link-digits">{asked.digits}</div>
          <p class="muted" role="status">
            {t('near.sameWhy', { name: asked.d.name })}
          </p>
        </Sheet>
      )}
      {r && !asked && <Approve key={r.id} r={r} me={me} done={() => (seen.current.add(r.id), setAsks((a) => a.filter((x) => x.id !== r.id)), onChange?.())} />}
    </div>
  );
}

function Approve({ r, me, done }: { r: LinkRequest; me: string; done: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const no = async () => {
    await apiFor(conn.value!)
      .denyLink(r.id)
      .catch(() => undefined);
    done();
  };
  const yes = async () => {
    setBusy(true);
    setErr('');
    try {
      await approveNearby(r);
      showToast(t('near.syncing', { name: r.name }));
      done();
    } catch (e) {
      setErr(errText(e));
      setBusy(false);
    }
  };
  return (
    <Sheet title={t('near.ask', { name: r.name })} onClose={() => !busy && void no()}>
      <p class="muted">{t('near.check')}</p>
      <div class="link-digits">{r.digits}</div>
      <p class="muted">{t('near.what', { profile: activeProfile.value?.name ?? '', me })}</p>
      <Problem text={err} />
      <div class="row-btns">
        <button class="b btn primary" disabled={busy} onClick={() => void yes()}>
          {t(busy ? 'near.linking' : 'link.same')}
        </button>
        <button class="b btn" disabled={busy} onClick={() => void no()}>
          {t('link.different')}
        </button>
      </div>
    </Sheet>
  );
}
