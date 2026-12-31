// "Where your music comes from": the folders the library reads, whether each
// one has music, is still being read, is empty or can't be opened, and a
// clear way to add another. Used on Home, in Add music and in
// Settings › Library.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './Icon';
import { errText } from './InfoPanel';
import { FolderPicker } from '../views/ServerAdmin';
import { canUseThisComputer, pickFolder } from '../lib/local';
import { addFolder, allowed, canImport, canPickFolders, importFiles, index, removeSource, scan, sources } from '../lib/browserlib/storage';
import { api, conn, go, health, me, refreshLibrary, showToast, synced } from '../lib/store';
import { blockedHint, guessOs, rowsFromFolders, sourcesSummary, type SourceRow } from '../lib/sources';
import { plural } from '../lib/format';
import { SONG_TYPES, addedSummary, isSongName } from '../lib/libraryFile';
import type { AddedSong } from '../lib/api';

type Kind = 'folders' | 'browser' | 'server';

/** Which kind of list this connection has: its own folders, this browser's, or a server someone else runs. */
function kindNow(): Kind {
  const c = conn.value;
  if (c?.browser) return 'browser';
  if (c?.local || me.value?.role === 'admin') return 'folders';
  return 'server';
}

async function browserRows(): Promise<SourceRow[]> {
  const [list, ix] = await Promise.all([sources(), index().catch(() => null)]);
  const counts = new Map<string, number>();
  for (const f of Object.values(ix?.files ?? {})) counts.set(f.source, (counts.get(f.source) ?? 0) + 1);
  return Promise.all(
    list.map(async (s) => {
      const songs = counts.get(s.id) ?? 0;
      const ok = s.kind === 'imported' || (await allowed(s));
      return {
        key: s.id,
        name: s.name,
        detail: s.kind === 'imported' ? 'Copied into this browser' : 'A folder on this device, read in place',
        songs,
        state: !ok ? 'blocked' : songs ? 'songs' : 'empty',
        fixed: false,
      } satisfies SourceRow;
    }),
  );
}

