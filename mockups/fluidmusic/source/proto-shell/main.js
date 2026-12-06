{
  const views = { desktop: null, phone: null, tablet: null, tv: null };
  const appFor = { desktop: ['DesktopApp', 'view-desktop'], phone: ['PhoneApp', 'phone-device'], tablet: ['DesktopApp', 'tablet-device', { dev: 'tablet' }], tv: ['TVApp', 'tv-screen'] };
  let current = null;

  const fit = () => {
    const stage = document.querySelector('.stage');
    const W = stage.clientWidth, H = stage.clientHeight;
    const dev = document.getElementById('phone-device');
    const small = W <= 520;
    const ps = small ? Math.min(W / 390, H / 844) : Math.min(1, (H - 48) / 844, (W - 48) / 390);
    dev.style.transform = 'translate(-50%, -50%) scale(' + ps + ')';
    const tab = document.getElementById('tablet-device');
    const tw = W <= 900 ? W : 1180, th = W <= 900 ? H : 820;
    const tbs = W <= 900 ? 1 : Math.min(1, (H - 48) / 820, (W - 48) / 1180);
    if (W <= 900) { tab.style.width = tw + 'px'; tab.style.height = th + 'px'; } else { tab.style.width = ''; tab.style.height = ''; }
    tab.style.transform = 'translate(-50%, -50%) scale(' + tbs + ')';
    const tv = document.getElementById('tv-screen');
    const ts = Math.min(W / 1920, H / 1080);
    tv.style.transform = 'translate(' + (W - 1920 * ts) / 2 + 'px,' + (H - 1080 * ts) / 2 + 'px) scale(' + ts + ')';
  };

  const show = (name) => {
    if (!views.hasOwnProperty(name)) name = window.innerWidth < 700 ? 'phone' : 'desktop';
    current = name;
    for (const k in views) document.getElementById('view-' + k).classList.toggle('on', k === name);
    document.querySelectorAll('.seg a').forEach((a) => a.setAttribute('aria-current', a.dataset.view === name ? 'page' : 'false'));
    if (!views[name]) { const [cls, id, props] = appFor[name]; views[name] = FM.mount(cls, document.getElementById(id), props); }
    fit();
  };

  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  window.addEventListener('resize', fit);
  show(location.hash.slice(1));

  /* Arrow keys move focus on the TV app, like a remote's D-pad. */
  const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  document.addEventListener('keydown', (e) => {
    if (current !== 'tv' || !dirs[e.key]) return;
    const tag = (document.activeElement && document.activeElement.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const root = document.getElementById('tv-screen');
    const items = Array.from(root.querySelectorAll('button')).filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    if (!items.length) return;
    e.preventDefault();
    const from = root.contains(document.activeElement) ? document.activeElement : null;
    if (!from) { items[0].focus(); return; }
    const a = from.getBoundingClientRect(); const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    const [dx, dy] = dirs[e.key];
    let best = null, bestScore = Infinity;
    for (const b of items) {
      if (b === from) continue;
      const r = b.getBoundingClientRect(); const bx = r.left + r.width / 2, by = r.top + r.height / 2;
      const along = (bx - ax) * dx + (by - ay) * dy;
      if (along <= 4) continue;
      const across = Math.abs((bx - ax) * dy) + Math.abs((by - ay) * dx);
      const score = along + across * 2.5;
      if (score < bestScore) { bestScore = score; best = b; }
    }
    if (best) { best.focus(); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  });
}

/* When a PIN screen appears, put the cursor in its hidden PIN field so typing works right away. */
{
  const focusPin = () => {
    const el = document.querySelector('.view.on [data-pin]');
    if (el && document.activeElement !== el) el.focus({ preventScroll: true });
  };
  new MutationObserver(() => requestAnimationFrame(focusPin)).observe(document.querySelector('.stage'), { childList: true, subtree: true });
}
