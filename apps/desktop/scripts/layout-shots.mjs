// Screenshot test of the adaptive layout: opens the built web app at the six
// window shapes and checks each one has the right arrangement, nothing spills
// off the side, and that resizing keeps the open screen and what you typed.
// Run after `npm run build`:  node scripts/layout-shots.mjs
// Screenshots land in test-results/layout/.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHAPES = [
  ['narrow-tall', 390, 844, 'compact', 'regular', 'tabs'],
  ['medium', 744, 1024, 'medium', 'regular', 'rail'],
  ['wide', 1440, 900, 'large', 'regular', 'sidebar'],
  ['very-wide', 2560, 1080, 'xlarge', 'regular', 'sidebar'],
  ['short-wide', 844, 390, 'expanded', 'short', 'rail'],
  ['very-short', 1280, 320, 'large', 'tiny', 'rail'],
];
const OUT = path.resolve('test-results/layout');
fs.mkdirSync(OUT, { recursive: true });

// A few seconds of silence as WAV files, so the library isn't empty.
const music = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-layout-'));
const files = [1, 2, 3, 4, 5, 6].map((i) => {
  const rate = 8000, n = rate * 2, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  const f = path.join(music, `Sample Song ${i}.wav`);
  fs.writeFileSync(f, b);
  return f;
});

