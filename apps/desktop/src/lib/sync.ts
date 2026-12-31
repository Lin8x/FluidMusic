// End-to-end encrypted sync of the active profile with the server.
// Keys never leave this device unwrapped: the server stores sealed data and
// the sync key wrapped for each linked device (X25519 + ML-KEM-768).
import { signal } from '@preact/signals';
import { ApiError, type Api } from './api';
import { emptyClock, merge, type SyncedData } from './merge';
import { active, activeProfile, data, importProfile, onChange, replaceData, setPublic, type ProfileData, type SyncInfo } from './profiles';
import { showToast, syncApi, syncServer } from './store';
import { sync as S } from './vault';

/** 'waiting': the device this one syncs with is off or away, which is normal. */
export type SyncStatus = 'off' | 'syncing' | 'ok' | 'error' | 'waiting';
export const syncStatus = signal<SyncStatus>('off');

/** This device's name as other devices see it. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'Computer';
  const app = '__TAURI_INTERNALS__' in window ? 'FluidMusic' : /Firefox/.test(ua) ? 'Firefox' : /Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Browser';
  return `${app} on ${os}`;
}

const toSynced = (d: ProfileData): SyncedData => {
  const p = activeProfile.value;
  return {
    v: 1,
    settings: d.settings,
    likes: d.likes,
    playlists: d.playlists,
    clock: d.clock ?? emptyClock(),
    profile: { name: p?.name ?? '', color: p?.color ?? '#5E5CE6', photo: p?.photo ?? null, t: d.profileT ?? 0 },
    stations: d.stations ?? [],
    podcasts: d.podcasts ?? [],
    episodes: d.episodes ?? {},
    history: d.history ?? [],
    history_cleared_at: d.history_cleared_at ?? 0,
  };
};

function need(): { a: Api; info: SyncInfo } {
  const a = syncApi.value;
  const info = data.value.sync;
  if (!a || !info || active.value?.mode !== 'normal') throw new Error('Sync is off');
  return { a, info };
}

function setInfo(patch: Partial<SyncInfo>): void {
  const d = data.value;
  if (!d.sync) return;
  replaceData({ ...d, sync: { ...d.sync, ...patch } });
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** Turns sync on for the active profile. `name` is what the others see. */
export async function enableSync(name = deviceName()): Promise<void> {
  const a = syncApi.value;
  if (!a || active.value?.mode !== 'normal') return;
  const id = S.newId();
  const key = S.newKey();
  const device = S.newId();
  const deviceKeys = S.deviceKeys();
  const pub = S.devicePublic(deviceKeys);
  const sealed = S.seal(key, id, 1, JSON.stringify(toSynced(data.value)));
  await a.syncCreate({
    id,
    data: b64(sealed),
    device: { id: device, name, public_key: pub, wrapped_key: S.wrap(pub, key, id) },
  });
  replaceData({ ...data.value, sync: { id, key, epoch: 1, device, deviceKeys, version: 1, lastSynced: Date.now() } });
  syncStatus.value = 'ok';
}

/** Stops syncing everywhere and deletes the data on the server. */
export async function disableSync(): Promise<void> {
  const { a, info } = need();
  try {
    await a.syncDelete(info.id, info.device);
  } catch (e) {
    if ((e as ApiError).status !== 404) throw e;
  }
  const d = { ...data.value };
  delete d.sync;
  replaceData(d);
  syncStatus.value = 'off';
}

function applyRemote(remote: SyncedData): void {
  const merged = merge(toSynced(data.value), remote);
  const p = activeProfile.value;
  if (p && (merged.profile.name !== p.name || merged.profile.color !== p.color || merged.profile.photo !== p.photo)) {
    try {
      setPublic(merged.profile.name, merged.profile.color, merged.profile.photo);
    } catch {
      /* invalid remote name; keep ours */
    }
  }
  replaceData({
    ...data.value,
    settings: merged.settings,
    likes: merged.likes,
    playlists: merged.playlists,
    clock: merged.clock,
    profileT: merged.profile.t,
    stations: merged.stations,
    podcasts: merged.podcasts,
    episodes: merged.episodes,
    history: merged.history,
    history_cleared_at: merged.history_cleared_at,
  });
}

let running: Promise<void> | null = null;

/** Pulls, merges and pushes. Safe to call often. */
export function syncNow(): Promise<void> {
  if (!data.value.sync || active.value?.mode !== 'normal' || active.value.preview) return Promise.resolve();
  running ??= doSync().finally(() => (running = null));
  return running;
}

