// Linking this computer to a server, and the encrypted connection to it.
// Only the desktop app can: a web page has no place to keep a device key, and
// signs in with a token instead.
import { ApiError, type Api, type ServerConn } from './api';
import { canUseThisComputer } from './local';

export const canLink = canUseThisComputer;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** The connection to the linked server. Its address is new at each start, so `key` stays the same instead. */
export async function openLinked(name?: string, key?: string): Promise<ServerConn> {
  const c = await call<{ url: string; token: string }>('link_open');
  if (key) return { ...c, name, key, linked: true };
  const st = await connection({ ...c, linked: true });
  return { ...c, name: name ?? st.name, key: `http://${st.device}.linked`, linked: true };
}

/** Asks `address` to link this computer; both screens then show `digits`. */
export const beginLink = (address: string, code: string, name: string) =>
  call<{ digits: string; id: string }>('link_begin', { address, code, name });

/** Resolves with the server's name once someone approves on the other screen. */
export const finishLink = () => call<string>('link_finish');

export const forgetLink = () => call<void>('link_forget');

/** What this computer is called in the server's list, until renamed there. */
export async function deviceName(): Promise<string> {
  const { os, name } = await call<{ os: string; name?: string }>('platform_info').catch(() => ({ os: '', name: '' }));
  if (name) return name;
  return { macos: 'Mac', windows: 'Windows computer', linux: 'Linux computer' }[os] ?? 'Computer';
}

// ---------- about the connection (answered on this computer) ----------

export interface Connection {
  name: string;
  /** This device's id in the server's list. */
  device: string;
  permission: string;
  /** "Home network", "VPN" or "Away-from-home address"; null while not connected. */
  route: string | null;
  never_public: boolean;
}

export interface TestRow {
  /** null: not needed, or can't tell. */
  ok: boolean | null;
  what: string;
  note: string;
}

async function own<T>(c: ServerConn, method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${c.url}/gateway/${path}`, {
    method,
    headers: { Authorization: `Bearer ${c.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new ApiError(r.status, r.statusText);
  const text = await r.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const connection = (c: ServerConn) => own<Connection>(c, 'GET', 'state');
export const testConnection = (c: ServerConn) => own<TestRow[]>(c, 'GET', 'test');
export const setNeverPublic = (c: ServerConn, on: boolean) => own<void>(c, 'PUT', 'never-public', { on });
/** The network changed: look for the best way to the server again. */
export const recheck = (c: ServerConn) => own<void>(c, 'POST', 'recheck');

// ---------- upgrading an older link ----------

/**
 * Turns a token sign-in into a proper link. This computer is trusted already
 * (its token is an admin's, at home), so it approves itself, after checking
 * that the server saw the same number.
 */
export async function upgradeLink(a: Api): Promise<ServerConn> {
  const { code } = await a.newLinkCode();
  const asked = await beginLink(a.conn.url, code, await deviceName());
  const w = (await a.linkRequests()).find((r) => r.id === asked.id);
  if (!w || w.digits !== asked.digits) {
    if (w) await a.denyLink(w.id);
    throw new Error('Something on the network got in between, so nothing was changed.');
  }
  await a.approveLink(w.id, 'full');
  const name = await finishLink();
  // Downloads and the kept library stay filed under the old address.
  return openLinked(name, a.conn.key ?? a.conn.url);
}
