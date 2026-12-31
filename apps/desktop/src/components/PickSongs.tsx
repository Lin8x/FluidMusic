// Picking several songs to download together, in Search and on an artist's
// page: Select puts a box on every song you can download, and a bar at the
// bottom says how many are picked.
import { useState } from 'preact/hooks';
import type { ExternalHit, SongToGet } from '../lib/api';
import { plural } from '../lib/format';
import { canManage } from '../lib/saveSong';
import { DOWNLOADABLE, dlTool, startSongsDownload } from '../lib/siteDownloads';
import { api, go, showToast } from '../lib/store';
import { Icon } from './Icon';

export const hitKey = (h: ExternalHit) => `${h.service}:${h.id}`;
export const hitToGet = (h: ExternalHit): SongToGet => ({ title: h.title, artist: h.artist, ms: h.duration_ms, url: h.url });

/** Whether songs can be downloaded here at all; turning the downloader on may still be needed. */
export const canDownload = () => canManage() && !!api.value && !!dlTool.value?.supported;

/** False, and off to where it's turned on, when the downloader is off. */
export function downloaderOn(): boolean {
  if (dlTool.value?.ready) return true;
  showToast('Turn on the YouTube downloader here first, then try again.');
  go({ name: 'settings', section: 'services' });
  return false;
}

export const toYourLibrary = { label: 'See progress', run: () => go({ name: 'library' }) };

export interface Picker {
  on: boolean;
  picked: ReadonlyMap<string, SongToGet>;
  start: () => void;
  stop: () => void;
  flip: (key: string, s: SongToGet) => void;
  set: (all: [string, SongToGet][]) => void;
}

export function usePicker(): Picker {
  const [picked, setPicked] = useState<ReadonlyMap<string, SongToGet> | null>(null);
  return {
    on: !!picked,
    picked: picked ?? new Map(),
    start: () => downloaderOn() && setPicked(new Map()),
    stop: () => setPicked(null),
    flip: (key, s) =>
      setPicked((p) => {
        const next = new Map(p ?? []);
        if (!next.delete(key)) next.set(key, s);
        return next;
      }),
    set: (all) => setPicked(new Map(all)),
  };
}

/** The key and song to pick for a result, or null when it can't be downloaded or you have it. */
export const pickHit = (h: ExternalHit, mine: unknown): [string, SongToGet] | null => (mine || !DOWNLOADABLE.has(h.service) ? null : [hitKey(h), hitToGet(h)]);

export function PickBox({ on }: { on: boolean }) {
  return (
    <span class={`filt-box pick-box${on ? ' on' : ''}`} aria-hidden="true">
      {on ? '✓' : ''}
    </span>
  );
}

/** What's picked, and what to do with it. `all` is every song that can be picked. */
export function PickBar({ p, all }: { p: Picker; all: [string, SongToGet][] }) {
  const [busy, setBusy] = useState(false);
  if (!p.on) return null;
  const n = p.picked.size;
  const every = n > 0 && all.every(([k]) => p.picked.has(k));
  const get = async () => {
    if (!api.value) return;
    setBusy(true);
    const ok = await startSongsDownload(api.value, [...p.picked.values()], toYourLibrary);
    setBusy(false);
    if (ok) p.stop();
  };
  return (
    <div class="pick-bar" role="toolbar" aria-label="Selected songs">
      <span class="pick-count" aria-live="polite">
        {n ? `${plural(n, 'song')} selected` : 'Pick the songs to download'}
      </span>
      <button class="b lnk" onClick={() => p.set(every ? [] : all)}>
        {every ? 'Select none' : `Select all ${all.length.toLocaleString()}`}
      </button>
      <button class="b btn" onClick={p.stop}>
        Cancel
      </button>
      <button class="b btn primary" disabled={!n || busy} onClick={() => void get()}>
        <Icon name="download" size={15} /> {busy ? 'Starting…' : 'Download'}
      </button>
    </div>
  );
}
