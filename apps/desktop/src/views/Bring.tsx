// "Bring your music": where someone's music is now, then the two steps that
// bring it here. The first time, a short page says what they're accepting.
import { useRef, useState } from 'preact/hooks';
import { Icon } from '../components/Icon';
import { ChooseMusic } from '../components/ChooseMusic';
import { errText } from '../components/InfoPanel';
import type { ImportResult } from '../lib/api';
import { acceptRisks, addImport, readLink, risksAccepted, type Brought } from '../lib/bring';
import { countOf } from '../lib/choose';
import { plural } from '../lib/format';
import { t } from '../lib/i18n';
import { isLink } from '../lib/plugins';
import { data, inDecoy, serverKey, updateData } from '../lib/profiles';
import { api, conn, go, showToast } from '../lib/store';

type From = 'spotify' | 'youtube' | 'soundcloud' | 'other';
const COLORS: Record<From, string> = { spotify: '#1DB954', youtube: '#FF453A', soundcloud: '#FF7700', other: '#5E5CE6' };
/** The server takes up to 64 MB. */
const MAX_BYTES = 60 * 1024 * 1024;

function Risks() {
  return (
    <div class="page bring-in">
      <h1>{t('bring.risk')}</h1>
      <ul class="bring-risks">
        <li>{t('bring.risk1')}</li>
        <li>{t('bring.risk2')}</li>
        <li>{t('bring.risk3')}</li>
      </ul>
      <button class="b btn primary big" onClick={acceptRisks}>
        {t('bring.accept')}
      </button>
      <button class="b lnk" onClick={() => go({ name: 'home' })}>
        {t('bring.notNow')}
      </button>
    </div>
  );
}

