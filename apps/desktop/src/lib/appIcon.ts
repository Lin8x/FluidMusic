import { signal } from '@preact/signals';
import { loadJson, saveJson } from './storage';

/** The icons in Settings › Appearance › App icon (drawn by scripts/icons.sh). */
export const APP_ICONS = [
  ['default', 'Default'],
  ['dark', 'Dark'],
  ['light', 'Light'],
  ['minimal', 'Minimal'],
  ['ocean', 'Ocean'],
  ['sunset', 'Sunset'],
] as const;
export type AppIcon = (typeof APP_ICONS)[number][0];

/** Kept for this device, not in the profile: everyone who uses it sees the same icon. */
const KEY = 'fm.appIcon';
const known = (v: unknown): AppIcon => APP_ICONS.find(([id]) => id === v)?.[0] ?? 'default';

export const appIcon = signal<AppIcon>(known(loadJson<string>(KEY, 'default')));
/** The computer's system ("macos", "windows", "linux"), or "web" in a browser. */
export const iconPlatform = signal('web');

const isDesktop = () => '__TAURI_INTERNALS__' in window;

/** What the choice changes here, and what it can't. */
export function iconNote(platform: string): string {
  switch (platform) {
    case 'macos':
      return 'Changes the Dock icon while FluidMusic is open. macOS shows the default icon in Finder, and in the Dock when the app is closed.';
    case 'windows':
      return 'Changes the window and taskbar icon while FluidMusic is open. Windows keeps the default icon in the Start menu and on pinned shortcuts.';
    case 'linux':
      return 'Changes the window icon, and the app menu icon after your desktop refreshes it. The Flatpak and Snap versions keep the default in the app menu.';
    default:
      return 'Changes the icon on this browser tab. If you installed FluidMusic as an app from your browser, that app keeps the icon it was installed with.';
  }
}

async function show(icon: AppIcon): Promise<void> {
  if (isDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_app_icon', { name: icon });
    return;
  }
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')) {
    link.href = `./icons/${icon}${link.getAttribute('sizes') === '32x32' ? '-32' : ''}.png`;
  }
}

/** Switches the icon and remembers it. Throws if the system refuses, and then nothing changes. */
export async function setAppIcon(icon: AppIcon): Promise<void> {
  await show(icon);
  appIcon.value = icon;
  saveJson(KEY, icon);
}

/** Shows the saved icon again at startup. */
export async function startAppIcon(): Promise<void> {
  try {
    if (isDesktop()) {
      const { invoke } = await import('@tauri-apps/api/core');
      iconPlatform.value = (await invoke<{ os: string }>('platform_info')).os;
    }
    if (appIcon.value !== 'default') await show(appIcon.value);
  } catch {
    /* the default icon stays */
  }
}
