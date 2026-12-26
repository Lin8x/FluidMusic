import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'node:path';

const OUT = resolve(process.env.REWIND_OUT ?? '../rewind');

/** Puts the script and styles into the page itself, so the phone apps have one file to open. */
function onePage(): Plugin {
  return {
    name: 'fluidmusic-one-page',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, files) {
      const page = Object.values(files).find((f) => f.fileName.endsWith('.html'));
      if (page?.type !== 'asset') throw new Error('no page');
      let html = String(page.source).replace(/<script type="module"[^>]*><\/script>|<link rel="stylesheet"[^>]*>|<link rel="modulepreload"[^>]*>/g, '');
      for (const f of Object.values(files)) {
        if (f === page) continue;
        // A function, so $ in the code isn't taken as a pattern.
        if (f.type === 'chunk') html = html.replace('</body>', () => `<script type="module">${f.code.replaceAll('</script', '<\\/script')}</script></body>`);
        else if (f.fileName.endsWith('.css')) html = html.replace('</head>', () => `<style>${String(f.source)}</style></head>`);
        delete files[f.fileName];
      }
      delete files[page.fileName];
      this.emitFile({ type: 'asset', fileName: 'rewind.html', source: html });
    },
  };
}

// `npm run build:rewind`: Rewind for the phone apps, as apps/rewind/rewind.html.
// It is checked in, so building the apps doesn't need Node; CI checks it's current.
export default defineConfig({
  plugins: [preact(), onePage()],
  root: 'src/rewind',
  base: './',
  publicDir: false,
  build: {
    target: ['es2020', 'chrome87', 'safari15'],
    outDir: OUT,
    emptyOutDir: false,
    assetsInlineLimit: 1_000_000,
    modulePreload: false,
    rollupOptions: { input: 'src/rewind/phone.html' },
  },
});