export function Bring({ from }: { from?: From }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /** What a file has in it, before it's brought over. */
  const [ready, setReady] = useState<ImportResult | null>(null);
  const field = useRef<HTMLInputElement>(null);
  if (inDecoy.value) return <div class="page"><p class="muted">{t("bring.decoy")}</p></div>;
  if (!api.value || conn.value?.browser) return <div class="page"><p class="muted">{t("bring.here")}</p></div>;
  if (!risksAccepted()) return <Risks />;

  const run = async (read: () => Promise<ImportResult>, url: string | null) => {
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      const r = await read();
      const before = data.value;
      let got: Brought | null = null;
      updateData((d) => {
        const x = addImport(d, r, serverKey.value, url, t('bring.likes'));
        got = x.brought;
        return x.data;
      });
      const b = got as Brought | null;
      if (!b?.playlists) return setErr(t('bring.empty'));
      const undo = () => {
        const old = new Set(before.playlists.map((p) => p.id));
        const likes = new Set(before.likes);
        updateData((d) => ({
          ...d,
          playlists: d.playlists.filter((p) => old.has(p.id)).map((p) => before.playlists.find((o) => o.id === p.id && o.online) ?? p),
          likes: r.likes.length ? d.likes.filter((k) => likes.has(k)) : d.likes,
        }));
        go({ name: 'home' });
      };
      showToast(t('bring.done', { playlists: plural(b.playlists, 'playlist') }), { label: t('bring.undo'), run: undo });
      go(b.open ? { name: 'playlist', id: b.open } : { name: 'library', filter: 'playlists' });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const useLink = (s: string) => {
    setLink(s);
    if (isLink(s)) void run(() => readLink(api.value!, s), s.trim());
    else setErr(s.trim() ? t('bring.notLink') : '');
  };
  const paste = async () => {
    try {
      useLink(await navigator.clipboard.readText());
    } catch {
      setErr(t('bring.noPaste'));
      field.current?.focus();
    }
  };
  const read = async (f: File) => {
    if (busy) return;
    setErr('');
    setBusy(true);
    try {
      const r = await api.value!.importFile(f, f.name);
      if (countOf(r)) setReady(r);
      else setErr(t('bring.empty'));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const useFile = (f: File) => (f.size > MAX_BYTES ? setErr(t('bring.tooBig')) : void read(f));

  const linkBox = (
    <form
      class="bring-link"
      onSubmit={(e) => {
        e.preventDefault();
        useLink(link);
      }}
    >
      <input
        ref={field}
        type="url"
        value={link}
        placeholder="https://"
        spellcheck={false}
        disabled={busy}
        aria-label={t('bring.link')}
        onInput={(e) => setLink(e.currentTarget.value)}
        onPaste={(e) => {
          const s = e.clipboardData?.getData('text');
          if (!s) return;
          e.preventDefault();
          useLink(s);
        }}
      />
      {link.trim() ? (
        <button class="b btn primary" type="submit" disabled={busy}>
          {t('bring.go')}
        </button>
      ) : (
        <button class="b btn primary" type="button" disabled={busy} onClick={() => void paste()}>
          {t('bring.paste')}
        </button>
      )}
    </form>
  );
  const fileButton = (
    <label class={`b btn primary file-btn${busy ? ' disabled' : ''}`}>
      <Icon name="upload" size={15} /> {t('bring.file')}
      <input
        type="file"
        accept=".zip,.csv,.json,.xml,.m3u,.m3u8,.xspf"
        disabled={busy}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) useFile(f);
        }}
      />
    </label>
  );
  const site = (label: string, url: string) => (
    <button class="b btn" onClick={() => window.open(url, '_blank', 'noopener')}>
      {label}
    </button>
  );
  const byLink = (name: string, note: string) => (
    <>
      <ol class="bring-steps">
        <li>{t('bring.link1', { name })}</li>
        <li>
          {t('bring.link2')}
          {linkBox}
        </li>
      </ol>
      <p class="muted">{note}</p>
    </>
  );

  if (!from)
    return (
      <div class="page bring-in">
        <h1>{t('bring.page')}</h1>
        <p class="muted">{t('bring.where')}</p>
        <div class="bring-apps">
          {(Object.keys(COLORS) as From[]).map((k) => (
            <button class="b bring-app" onClick={() => go({ name: 'bring', from: k })}>
              <span class="am-ic" style={{ backgroundColor: COLORS[k] }}>
                {k === 'other' ? <Icon name="plus" size={18} /> : t(`bring.${k}`)[0]}
              </span>
              {t(`bring.${k}`)}
            </button>
          ))}
        </div>
      </div>
    );
  return (
    <div class="page bring-in" aria-busy={busy}>
      {!ready && (
        <>
          <button class="b lnk bring-back" disabled={busy} onClick={() => go({ name: 'bring' })}>
            <Icon name="back" size={15} /> {t('bring.back')}
          </button>
          <h1>{t(`bring.${from}`)}</h1>
        </>
      )}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      {busy && (
        <p class="bring-busy" role="status">
          {t('bring.reading')}
        </p>
      )}
      {ready && (
        <div class="choose">
          <ChooseMusic r={ready} onBring={(r) => void run(async () => r, null)} onBack={() => !busy && setReady(null)} />
        </div>
      )}
      {!ready && from === 'spotify' && (
        <>
          <h2>{t('bring.all')}</h2>
          <ol class="bring-steps">
            <li>
              {t('bring.export1')}
              {site(t('bring.openExportify'), 'https://exportify.app/')}
            </li>
            <li>
              {t('bring.export2')}
              {fileButton}
            </li>
          </ol>
          <p class="muted">{t('bring.exportNote')}</p>
          <details>
            <summary>{t('bring.one')}</summary>
            {byLink('Spotify', t('bring.spotifyLink'))}
          </details>
        </>
      )}
      {!ready && from === 'youtube' && (
        <>
          {byLink('YouTube Music', t('bring.youtubeLink'))}
          <details>
            <summary>{t('bring.takeout')}</summary>
            <ol class="bring-steps">
              <li>
                {t('bring.takeout1')}
                {site(t('bring.openTakeout'), 'https://takeout.google.com/')}
              </li>
              <li>
                {t('bring.export2')}
                {fileButton}
              </li>
            </ol>
          </details>
        </>
      )}
      {!ready && from === 'soundcloud' && byLink('SoundCloud', t('bring.soundcloudLink'))}
      {!ready && from === 'other' && (
        <>
          <p>{t('bring.otherHow')}</p>
          {linkBox}
          {fileButton}
        </>
      )}
    </div>
  );
}
