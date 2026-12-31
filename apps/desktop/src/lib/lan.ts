// Finds FluidMusic servers on the local network. Only the desktop app can
// (it asks the OS with mDNS); browsers can't, so the web app hides this.

export interface FoundServer {
  id: string;
  name: string;
  url: string;
  version: string;
  /** Another FluidMusic app, which only syncs. */
  app: boolean;
}

export const canFindServers = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Servers that answer on this network. */
export async function findServers(): Promise<FoundServer[]> {
  if (!canFindServers()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return (await invoke<FoundServer[]>('find_servers')).filter((s) => !s.app);
}
