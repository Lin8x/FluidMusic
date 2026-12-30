// Whether there's internet, noticed on its own (not a setting), and what that
// means with your server: with the server on the same network the library
// still plays; with nothing at all, songs saved on this device do. Parts that
// need the internet step aside and come back by themselves.
import { computed, effect, signal } from '@preact/signals';
import { refreshLibrary, serverStatus } from './store';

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

/** How long to wait before trying the server again on its own: 3 seconds, then longer, up to a minute. */
export const retryWait = (tries: number): number => Math.min(60_000, 3000 * 2 ** Math.min(tries, 5));

/** While the server is out of reach, keeps trying when the app is on screen, and soon after the internet is back. */
export function startReconnecting(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = effect(() => {
    const away = serverStatus.value === 'offline';
    // Starts over when the internet comes or goes.
    void internet.value;
    clearTimeout(timer);
    if (!away) return;
    let tries = 0;
    const plan = () => {
      const mine = (timer = setTimeout(async () => {
        if (document.visibilityState !== 'hidden') await refreshLibrary(true);
        if (timer === mine && serverStatus.peek() === 'offline') plan();
      }, retryWait(tries++)));
    };
    plan();
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
}
