// Rebuilds src/vault-wasm from the Rust vault crate. Needs the Rust
// wasm32-unknown-unknown target and wasm-bindgen-cli 0.2.130.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });
run('cargo', ['build', '-p', 'fluidmusic-vault', '--target', 'wasm32-unknown-unknown', '--release', '--features', 'wasm']);
run('wasm-bindgen', [
  '--target', 'web',
  '--out-dir', 'apps/desktop/src/vault-wasm',
  'target/wasm32-unknown-unknown/release/fluidmusic_vault.wasm',
]);
