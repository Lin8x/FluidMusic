/* tslint:disable */
/* eslint-disable */

export function backup_create(payload: string, password: string | null | undefined, now: number): Uint8Array;

/**
 * The header as JSON (no password needed). Also checks the file is complete.
 */
export function backup_inspect(file: Uint8Array | number[]): string;

export function backup_open(file: Uint8Array | number[], password?: string | null): string;

export function close_session(session: number): void;

/**
 * Creates a profile. Returns `{"profile": "<json>", "session": n}`.
 */
export function create_profile(name: string, color: string, photo: string | null | undefined, lock_kind: string | null | undefined, secret: string | null | undefined, app_data: string, now: number, device_secret?: string | null): string;

export function decoy_enabled(profile: string, session: number): boolean;

/**
 * Opens a profile without a lock. Returns a session handle.
 */
export function open_profile(profile: string, device_secret?: string | null): number;

export function read_data(profile: string, session: number): string;

/**
 * Decoy data from the normal mode, or undefined when decoy mode is off.
 */
export function read_decoy(profile: string, session: number): string | undefined;

/**
 * `{ id, keys }` for recovery words: their id in the sync space, and keys as
 * from `sync_device_keys`.
 */
export function recovery_open(words: string): string;

/**
 * 24 new recovery words.
 */
export function recovery_words(): string;

/**
 * Whether `candidate` is newer than `current` (semver; betas sort before
 * their release).
 */
export function release_is_newer(current: string, candidate: string): boolean;

export function session_mode(session: number): string;

/**
 * Turns decoy mode on (with a secret) or off (without). Returns the profile.
 */
export function set_decoy(profile: string, session: number, secret: string | null | undefined, initial_data: string, device_secret?: string | null): string;

/**
 * Seconds to wait after `failures` wrong tries.
 * Uses lighter keys (64 MiB) for new and upgraded profiles on devices with
 * little memory, such as phones in a browser. Call once at start.
 */
export function set_light_keys(light: boolean): void;

/**
 * Sets or removes the lock. Returns `{"profile": "<json>", "session": n}`;
 * the old session handle is closed.
 */
export function set_lock(profile: string, session: number, lock_kind?: string | null, secret?: string | null, device_secret?: string | null): string;

export function set_public(profile: string, name: string, color: string, photo?: string | null): string;

/**
 * New private device keys (JSON; keep it inside the profile vault).
 */
export function sync_device_keys(): string;

export function sync_device_public(keys: string): string;

export function sync_new_id(): string;

/**
 * A new random sync key, base64.
 */
export function sync_new_key(): string;

export function sync_open(key: string, sync_id: string, epoch: number, blob: Uint8Array | number[]): string;

export function sync_seal(key: string, sync_id: string, epoch: number, plain: string): Uint8Array;

export function sync_unwrap_key(keys: string, wrapped: string, context: string): string;

export function sync_verification_code(_public: string, pairing_id: string): string;

export function sync_wrap_key(recipient_public: string, key: string, context: string): string;

/**
 * Tries a PIN or password. Always returns the (possibly updated) profile,
 * which must be saved: `{"profile": "<json>", "session": n|null,
 * "mode": "normal"|"decoy"|null, "error": {...}|null}`.
 */
export function unlock_profile(profile: string, secret: string, now: number, device_secret?: string | null): string;

/**
 * Checks a PIN or password against the rules. Returns an error code or "".
 */
export function validate_secret(lock_kind: string, secret: string): string;

export function wait_after(failures: number): number;

/**
 * Returns the updated profile JSON.
 */
export function write_data(profile: string, session: number, app_data: string): string;

export function write_decoy(profile: string, session: number, app_data: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly backup_create: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly backup_inspect: (a: number, b: number) => [number, number, number, number];
    readonly backup_open: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly close_session: (a: number) => void;
    readonly create_profile: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number) => [number, number, number, number];
    readonly decoy_enabled: (a: number, b: number, c: number) => [number, number, number];
    readonly open_profile: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly read_data: (a: number, b: number, c: number) => [number, number, number, number];
    readonly read_decoy: (a: number, b: number, c: number) => [number, number, number, number];
    readonly recovery_open: (a: number, b: number) => [number, number, number, number];
    readonly recovery_words: () => [number, number, number, number];
    readonly release_is_newer: (a: number, b: number, c: number, d: number) => number;
    readonly session_mode: (a: number) => [number, number, number, number];
    readonly set_decoy: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number, number];
    readonly set_light_keys: (a: number) => void;
    readonly set_lock: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number, number];
    readonly set_public: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly sync_device_keys: () => [number, number, number, number];
    readonly sync_device_public: (a: number, b: number) => [number, number, number, number];
    readonly sync_new_id: () => [number, number, number, number];
    readonly sync_new_key: () => [number, number, number, number];
    readonly sync_open: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly sync_seal: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly sync_unwrap_key: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly sync_verification_code: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly sync_wrap_key: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly unlock_profile: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly validate_secret: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly wait_after: (a: number) => number;
    readonly write_data: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly write_decoy: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_exn_store: (a: number) => void;
    readonly __externref_table_alloc: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
