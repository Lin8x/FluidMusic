import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { t } from '../lib/i18n';
import { canFindServers, findServers, type FoundServer } from '../lib/lan';

/**
 * FluidMusic servers on this network, as one-tap choices that fill in the
 * address. Desktop app only: browsers can't look.
 */
export function NearbyServers({ onPick, exclude = [] }: { onPick: (s: FoundServer) => void; exclude?: string[] }) {
  const [list, setList] = useState<FoundServer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const look = async () => {
    setBusy(true);
    setErr('');
    try {
      setList(await findServers());
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
      setList([]);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (canFindServers()) void look();
  }, []);
  if (!canFindServers()) return null;
  const shown = (list ?? []).filter((s) => !exclude.includes(s.url));
  return (
    <div class="nearby" aria-live="polite">
      <div class="nearby-h">
        <span>{t('lan.title')}</span>
        <button type="button" class="b lnk" onClick={look} disabled={busy}>
          {busy ? t('lan.looking') : t('lan.again')}
        </button>
      </div>
      {shown.map((s) => (
        <button type="button" class="b hv nearby-i" onClick={() => onPick(s)}>
          <Icon name="server" size={16} />
          <span class="nearby-t">
            <b>{s.name}</b>
            <span class="muted">
              {s.url} · {t('lan.version', { version: s.version })}
            </span>
          </span>
        </button>
      ))}
      {!busy && list && !shown.length && <div class="muted nearby-none">{err || t('lan.none')}</div>}
    </div>
  );
}
