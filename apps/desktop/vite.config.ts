import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const version = process.env.npm_package_version ?? JSON.parse(readFileSync('package.json', 'utf8')).version;

/** Fills in the service worker's version and file list, and writes version.json (web updates). */
function pwa(): Plugin {
  let outDir = 'dist';
  return {
    name: 'fluidmusic-pwa',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(outDir, p).split('\\').join('/'));
        }
      };
      walk(outDir);
      // The instrument model is big and only sharpens the visuals: it loads when they first need it.
      const assets = files.filter((f) => f !== 'sw.js' && f !== 'version.json' && !f.startsWith('models/')).map((f) => './' + f);
      const sw = join(outDir, 'sw.js');
      writeFileSync(sw, readFileSync(sw, 'utf8').replace('__VERSION__', version).replace('__ASSETS__', JSON.stringify(assets)));
      writeFileSync(join(outDir, 'version.json'), JSON.stringify({ version }) + '\n');
    },
  };
}

// The same build is the web app (served by fluidmusic-server) and the
// desktop app's front end (loaded by Tauri from dist/).
export default defineConfig({
  plugins: [preact(), pwa()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  base: './',
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
