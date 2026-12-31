// "Bring my music": the one place where a new user brings over what they have
// in Spotify, YouTube Music and other apps. An empty Home has it as the main
// button; a Home with songs shows a card until it's used or closed.
import { signal } from '@preact/signals';
import { Icon } from './Icon';
import { t } from '../lib/i18n';
import { inDecoy } from '../lib/profiles';
import { loadJson, saveJson } from '../lib/storage';
import { go } from '../lib/store';

const hidden = signal(loadJson<boolean>('fm.bringHidden', false));
function hide(): void {
  hidden.value = true;
  saveJson('fm.bringHidden', true);
}

/** Opens the page that imports from other music apps. */
export function openImport(): void {
  hide();
  go({ name: 'settings', section: 'library' });
}

export function BringMusicCard() {
  if (hidden.value || inDecoy.value) return null;
  return (
    <section class="bring-card">
      <span class="bring-t">
        <b>{t('bring.title')}</b>
        <span>{t('bring.sub')}</span>
      </span>
      <button class="b btn primary" onClick={openImport}>
        {t('bring.go')}
      </button>
      <button class="b hv round" aria-label={t('bring.close')} onClick={hide}>
        <Icon name="close" size={18} />
      </button>
    </section>
  );
}
