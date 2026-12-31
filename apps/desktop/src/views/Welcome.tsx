// First start: one screen with one big button. Pressing it always ends in the
// app, playing the music on this device, with nothing to choose or type. The
// profile is called "Me" until someone names it; its name, photo, PIN and
// the music folders are in Settings. People who already use FluidMusic
// elsewhere have the quiet link under the button.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import { Api } from '../lib/api';
import { browserConn, startBrowserLibrary } from '../lib/browserlib/connect';
import { canImport, canPickFolders } from '../lib/browserlib/storage';
import { canUseThisComputer, startThisComputer } from '../lib/local';
import { PROFILE_COLORS, createProfile } from '../lib/profiles';
import { conn, refreshLibrary } from '../lib/store';
import { Connect, servedByServer } from './Connect';
import { Liquid, Ring, HERO_COLORS, reduced } from './Intro';
import { LinkFromDevice } from './SyncSettings';

/** Opens the app for someone new, without asking anything. */
export function startAsMe(): void {
  createProfile({ name: t('start.me'), color: PROFILE_COLORS[0], photo: null, lock: null });
}

export function Welcome() {
  const [step, setStep] = useState<'welcome' | 'have' | 'device' | 'server'>('welcome');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [server, setServer] = useState(false);
  const still = useRef(reduced()).current;
  const files = useRef<HTMLInputElement>(null);

  // A page that comes from a FluidMusic server plays that server's music.
  useEffect(() => {
    if (!servedByServer) return;
    new Api({ url: location.origin, token: '' }).health().then(
      () => setServer(true),
      (e) => setServer((e as { status?: number }).status === 401),
    );
  }, []);
  // Connected to a server: that's all it needs.
  useEffect(() => {
    if (step === 'server' && conn.value) startAsMe();
  }, [step, conn.value]);

  const open = async (go: () => Promise<typeof conn.value>) => {
    setErr('');
    setBusy(t('start.opening'));
    try {
      conn.value = await go();
      startAsMe();
      void refreshLibrary();
    } catch {
      setErr(t('start.failed'));
      setBusy('');
    }
  };
  /** The browser's own library; without a folder it opens empty, and Home says how to add songs. */
  const openBrowser = (picked?: File[]) =>
    open(async () => (await startBrowserLibrary(picked, (d, n) => setBusy(t('start.reading', { done: d, total: n })))) ?? browserConn());

  const start = () => {
    if (busy) return;
    if (conn.value) return startAsMe();
    if (canUseThisComputer) return void open(startThisComputer);
    if (server || !(canPickFolders || canImport)) return setStep('server');
    if (canPickFolders) return void openBrowser();
    files.current?.click();
  };
  // Not every browser's file window tells when it's closed without a choice through JSX.
  useEffect(() => {
    const el = files.current;
    const none = () => void openBrowser();
    el?.addEventListener('cancel', none);
    return () => el?.removeEventListener('cancel', none);
  }, [step]);

  if (step === 'device') return <LinkFromDevice onCancel={() => setStep('have')} />;
  if (step === 'server') return <Connect server onBack={() => setStep(server ? 'welcome' : 'have')} />;
  if (step === 'have')
    return (
      <div class="setup scr" role="dialog" aria-label={t('start.where')}>
        <div class="setup-card have-card">
          <h1>{t('start.where')}</h1>
          <button class="b have-opt main" onClick={() => setStep('device')}>
            <b>{t('start.device')}</b>
            <span>{t('start.deviceSub')}</span>
          </button>
          <button class="b have-opt" onClick={() => setStep('server')}>
            <b>{t('start.server')}</b>
            <span>{t('start.serverSub')}</span>
          </button>
          <button class="b lnk" onClick={() => setStep('welcome')}>
            {t('link.back')}
          </button>
        </div>
      </div>
    );
  return (
    <div class={`intro welcome${still ? ' still' : ''}`} role="dialog" aria-label={t('start.title')}>
      <Liquid palette={HERO_COLORS} still={still} />
      <div class="welcome-in">
        <Ring />
        <h1 class="hero-word">FluidMusic</h1>
        <p class="intro-sub">{t('start.tag')}</p>
        <button class="b welcome-go" onClick={start} aria-busy={!!busy} autoFocus>
          {busy || t('start.go')}
        </button>
        {err && (
          <p class="welcome-err" role="alert">
            {err}
          </p>
        )}
        <button class="b welcome-have" onClick={() => setStep('have')} disabled={!!busy}>
          {t('start.have')}
        </button>
        <input
          ref={files}
          type="file"
          multiple
          hidden
          {...{ webkitdirectory: '' }}
          onChange={(e) => void openBrowser(Array.from(e.currentTarget.files ?? []))}
        />
      </div>
    </div>
  );
}