export function useMusicSources() {
  const [kind, setKind] = useState<Kind>(kindNow());
  const [rows, setRows] = useState<SourceRow[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [picking, setPicking] = useState(false);
  const alive = useRef(true);
  const poll = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = async (): Promise<boolean> => {
    const k = kindNow();
    setKind(k);
    if (k === 'server') {
      setRows([]);
      return false;
    }
    try {
      if (k === 'browser') {
        if (alive.current) setRows(await browserRows());
        return false;
      }
      const r = await api.value!.libraries();
      if (!alive.current) return false;
      const now = !!r.scanning;
      setRows(rowsFromFolders(r.libraries, now));
      setScanning(now);
      setErr('');
      return now;
    } catch (e) {
      // Servers before folder management answer 404: show nothing rather than an error.
      if ((e as { status?: number }).status === 404) setRows([]);
      else setErr(errText(e));
      return false;
    }
  };

  /** Reload until the server has finished reading, then refresh the library once. */
  const follow = async (tries = 60) => {
    clearTimeout(poll.current);
    const still = await load();
    if (still && tries > 0 && alive.current) poll.current = setTimeout(() => void follow(tries - 1), 1500);
    else if (alive.current) {
      await refreshLibrary();
      await load();
    }
  };

  useEffect(() => {
    alive.current = true;
    void follow();
    return () => {
      alive.current = false;
      clearTimeout(poll.current);
    };
  }, [conn.value?.url, me.value?.role, synced.value]);

  const addPath = async (path: string) => {
    setPicking(false);
    setErr('');
    try {
      const r = await api.value!.addLibrary(path);
      showToast(`Added ${r.path}. Reading it now…`);
      setScanning(true);
      // Give the server a moment to start reading, then follow it.
      setTimeout(() => void follow(), 400);
    } catch (e) {
      setErr(errText(e));
    }
  };

  const rescanBrowser = async () => {
    setBusy('Reading your music…');
    try {
      const ix = await scan((d, n) => setBusy(`Reading your music: ${d} of ${n}`));
      showToast(plural(ix.tracks.length, 'song'));
      await refreshLibrary();
      await load();
    } finally {
      setBusy('');
    }
  };

  const add = async () => {
    setErr('');
    if (kind === 'browser') {
      if (await addFolder()) await rescanBrowser();
      return;
    }
    // This computer's library: the system's own folder picker. A server: browse its folders.
    if (conn.value?.local && canUseThisComputer) {
      const p = await pickFolder();
      if (p) await addPath(p);
    } else setPicking(true);
  };

  const remove = async (r: SourceRow) => {
    const msg = r.songs
      ? `Stop reading ${r.name}? Its ${plural(r.songs, 'song')} leave the library. The files themselves aren’t touched.`
      : `Stop reading ${r.name}? Nothing on disk is touched.`;
    if (!confirm(msg)) return;
    setErr('');
    try {
      if (kind === 'browser') {
        await removeSource(r.key);
        await rescanBrowser();
      } else {
        await api.value!.removeLibrary(r.key);
        await refreshLibrary();
        await load();
      }
    } catch (e) {
      setErr(errText(e));
    }
  };

  const rescan = async () => {
    if (kind === 'browser') {
      // Asks the browser again for folders it forgot (needs this click).
      for (const s of await sources()) await allowed(s, true);
      return rescanBrowser();
    }
    setScanning(true);
    setErr('');
    try {
      await api.value!.scan();
    } catch (e) {
      setErr(errText(e));
    }
    await follow();
  };

  /** Adds song files: each is filed as Artist/Album/01 Title in a music folder. */
  const addSongs = async (files: File[]) => {
    if (!files.length) return;
    setErr('');
    // A browser keeps its own copy of them.
    if (kind === 'browser') {
      setBusy('Copying…');
      try {
        await importFiles(files, (d, n) => setBusy(`Copying: ${d} of ${n}`));
        await rescanBrowser();
      } catch (e) {
        setErr(errText(e));
      } finally {
        setBusy('');
      }
      return;
    }
    const added: AddedSong[] = [];
    const failed: string[] = [];
    let lastError = '';
    for (const [i, f] of files.entries()) {
      setBusy(`Adding ${f.name} (${i + 1} of ${files.length})…`);
      if (!isSongName(f.name)) {
        failed.push(f.name);
        continue;
      }
      try {
        added.push(await api.value!.addSong(f, f.name));
      } catch (e) {
        failed.push(f.name);
        lastError = `${f.name}: ${errText(e)}`;
      }
    }
    setBusy('');
    showToast(addedSummary(added, failed));
    if (lastError) setErr(lastError);
    await refreshLibrary();
    await load();
  };

  return { kind, rows, scanning, busy, err, picking, setPicking, add, addPath, addSongs, remove, rescan };
}

/** One folder: its name, where it is, and what's in it. */
function FolderRow({ r, onRemove }: { r: SourceRow; onRemove?: () => void }) {
  const os = guessOs(navigator.userAgent);
  const status: Record<SourceRow['state'], [string, string]> = {
    songs: [plural(r.songs, 'song'), 't-ok'],
    scanning: ['Reading…', 't-busy'],
    empty: ['Empty: no music found yet', 't-warn'],
    missing: ['Folder not found', 't-bad'],
    blocked: ['No access', 't-bad'],
  };
  const [label, tone] = status[r.state];
  return (
    <li class={`src-row ${tone}`}>
      <span class="src-ic" aria-hidden="true">
        <Icon name="folder" size={18} />
      </span>
      <span class="src-t">
        <b class="ellip">{r.name}</b>
        <span class="src-path mono ellip" title={r.detail}>
          {r.detail}
        </span>
        {r.state === 'empty' && <span class="src-hint">Put music files (MP3, FLAC, M4A, OGG, Opus, WAV) in this folder, or in folders inside it.</span>}
        {r.state === 'blocked' && <span class="src-hint">{blockedHint(os)}</span>}
        {r.state === 'missing' && <span class="src-hint">It may be on a drive that isn’t plugged in. Plug it in, or remove the folder.</span>}
      </span>
      <span class={`src-state ${tone}`} role="status">
        {r.state === 'scanning' && <span class="src-spin" aria-hidden="true" />}
        {label}
      </span>
      {onRemove && !r.fixed && (
        <button class="b btn sm" onClick={onRemove} aria-label={`Remove ${r.name}`}>
          Remove
        </button>
      )}
    </li>
  );
}

/**
 * The list of folders. `variant`:
 * - `empty`: the empty library, the same with a Rescan button
 * - `compact`: the foot of Home, a quiet summary with Add folder and Manage
 */
export function MusicSources({ variant }: { variant: 'empty' | 'compact' | 'settings' }) {
  const s = useMusicSources();
  if (s.kind === 'server') {
    return (
      <div class={`src src-${variant}`}>
        <div class="src-head">
          <span class="src-ic" aria-hidden="true">
            <Icon name="server" size={18} />
          </span>
          <span class="src-t">
            <b>Music comes from {health.value?.name ?? 'your server'}</b>
            <span class="src-path">The server’s owner chooses which folders it reads. Ask them to add music, or use an admin token.</span>
          </span>
        </div>
      </div>
    );
  }
  const rows = s.rows;
  const compact = variant === 'compact';
  const manage = () => go({ name: 'settings', section: 'library' });
  const addLabel = s.kind === 'browser' && !canPickFolders ? null : 'Add folder';
  // Songs can be added where the library can save into one of its folders.
  const canAddSongs = s.kind === 'browser' ? canImport : !!rows?.some((r) => r.writable && r.state !== 'missing' && r.state !== 'blocked');
  return (
    <div class={`src src-${variant}`}>
      <div class="src-head">
        <span class="src-sum">{rows ? sourcesSummary(rows) : 'Looking at your folders…'}</span>
        {compact && (
          <button class="b lnk" onClick={manage}>
            Manage
          </button>
        )}
      </div>
      {rows && rows.length > 0 && (
        <ul class="src-list">
          {rows.map((r) => (
            <FolderRow r={r} onRemove={compact ? undefined : () => void s.remove(r)} />
          ))}
        </ul>
      )}
      {s.err && (
        <p class="err" role="alert">
          {s.err}
        </p>
      )}
      {s.busy && <p class="muted src-busy">{s.busy}</p>}
      <div class="row-btns">
        {addLabel && (
          <button class={`b btn${variant === 'compact' || (rows?.length ?? 0) > 0 ? '' : ' primary'}`} onClick={() => void s.add()} disabled={!!s.busy}>
            <Icon name="plus" size={15} /> {addLabel}
          </button>
        )}
        {canAddSongs && (
          <label class={`b btn${s.busy ? ' disabled' : ''}`} title="Copies song files into your music folder, filed by artist and album">
            <Icon name="songs" size={15} /> Add song files
            <input
              type="file"
              multiple
              accept={SONG_TYPES}
              hidden
              disabled={!!s.busy}
              onChange={(e) => {
                const input = e.target as HTMLInputElement;
                const files = [...(input.files ?? [])];
                input.value = '';
                void s.addSongs(files);
              }}
            />
          </label>
        )}
        {!compact && rows && rows.length > 0 && (
          <button class="b btn" onClick={() => void s.rescan()} disabled={s.scanning || !!s.busy}>
            <Icon name="refresh" size={15} /> {s.scanning ? 'Reading…' : rows.some((r) => r.state === 'blocked') ? 'Check again' : 'Rescan'}
          </button>
        )}
      </div>
      {s.picking && <FolderPicker onPick={(p) => void s.addPath(p)} onClose={() => s.setPicking(false)} />}
    </div>
  );
}
