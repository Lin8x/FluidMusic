// In-app updates: one store for the UI, with a backend per platform.
//
//   desktop  the Rust updater (src-tauri/src/update.rs): self-update, package-manager commands,
//            the Flatpak portal, or a terminal for installs it can't update itself
//   web/PWA  the service worker downloads the new version in the background; "Reload" applies it
//   server   a FluidMusic server in Docker reports newer images and can update itself if allowed
//
// Like FluidMessages: while the app is open it checks about once a day (one switch turns that off).
// When it finds a new version it asks once, "Update available", with Update now or Later. Update now
// downloads, checks, installs and restarts in one go. Checks send nothing but a plain request.

import { signal } from '@preact/signals';
import { loadJson, saveJson } from '../storage';
import { compareVersions, migratePrefs, nextCheckIn, shouldPrompt, UPDATE_DEFAULTS, type UpdatePrefs } from './schedule';
import { runStartupMigrations, takeSnapshot, type Snapshot } from './snapshot';

export type Method = 'updater' | 'replace' | 'command' | 'portal' | 'handoff' | 'reload' | 'server' | 'none';

export interface InstallInfo {
  kind: string;
  method: Method;
  label: string;
  command: string | null;
  version: string;
  keys: boolean;
}

export interface Available {
  version: string;
  current: string;
  notes: string;
  date: string | null;
  tag: string;
}

export interface Verification {
  status: 'official' | 'mismatch' | 'store' | 'unsigned-build' | 'unknown' | 'https';
  detail: string;
  fingerprint: string | null;
}

interface Backend {
  info(): Promise<InstallInfo>;
  check(channel: string): Promise<Available | null>;
  download(a: Available, progress: (done: number, total: number | null) => void): Promise<void>;
  install(): Promise<void>;
  runCommand?(line: (s: string) => void): Promise<number>;
  handoff?(): Promise<void>;
  restart?(): Promise<void>;
  verify(): Promise<Verification>;
  saveSnapshot(s: Snapshot): Promise<void>;
  loadSnapshot(from: string): Promise<Snapshot | null>;
}

export const VERSION: string = __APP_VERSION__;
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

// ---------------------------------------------------------------------------------------------
// Desktop (Tauri)

