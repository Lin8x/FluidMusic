import { existsSync } from 'node:fs';
import { beforeEach, expect, test, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
  document.head.innerHTML = '<link rel="icon" sizes="32x32" href="./icons/default-32.png"><link rel="icon" sizes="192x192" href="./icons/default.png">';
});
const hrefs = () => [...document.querySelectorAll('link')].map((l) => l.getAttribute('href'));

test('picking an icon changes the browser tab and is remembered', async () => {
  const a = await import('./appIcon');
  await a.setAppIcon('ocean');
  expect(hrefs()).toEqual(['./icons/ocean-32.png', './icons/ocean.png']);
  vi.resetModules();
  const b = await import('./appIcon');
  expect(b.appIcon.value).toBe('ocean');
});

test('an unknown saved icon falls back to the default', async () => {
  localStorage.setItem('fm.appIcon', '"gone"');
  const a = await import('./appIcon');
  expect(a.appIcon.value).toBe('default');
  await a.startAppIcon();
  expect(hrefs()[0]).toBe('./icons/default-32.png');
});

test('every icon has its pictures and every platform says what changes', async () => {
  const a = await import('./appIcon');
  for (const [id] of a.APP_ICONS) for (const f of [id, `${id}-32`]) expect(existsSync(`public/icons/${f}.png`), f).toBe(true);
  for (const p of ['macos', 'windows', 'linux', 'web']) expect(a.iconNote(p)).toContain('Changes the');
});
