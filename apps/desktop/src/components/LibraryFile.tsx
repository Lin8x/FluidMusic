// Settings › Library › Library file: where FluidMusic keeps what it knows
// about each song (ids, tag edits, covers, when it was added) outside the
// app, so a reinstall or a lost file doesn't lose it, and which music folder
// added songs go to.
import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { errText } from './InfoPanel';
import { FolderPicker } from '../views/ServerAdmin';
import { canUseThisComputer, pickFolder } from '../lib/local';
import { api, conn, me } from '../lib/store';
import { fileSummary, savedAgo } from '../lib/libraryFile';
import { folderName } from '../lib/sources';
import type { LibraryFileStatus } from '../lib/api';

export function LibraryFileSection() {
  const [st, setSt] = useState<LibraryFileStatus | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const admin = !!conn.value?.local || me.value?.role === 'admin';

  const load = async () => {
    try {
      setSt(await api.value!.libraryFile());
    } catch (e) {
      // Servers before 0.6 have no library file: show nothing.
      if ((e as { status?: number }).status === 404) setSt(null);
      else setErr(errText(e));
    }
  };
  useEffect(() => {
    if (admin && !conn.value?.browser) void load();
  }, [conn.value?.url, me.value?.role]);

  const change = async (b: { location?: string | null; add_to?: string | null }) => {
    setPicking(false);
    setErr('');
    setBusy(true);
    try {
      setSt(await api.value!.setLibraryFile(b));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const choose = async () => {
    if (conn.value?.local && canUseThisComputer) {
      const p = await pickFolder();
      if (p) await change({ location: p });
    } else setPicking(true);
  };

  if (!admin || conn.value?.browser || !st) return null;
  return (
    <div class="set-block lf">
      <div class="set-t">Library file</div>
      <div class="set-s">
        FluidMusic keeps what it knows about each song (which song is which for your likes and playlists, your tag edits, covers and when you added
        it) in a file of its own. Reinstall the app or lose a song file and it’s all picked up again when the music comes back. Keep it in a synced
        folder to have a copy elsewhere.
      </div>
      <div class={`lf-card${st.error ? ' t-bad' : ''}`}>
        <span class="src-ic" aria-hidden="true">
          <Icon name="library" size={18} />
        </span>
        <span class="src-t">
          <b class="ellip">{st.custom ? 'In a folder you chose' : st.inside_app ? 'Inside the app for now' : 'With your music'}</b>
          <span class="src-path mono ellip" title={st.path}>
            {st.path}
          </span>
          <span class="src-hint">
            {fileSummary(st)} · {savedAgo(st.saved_at)}
          </span>
          {st.inside_app && !st.custom && (
            <span class="src-hint">None of your music folders can be written to, so it’s inside the app, where an uninstall would remove it. Choose a folder to keep it safe.</span>
          )}
        </span>
      </div>
      {st.error && (
        <p class="err" role="alert">
          {st.error}
        </p>
      )}
      {err && (
        <p class="err" role="alert">
          {err}
        </p>
      )}
      <div class="row-btns">
        <button class="b btn" disabled={busy} onClick={() => void choose()}>
          <Icon name="folder" size={15} /> Choose a folder…
        </button>
        {st.custom && (
          <button class="b btn" disabled={busy} onClick={() => void change({ location: null })}>
            Keep it with my music
          </button>
        )}
      </div>
      {st.folders.length > 1 && (
        <label class="lf-add">
          <span class="set-t">Add songs to</span>
          <select
            value={st.add_to_choice ?? ''}
            disabled={busy}
            onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value;
              void change({ add_to: v || null });
            }}
          >
            <option value="">The first music folder{st.add_to && !st.add_to_choice ? ` (${folderName(st.add_to)})` : ''}</option>
            {st.folders.map((f) => (
              <option value={f}>{f}</option>
            ))}
          </select>
        </label>
      )}
      {st.folders.length <= 1 && st.add_to && (
        <p class="set-s">
          Songs you add are copied into <span class="mono">{st.add_to}</span>, filed as Artist › Album › 01 Title.
        </p>
      )}
      {picking && <FolderPicker onPick={(p) => void change({ location: p })} onClose={() => setPicking(false)} />}
    </div>
  );
}
