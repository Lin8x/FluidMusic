// The list under the search box: your last searches, or the ones that fit what
// you're typing. The full list is in Settings › Privacy.
import { Icon } from './Icon';
import { t } from '../lib/i18n';
import { clearSearches, forgetSearch, type SearchEntry } from '../lib/searchHistory';
import { go } from '../lib/store';

export function RecentSearches({ list, picked, onPick, onClose }: { list: SearchEntry[]; picked: number; onPick: (q: string) => void; onClose: () => void }) {
  return (
    // Pressing the mouse here must not take focus from the box, which would close the list first.
    <div class="recents" onMouseDown={(e) => e.preventDefault()}>
      <div class="recents-h">
        <span>{t('searches.recent')}</span>
        <button class="b lnk" onClick={clearSearches}>
          {t('searches.clear')}
        </button>
      </div>
      <div id="recent-searches" role="listbox" aria-label={t('searches.recent')}>
        {list.map((e, i) => (
          <div class={`recent-row${i === picked ? ' on' : ''}`} key={e.q}>
            <button class="b hv recent-q" id={`recent-${i}`} role="option" aria-selected={i === picked} onClick={() => onPick(e.q)}>
              <Icon name="clock" size={14} />
              <span class="ellip">{e.q}</span>
            </button>
            <button class="b hv round xs" aria-label={t('searches.remove', { q: e.q })} onClick={() => forgetSearch(e.q)}>
              <Icon name="close" size={12} stroke={2.4} />
            </button>
          </div>
        ))}
      </div>
      <button
        class="b lnk recents-all"
        onClick={() => {
          onClose();
          go({ name: 'settings', section: 'privacy' });
        }}
      >
        {t('searches.seeAll')}
      </button>
    </div>
  );
}
