// Finds FluidMusic servers on the local network. Only the desktop app can
// (it asks the OS with mDNS); browsers can't, so the web app hides this.

export interface FoundServer {
  id: string;
  name: string;
  url: string;
  version: string;
}

export const canFindServers = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export async function findServers(ms = 2500): Promise<FoundServer[]> {
  if (!canFindServers()) return [];
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<FoundServer[]>('find_servers', { ms });
}
