import { useEffect } from 'preact/hooks';
import { t } from '../lib/i18n';
import { later, prompt, updateInfo, updateNow } from '../lib/updates/updater';

/**
 * "Update available": the popup FluidMessages shows when it finds a new version. It asks once per
 * version (or after Check for updates). Update now downloads, checks, installs and restarts; Later
 * waits for the next version, or for you to check in Settings › About and updates.
 */
export function UpdatePrompt() {
  const a = prompt.value;
  const info = updateInfo.value;
  useEffect(() => {
    if (!a) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && later();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [a]);
  if (!a || !info) return null;
  const method = info.method;
  const canUpdate = method !== 'none' && info.keys;
  const text =
    method === 'reload'
      ? t('updates.promptWeb', { version: a.version })
      : method === 'command' || method === 'portal' || method === 'handoff'
        ? t('updates.promptCommand', { version: a.version, label: info.label })
        : t('updates.promptText', { version: a.version });
  return (
    <>
      <div class="scrim" onClick={later} />
      <div class="modal update-prompt" role="dialog" aria-modal="true" aria-labelledby="update-prompt-h">
        <div class="modal-h">
          <h2 id="update-prompt-h">{t('updates.promptTitle')}</h2>
        </div>
        <p class="set-s">{canUpdate ? text : t('updates.noKeys')}</p>
        {a.notes && <pre class="set-s update-prompt-notes">{a.notes}</pre>}
        <div class="modal-foot">
          <span />
          <button class="b btn" onClick={later}>
            {t('updates.later')}
          </button>
          {canUpdate ? (
            <button class="b btn primary" onClick={() => void updateNow()}>
              {method === 'reload' ? t('updates.reload') : t('updates.updateNow')}
            </button>
          ) : (
            <a class="b btn primary" href={`https://github.com/Lin8x/FluidMusic/releases/tag/${a.tag}`} target="_blank" rel="noopener noreferrer" onClick={later}>
              {t('updates.github')}
            </a>
          )}
        </div>
      </div>
    </>
  );
}