async function desktopBackend(): Promise<Backend> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { listen } = await import('@tauri-apps/api/event');
  return {
    info: () => invoke<InstallInfo>('update_install_info'),
    check: (channel) => invoke<Available | null>('update_check', { channel }),
    async download(a, progress) {
      const un = await listen<{ downloaded: number; total: number | null }>('update-progress', (e) =>
        progress(e.payload.downloaded, e.payload.total),
      );
      try {
        await invoke('update_download', { tag: a.tag, allowOlder: false });
      } finally {
        un();
      }
    },
    install: () => invoke('update_install'),
    async runCommand(line) {
      const un = await listen<{ line: string }>('update-output', (e) => line(e.payload.line));
      try {
        return await invoke<number>('update_run_command');
      } finally {
        un();
      }
    },
    handoff: () => invoke('update_open_terminal'),
    restart: () => invoke('update_restart'),
    verify: () => invoke<Verification>('update_verify_self'),
    async saveSnapshot(s) {
      await invoke('update_snapshot_save', { version: VERSION, data: JSON.stringify(s) });
    },
    async loadSnapshot(from) {
      const s = await invoke<string | null>('update_snapshot_load', { version: from });
      return s ? (JSON.parse(s) as Snapshot) : null;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Web and PWA (service worker), plus the Docker server's own update

interface ServerUpdate {
  current: string;
  latest: string | null;
  notes: string;
  canUpdate: boolean;
  command: string;
}

const SNAP_KEY = 'fmupdate.snapshot';

function webBackend(): Backend {
  let waiting: ServiceWorker | null = null;
  let server: ServerUpdate | null = null;
  const reg = () =>
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      ? navigator.serviceWorker.getRegistration()
      : Promise.resolve(undefined);
  const adminToken = (): string | null => {
    const c = loadJson<{ url: string; token: string } | null>('fm.conn', null);
    return c && new URL(c.url, location.href).origin === location.origin ? c.token : null;
  };

  return {
    async info() {
      server = null;
      const token = adminToken();
      if (token) {
        const r = await fetch('./api/server/update', { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' }).catch(() => null);
        if (r?.ok) server = (await r.json()) as ServerUpdate;
      }
      const standalone = typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches;
      return {
        kind: standalone ? 'pwa' : 'web',
        method: 'reload',
        label: standalone ? 'Installed web app' : 'Web app',
        command: server?.command ?? null,
        version: VERSION,
        keys: true,
      };
    },
    async check() {
      const r = await reg();
      await r?.update().catch(() => undefined);
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null);
      const v = res?.ok ? ((await res.json()) as { version: string; notes?: string }) : { version: VERSION };
      if (compareVersions(v.version, VERSION) > 0) {
        return { version: v.version, current: VERSION, notes: v.notes ?? '', date: null, tag: `v${v.version}` };
      }
      return null;
    },
    async download(_a, progress) {
      const r = await reg();
      // The service worker fetches the new files in the background; wait until it's ready.
      for (let i = 0; i < 120 && r && !r.waiting; i++) await new Promise((ok) => setTimeout(ok, 500));
      waiting = r?.waiting ?? null;
      progress(1, 1);
    },
    async install() {
      if (waiting) {
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
        waiting.postMessage({ type: 'skip-waiting' });
      } else {
        location.reload();
      }
    },
    async verify() {
      return {
        status: 'https',
        detail: `Served over ${location.protocol === 'https:' ? 'HTTPS' : 'HTTP'} by ${location.host || 'this device'}. To check a server's files, verify its download or container image (see docs/verify.md).`,
        fingerprint: null,
      };
    },
    async saveSnapshot(s) {
      saveJson(SNAP_KEY, s);
    },
    async loadSnapshot() {
      return loadJson<Snapshot | null>(SNAP_KEY, null);
    },
  };
}

/** The Docker server's own update, shown to the server's admin in the web app and on desktop. */
export const serverUpdate = signal<ServerUpdate | null>(null);

export async function refreshServerUpdate(base: string, token: string): Promise<void> {
  const r = await fetch(new URL('api/server/update', base.endsWith('/') ? base : base + '/'), {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  }).catch(() => null);
  serverUpdate.value = r?.ok ? ((await r.json()) as ServerUpdate) : null;
}

export async function updateServerNow(base: string, token: string): Promise<void> {
  const url = (p: string) => new URL(p, base.endsWith('/') ? base : base + '/');
  const r = await fetch(url('api/server/update'), { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `The server answered ${r.status}`);
  // The server restarts; wait until it's back.
  for (let i = 0; i < 90; i++) {
    await new Promise((ok) => setTimeout(ok, 2000));
    if (await fetch(url('readyz')).then((x) => x.ok).catch(() => false)) return;
  }
}

// ---------------------------------------------------------------------------------------------
// The store

export type Status = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'running' | 'done' | 'error';

const PREFS_KEY = 'fm.updates';

export const updatePrefs = signal<UpdatePrefs>(migratePrefs(loadJson(PREFS_KEY, UPDATE_DEFAULTS)));
/** The version the "Update available" popup is asking about, or null. */
export const prompt = signal<Available | null>(null);
export const updateInfo = signal<InstallInfo | null>(null);
export const updateStatus = signal<Status>('idle');
export const available = signal<Available | null>(null);
export const progress = signal<{ done: number; total: number | null } | null>(null);
export const output = signal<string[]>([]);
export const updateError = signal<string | null>(null);
export const verification = signal<Verification | null>(null);
export const migrated = signal<{ from: string | null; ran: string[]; rolledBack?: string } | null>(null);

let backend: Backend | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

export function setUpdatePrefs(p: Partial<UpdatePrefs>): void {
  updatePrefs.value = { ...updatePrefs.value, ...p };
  saveJson(PREFS_KEY, updatePrefs.value);
  schedule();
}

export async function startUpdates(): Promise<void> {
  backend = isTauri ? await desktopBackend() : webBackend();
  const b = backend;
  migrated.value = await runStartupMigrations(VERSION, compareVersions, (from) => b.loadSnapshot(from));
  updateInfo.value = await b.info().catch(() => null);
  schedule();
  b.verify()
    .then((v) => (verification.value = v))
    .catch(() => undefined);
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  const s = updatePrefs.value;
  const wait = nextCheckIn(Date.now(), s.lastCheck, s.auto && updateInfo.value?.method !== 'none');
  if (wait === null) return;
  // Browsers cap timers at about 24.8 days.
  timer = setTimeout(() => void automatic(), Math.min(wait, 2 ** 31 - 1));
}

async function automatic(): Promise<void> {
  if (!['downloading', 'ready', 'installing', 'running'].includes(updateStatus.value)) await checkForUpdates(true);
  schedule();
}

/** Shows "Update available" for [a]: always after Check for updates, otherwise once per version. */
export function offerUpdate(a: Available, manual: boolean): void {
  if (!shouldPrompt(a.version, updatePrefs.value.prompted, manual)) return;
  updatePrefs.value = { ...updatePrefs.value, prompted: a.version };
  saveJson(PREFS_KEY, updatePrefs.value);
  prompt.value = a;
}

/** The popup's Later: it doesn't come back for this version unless you check yourself. */
export function later(): void {
  prompt.value = null;
}

/** Check for updates. [quiet] is the automatic check: it shows nothing unless there's an update. */
export async function checkForUpdates(quiet = false): Promise<void> {
  if (!backend) return;
  const before = updateStatus.value;
  if (!quiet) updateStatus.value = 'checking';
  updateError.value = null;
  try {
    available.value = await backend.check('stable');
    updateStatus.value = available.value ? 'available' : quiet && before !== 'up-to-date' ? before : 'up-to-date';
    if (available.value && updateInfo.value?.method !== 'none') offerUpdate(available.value, !quiet);
  } catch (e) {
    updateStatus.value = quiet ? before : 'error';
    if (!quiet) updateError.value = String(e);
  } finally {
    updatePrefs.value = { ...updatePrefs.value, lastCheck: Date.now() };
    saveJson(PREFS_KEY, updatePrefs.value);
  }
}

export async function downloadUpdate(): Promise<void> {
  const a = available.value;
  if (!backend || !a) return;
  updateStatus.value = 'downloading';
  progress.value = { done: 0, total: null };
  try {
    await backend.download(a, (done, total) => (progress.value = { done, total }));
    updateStatus.value = 'ready';
  } catch (e) {
    updateStatus.value = 'error';
    updateError.value = String(e);
  }
}

/**
 * Update now: backs up the app's data, downloads and checks the update, installs it and restarts
 * (or runs the package manager, or opens a terminal for it).
 */
export async function updateNow(): Promise<void> {
  const info = updateInfo.value;
  if (!backend || !info) return;
  prompt.value = null;
  updateError.value = null;
  try {
    await backend.saveSnapshot(takeSnapshot(VERSION));
    const m = info.method;
    if (m === 'command' || m === 'portal') {
      updateStatus.value = 'running';
      output.value = [];
      const code = await backend.runCommand!((l) => (output.value = [...output.value.slice(-400), l]));
      if (code !== 0) throw new Error(`The update command exited with code ${code}. Your data was not changed.`);
      updateStatus.value = 'done';
      return;
    }
    if (m === 'handoff') {
      await backend.handoff!();
      updateStatus.value = 'idle';
      return;
    }
    if (updateStatus.value !== 'ready') await downloadUpdate();
    if (updateStatus.value !== 'ready') return;
    updateStatus.value = 'installing';
    await backend.install();
  } catch (e) {
    updateStatus.value = 'error';
    updateError.value = String(e);
  }
}

export async function restartApp(): Promise<void> {
  await backend?.restart?.();
}

/** Text for "Copy diagnostics": versions and settings, no names, addresses, tokens or library. */
export function diagnostics(extra: Record<string, string | number | boolean> = {}): string {
  const info = updateInfo.value;
  const p = updatePrefs.value;
  const lines: [string, string | number | boolean][] = [
    ['FluidMusic', VERSION],
    ['Install', info ? `${info.label} (${info.kind})` : 'unknown'],
    ['Update method', info?.method ?? 'unknown'],
    ['Check for updates automatically', p.auto ? 'yes' : 'no'],
    ['Verification', verification.value?.status ?? 'unknown'],
    ['Platform', typeof navigator === 'undefined' ? 'unknown' : navigator.userAgent],
    ...Object.entries(extra),
  ];
  return lines.map(([k, v]) => `${k}: ${v}`).join('\n');
}