const port = 4179;
const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
const fail = [];
const check = (ok, msg) => { if (!ok) fail.push(msg); };
let browser;
try {
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(() => { delete window.showDirectoryPicker; });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => fail.push('page error: ' + e.message));
  await p.goto(`http://127.0.0.1:${port}/`);
  // First run: skip the tour, make a profile, add the sample music.
  for (let i = 0; i < 15 && !(await p.locator('.side').count()); i++) {
    const name = p.locator('input[placeholder*="name" i]');
    if ((await name.count()) && !(await name.first().inputValue())) await name.first().fill('Sam');
    const pick = p.locator('input[type=file][multiple]');
    if (await pick.count()) { await pick.first().setInputFiles(files); await p.waitForTimeout(1500); continue; }
    const btn = p.getByRole('button', { name: /^(Skip|Continue|Skip for now)$/ });
    if (await btn.count()) await btn.first().click();
    await p.waitForTimeout(400);
  }
  check(await p.locator('.side').count(), 'never reached the main screen');

  for (const [name, w, h, wc, hc, nav] of SHAPES) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(400);
    const r = await p.evaluate(() => {
      const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, w: b.width, top: b.top, bottom: b.bottom, shown: b.width > 0 && b.height > 0 && getComputedStyle(e).display !== 'none' }; };
      return { ...document.documentElement.dataset, overflow: document.documentElement.scrollWidth - innerWidth, side: box('.side'), tabs: box('.tabbar'), player: box('.player'), content: box('.content') };
    });
    check(r.w === wc && r.h === hc && r.nav === nav, `${name}: got ${r.w}/${r.h}/${r.nav}, want ${wc}/${hc}/${nav}`);
    check(r.overflow <= 0, `${name}: content spills ${r.overflow}px off the side`);
    if (nav === 'tabs') {
      check(r.tabs?.shown && r.tabs.bottom <= h + 1, `${name}: bottom tabs missing`);
      check(!r.side || r.side.x + r.side.w <= 0, `${name}: sidebar should be tucked away`);
    } else {
      check(!r.tabs?.shown, `${name}: bottom tabs should be hidden`);
      check(nav === 'rail' ? r.side.w < 100 : r.side.w >= 200, `${name}: sidebar is ${r.side?.w}px wide`);
    }
    check(r.player?.shown && r.player.bottom <= h + 1, `${name}: player is off-screen`);
    check(r.content && r.content.bottom - r.content.top >= h * 0.45, `${name}: content keeps under half the height`);
    await p.screenshot({ path: path.join(OUT, `${name}.png`) });
  }

  // "Add music" shrinks to a + in small windows: it stays in the middle of its button.
  for (const [name, w, h, wc] of SHAPES) {
    if (wc !== 'compact' && wc !== 'medium') continue;
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    const off = await p.evaluate(() => {
      const b = document.querySelector('.add-music-btn'), q = b.getBoundingClientRect(), s = b.querySelector('span').getBoundingClientRect();
      return Math.max(Math.abs(q.x + q.width / 2 - s.x - s.width / 2), Math.abs(q.y + q.height / 2 - s.y - s.height / 2));
    });
    check(off <= 1.5, `${name}: the + is ${off}px off the middle of Add music`);
  }

  // Changing layout keeps the open screen and anything being typed.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.fill('input[aria-label="Search"]', 'Sample');
  await p.waitForTimeout(300);
  for (const [w, h] of [[390, 844], [744, 1024], [2560, 1080], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    check((await p.inputValue('input[aria-label="Search"]')) === 'Sample', `search text lost at ${w}x${h}`);
  }

  // A song's three-dot menu opens beside its button, or as a sheet at the bottom of a
  // phone-sized window: all of it on top and on screen.
  for (const [name, w, h] of SHAPES) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    const dots = p.locator('.content button[aria-label^="More for"]');
    const n = await dots.count();
    check(n > 0, `${name}: no song menus in the search results`);
    for (const i of new Set([0, n - 1])) {
      if (n === 0) break;
      await dots.nth(i).scrollIntoViewIfNeeded();
      const b = await dots.nth(i).boundingBox();
      await dots.nth(i).click();
      await p.waitForTimeout(350);
      const r = await p.evaluate(() => {
        const m = document.querySelector('.rowmenu');
        const q = m.getBoundingClientRect();
        const seen = [[q.left + 12, q.top + 12], [q.right - 12, q.top + 12], [q.left + 8, q.bottom - 8], [q.right - 8, q.bottom - 8]];
        return { sheet: document.documentElement.dataset.w === 'compact', x: q.left, right: q.right, top: q.top, bottom: q.bottom, scrolls: m.scrollHeight > m.clientHeight + 1, whole: seen.every(([x, y]) => m.contains(document.elementFromPoint(x, y))) };
      });
      if (r.sheet) check(r.x === 0 && r.right === w && Math.abs(r.bottom - h) <= 1, `${name}: song menu ${i} isn't a sheet at the bottom`);
      // Under or above the button, or to its left when it fits neither way.
      const beside = Math.abs(b.x - r.right) <= 8 && r.top <= b.y + b.height && r.bottom >= b.y;
      const gap = Math.min(Math.abs(r.top - (b.y + b.height)), Math.abs(b.y - r.bottom));
      check(r.whole, `${name}: song menu ${i} is cut off or covered`);
      if (h >= 480) check(!r.scrolls, `${name}: song menu ${i} has to be scrolled`);
      if (!r.sheet) check(beside || (gap <= 8 && r.x <= b.x + b.width && r.right >= b.x), `${name}: song menu ${i} is away from its button`);
      if (i === 0) await p.screenshot({ path: path.join(OUT, `${name}-menu.png`) });
      await p.keyboard.press('Escape');
    }
  }

  // The profile window closes on a click anywhere outside it, and that click still works.
  const avatar = p.locator('.avatar-btn');
  const profile = p.locator('.pop.profile');
  for (const [name, w, h, , , nav] of SHAPES) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(300);
    const tabs = nav === 'tabs' ? '.tabbar' : '.side';
    const home = p.locator(tabs).getByRole('button', { name: 'Home', exact: true });
    const search = p.locator(tabs).getByRole('button', { name: 'Search', exact: true });
    for (const [what, target] of [['Search', search], ['Home', home], ['the page', p.locator('.content')], ['the player', p.locator('.player')]]) {
      await avatar.click();
      check(await profile.count(), `${name}: the profile window didn't open`);
      if (what === 'the page') await target.click({ position: { x: 4, y: 4 } });
      else if (what === 'the player') await target.click({ position: { x: 2, y: 2 } });
      else await target.click();
      await p.waitForTimeout(150);
      check(!(await profile.count()), `${name}: the profile window stays open after clicking ${what}`);
      if (what === 'Home' || what === 'Search') check(await target.evaluate((e) => e.classList.contains('cur')), `${name}: clicking ${what} with the profile window open didn't go there`);
    }
    await avatar.click();
    await profile.locator('.pm-head').click();
    check(await profile.count(), `${name}: the profile window closes when clicked inside`);
    await avatar.click();
    await p.waitForTimeout(150);
    check(!(await profile.count()), `${name}: the profile button doesn't close its window`);
  }

  // A menu's click-catcher covers the whole window, so clicking away closes it.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.fill('input[aria-label="Search"]', 'Sample');
  await p.waitForTimeout(400);
  await p.locator('.content button[aria-label^="More for"]').first().click();
  await p.mouse.click(300, 880);
  await p.waitForTimeout(150);
  check(!(await p.locator('.rowmenu').count()), 'a song menu stays open after clicking away');

  // Recent searches: listed under the box, inside the window, and in Settings › Privacy.
  const box = 'input[aria-label="Search"]';
  for (const q of ['Sample Song 1', 'Harbor', 'Mira']) { await p.fill(box, q); await p.press(box, 'Enter'); }
  for (const [name, w, h] of SHAPES) {
    await p.setViewportSize({ width: w, height: h });
    await p.fill(box, '');
    await p.waitForTimeout(400);
    const list = await p.locator('.recents .recent-q').allInnerTexts();
    check(list.slice(0, 2).join() === 'Mira,Harbor', `${name}: recent searches are ${list}`);
    const b = await p.locator('.recents').boundingBox();
    check(b && b.x >= 0 && b.x + b.width <= w && b.y + b.height <= h, `${name}: recent searches are cut off`);
    if (name === 'narrow-tall' || name === 'wide') await p.screenshot({ path: path.join(OUT, `recent-searches-${name}.png`) });
  }
  await p.locator('.recents-all').click();
  await p.waitForTimeout(300);
  check(!(await p.locator('.recents').count()), 'recent searches stay open over Settings');
  check(await p.locator('.search-log .recent-row').count(), 'Settings › Privacy has no search history');

  // Settings > Appearance > App icon: every icon loads, picking one changes the browser tab.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.waitForTimeout(300);
  await p.getByRole('tab', { name: 'Appearance' }).click();
  await p.waitForTimeout(400);
  const icons = p.locator('.app-icon');
  check((await icons.count()) === 6, 'the app icon picker should offer six icons');
  if (await icons.count()) {
    check(await p.evaluate(() => [...document.querySelectorAll('.app-icon img')].every((i) => i.complete && i.naturalWidth === 192)), 'an app icon picture is missing');
    await p.getByRole('button', { name: 'Ocean', exact: true }).click();
    const tab = await p.evaluate(() => [...document.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute('href')));
    check(tab.length === 2 && tab.every((h) => h.includes('/ocean')), `picking Ocean left the browser tab with ${tab}`);
    for (const [name, w, h] of [['wide', 1440, 900], ['narrow-tall', 390, 844]]) {
      await p.setViewportSize({ width: w, height: h });
      await p.waitForTimeout(300);
      await icons.first().scrollIntoViewIfNeeded();
      check((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${name}: the icon picker spills off the side`);
      await p.screenshot({ path: path.join(OUT, `${name}-app-icon.png`) });
    }
    await p.getByRole('button', { name: 'Default', exact: true }).click();
  }

  // The icon at its real sizes on light, dark and colored backgrounds.
  const real = await ctx.newPage();
  await real.setViewportSize({ width: 900, height: 560 });
  await real.goto(`http://127.0.0.1:${port}/manifest.webmanifest`);
  await real.evaluate(async () => {
    const names = ['default', 'dark', 'light', 'minimal', 'ocean', 'sunset'];
    document.body.style.margin = '0';
    document.body.innerHTML = ['#fff', '#141416', '#2f7df0', '#e8a25c'].map((bg) => `<div style="background:${bg};height:140px;display:flex;align-items:center;gap:10px;padding:0 14px">${names.map((n) => [64, 32, 16].map((s) => `<img src="/icons/${n}${s > 32 ? '' : '-32'}.png" width="${s}" height="${s}">`).join('')).join('')}</div>`).join('');
    await Promise.all([...document.images].map((i) => i.decode()));
  });
  await real.screenshot({ path: path.join(OUT, 'app-icon-sizes.png') });
  await real.close();
} catch (e) {
  fail.push(String(e));
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(music, { recursive: true, force: true });
}
if (fail.length) { console.error('Layout check failed:\n  ' + fail.join('\n  ')); process.exit(1); }
console.log(`Layout check passed at ${SHAPES.length} window shapes. Screenshots: ${OUT}`);
