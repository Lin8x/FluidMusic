// Whether there's internet, noticed on its own (not a setting), and what that
// means with your server: with the server on the same network the library
// still plays; with nothing at all, songs saved on this device do. Parts that
// need the internet step aside and come back by themselves.
import { computed, signal } from '@preact/signals';
import { serverStatus } from './store';

export const internet = signal(typeof navigator === 'undefined' || navigator.onLine !== false);
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => (internet.value = true));
  window.addEventListener('offline', () => (internet.value = false));
}

export type NetState = 'ok' | 'no-internet-server' | 'no-connection' | 'server-down';

export function netStateOf(online: boolean, server: string): NetState {
  if (server === 'offline') return online ? 'server-down' : 'no-connection';
  return online ? 'ok' : 'no-internet-server';
}

export const netState = computed<NetState>(() => netStateOf(internet.value, serverStatus.value));

/** Why something that needs the internet can't work right now, or '' when it can. */
export const needsInternetWhy = computed(() => (netState.value === 'ok' ? '' : netState.value === 'server-down' ? "Can't reach your server right now" : 'No internet right now'));

export const NET_TEXT: Record<Exclude<NetState, 'ok'>, string> = {
  'no-internet-server': 'No internet right now. Your server is on this network, so your library still plays. Radio and free music come back on their own.',
  'no-connection': 'No internet connection. Songs saved on this device still play. Everything comes back on its own when you reconnect.',
  'server-down': "Can't reach your server. Songs saved on this device still play. Your library comes back when the server answers.",
};
