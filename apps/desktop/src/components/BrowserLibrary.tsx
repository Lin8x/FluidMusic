import { useEffect, useState } from 'preact/hooks';
import { allowed, canImport, canPickFolders, addFolder, importFiles, removeSource, scan, sources, type Source } from '../lib/browserlib/storage';
import { conn, refreshLibrary, showToast } from '../lib/store';

/** Asks again for access to picked folders when the browser forgot it (needs a click). */
export function BrowserAccess() {
  const [missing, setMissing] = useState<Source[]>([]);
  useEffect(() => {
    if (!conn.value?.browser) return;
    void sources().then(async (list) => setMissing((await Promise.all(list.map(async (s) => ((await allowed(s)) ? null : s)))).filter((s): s is Source => !!s)));
  }, [conn.value?.url]);
  if (!missing.length) return null;
  return (
    <div class="update-notice" role="status">
      <span>FluidMusic needs your permission to read {missing.map((s) => s.name).join(', ')} again.</span>
      <button
        class="b btn sm primary"
        onClick={async () => {
          for (const s of missing) await allowed(s, true);
          setMissing([]);
          await refreshLibrary();
        }}
      >
        Allow
      </button>
    </div>
  );
}

/** Settings › Music on this device (the library in this browser). */
export function BrowserFolders() {
  const [list, setList] = useState<Source[]>([]);
  const [busy, setBusy] = useState('');
  const load = async () => setList(await sources());
  useEffect(() => void load(), []);
  const rescan = async () => {
    setBusy('Reading your music…');
    try {
      const ix = await scan((d, n) => setBusy(`Reading your music: ${d} of ${n}`));
      showToast(`${ix.tracks.length} songs`);
      await refreshLibrary();
    } finally {
      setBusy('');
    }
  };
  return (
    <div class="set-block">
      <div class="set-t">Music on this device</div>
      <p class="set-s">
        FluidMusic plays music right here in this browser, with no server. Add a server in Settings › Servers to sync
        between devices.
      </p>
      {list.map((s) => (
        <div class="set-row">
          <div class="set-l">
            <div class="set-t">{s.name}</div>
            <div class="set-s">{s.kind === 'imported' ? 'Copied into this browser’s storage' : 'A folder on this device (read only)'}</div>
          </div>
          <div class="set-r">
            <button
              class="b btn sm"
              onClick={async () => {
                const msg =
                  s.kind === 'imported'
                    ? 'Remove the music copied into this browser? The copies are deleted; your original files aren’t touched.'
                    : `Stop using ${s.name}? Your files aren’t touched.`;
                if (!confirm(msg)) return;
                await removeSource(s.id);
                await load();
                await rescan();
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ))}
      <div class="row-btns">
        {canPickFolders && (
          <button class="b btn" disabled={!!busy} onClick={async () => (await addFolder()) && (await load(), await rescan())}>
            Add a folder
          </button>
        )}
        {canImport && (
          <label class="b btn">
            Add music files
            <input
              type="file"
              multiple
              hidden
              accept="audio/*,.flac,.m4a,.opus"
              onChange={async (e) => {
                const files = Array.from((e.target as HTMLInputElement).files ?? []);
                setBusy('Copying…');
                await importFiles(files, (d, n) => setBusy(`Copying: ${d} of ${n}`));
                await load();
                await rescan();
              }}
            />
          </label>
        )}
        <button class="b btn" disabled={!!busy} onClick={() => void rescan()}>
          Rescan
        </button>
      </div>
      {busy && <p class="set-s">{busy}</p>}
    </div>
  );
}