async function doSync(): Promise<void> {
  syncStatus.value = 'syncing';
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { a, info } = need();
      const remote = await a.syncGet(info.id, info.device);
      let key = info.key;
      if (remote.epoch !== info.epoch) {
        // The key was rotated (a device was revoked): fetch ours.
        const k = await a.syncMyKey(info.id, info.device);
        key = S.unwrap(info.deviceKeys, k.wrapped_key, info.id);
        setInfo({ key, epoch: k.epoch });
      }
      if (remote.version !== info.version) applyRemote(JSON.parse(S.open(key, info.id, remote.epoch, remote.data)));
      if (remote.newKey) {
        // A linked device was removed, and it may have had the key.
        try {
          await changeKey(a, need().info, remote);
          syncStatus.value = 'ok';
          return;
        } catch (e) {
          if ((e as ApiError).status !== 409) throw e;
          continue;
        }
      }
      const sealed = S.seal(key, info.id, remote.epoch, JSON.stringify(toSynced(data.value)));
      try {
        const r = await a.syncPut(info.id, info.device, remote.version, remote.epoch, sealed);
        setInfo({ version: r.version, lastSynced: Date.now(), lastError: undefined });
        syncStatus.value = 'ok';
        return;
      } catch (e) {
        if ((e as ApiError).status !== 409) throw e;
        // Someone synced in between: go round again and merge their change.
      }
    }
    throw new Error('Too many changes at once; will try again');
  } catch (e) {
    const status = (e as ApiError).status;
    if (syncServer.value?.nearby && (status === 0 || status === 502)) {
      setInfo({ lastError: undefined });
      syncStatus.value = 'waiting';
      return;
    }
    const msg =
      status === 403
        ? 'This device was removed from sync'
        : status === 0
          ? "Can't reach the server"
          : (e as Error).message || 'Sync failed';
    setInfo({ lastError: msg });
    syncStatus.value = 'error';
  }
}

// Sync shortly after each change, and every minute while open.
let changeTimer: ReturnType<typeof setTimeout> | undefined;
onChange.add(() => {
  if (!data.value.sync) return;
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => void syncNow(), 2000);
});
if (typeof window !== 'undefined') {
  setInterval(() => void syncNow(), 60_000);
}

// ---------- linked devices ----------

export async function listDevices() {
  const { a, info } = need();
  return a.syncDevices(info.id, info.device);
}

/** Gives every device a new sync key, except `revoke`, which is removed. */
async function changeKey(a: Api, info: SyncInfo, remote: { version: number; epoch: number }, revoke?: string): Promise<void> {
  const newKey = S.newKey();
  const keys: Record<string, string> = {};
  for (const k of await a.syncPublicKeys(info.id, info.device)) if (k.id !== revoke) keys[k.id] = S.wrap(k.public_key, newKey, info.id);
  const sealed = S.seal(newKey, info.id, remote.epoch + 1, JSON.stringify(toSynced(data.value)));
  const r = await a.syncRotate(info.id, info.device, { version: remote.version, revoke: revoke ? [revoke] : [], keys, data: b64(sealed) });
  setInfo({ key: newKey, epoch: r.epoch, version: r.version, lastSynced: Date.now(), lastError: undefined });
}

/** Revokes a device: it can't sync any more, and the sync key is replaced. */
export async function revokeDevice(id: string): Promise<void> {
  await syncNow();
  const { a, info } = need();
  await changeKey(a, info, await a.syncGet(info.id, info.device), id);
  showToast('Revoked a device and rotated sync keys');
}

// ---------- recovery words ----------

/** Whether a synced device's id stands for recovery words (see recovery.rs in the vault). */
export const isRecovery = (id: string) => id.startsWith('0ec0e4ed');

/**
 * Makes `words` able to bring this profile's data back: they get the sync key
 * like a device does, also after it changes. Tries them out, and then the
 * words from before stop working.
 */
export async function addRecovery(words: string): Promise<void> {
  await syncNow();
  const { a, info } = need();
  const r = S.recovery(words);
  const pub = S.devicePublic(r.keys);
  const add = { id: r.id, name: 'Recovery words', public_key: pub, wrapped_key: S.wrap(pub, info.key, info.id) };
  await a.syncAddDevice(info.id, info.device, info.epoch, add).catch((e) => {
    if ((e as ApiError).status !== 409) throw e; // 409: added on an earlier try
  });
  const found = await recoverKey(a, words);
  if (found.id !== info.id || found.key !== info.key) throw new Error('The words don’t work');
  for (const d of await a.syncDevices(info.id, info.device)) {
    if (isRecovery(d.id) && d.id !== r.id) await changeKey(a, need().info, await a.syncGet(info.id, info.device), d.id);
  }
}

async function recoverKey(a: Api, words: string) {
  const r = S.recovery(words);
  const { sync: id } = await a.syncRecover(r.id);
  const k = await a.syncMyKey(id, r.id);
  return { id, words: r.id, key: S.unwrap(r.keys, k.wrapped_key, id), epoch: k.epoch };
}

