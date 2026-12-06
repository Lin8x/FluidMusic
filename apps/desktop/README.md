# FluidMusic desktop and web app

One TypeScript front end (Preact + Vite) that is both:

- the **web app**, served by `fluidmusic-server` at `/` (see `web_dir` in the
  server config; the Docker image includes it), and
- the **desktop app**, a [Tauri 2](https://tauri.app) window in `src-tauri/`.

The design follows the approved mockup in `mockups/fluidmusic/` (desktop and
tablet views): the same themes and colour maths, light, dark and system
appearance, custom colours, the command palette (Ctrl/⌘ K), Play on, and
layouts for tablets, narrow windows and short windows.

Profiles, locks and decoy mode use the Rust vault crate compiled to
WebAssembly in `src/vault-wasm/` (generated; rebuild with
`npm run build:vault`, which needs the `wasm32-unknown-unknown` Rust target
and `wasm-bindgen-cli` 0.2.130). The desktop app keeps a device secret in the
OS keychain; see [`vault/README.md`](../../vault/README.md).

## Develop

```bash
npm install
npm run dev        # front end on http://localhost:1420
npm test           # unit and UI tests (Vitest)
npm run build      # type-check and build to dist/
```

Point it at a running server (`cargo run -p fluidmusic-server -- --library …`)
and sign in with a token from the server.

## Desktop (Tauri)

Needs the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for
your OS. Build the front end first, because Tauri embeds it:

```bash
npm run build
cd src-tauri && cargo build
```

`npm run tauri dev` runs it with hot reload. Installers and signed builds are
not set up yet (that's a later milestone).
