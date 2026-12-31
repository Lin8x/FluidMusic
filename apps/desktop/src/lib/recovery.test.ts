import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, expect, it, vi } from 'vitest';
import { ApiError, type Api } from './api';
import * as P from './profiles';
import { conn } from './store';
import { addRecovery, enableSync, isRecovery, recover } from './sync';
import { initVault, sync as S } from './vault';

vi.mock('./store', async (real) => {
  const m = await real<typeof import('./store')>();
  const { signal } = await import('@preact/signals');
  return { ...m, syncApi: signal(null) };
});

beforeAll(() => initVault(readFileSync(path.resolve('src/vault-wasm/fluidmusic_vault_bg.wasm'))));

/** The parts of the server that recovery uses. */
function server() {
  type D = { id: string; name: string; public_key: string; wrapped_key: string; last_seen: null };
  let space = { id: '', version: 1, epoch: 1, data: new Uint8Array() };
  const devices = new Map<string, D>();
  const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const need = (id: string) => {
    const d = devices.get(id);
    if (!d) throw new ApiError(403, 'not linked');
    return d;
  };
  const a = {
    syncCreate: async (b: { id: string; data: string; device: D }) => {
      space = { id: b.id, version: 1, epoch: 1, data: bytes(b.data) };
      devices.set(b.device.id, b.device);
    },
    syncGet: async (_: string, d: string) => (need(d), { ...space }),
    syncPut: async (_: string, d: string, v: number, _e: number, data: Uint8Array<ArrayBuffer>) => {
      need(d);
      space = { ...space, version: v + 1, data };
      return { version: v + 1 };
    },
    syncDevices: async () => [...devices.values()],
    syncPublicKeys: async () => [...devices.values()],
    syncMyKey: async (_: string, d: string) => ({ wrapped_key: need(d).wrapped_key, epoch: space.epoch }),
    syncAddDevice: async (_: string, by: string, _e: number, d: D) => void (need(by), devices.set(d.id, d)),
    syncRecover: async (d: string) => {
      if (!isRecovery(d) || !devices.has(d)) throw new ApiError(404, 'nothing');
      return { sync: space.id };
    },
    syncRotate: async (_: string, d: string, b: { version: number; revoke: string[]; keys: Record<string, string>; data: string }) => {
      need(d);
      b.revoke.forEach((r) => devices.delete(r));
      expect(Object.keys(b.keys).sort()).toEqual([...devices.keys()].sort());
      for (const [id, k] of Object.entries(b.keys)) devices.get(id)!.wrapped_key = k;
      space = { ...space, version: b.version + 1, epoch: space.epoch + 1, data: bytes(b.data) };
      return { version: space.version, epoch: space.epoch };
    },
  };
  return a as unknown as Api;
}

it('brings a profile back on a new device, with the newest words only', async () => {
  const a = server();
  ((await import('./store')).syncApi as unknown as { value: Api }).value = a;
  conn.value = { url: 'http://fm.test', token: 'fm_' + '0'.repeat(64) };
  P.createProfile({ name: 'Test', color: '#5E5CE6', photo: null, lock: null });
  P.updateData((d) => ({ ...d, likes: ['s|1', 's|2'] }));
  await enableSync();
  const [old, words] = [S.recoveryWords(), S.recoveryWords()];
  await addRecovery(old);
  await addRecovery(words); // also changes the key
  expect(P.data.value.sync!.epoch).toBe(2);
  const first = P.active.value!.id;

  await expect(recover(a, old)).rejects.toMatchObject({ status: 404 });
  await recover(a, words);
  expect(P.active.value!.id).not.toBe(first);
  expect(P.data.value.likes).toEqual(['s|1', 's|2']);
  // It syncs as a device of its own.
  expect(isRecovery(P.data.value.sync!.device)).toBe(false);
});
