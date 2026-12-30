import { useEffect, useRef, useState } from 'preact/hooks';
import { confirming } from '../lib/confirm';
import { t } from '../lib/i18n';
import { activeProfile, confirmSecret } from '../lib/profiles';

/** Asks for the profile's PIN or password (or just a yes, without one). */
export function ConfirmYou() {
  const done = confirming.value;
  const lock = activeProfile.value?.lock ?? null;
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState('');
  const first = useRef<HTMLInputElement & HTMLButtonElement>(null);
  useEffect(() => {
    setSecret('');
    setErr('');
    if (done) first.current?.focus();
  }, [done]);
  if (!done) return null;
  const submit = (e: Event) => {
    e.preventDefault();
    if (lock) {
      const wait = confirmSecret(secret);
      if (wait !== null) {
        setSecret('');
        return setErr(wait > 0 ? t('you.wait', { secs: wait }) : t(lock === 'pin' ? 'you.wrongPin' : 'you.wrongPassword'));
      }
    }
    done(true);
  };
  return (
    <>
      <div class="scrim del-scrim" onClick={() => done(false)} />
      <div class="modal del-dialog" role="dialog" aria-modal="true" aria-label={t('you.title')} onKeyDown={(e) => e.key === 'Escape' && done(false)}>
        <form class="you-form" onSubmit={submit}>
        <h2>{t('you.title')}</h2>
        <p class="muted">{t(lock ? 'you.why' : 'you.whyNoLock')}</p>
        {lock && (
          <label class="field">
            <span>{t(lock === 'pin' ? 'you.pin' : 'you.password')}</span>
            <input
              ref={first}
              type="password"
              inputMode={lock === 'pin' ? 'numeric' : undefined}
              autoComplete="off"
              value={secret}
              onInput={(e) => setSecret((e.target as HTMLInputElement).value)}
            />
          </label>
        )}
        {err && (
          <p class="err" role="alert">
            {err}
          </p>
        )}
        <button ref={lock ? undefined : first} class="b btn primary wide" type="submit" disabled={!!lock && !secret}>
          {t('you.confirm')}
        </button>
        <button class="b btn wide" type="button" onClick={() => done(false)}>
          {t('common.cancel')}
        </button>
        </form>
      </div>
    </>
  );
}
