import { useEffect, useRef, useState } from 'preact/hooks';
import { confirming, signingAgain } from '../lib/confirm';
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

/** Asks someone signed in from a browser for their password and a new code. */
export function SignInAgain() {
  const ask = signingAgain.value;
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setPassword('');
    setCode('');
    setErr('');
    if (ask) first.current?.focus();
  }, [ask]);
  if (!ask) return null;
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await ask.send(password, code);
      ask.done(true);
    } catch (ex) {
      setCode('');
      setErr((ex as { status?: number }).status ? (ex as Error).message : t('signin.offline'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div class="scrim del-scrim" onClick={() => ask.done(false)} />
      <div class="modal del-dialog" role="dialog" aria-modal="true" aria-label={t('you.title')} onKeyDown={(e) => e.key === 'Escape' && ask.done(false)}>
        <form class="you-form" onSubmit={(e) => void submit(e)}>
          <h2>{t('you.title')}</h2>
          <p class="muted">{t('signin.againWhy')}</p>
          <label class="field">
            <span>{t('signin.password')}</span>
            <input ref={first} type="password" autoComplete="current-password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
          </label>
          <CodeField label={t('signin.code')} value={code} onInput={setCode} />
          {err && (
            <p class="err" role="alert">
              {err}
            </p>
          )}
          <button class="b btn primary wide" type="submit" disabled={busy || !password || !code}>
            {t('you.confirm')}
          </button>
          <button class="b btn wide" type="button" onClick={() => ask.done(false)}>
            {t('common.cancel')}
          </button>
        </form>
      </div>
    </>
  );
}

/** Six digits from an authenticator app. */
export const CodeField = ({ label, value, onInput }: { label: string; value: string; onInput: (v: string) => void }) => (
  <label class="field">
    <span>{label}</span>
    <input inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456" value={value} onInput={(e) => onInput(e.currentTarget.value)} />
  </label>
);
