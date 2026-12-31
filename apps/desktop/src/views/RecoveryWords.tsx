// Settings › Sync: 24 words on paper that bring synced data back when every
// device is lost, and typing them on a new one.
import { useEffect, useRef, useState } from 'preact/hooks';
import { confirmItsYou } from '../lib/confirm';
import { t } from '../lib/i18n';
import { addRecovery, recover } from '../lib/sync';
import { syncApi } from '../lib/store';
import { sync as S } from '../lib/vault';
import { Sheet } from './LinkedDevices';

/** Three different places in the list, in order. */
export function pickThree(): number[] {
  const all = Array.from({ length: 24 }, (_, i) => i);
  const r = crypto.getRandomValues(new Uint32Array(3));
  return [...r].map((n) => all.splice(n % all.length, 1)[0]).sort((a, b) => a - b);
}

export function RecoveryWords({ has, onChange }: { has: boolean; onChange: () => void }) {
  const [words, setWords] = useState<string[] | null>(null);
  const [step, setStep] = useState<'show' | 'check' | 'done'>('show');
  const [ask, setAsk] = useState<number[]>([]);
  const [typed, setTyped] = useState(['', '', '']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const close = () => {
    setWords(null);
    setStep('show');
    setTyped(['', '', '']);
    setErr('');
  };
  const start = async () => {
    if (await confirmItsYou()) setWords(S.recoveryWords().split(' '));
  };
  const check = async (e: Event) => {
    e.preventDefault();
    const wrong = ask.find((n, i) => typed[i].trim().toLowerCase() !== words![n]);
    if (wrong !== undefined) return setErr(t('words.wrong', { n: wrong + 1 }));
    setBusy(true);
    setErr('');
    try {
      await addRecovery(words!.join(' '));
      setStep('done');
      onChange();
    } catch {
      setErr(t('words.failed'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="set-row">
      <div class="set-l">
        <div class="set-t">{t('words.title')}</div>
        <div class="set-s">{t(has ? 'words.has' : 'words.sub')}</div>
      </div>
      <button class="b btn" onClick={() => void start()}>
        {t(has ? 'words.again' : 'words.make')}
      </button>
      {words && step === 'show' && (
        <Sheet title={t('words.write')} onClose={close}>
          <p>{t('words.writeWhy')}</p>
          <ol class="words">
            {words.map((w) => (
              <li>{w}</li>
            ))}
          </ol>
          <button
            class="b btn wide primary"
            onClick={() => {
              setAsk(pickThree());
              setStep('check');
            }}
          >
            {t('words.written')}
          </button>
        </Sheet>
      )}
      {words && step === 'check' && (
        <Sheet title={t('words.check')} onClose={close}>
          <form onSubmit={check}>
            <p>{t('words.checkWhy')}</p>
            {ask.map((n, i) => (
              <label class="field">
                <span>{t('words.nth', { n: n + 1 })}</span>
                <input
                  value={typed[i]}
                  autocomplete="off"
                  autocapitalize="off"
                  spellcheck={false}
                  onInput={(e) => {
                    const v = (e.target as HTMLInputElement).value;
                    setTyped((x) => x.map((y, j) => (j === i ? v : y)));
                  }}
                />
              </label>
            ))}
            {err && <p class="err">{err}</p>}
            <button type="submit" class="b btn wide primary" disabled={busy || typed.some((x) => !x.trim())}>
              {t(busy ? 'words.testing' : 'words.checkThem')}
            </button>
            <button type="button" class="b btn wide" disabled={busy} onClick={() => setStep('show')}>
              {t('words.back')}
            </button>
          </form>
        </Sheet>
      )}
      {words && step === 'done' && (
        <Sheet title={t('words.work')} onClose={close}>
          <p>{t('words.keep')}</p>
          <button class="b btn wide primary" onClick={close}>
            {t('link.done')}
          </button>
        </Sheet>
      )}
    </div>
  );
}

/** On a new device, once it's connected to the server. */
export function UseWords({ onBack }: { onBack: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  const n = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setErr('');
        try {
          S.recovery(text);
        } catch {
          setBusy(false);
          return setErr(t('words.mistyped'));
        }
        try {
          await recover(syncApi.value!, text);
        } catch (x) {
          setErr(t((x as { status?: number }).status === 404 ? 'words.nothing' : 'words.failed'));
          setBusy(false);
        }
      }}
    >
      <p class="muted">{t('words.type')}</p>
      <textarea
        ref={box}
        class="words-in"
        rows={5}
        value={text}
        aria-label={t('words.title')}
        autocomplete="off"
        autocapitalize="off"
        spellcheck={false}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
      />
      <p class="hint center">{t('words.count', { n })}</p>
      {err && <p class="err">{err}</p>}
      <button type="submit" class="b btn wide primary" disabled={busy || n !== 24}>
        {t(busy ? 'words.getting' : 'words.get')}
      </button>
      <button type="button" class="b btn wide" onClick={onBack}>
        {t('words.back')}
      </button>
    </form>
  );
}
