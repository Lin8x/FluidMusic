// Typed wrapper around the Rust vault (src/vault-wasm, built from vault/).
import * as V from '../vault-wasm/fluidmusic_vault.js';

export type LockKind = 'pin' | 'password';
export type Mode = 'normal' | 'decoy';

export interface VaultError {
  code:
    | 'wrong'
    | 'wait'
    | 'pin_length'
    | 'pin_digits'
    | 'password_length'
    | 'decoy_same'
    | 'decoy_needs_lock'
    | 'name'
    | 'color'
    | 'not_normal'
    | 'not_a_backup'
    | 'newer_format'
    | 'damaged'
    | 'wrong_password'
    | 'needs_password'
    | 'other';
  wait_secs: number;
  message: string;
}

/** The public part of a stored profile record (the rest is encrypted). */
export interface ProfileRecord {
  id: string;
  name: string;
  color: string;
  photo: string | null;
  created_at: number;
  lock: LockKind | null;
  failures: number;
  locked_until: number;
}

export const PIN_MAX = 12;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;

let ready: Promise<void> | null = null;

/** Loads the WebAssembly module once. Pass bytes in tests (Node). */
export function initVault(bytes?: BufferSource): Promise<void> {
  if (!ready) {
    ready = bytes
      ? Promise.resolve(void V.initSync({ module: bytes }))
      : V.default().then(() => undefined);
    ready = ready.then(() => V.set_light_keys(lowMemory()));
  }
  return ready;
}

/** Phones and tablets in a browser get 64 MiB keys instead of 256 MiB. */
function lowMemory(): boolean {
  if (typeof navigator === 'undefined') return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  if (mem !== undefined && mem < 4) return true;
  return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
}

const now = () => Math.floor(Date.now() / 1000);

/** Runs a vault call, turning its JSON error strings into VaultError objects. */
function call<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (typeof e !== 'string') throw e;
    let parsed: VaultError;
    try {
      parsed = JSON.parse(e) as VaultError;
    } catch {
      throw new Error(e);
    }
    throw parsed;
  }
}

export function isVaultError(e: unknown): e is VaultError {
  return !!e && typeof e === 'object' && 'code' in e && 'wait_secs' in e;
}

export function publicPart(json: string): ProfileRecord {
  const p = JSON.parse(json);
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    photo: p.photo ?? null,
    created_at: p.created_at,
    lock: p.lock ?? null,
    failures: p.failures,
    locked_until: p.locked_until,
  };
}

/** Rule check for the input counter and Save button. '' when valid. */
export function validateSecret(kind: LockKind, secret: string): string {
  return V.validate_secret(kind, secret);
}

export function createProfile(opts: {
  name: string;
  color: string;
  photo: string | null;
  lock: { kind: LockKind; secret: string } | null;
  data: string;
  deviceSecret: string | null;
}): { profile: string; session: number } {
  return JSON.parse(
    call(() =>
      V.create_profile(
        opts.name,
        opts.color,
        opts.photo ?? undefined,
        opts.lock?.kind,
        opts.lock?.secret,
        opts.data,
        now(),
        opts.deviceSecret ?? undefined,
      ),
    ),
  );
}

export function openProfile(profile: string, deviceSecret: string | null): number {
  return call(() => V.open_profile(profile, deviceSecret ?? undefined));
}

export function unlockProfile(
  profile: string,
  secret: string,
  deviceSecret: string | null,
): { profile: string; session: number | null; mode: Mode | null; error: VaultError | null } {
  return JSON.parse(call(() => V.unlock_profile(profile, secret, now(), deviceSecret ?? undefined)));
}

export const sessionMode = (s: number) => call(() => V.session_mode(s)) as Mode;
export const closeSession = (s: number) => V.close_session(s);
export const readData = (p: string, s: number) => call(() => V.read_data(p, s));
export const writeData = (p: string, s: number, data: string) => call(() => V.write_data(p, s, data));
export const decoyEnabled = (p: string, s: number) => call(() => V.decoy_enabled(p, s));
export const readDecoy = (p: string, s: number) => call(() => V.read_decoy(p, s)) ?? null;
export const writeDecoy = (p: string, s: number, data: string) => call(() => V.write_decoy(p, s, data));

export function setLock(
  p: string,
  s: number,
  lock: { kind: LockKind; secret: string } | null,
  deviceSecret: string | null,
): { profile: string; session: number } {
  return JSON.parse(call(() => V.set_lock(p, s, lock?.kind, lock?.secret, deviceSecret ?? undefined)));
}

export function setDecoy(p: string, s: number, secret: string | null, initial: string, deviceSecret: string | null): string {
  return call(() => V.set_decoy(p, s, secret ?? undefined, initial, deviceSecret ?? undefined));
}

export const setPublic = (p: string, name: string, color: string, photo: string | null) =>
  call(() => V.set_public(p, name, color, photo ?? undefined));

export function waitText(secs: number): string {
  if (secs >= 60) {
    const m = Math.ceil(secs / 60);
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  return `${secs} second${secs === 1 ? '' : 's'}`;
}

// ---------- sync and backups ----------

export const sync = {
  deviceKeys: () => call(() => V.sync_device_keys()),
  devicePublic: (keys: string) => call(() => V.sync_device_public(keys)),
  newKey: () => call(() => V.sync_new_key()),
  newId: () => call(() => V.sync_new_id()),
  /** 24 new recovery words. */
  recoveryWords: () => call(() => V.recovery_words()),
  /** What recovery words stand for: an id in the sync space and its keys. Throws if they're mistyped. */
  recovery: (words: string) => JSON.parse(call(() => V.recovery_open(words))) as { id: string; keys: string },
  wrap: (pub: string, key: string, ctx: string) => call(() => V.sync_wrap_key(pub, key, ctx)),
  unwrap: (keys: string, wrapped: string, ctx: string) => call(() => V.sync_unwrap_key(keys, wrapped, ctx)),
  verificationCode: (pub: string, pairing: string) => call(() => V.sync_verification_code(pub, pairing)),
  seal: (key: string, id: string, epoch: number, plain: string) => call(() => V.sync_seal(key, id, epoch, plain)),
  open: (key: string, id: string, epoch: number, blob: Uint8Array) => call(() => V.sync_open(key, id, epoch, blob)),
};

export interface BackupHeader {
  format: number;
  created_at: number;
  encryption: string;
  compression: string;
  body_len: number;
}

export const backup = {
  create: (payload: string, password: string | null) =>
    call(() => V.backup_create(payload, password ?? undefined, Math.floor(Date.now() / 1000))),
  inspect: (file: Uint8Array) => JSON.parse(call(() => V.backup_inspect(file))) as BackupHeader,
  open: (file: Uint8Array, password: string | null) => call(() => V.backup_open(file, password ?? undefined)),
};
