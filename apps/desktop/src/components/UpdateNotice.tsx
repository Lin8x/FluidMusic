import { useState } from 'preact/hooks';
import { t } from '../lib/i18n';
import { go } from '../lib/store';
import { available, updateInfo, updateNow, updateStatus } from '../lib/updates/updater';

/** "FluidMusic X is available": shown once per version when an update is found. */
export function UpdateNotice() {
  const a = available.value;
  const st = updateStatus.value;
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (!a || dismissed === a.version || (st !== 'available' && st !== 'ready')) return null;
  const reload = updateInfo.value?.method === 'reload';
  return (
    <div class="update-notice" role="status">
      <span>{t('updates.notice', { version: a.version })}</span>
      <button class="b btn sm" onClick={() => go({ name: 'settings', section: 'about' })}>
        {t('updates.see')}
      </button>
      {reload && st === 'ready' && (
        <button class="b btn sm primary" onClick={() => void updateNow()}>
          {t('updates.reload')}
        </button>
      )}
      <button class="b btn sm" aria-label="Dismiss" onClick={() => setDismissed(a.version)}>
        ✕
      </button>
    </div>
  );
}