/** On a new device: makes a profile from the data that belongs to recovery words. */
export async function recover(a: Api, words: string): Promise<void> {
  const { id, words: from, key, epoch } = await recoverKey(a, words);
  const device = S.newId();
  const deviceKeys = S.deviceKeys();
  const pub = S.devicePublic(deviceKeys);
  await a.syncAddDevice(id, from, epoch, { id: device, name: deviceName(), public_key: pub, wrapped_key: S.wrap(pub, key, id) });
  await importSynced(a, { id, key, epoch, device, deviceKeys, version: 0, lastSynced: 0 });
}

// ---------- linking a new device ----------

export interface PendingLink {
  code: string;
  verification: string;
  name: string;
  publicKey: string;
}

/** On the existing device: looks up the code the new device shows. */
export async function lookUpLink(code: string): Promise<PendingLink> {
  const { a } = need();
  const c = code.trim().toUpperCase().replace(/\s+/g, '');
  const p = await a.pairGet(c);
  return { code: c, name: p.name, publicKey: p.public_key, verification: S.verificationCode(p.public_key, c) };
}

/** On the existing device, after the codes matched: adds the new device, and returns its id. */
export async function approveLink(link: PendingLink): Promise<string> {
  await syncNow();
  const { a, info } = need();
  // The same link always gets the same device id, so trying again after a
  // network error doesn't add the device twice.
  const deviceId = await linkDeviceId(link);
  try {
    await a.syncAddDevice(info.id, info.device, info.epoch, {
      id: deviceId,
      name: link.name,
      public_key: link.publicKey,
      wrapped_key: S.wrap(link.publicKey, info.key, info.id),
    });
  } catch (e) {
    if ((e as ApiError).status !== 409) throw e; // 409: added on an earlier try
  }
  // The answer only says where to look; the key itself is wrapped for the new device.
  await a.pairAnswer(link.code, JSON.stringify({ sync: info.id, device: deviceId }));
  return deviceId;
}

export async function linkDeviceId(link: Pick<PendingLink, 'code' | 'publicKey'>): Promise<string> {
  const bytes = new TextEncoder().encode(`fluidmusic link|${link.code}|${link.publicKey}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Asks for a sync space's key through `a`, and waits until a device there gives it. */
async function takeKey(a: Api, code: string, deviceKeys: string, abort: AbortSignal): Promise<SyncInfo> {
  for (;;) {
    if (abort.aborted) throw new Error('Cancelled');
    const answer = await a.pairTake(code);
    if (answer) {
      const { sync: id, device } = JSON.parse(answer) as { sync: string; device: string };
      const k = await a.syncMyKey(id, device);
      const key = S.unwrap(deviceKeys, k.wrapped_key, id);
      return { id, key, epoch: k.epoch, device, deviceKeys, version: 0, lastSynced: 0 };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/**
 * Joins the sync of a device that just approved this one, which shows it as
 * `name`. The active profile keeps everything it had: the next sync merges
 * both. `fresh` makes a new profile instead.
 */
export async function joinSync(a: Api, name: string, fresh: boolean): Promise<void> {
  const deviceKeys = S.deviceKeys();
  const { code } = await a.pairStart(S.devicePublic(deviceKeys), name);
  const sync = await takeKey(a, code, deviceKeys, AbortSignal.timeout(120_000));
  if (fresh) await importSynced(a, sync);
  else replaceData({ ...data.value, sync });
}

/** Makes a profile from what's in a sync space. */
async function importSynced(a: Api, info: SyncInfo): Promise<void> {
  const remote = await a.syncGet(info.id, info.device);
  const synced = JSON.parse(S.open(info.key, info.id, remote.epoch, remote.data)) as SyncedData;
  importProfile({
    name: synced.profile.name,
    color: synced.profile.color,
    photo: synced.profile.photo,
    data: {
      v: 1,
      settings: synced.settings,
      likes: synced.likes,
      playlists: synced.playlists,
      clock: synced.clock,
      profileT: synced.profile.t,
      stations: synced.stations ?? [],
      podcasts: synced.podcasts ?? [],
      episodes: synced.episodes ?? {},
      history: synced.history ?? [],
      history_cleared_at: synced.history_cleared_at ?? 0,
      sync: { ...info, epoch: remote.epoch, version: remote.version, lastSynced: Date.now() },
    },
  });
  syncStatus.value = 'ok';
}

/** Stops syncing this profile here. The other devices go on. */
export function leaveSync(): void {
  const d = { ...data.value };
  delete d.sync;
  replaceData(d);
  syncStatus.value = 'off';
}

/** On the new device: starts linking and waits for the other device. */
export async function startLinking(a: Api): Promise<{ code: string; verification: string; wait: (signal: AbortSignal) => Promise<void> }> {
  const deviceKeys = S.deviceKeys();
  const pub = S.devicePublic(deviceKeys);
  const { code } = await a.pairStart(pub, deviceName());
  const verification = S.verificationCode(pub, code);
  const wait = async (abort: AbortSignal) => {
    await importSynced(a, await takeKey(a, code, deviceKeys, abort));
  };
  return { code, verification, wait };
}
