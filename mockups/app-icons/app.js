{
const $ = id => document.getElementById(id);
const ICONS = [
  ['record', 'Record', 'Closest to today’s icon, with real depth'],
  ['note', 'Gold note', 'A solid gold note'],
  ['turntable', 'Turntable', 'A record playing under its arm'],
  ['cassette', 'Cassette', 'Your own tapes, your own music'],
  ['speaker', 'Speaker', 'One big speaker, very bold when small'],
  ['headphones', 'Headphones', 'Private listening'],
  ['faders', 'Faders', 'A mixing desk in neon'],
  ['radio', 'Radio', 'A friendly little radio'],
  ['tubes', 'Liquid levels', 'Sound levels as liquid, for “Fluid”'],
  ['piano', 'Piano', 'Three keys on red felt'],
  ['knob', 'Volume knob', 'Brushed metal with lit levels'],
  ['pick', 'Guitar pick', 'A pick with a sound wave cut in'],
];
const LOOKS = [['default', 'Default'], ['dark', 'Dark'], ['light', 'Light'], ['small', 'Minimal'], ['ocean', 'Ocean'], ['sunset', 'Sunset']];
const STRIPS = [['#ffffff', '#17181c'], ['#111215', '#f4f5f7'], ['#2f7df0', '#fff'], ['linear-gradient(100deg,#ffb88a,#e0588f 50%,#4a3fb5)', '#fff']];
const SIZES = [64, 48, 32, 24, 16];
const PLATFORMS = [
  ['Android', 'Changes the icon on your home screen. Some launchers take a few seconds, or need you to add the shortcut again.'],
  ['iPhone and iPad', 'Changes the icon on your Home Screen. iOS shows its own short message when it does.'],
  ['Mac', 'Changes the Dock icon while FluidMusic is open. Finder and a closed app’s Dock icon keep the default.'],
  ['Windows', 'Changes the window and taskbar icon while FluidMusic is open. The Start menu tile keeps the default.'],
  ['Linux', 'Changes the window icon, and the launcher icon on desktops that read your own app shortcuts.'],
  ['Web', 'Changes the browser tab’s icon. An installed web app keeps the icon it was installed with.'],
  ['TV', 'Can’t be changed on TV: Android TV shows a wide banner in place of the icon.'],
];
const NAV = [
  ['Profile', '#8583ff', '#4a47d8', '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'],
  ['Lock and decoy', '#b4b6bf', '#73757f', '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'],
  ['Playback', '#ff6b81', '#e3183f', '<path d="M8 5.5v13l10.500-6.500z" fill="#fff"/>'],
  ['Appearance', '#d98bff', '#9a35de', '<path d="M12 3.500a8.500 8.500 0 1 0 0 17c1.600 0 2-1 1.600-2.200-.6-1.700.4-2.800 2-2.800h2a3 3 0 0 0 3-3c0-5-3.900-9-8.600-9z"/><path d="M8 11h.01M11 7.500h.01M15.500 8.500h.01" stroke-width="2.800"/>'],
  ['Library and import', '#ffc04d', '#f08400', '<path d="M3.500 7.500a2 2 0 0 1 2-2H9l2 2.500h7.500a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'],
  ['Sync', '#4fb0ff', '#0a6df0', '<path d="M19.500 10A8 8 0 0 0 5 8M4.500 14A8 8 0 0 0 19 16M5 4v4h4M19 20v-4h-4"/>'],
  ['Backups', '#5fe08a', '#1da94a', '<path d="M12 3.500l7 2.500v5.500c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9V6z"/><path d="M9 12l2.200 2.200L15 10.500"/>'],
  ['Server', '#8e93a1', '#4c505c', '<rect x="4" y="5" width="16" height="6" rx="2"/><rect x="4" y="13" width="16" height="6" rx="2"/><path d="M8 8h.01M8 16h.01"/>'],
  ['About and updates', '#4fd6e8', '#0f94b8', '<circle cx="12" cy="12" r="8.500"/><path d="M12 11.500V16M12 8h.01"/>'],
];
const img = (k, look, px, alt = '') => `<img src="images/${k}-${look}.webp" alt="${alt}"${px ? ` style="width:${px}px;height:${px}px"` : ''}>`;
const KEY = 'fluidmusic-icon-likes';
let likes = [], cur = 'record', look = 'default', plat = 0;
try { likes = (JSON.parse(localStorage.getItem(KEY)) || []).filter(k => ICONS.some(i => i[0] === k)); } catch {}
const label = k => { const i = ICONS.findIndex(x => x[0] === k); return `${i + 1} ${ICONS[i][1]}`; };
const picked = () => ICONS.filter(i => likes.includes(i[0])).map(i => label(i[0])).join(', ');

$('grid').innerHTML = ICONS.map(([k, n, d], i) => `<div class="c" data-k="${k}"><button data-show="${k}">${img(k, 'default')}<b>${i + 1}. ${n}</b><small>${d}</small></button><button class="like" data-like="${k}" aria-label="Like ${n}"><svg viewBox="0 0 24 24"><path d="M12 20.300 4.300 12.800a5 5 0 0 1 7-7.100l.7.700.7-.7a5 5 0 0 1 7 7.100z"/></svg></button></div>`).join('');
$('dock').innerHTML = ICONS.map(([k, n]) => `<button data-show="${k}" aria-label="${n}">${img(k, 'default')}</button>`).join('');
$('nav').innerHTML = NAV.map(([n, a, b, p]) => `<div${n === 'Appearance' ? ' class="on"' : ''}><span class="tile" style="--a:${a};--b:${b}"><svg viewBox="0 0 24 24">${p}</svg></span>${n}</div>`).join('');

function draw() {
  const [, n, d] = ICONS.find(i => i[0] === cur);
  document.querySelectorAll('.c').forEach(c => c.classList.toggle('on', c.dataset.k === cur));
  document.querySelectorAll('.like').forEach(b => b.setAttribute('aria-pressed', likes.includes(b.dataset.like)));
  $('big').src = `images/${cur}-default.webp`; $('big').alt = n;
  $('name').textContent = `${ICONS.findIndex(i => i[0] === cur) + 1}. ${n}`; $('idea').textContent = d;
  $('looks').innerHTML = `<figure style="background:#111215;color:#f4f5f7">${img(cur, 'dark')}<br>Dark</figure><figure style="background:#d7dbe3;color:#17181c">${img(cur, 'light')}<br>Light</figure>`;
  $('strips').innerHTML = STRIPS.map(([bg, ink]) => `<div class="strip" style="background:${bg};color:${ink}">${SIZES.map(s => `<span>${img(cur, s > 32 ? 'default' : 'small', s)}${s}</span>`).join('')}</div>`).join('');
  $('opts').innerHTML = LOOKS.map(([l, t]) => `<button data-look="${l}" aria-pressed="${l === look}">${img(cur, l)}${t}</button>`).join('');
  $('plats').innerHTML = PLATFORMS.map(([t], i) => `<button data-plat="${i}" aria-pressed="${i === plat}">${t}</button>`).join('');
  $('platnote').textContent = PLATFORMS[plat][1];
  $('picks').textContent = likes.length ? `You like: ${picked()}` : 'No favourites yet';
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const { show, like, look: l, plat: p } = b.dataset;
  if (show) cur = show;
  if (like) { likes = likes.includes(like) ? likes.filter(k => k !== like) : [...likes, like]; try { localStorage.setItem(KEY, JSON.stringify(likes)); } catch {} }
  if (l) look = l;
  if (p) plat = +p;
  if (b.id === 'copy') {
    if (!likes.length) { $('picks').textContent = 'Tap a heart first, then copy.'; return; }
    navigator.clipboard.writeText(`Icon picks: ${picked()}`).then(() => { $('copy').textContent = 'Copied'; setTimeout(() => $('copy').textContent = 'Copy my picks', 1500); }, () => { $('picks').textContent = `Copy didn’t work. Your picks: ${picked()}`; });
    return;
  }
  const again = l ? `[data-look="${l}"]` : p ? `[data-plat="${p}"]` : null;
  draw();
  if (again) document.querySelector(again).focus();
});
draw();
}
