// Save, for a song that isn't in your library yet. It stands where the heart
// is on your own songs, and says how the save is going.
import { useEffect } from 'preact/hooks';
import type { Track } from '../lib/api';
import { trackTitle } from '../lib/format';
import { canManage, saveLabel, saveSong, saveState, saveWay, type SaveState } from '../lib/saveSong';
import { dlTool, loadSiteDownloads, startSiteDownload } from '../lib/siteDownloads';
import { api, go, overlay } from '../lib/store';
import { Icon } from './Icon';

const busyOrDone = (s: SaveState) => s.is === 'saving' || s.is === 'saved' || s.is === 'have';

function openDownloads(): void {
  overlay.value = null;
  go({ name: 'settings', section: 'services' });
}

/** The save state of the song on show. Asks the server about its downloader if nothing has yet. */
function useSave(t: Track): SaveState | null {
  const ask = saveWay(t)?.by === 'site' && canManage() && !dlTool.value;
  useEffect(() => {
    if (ask) void loadSiteDownloads(api.value);
  }, [ask, api.value]);
  return saveState(t);
}

/** A labelled Save button, for Now playing and Song info. */
export function SavePill({ t, onLeave }: { t: Track; onLeave?: () => void }) {
  const s = useSave(t);
  if (!s) return null;
  return (
    <button
      class={`b btn sm save-pill${busyOrDone(s) ? ' on' : ''}`}
      disabled={busyOrDone(s)}
      aria-live="polite"
      onClick={() => {
        if (s.is !== 'off') return void saveSong(t);
        onLeave?.();
        openDownloads();
      }}
    >
      <Icon name={s.is === 'saved' || s.is === 'have' ? 'check' : 'download'} size={15} stroke={2.2} /> {saveLabel(s)}
    </button>
  );
}

/** A round Save button, for the player bar and lists. */
export function SaveIconButton({ t, size = 16 }: { t: Track; size?: number }) {
  const s = saveState(t);
  if (!s || s.is === 'off') return null;
  const done = s.is === 'saved' || s.is === 'have';
  const label = s.is === 'new' ? `Save ${trackTitle(t)} to your library` : `${trackTitle(t)}: ${saveLabel(s)}`;
  return (
    <button class={`b hv round sm like save-ic${busyOrDone(s) ? ' busy' : ''}`} aria-label={label} title={s.is === 'new' ? 'Save to your library' : saveLabel(s)} disabled={busyOrDone(s)} onClick={() => void saveSong(t)}>
      {s.is === 'saving' ? <span class="spin" /> : <Icon name={done ? 'check' : 'download'} size={size} stroke={2} />}
    </button>
  );
}

/** Player bar: also asks about the downloader, as a song can be playing before Search was ever opened. */
export function SaveNowPlaying({ t }: { t: Track }) {
  useSave(t);
  return <SaveIconButton t={t} size={18} />;
}

/** Save song (and Save video, from YouTube) at the top of a song's menu. */
export function SaveMenuItems({ t, act }: { t: Track; act: (f: () => void) => () => void }) {
  const s = useSave(t);
  const way = saveWay(t);
  if (!s || !way) return null;
  return (
    <>
      <button role="menuitem" class="b hv menu-i" disabled={busyOrDone(s)} onClick={act(s.is === 'off' ? openDownloads : () => void saveSong(t))}>
        {saveLabel(s)}
      </button>
      {way.by === 'site' && way.service === 'youtube' && s.is !== 'off' && dlTool.value?.ready && (
        <button role="menuitem" class="b hv menu-i" onClick={act(() => void startSiteDownload(api.value!, way.url, true))}>
          Save video
        </button>
      )}
      <div class="menu-sep" role="separator" />
    </>
  );
}
