// Where the library's music comes from: the folders it reads, and what state
// each one is in. Shown in the first-run folder step, on an empty library and
// at the foot of Home, so it's always clear where music is looked for.
import { signal } from '@preact/signals';
import type { LibraryFolder } from './api';
import { loadJson, saveJson } from './storage';

export type FolderState = 'scanning' | 'songs' | 'empty' | 'missing' | 'blocked';

export interface SourceRow {
  /** The full path (a folder) or a browser source id. */
  key: string;
  /** The folder's own name, like "Music". */
  name: string;
  /** Shown under the name: the full path, or how the browser keeps it. */
  detail: string;
  songs: number;
  state: FolderState;
  /** Set in the server's config file, so it can't be removed here. */
  fixed: boolean;
  /** FluidMusic can save added songs here. */
  writable?: boolean;
}

/** The last part of a path: "/home/sam/Music" → "Music", "C:\\Users\\sam\\Music" → "Music". */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** What a folder from /api/libraries is doing right now. */
export function folderState(f: Pick<LibraryFolder, 'exists' | 'songs' | 'readable'>, scanning: boolean): FolderState {
  if (!f.exists) return 'missing';
  if (f.readable === false) return 'blocked';
  if (f.songs > 0) return 'songs';
  return scanning ? 'scanning' : 'empty';
}

export function rowsFromFolders(list: LibraryFolder[], scanning: boolean): SourceRow[] {
  return list.map((f) => ({
    key: f.path,
    name: folderName(f.path),
    detail: f.path,
    songs: f.songs,
    state: folderState(f, scanning),
    fixed: f.from_config,
    writable: f.writable,
  }));
}

/** One line on the library as a whole, for the top of the list. */
export function sourcesSummary(rows: SourceRow[]): string {
  if (!rows.length) return 'No music folders yet. Add the folder where you keep your music.';
  const songs = rows.reduce((n, r) => n + r.songs, 0);
  const folders = rows.length === 1 ? '1 folder' : `${rows.length} folders`;
  if (rows.some((r) => r.state === 'scanning')) return `Reading ${folders}…`;
  if (!songs) return rows.length === 1 ? 'No music found in this folder yet.' : 'No music found in these folders yet.';
  return `${songs.toLocaleString()} ${songs === 1 ? 'song' : 'songs'} from ${folders}`;
}

/**
 * Set when someone picks "Use music on this computer" (or this browser), so
 * the app asks which folders to read before opening the library. Cleared
 * when they press Continue.
 */
export const folderSetupPending = signal<boolean>(loadJson<boolean>('fm.folderSetup', false));
export function setFolderSetup(v: boolean): void {
  folderSetupPending.value = v;
  saveJson('fm.folderSetup', v);
}

export type DesktopOs = 'macos' | 'windows' | 'linux' | 'other';

/** The OS the desktop app runs on, for the permission note. */
export function guessOs(ua: string): DesktopOs {
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Linux|X11/i.test(ua)) return 'linux';
  return 'other';
}

/** What the OS asks before FluidMusic can read music folders, in a sentence. */
export function permissionNote(os: DesktopOs, browser: boolean): string {
  if (browser) return 'Your browser asks to let FluidMusic view each folder you pick. Choose Allow (or View files). It only ever reads them.';
  switch (os) {
    case 'macos':
      return 'macOS asks once to let FluidMusic open your Music folder and each folder you add. Choose Allow. You can change it later in System Settings › Privacy & Security › Files and Folders.';
    case 'windows':
      return 'Windows doesn’t ask: FluidMusic can read the folders you choose here, and nothing else is scanned.';
    case 'linux':
      return 'Linux doesn’t ask: FluidMusic can read the folders you choose here, and nothing else is scanned. Using Flatpak? Folders outside your home may need access in Flatseal.';
    default:
      return 'FluidMusic only reads the folders you choose here.';
  }
}

/** How to fix a folder the OS won't let FluidMusic open. */
export function blockedHint(os: DesktopOs): string {
  if (os === 'macos') return 'Allow FluidMusic in System Settings › Privacy & Security › Files and Folders, then press Check again.';
  return 'FluidMusic isn’t allowed to open this folder. Check its permissions, or pick another folder.';
}
