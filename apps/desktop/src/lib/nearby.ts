// Syncing with a device on the same network, with no server and no token.
// One of the two keeps the encrypted sync data in the library inside its app;
// the other reaches it through the encrypted channel (server/src/nearby.rs).
// The steps are the same in the Android and Apple apps.
import type { Api, LinkRequest, ServerConn } from './api';
import { canUseThisComputer } from './local';
import { deviceName } from './linking';
import { active, data } from './profiles';
import { apiFor, conn, syncServer } from './store';
import { approveLink, enableSync, joinSync, syncNow } from './sync';

export interface NearbyDevice {
  id: string;
  name: string;
  url: string;
  version: string;
  /** Another FluidMusic app, not a server. */
  app: boolean;
  /** False: it's there, but its firewall doesn't let this device in. */
  reachable: boolean;
}

/** Only the desktop app, with its music on this computer, has a library to sync through. */
export const canSyncNearby = (): boolean => canUseThisComputer && !!conn.value?.local && active.value?.mode === 'normal';

function own(): Api {
  if (!conn.value?.local) throw new Error('Music isn’t kept on this computer');
  return apiFor(conn.value);
}

/** Lets other devices find this one for a few seconds more, and returns who's asking. */
export async function beVisible(name: string): Promise<LinkRequest[]> {
  return (await own().nearbyVisible(name)).requests;
}

export const findNearby = (): Promise<NearbyDevice[]> => own().nearbyFind();

/** Asks `d` to sync; both screens then show the digits this returns. */
export async function askNearby(d: NearbyDevice): Promise<string> {
  return (await own().nearbyLink(d.url, await deviceName())).digits;
}

/**
 * After [askNearby]: waits for the yes on the other device, then joins its
 * sync, with a new profile if `fresh`. Returns the other device's name.
 */
export async function finishNearby(fresh: boolean): Promise<string> {
  const a = own();
  const { name } = await a.nearbyFinish();
  const c: ServerConn = { ...(await a.nearbyOpen()), name, linked: true, nearby: true };
  try {
    await joinSync(apiFor(c), await deviceName(), fresh);
  } catch (e) {
    await a.nearbyForget().catch(() => undefined);
    throw e;
  }
  syncServer.value = c;
  void syncNow();
  return name;
}

/** Stops waiting for the other person's yes. */
export const cancelNearby = (): Promise<void> => own().nearbyForget();

/** Says yes to a device: it gets this profile's sync, and nothing else. */
export async function approveNearby(r: LinkRequest): Promise<void> {
  const a = own();
  const before = syncServer.value;
  if (!before) syncServer.value = { url: '', token: '', self: true };
  let device: string;
  try {
    if (!data.value.sync) await enableSync(await deviceName());
    device = (await a.approveLink(r.id, 'sync')).device;
  } catch (e) {
    // Nothing joined, so nothing is left behind but this computer's own sync.
    if (!data.value.sync) syncServer.value = before;
    throw e;
  }
  // It asks for the sync key now, through its own encrypted channel.
  for (let i = 0; i < 60; i++) {
    const p = await a.nearbyPair(device);
    if (p) {
      const id = await approveLink({ code: p.code, name: r.name, publicKey: p.public_key, verification: '' });
      linkOf.value = { ...linkOf.value, [id]: device };
      return;
    }
    await new Promise((f) => setTimeout(f, 1000));
  }
  throw new Error(`“${r.name}” stopped answering. Try again on it.`);
}

/** Which linked device each synced device is, so removing one removes both. */
const KEY = 'fm.nearbyLinks';
export const linkOf = {
  get value(): Record<string, string> {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>;
    } catch {
      return {};
    }
  },
  set value(v: Record<string, string>) {
    localStorage.setItem(KEY, JSON.stringify(v));
  },
};

/** Cuts off a device that synced through this computer. */
export async function forgetNearby(syncDevice: string): Promise<void> {
  const link = linkOf.value[syncDevice];
  if (link && conn.value?.local) await own().removeLinked(link);
}

/** On the device that joined: stops syncing here. The other one keeps its data. */
export async function leaveNearby(): Promise<void> {
  if (conn.value?.local) await own().nearbyForget();
  syncServer.value = null;
}

/** At start: the way to the other device gets a new address each run. */
export async function resumeNearby(): Promise<void> {
  const c = syncServer.value;
  if (c?.nearby && conn.value?.local) syncServer.value = { ...c, ...(await own().nearbyOpen()) };
}
