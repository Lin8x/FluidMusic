import type { Track } from '../lib/api';
import { download, downloadable, downloaded, downloading, isDownloaded, removeDownloads } from '../lib/downloads';
import { api, conn, isOnDevice, showToast } from '../lib/store';
import { Icon } from './Icon';

/** Keeps these songs on this device for listening offline, or removes them. */
export function DownloadButton({ list }: { list: Track[] }) {
  const a = api.value;
  void downloaded.value;
  const songs = downloadable(list);
  if (!a || isOnDevice(conn.value) || !songs.length || typeof caches === 'undefined') return null;
  const all = songs.every((t) => isDownloaded(a, t));
  const prog = downloading.value;
  if (prog) {
    return (
      <button class="b btn" disabled aria-live="polite">
        <Icon name="download" size={15} /> {prog.done}/{prog.total}
      </button>
    );
  }
  return all ? (
    <button class="b btn" onClick={() => void removeDownloads(a, songs)} title="Remove the downloaded copies from this device">
      <Icon name="check" size={15} /> Downloaded
    </button>
  ) : (
    <button
      class="b btn"
      onClick={async () => {
        const failed = await download(a, songs);
        showToast(failed ? `Couldn't download ${failed} of ${songs.length} songs` : 'Downloaded for listening offline');
      }}
    >
      <Icon name="download" size={15} /> Download
    </button>
  );
}
