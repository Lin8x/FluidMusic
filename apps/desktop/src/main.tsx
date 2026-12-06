import { render } from 'preact';
import { App } from './App';
import { initVault } from './lib/vault';
import { deviceSecret } from './lib/profiles';
import { startRemoteTarget } from './lib/remote';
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
  render(<App />, document.getElementById('app')!);
  startRemoteTarget();
}

void start();
