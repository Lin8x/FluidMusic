import { render } from 'preact';
import { App } from './App';
import { conn, syncServer } from './lib/store';
import { startThisComputer } from './lib/local';
import { openLinked, recheck } from './lib/linking';
import { resumeNearby } from './lib/nearby';
import { initVault } from './lib/vault';
import { deviceSecret } from './lib/profiles';
import { startRemoteTarget } from './lib/remote';
import { available, startUpdates, updateStatus, VERSION } from './lib/updates/updater';
import { startAppIcon } from './lib/appIcon';
import { watchShape } from './lib/layout/shape';
import { watchOutsideLinks } from './lib/outside';
import './styles.css';

async function start(): Promise<void> {
  try {
    await initVault();
  } catch {
    // Without the vault no profile can be opened; say so instead of a blank window.
    document.getElementById('app')!.innerHTML =
      '<div style="padding:40px;font:15px system-ui;color:#F5F5F7">FluidMusic couldn’t start its secure storage. ' +
      'This browser may block WebAssembly. Try another browser or the desktop app.</div>';
    return;
  }
  // The desktop app keeps a random device secret in the OS keychain
  // (Keychain, Credential Manager, Secret Service). Profile keys mix it in,
  // so copied profile data can't be unlocked on another machine.
  if ('__TAURI_INTERNALS__' in window) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      deviceSecret.value = await invoke<string | null>('device_secret');
    } catch {
      deviceSecret.value = null;
    }
  }
  // This computer's library gets a new address each run.
  if (conn.value?.local) {
    try {
      conn.value = await startThisComputer();
    } catch {
      /* shown as offline */
    }
  }
  await resumeNearby().catch(() => undefined);
  if (conn.value?.linked) {
    try {
      conn.value = await openLinked(conn.value.name, conn.value.key);
    } catch {
      /* shown as offline */
    }
  }
  addEventListener('online', () => {
    for (const c of [conn.value, syncServer.value]) if (c?.linked) void recheck(c).catch(() => undefined);
  });
  // The layout follows the window's width and height, live (lib/layout/shape.ts).
  watchShape();
  render(<App />, document.getElementById('app')!);
  void startAppIcon();
  void watchOutsideLinks();
  startRemoteTarget();
  registerServiceWorker();
  void startUpdates();
}

/**
 * The web app works offline and updates in the background. When a new
 * version has downloaded, it waits for "Reload" (never mid-song on its own).
 */
function registerServiceWorker(): void {
  if (!import.meta.env.PROD || '__TAURI_INTERNALS__' in window || !('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  void navigator.serviceWorker.register('./sw.js').then((reg) => {
    const waiting = () => {
      if (reg.waiting && navigator.serviceWorker.controller) {
        void fetch('./version.json', { cache: 'no-store' })
          .then((r) => r.json() as Promise<{ version: string }>)
          .then((v) => {
            available.value = { version: v.version, current: VERSION, notes: '', date: null, tag: `v${v.version}` };
            updateStatus.value = 'ready';
          })
          .catch(() => undefined);
      }
    };
    waiting();
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', waiting));
  });
}

void start();
