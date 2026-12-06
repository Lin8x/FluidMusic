import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// The same build is the web app (served by fluidmusic-server) and the
// desktop app's front end (loaded by Tauri from dist/).
export default defineConfig({
  plugins: [preact()],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.1.0') },
  base: './',
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
  test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
