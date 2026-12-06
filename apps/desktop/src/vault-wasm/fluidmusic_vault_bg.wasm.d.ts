/* tslint:disable */
/* eslint-disable */
export const memory: WebAssembly.Memory;
export const close_session: (a: number) => void;
export const create_profile: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number, o: number) => [number, number, number, number];
export const decoy_enabled: (a: number, b: number, c: number) => [number, number, number];
export const open_profile: (a: number, b: number, c: number, d: number) => [number, number, number];
export const read_data: (a: number, b: number, c: number) => [number, number, number, number];
export const read_decoy: (a: number, b: number, c: number) => [number, number, number, number];
export const session_mode: (a: number) => [number, number, number, number];
export const set_decoy: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number, number];
export const set_lock: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => [number, number, number, number];
export const set_public: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
export const unlock_profile: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
export const validate_secret: (a: number, b: number, c: number, d: number) => [number, number, number, number];
export const wait_after: (a: number) => number;
export const write_data: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
export const write_decoy: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
export const __wbindgen_malloc: (a: number, b: number) => number;
export const __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
export const __wbindgen_free: (a: number, b: number, c: number) => void;
export const __wbindgen_exn_store: (a: number) => void;
export const __externref_table_alloc: () => number;
export const __wbindgen_externrefs: WebAssembly.Table;
export const __externref_table_dealloc: (a: number) => void;
export const __wbindgen_start: () => void;
