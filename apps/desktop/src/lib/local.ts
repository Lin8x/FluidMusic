// The desktop app's own library: FluidMusic's server code running inside the
// app on 127.0.0.1 (see src-tauri/src/local.rs). Its address and token change
// each run, so a connection marked `local` is refreshed at start.
import type { ServerConn } from './api';

export const canUseThisComputer = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function startThisComputer(): Promise<ServerConn> {
  const { invoke } = await import('@tauri-apps/api/core');
  const lib = await invoke<{ url: string; token: string }>('local_library');
  return { url: lib.url, token: lib.token, name: 'This computer', local: true };
}

/** A native folder picker on desktop; null when cancelled or in a browser. */
export async function pickFolder(): Promise<string | null> {
  if (!canUseThisComputer) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('pick_folder');
}
