// Starting the library that lives in this browser.
import type { ServerConn } from '../api';
import { addFolder, canPickFolders, importFiles, scan } from './storage';

/** The address the service worker answers for this browser's music. */
export function browserConn(): ServerConn {
  const base = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
  return { url: base + 'local', token: 'local', name: 'This browser', browser: true };
}

/** Picks a folder (Chrome, Edge) or files (every browser), then scans. */
export async function startBrowserLibrary(files?: File[], onProgress?: (done: number, total: number) => void): Promise<ServerConn | null> {
  if (files?.length) await importFiles(files, onProgress);
  else if (canPickFolders) {
    if (!(await addFolder())) return null;
  } else return null;
  await scan(onProgress);
  return browserConn();
}
