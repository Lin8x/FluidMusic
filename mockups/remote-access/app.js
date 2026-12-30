/* Reach from anywhere: mockup of the remote access, linking and device security screens.
   Plain JS, no framework. Everything shown is made up: example.com names, sample
   fingerprints, a sample pattern instead of a real QR code, example recovery words. */
{
const G = GUIDE;
const fill = (s) => String(s).replace(/\{apihost\}/g, G.apihost).replace(/\{host\}/g, G.host).replace(/\{target\}/g, G.target).replace(/\{homeIp\}/g, G.homeIp).replace(/\{app\}/g, G.app);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const M = (id) => G.methods.find((m) => m.id === id);

/* ---------- Icons ---------- */
const P = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/>',
  home: '<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 19h18"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="1.5"/><path d="M9 21h6"/>',
  tablet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/>',
  browser: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5h.01M9 6.5h.01"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  qr: '<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2"/>',
  wifi: '<path d="M5 12.5a10 10 0 0 1 14 0M8 15.5a6 6 0 0 1 8 0"/><circle cx="12" cy="19" r="1"/>',
  type: '<rect x="3" y="7" width="18" height="11" rx="2"/><path d="M7 11h.01M11 11h.01M15 11h.01M8 15h8"/>',
  pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  lib: '<path d="M4 4v16M9 4v16M14 4l5 16"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  radio: '<circle cx="12" cy="13" r="2"/><path d="M8 9a5.6 5.6 0 0 0 0 8M16 9a5.6 5.6 0 0 1 0 8M5 6a10 10 0 0 0 0 14M19 6a10 10 0 0 1 0 14"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'
};
const I = (n, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;
const FP = '<svg class="fp" viewBox="0 0 48 48" fill="none" stroke="#B8B7FF" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M14 18a11 11 0 0 1 20 0M11 25a13 13 0 0 1 26-3M17 36c-2-3-3-6-3-10a10 10 0 0 1 20 0v2M22 40c-2-4-3-8-3-14a5 5 0 0 1 10 0c0 5 1 8 3 11M24 26c0 6 2 11 6 15"/></svg>';

/* ---------- Made-up state ---------- */
const SRV = {
  active: [], progress: {}, strict: false, approveOn: 'any', restoreDays: 112, unlockAfter: '5 minutes',
  devices: [
    { id: 'a', n: 'Pocket phone', t: 'phone', kind: 'Android phone', path: 'Cloudflare', hw: 'Hardware-backed (StrongBox)', gate: 'Certificate gate', ok: true, by: 'Web UI, at setup', seen: 'Now' },
    { id: 'b', n: 'Studio laptop', t: 'laptop', kind: 'Desktop app', path: 'Home', hw: 'Hardware-backed (TPM)', gate: 'Certificate gate', ok: true, by: 'Pocket phone', seen: '4 minutes ago' },
    { id: 'c', n: 'Living room TV', t: 'tv', kind: 'Android TV', path: 'Home', hw: 'Hardware-backed (Keystore)', gate: 'Token gate', ok: true, by: 'Pocket phone', seen: 'Yesterday' },
    { id: 'd', n: 'Old tablet', t: 'tablet', kind: 'iPad', path: 'Offline', hw: 'Linked the old way', ok: false, by: 'Web UI', seen: '3 weeks ago' },
    { id: 'e', n: 'Browser on Studio laptop', t: 'browser', kind: 'Web UI', path: 'Home', hw: 'Passkey', ok: true, by: 'Signed in with a passkey', seen: 'Now' }
  ]
};
const SCN = { fail: false, away: true, webRemote: false, fault: 'none' };
const DEV = {
  web: { label: 'Web UI', client: false, me: 'e', chip: 'this computer\'s security chip' },
  desktop: { label: 'Desktop', client: true, me: 'b', chip: 'this computer\'s security chip (TPM or Secure Enclave)' },
  phone: { label: 'Phone', client: true, me: 'a', chip: 'this phone\'s security chip (StrongBox or Secure Enclave)' },
  tv: { label: 'Android TV', client: true, me: 'c', chip: 'this TV\'s Android Keystore' }
};
const SCREENS = {
  web: [['firstrun', 'First run: away from home?'], ['recovery', 'First setup: recovery words'], ['devices', 'Settings: Linked devices'], ['methods', 'Pick a method'], ['step', 'A guide step'], ['done', 'Method finished'], ['link', 'Link a device (QR)'], ['security', 'Security and recovery'], ['trouble', 'Troubleshooting']],
  desktop: [['unlock', 'Opening the app'], ['error', 'Connection error, Fix this'], ['devices', 'Settings: Linked devices'], ['guide', 'Reach from anywhere'], ['methods', 'Show me the steps here'], ['link', 'Link this device'], ['test', 'Test connection'], ['approve', 'Approve a new device'], ['security', 'Security and recovery'], ['trouble', 'Troubleshooting']],
  phone: null, tv: null
};
SCREENS.phone = SCREENS.desktop;
SCREENS.tv = [['unlock', 'Opening the app (PIN)'], ['error', 'Connection error, Fix this'], ['devices', 'Settings: Linked devices'], ['guide', 'Reach from anywhere'], ['methods', 'Show me the steps here'], ['link', 'Link this TV'], ['test', 'Test connection'], ['security', 'Security and recovery'], ['trouble', 'Troubleshooting']];

const fresh = (dev) => ({ scr: SCREENS[dev][0][0], stack: [], method: 'cloudflare', step: 0, checks: {}, inputs: {}, ro: dev !== 'web', failAt: null, snip: 'Caddy', link: { ph: dev === 'web' ? 'qr' : 'choose' }, qr: { shown: false, until: 0, used: false }, test: null, modal: null, renaming: null, rw: { ph: 'show' }, restore: null, approve: 'ask', unlock: 'locked', pin: '', trouble: {} });
const ST = {}; for (const k in DEV) ST[k] = fresh(k);
let cur = 'web';
let toastTimer = 0, tick = 0;

/* ---------- Small parts ---------- */
const B = (label, a, v = '', cls = '', extra = '') => `<button type="button" class="btn ${cls}" data-a="${a}" data-v="${esc(v)}" ${extra}>${label}</button>`;
const sw = (on, a, label) => `<button type="button" class="sw" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-a="${a}"></button>`;
const chipFor = (id) => `<span class="chip ok">${I('check')}${esc(short(id))}</span>`;
const short = (id) => ({ cloudflare: 'Cloudflare', pangolin: 'Pangolin', domain: 'Own domain', other: 'Other tunnel', vpn: 'VPN', home: 'Home only' }[id]);
const remote = () => SRV.active.filter((m) => m !== 'home');
const copyRow = (k, v, block) => block
  ? `<div class="k mut sm" style="margin-top:.6em">${esc(k)}</div><div class="pre"><pre><code>${esc(fill(v))}</code></pre>${B(I('copy') + 'Copy', 'copy', fill(v), 'sm')}</div>`
  : `<div class="copy"><div><div class="k">${esc(k)}</div><code>${esc(fill(v))}</code></div>${B(I('copy') + 'Copy', 'copy', fill(v), 'sm')}</div>`;
const sampleFp = (seed) => { let x = seed * 2654435761 >>> 0; const out = []; for (let i = 0; i < 8; i++) { x = (x * 1103515245 + 12345) >>> 0; out.push(((x >>> 16) & 255).toString(16).toUpperCase().padStart(2, '0')); } return out.join(':'); };

function statusCard(st) {
  const act = SRV.active;
  const chips = act.length ? act.map(chipFor).join(' ') : '<span class="chip warn">Not set up</span>';
  const web = cur === 'web';
  return `<div class="card"><div class="rowf" style="align-items:flex-start"><span class="tile ${act.length ? 'ok' : 'warn'}">${I('globe')}</span>
    <div style="flex:1;min-width:12em"><div style="font-weight:700;font-size:1.05em">Reach ${G.app} from anywhere</div>
    <div class="rowf" style="gap:.4em;margin-top:.4em"><span class="mut sm">Away from home:</span> ${chips}</div>
    <div class="mut sm" style="margin-top:.45em;line-height:1.45">${act.length ? 'Devices try your home network first, then each address in order, and fall back automatically.' : 'Linked devices only connect on your home network right now.'}</div></div></div>
    <div class="rowf" style="margin-top:1em">${web
      ? B(act.length ? 'Add another method' : 'Set up now', 'go', 'methods', 'pri') + (SRV.active.length ? B('Remove a method', 'toast', 'Pick a method to stop using. Devices keep working on the others, without re-linking.') : '')
      : B('Reach from anywhere', 'go', 'guide', 'pri') + B(I('pulse') + 'Test connection', 'go', 'test')}
      ${B(I('help') + 'Troubleshooting', 'go', 'trouble', 'ghost')}</div></div>`;
}

function devRow(d) {
  const me = DEV[cur].me === d.id;
  const st = ST[cur];
  const name = st.renaming === d.id
    ? `<span class="rowf" style="gap:.4em"><input aria-label="Device name" data-in="rename" value="${esc(d.n)}" style="background:#222226;border:1px solid #5E5CE6;border-radius:.4em;height:2.1em;padding:0 .5em;font-size:max(16px,.95em)">${B('Save', 'renameSave', d.id, 'sm pri')}</span>`
    : `<span style="font-weight:700">${esc(d.n)}</span>${me ? ' <span class="chip acc">This device</span>' : ''}`;
  const hw = d.ok ? `<span class="chip ok">${I('shield')}${esc(d.hw)}</span>` : `<span class="chip warn">${I('warn')}${esc(d.hw)}</span>`;
  const path = d.path === 'Offline' ? '<span class="chip">Offline</span>' : `<span class="chip acc">Now via ${esc(d.path)}</span>`;
  return `<div class="dev"><span class="tile">${I(d.t)}</span>
    <div><div>${name}</div><div class="mut sm" style="margin-top:.15em">${esc(d.kind)} · approved by ${esc(d.by)} · last seen ${esc(d.seen)}</div>
    <div class="meta">${path} ${hw}${SRV.active.includes('cloudflare') && d.gate ? ` <span class="chip" title="${d.gate === 'Token gate' ? 'This device can\'t present a hardware-held client certificate, so it uses its own Access service token' : 'Client certificate from this device\'s hardware key'}">${I('lock')}${d.gate}</span>` : ''}</div>
    ${d.ok ? '' : `<div class="callout warn sm" style="margin:.6em 0 0">${I('warn')}<span>Keeps working as before. Re-link it to move its keys into its security chip.</span></div>`}</div>
    <div class="acts">${d.ok ? '' : B('Re-link for hardware security', 'go', 'link', 'sm pri')}${B('Rename', 'rename', d.id, 'sm')}${me ? '' : B('Remove', 'risky', 'remove:' + d.id, 'sm dan') + B('Lost device', 'risky', 'lost:' + d.id, 'sm dan')}</div></div>`;
}

/* An original, generic illustration: a made-up dashboard with the place to click ringed. No real product's look. */
function illo(s) {
  const nav = s.illo.nav, hi = s.illo.hi;
  const navs = nav.map((n, i) => `<rect x="14" y="${54 + i * 30}" width="112" height="24" rx="6" fill="${i === hi ? '#5E5CE6' : 'transparent'}"/><text x="24" y="${70 + i * 30}" font-size="11" fill="${i === hi ? '#FFFFFF' : '#A1A1A8'}" font-family="Inter,system-ui">${esc(n)}</text>`).join('');
  return `<figure class="illo" style="margin:0"><svg viewBox="0 0 420 260" role="img" aria-label="Where to click: ${esc(nav[hi])}, then ${esc(s.illo.btn)}">
    <rect width="420" height="260" fill="#16161A"/><rect width="420" height="30" fill="#1F1F24"/>
    <circle cx="16" cy="15" r="4" fill="#3A3A40"/><circle cx="30" cy="15" r="4" fill="#3A3A40"/><circle cx="44" cy="15" r="4" fill="#3A3A40"/>
    <rect x="120" y="8" width="180" height="14" rx="7" fill="#2A2A30"/>
    <rect x="0" y="30" width="140" height="230" fill="#1B1B20"/>${navs}
    <text x="160" y="64" font-size="15" font-weight="700" fill="#F5F5F7" font-family="Inter,system-ui">${esc(nav[hi])}</text>
    <rect x="160" y="78" width="150" height="8" rx="4" fill="#2C2C33"/><rect x="160" y="94" width="110" height="8" rx="4" fill="#2C2C33"/>
    <rect x="160" y="120" width="240" height="40" rx="8" fill="#1F1F24" stroke="#2C2C33"/>
    <text x="172" y="144" font-size="11" fill="#8E8E93" font-family="Inter,system-ui">${esc(fill(s.illo.field))}</text>
    <rect x="160" y="178" width="${Math.min(220, 40 + s.illo.btn.length * 6.6)}" height="32" rx="8" fill="#F5F5F7"/>
    <text x="174" y="198" font-size="12" font-weight="700" fill="#141416" font-family="Inter,system-ui">${esc(s.illo.btn)}</text>
    <circle cx="${170 + Math.min(200, s.illo.btn.length * 6.6)}" cy="194" r="26" fill="none" stroke="#FFB340" stroke-width="2.5"><animate attributeName="r" values="22;28;22" dur="2s" repeatCount="indefinite"/></circle>
    <circle cx="70" cy="${66 + hi * 30}" r="0"/>
    <path d="M128 ${66 + hi * 30} q20 0 28 -2" stroke="#FFB340" stroke-width="2" fill="none" stroke-dasharray="4 3"/>
  </svg><figcaption>Drawing for this guide, not a screenshot. ${esc(nav[hi])}, then ${esc(s.illo.btn)}.</figcaption></figure>`;
}

/* A sample pattern in the shape of a QR code. It encodes nothing. */
function qrSvg() {
  let x = 7, cells = '';
  const finder = (cx, cy) => `<rect x="${cx}" y="${cy}" width="7" height="7" fill="#141416"/><rect x="${cx + 1}" y="${cy + 1}" width="5" height="5" fill="#FFF"/><rect x="${cx + 2}" y="${cy + 2}" width="3" height="3" fill="#141416"/>`;
  for (let r = 0; r < 29; r++) for (let c = 0; c < 29; c++) {
    if ((r < 8 && c < 8) || (r < 8 && c > 20) || (r > 20 && c < 8)) continue;
    x = (x * 1103515245 + 12345) >>> 0;
    if ((x >>> 17) & 1) cells += `<rect x="${c}" y="${r}" width="1" height="1"/>`;
  }
  return `<svg viewBox="-2 -2 33 33" width="86%" height="86%" role="img" aria-label="Sample pattern, not a real code"><g fill="#141416">${cells}</g>${finder(0, 0)}${finder(22, 0)}${finder(0, 22)}</svg>`;
}

/* ---------- Screens ---------- */
const S = {};

S.firstrun = (st) => ({ title: 'Welcome', bare: true, body: `
  <div style="display:grid;place-items:center;min-height:100%;padding:2em 1em"><div class="card" style="max-width:34em;padding:2em">
    <span class="tile acc" style="width:3.4em;height:3.4em;margin-bottom:1em">${I('globe')}</span>
    <div class="h1">Want to use ${G.app} away from home?</div>
    <p class="lead">Your phone, laptop and TV can reach this server from anywhere, without a VPN or a login screen in each app. The guide takes about 10 minutes and you can stop halfway.</p>
    <div class="callout info sm">${I('lock')}<span>${G.app} protects itself whatever you pick. The service in the middle only carries encrypted traffic and can't read, change or pretend to be your server.</span></div>
    <div class="rowf" style="margin-top:1.4em">${B('Set up now', 'go', 'methods', 'pri')}${B('Later', 'goRoot', 'devices')}</div>
    <p class="mut sm" style="margin:1em 0 0">You'll find it later in Settings, Linked devices, Reach from anywhere.</p>
  </div></div>` });

S.recovery = (st) => {
  const words = ['amber', 'harbor', 'violin', 'tunnel', 'meadow', 'copper', 'lantern', 'orbit', 'pepper', 'glacier', 'saddle', 'velvet', 'thistle', 'marble', 'echo', 'cobalt', 'raven', 'juniper', 'sparrow', 'canvas', 'ripple', 'fable', 'quarry', 'willow'];
  if (st.rw.ph === 'show') return { title: 'Recovery words', body: `<div class="in">
    <div class="h1">Write down your recovery words</div>
    <p class="lead">These 24 words bring back your personal root key, the key that approves every device of yours. They're shown once. Write them on paper, in order, and keep them somewhere safe.</p>
    <div class="words">${words.map((w) => `<span>${w}</span>`).join('')}</div>
    <p class="mut sm">Example words for this mockup. The real app makes new ones from the standard word list.</p>
    <div class="callout warn">${I('warn')}<span>Lost recovery words and all devices means lost data. Nobody can reset this, not even the server's owner.</span></div>
    <div class="foot"><span class="sp"></span>${B('I wrote them down', 'rw', 'verify', 'pri')}</div></div>` };
  if (st.rw.ph === 'verify') return { title: 'Recovery words', body: `<div class="in">
    <div class="h1">Check your copy</div>
    <p class="lead">Type these three words from what you wrote down.</p>
    ${[4, 11, 19].map((n) => `<label class="fld" style="max-width:22em"><span>Word ${n}</span><input data-in="w${n}" value="${esc(st.inputs['w' + n] || '')}" autocomplete="off"></label>`).join('')}
    ${st.rw.err ? `<div class="callout bad">${I('x')}<span>Word 11 doesn't match. Check your copy; the words are back on the previous screen.</span></div>` : ''}
    <div class="foot">${B('Show the words again', 'rw', 'show')}${B('Fill from my notes (mockup)', 'rwFill', '', 'ghost')}<span class="sp"></span>${B('Check', 'rw', 'check', 'pri')}</div></div>` };
  return { title: 'Recovery words', body: `<div class="in">
    <div class="h1">Your personal root key is ready</div>
    <div class="card"><div class="keyln">${I('check')}<span>Recovery words checked</span></div><div class="keyln">${I('key')}<span>Root key signs with SLH-DSA and Ed25519 together</span></div><div class="keyln">${I('lock')}<span>Sealed by ${DEV[cur].chip}, only unsealed to approve a device or rotate keys</span></div></div>
    <div class="foot"><span class="sp"></span>${B('Next', 'goRoot', 'firstrun', 'pri')}</div></div>` };
};

S.devices = (st) => ({ title: 'Linked devices', body: `<div class="in">
  ${cur === 'tv' || cur === 'phone' ? '' : '<div class="h1">Linked devices</div>'}
  <p class="lead">Every device here has its own keys, approved with your personal root key. ${cur === 'web' ? 'Removing one cuts it off at once and rotates the keys it could reach.' : 'You can remove any device from any other one.'}</p>
  ${statusCard(st)}
  <div class="rowf" style="margin:1.6em 0 .4em"><div class="h2" style="margin:0;flex:1">Devices (${SRV.devices.length})</div>
  ${cur === 'web' ? B(I('qr') + 'Link a device', 'go', 'link', 'pri') : ''}${B('Remove all', 'risky', 'removeall', 'dan')}</div>
  <div class="card" style="padding-block:.2em">${SRV.devices.map(devRow).join('')}</div>
  <p class="mut sm">Removed devices go to a 7-day undo list. When a device is removed from away from home, every linked device is told.</p></div>` });

S.methods = (st) => {
  const ro = st.ro;
  const cards = G.methods.map((m) => {
    const on = SRV.active.includes(m.id), prog = SRV.progress[m.id];
    return `<div class="mcard"><div class="rowf" style="justify-content:space-between"><span style="font-weight:700">${esc(m.name)}</span>${m.badge ? `<span class="chip">${esc(m.badge)}</span>` : ''}</div>
    <div class="mut sm">${esc(m.sub)}</div>
    <dl><dt>Setup</dt><dd>${esc(m.effort)}</dd><dt>Cost</dt><dd>${esc(m.cost)}</dd><dt>Open ports</dt><dd>${esc(m.ports)}</dd></dl>
    <div class="sees"><b style="color:#D1D1D6">Who can see what:</b> ${esc(m.sees)}</div>
    ${on ? `<span class="chip ok" style="align-self:flex-start">${I('check')}Set up</span>` : B(prog ? `Continue at step ${prog + 1}` : (ro ? 'Show the steps' : 'Choose'), 'pick', m.id, prog ? 'pri' : '')}</div>`;
  }).join('');
  return { title: 'Reach from anywhere', body: `<div class="in">
    <div class="h1">${ro ? 'The steps, read-only' : `Reach ${G.app} from anywhere`}</div>
    <p class="lead">${ro ? 'These steps are done on your server. Read them here, then open the server\'s setup at home to paste values and check each step.' : 'Pick how your devices reach this server when you\'re away. Each option is fully supported, and you can add another later.'}</p>
    <div class="mgrid">${cards}</div>
    <div class="callout info sm">${I('lock')}<span>Whatever you pick, the service in the middle only carries encrypted traffic. It can see that you connected, when, from where and how much, but it can't read, change or pretend to be your server. Switching later never means re-linking devices.</span></div></div>` };
};

S.step = (st) => {
  const m = M(st.method);
  if (m.id === 'home') return S.done(st);
  const s = m.steps[st.step], n = m.steps.length, key = m.id + st.step, ck = st.checks[key];
  const ro = st.ro, last = st.step === n - 1;
  const prog = m.steps.map((_, i) => `<i class="${i < st.step ? 'done' : i === st.step ? 'now' : ''}"></i>`).join('');
  let res = '';
  if (ck && ck.state === 'run') res = `<div class="res run" role="status">${fill(s.run.slice(0, ck.n + 1).map((r, i) => `<div class="ln">${i < ck.n ? I('check') : '<span class="spin"></span>'}${esc(fill(r))}</div>`).join(''))}</div>`;
  else if (ck && ck.state === 'ok') res = `<div class="res ok" role="status"><div class="ln">${I('check')}<b>${esc(fill(s.ok))}</b></div></div>`;
  else if (ck && ck.state === 'bad') res = `<div class="res bad" role="status"><div class="ln">${I('x')}<b>${esc(fill(s.fail))}</b></div></div>`;
  const snippets = s.snippets ? `<div class="segc" role="group" aria-label="Reverse proxy" style="margin-top:.6em">${Object.keys(G.snippets).map((k) => `<button type="button" data-a="snip" data-v="${k}" aria-pressed="${st.snip === k}">${k}</button>`).join('')}</div>${copyRow(st.snip + ' config', G.snippets[st.snip], true)}` : '';
  const extra = m.extra && last ? `<details class="card" style="margin-top:1em"><summary style="cursor:pointer;font-weight:600">${esc(m.extra.t)}</summary><p class="mut sm">Run the server side on your VPS as its docs say, then use one of these here.</p>${copyRow('frp', m.extra.frp, true)}${copyRow('rathole', m.extra.rathole, true)}</details>` : '';
  const failNote = st.failAt === key ? `<div class="callout bad">${I('warn')}<span><b>This step failed on your last connection.</b> ${st.step === 2 && m.id === 'cloudflare' ? 'The gate asked this device for a login.' : short(m.id) + " didn't answer."} Fix it on the server, then run Test connection again.</span></div>` : '';
  const left = `
    ${failNote}
    <div class="rowf" style="gap:.5em"><span class="chip acc">Step ${st.step + 1}</span>${s.optional ? '<span class="chip">Optional</span>' : ''}</div>
    <div class="h1" style="margin-top:.4em">${esc(fill(s.t))}</div>
    <p style="line-height:1.55;margin:.2em 0 .6em;color:#D1D1D6">${esc(fill(s.d))}</p>
    ${s.warn ? `<div class="callout warn">${I('warn')}<span>${esc(s.warn)}</span></div>` : ''}
    ${s.input ? (ro ? `<div class="callout info sm">${I('home')}<span>You'll paste the ${esc(s.input.label.toLowerCase())} on the server, not here.</span></div>` : `<label class="fld"><span>${esc(s.input.label)}</span><input data-in="${key}" placeholder="${esc(s.input.ph)}" value="${esc(st.inputs[key] || '')}" autocomplete="off"></label>`) : ''}
    ${(s.copy || []).map((c) => copyRow(c.k, c.v, c.block)).join('')}
    ${s.note ? `<div class="callout info sm">${I('help')}<span>${esc(fill(s.note))}</span></div>` : ''}
    ${snippets}
    <div class="rowf" style="margin-top:1em">${m.dash || s.link ? B(I('ext') + esc(s.link || m.dash), 'toast', `Opens ${s.link ? 'the docs' : 'the provider\'s dashboard'} in a new tab.`) : ''}${ro ? '' : B(I('pulse') + 'Check this step', 'check', key, 'pri')}</div>
    ${res}${extra}`;
  return { title: m.name, body: `<div class="in">
    <div class="rowf" style="justify-content:space-between"><span class="mut sm">${esc(m.name)} · Step ${st.step + 1} of ${n}</span>${ro ? '<span class="chip">Read-only</span>' : '<span class="mut sm">Progress is saved</span>'}</div>
    <div class="prog" aria-hidden="true">${prog}</div>
    <div class="steplay"><div>${left}</div><div>${illo(s)}</div></div>
    <div class="foot">${B(I('back') + 'Back', 'stepNav', '-1')}${ro ? '' : B('Save and leave', 'saveLeave', '', 'ghost')}<span class="sp"></span>
      ${s.optional && !ro ? B('Skip', 'stepNav', '1') : ''}${B(last ? (ro ? 'Done' : 'Finish') : 'Next', 'stepNav', '1', 'pri')}</div></div>` };
};

S.done = (st) => {
  const m = M(st.method), home = m.id === 'home';
  return { title: m.name, body: `<div class="in" style="text-align:center;padding-top:2em">
    <span class="tile ${home ? 'acc' : 'ok'}" style="width:4em;height:4em;border-radius:50%;margin:0 auto 1em">${I(home ? 'home' : 'check')}</span>
    <div class="h1">${home ? 'Home only' : `Away from home: ${esc(m.name)} ✓`}</div>
    <p class="lead" style="margin-inline:auto">${home ? 'Nothing to set up. Away from home, devices play what they\'ve downloaded, and sync, streaming and new downloads wait until you\'re back on your home network.' : `Devices try your home network first, then ${esc(G.host)}, and fall back automatically. ${esc(m.sees)}`}</p>
    <div class="rowf" style="justify-content:center">${home ? '' : B(I('qr') + 'Link a device now', 'go', 'link', 'pri')}${B('Add another method', 'go', 'methods')}${B('Back to Linked devices', 'goRoot', 'devices', 'ghost')}</div></div>` };
};

S.link = (st) => cur === 'web' ? linkWeb(st) : linkClient(st);

function linkWeb(st) {
  const L = st.link;
  if (L.ph === 'match') return { title: 'Link a device', body: `<div class="in" style="text-align:center;padding-top:1.5em">
    <div class="mut">A new device wants to link</div><div class="h1" style="margin:.3em 0">Kitchen tablet · Android tablet</div>
    <p class="lead" style="margin-inline:auto">Check that the same code shows on the new device.</p>
    <div class="code">482 913</div>
    <div class="callout info sm" style="text-align:left;max-width:34em;margin:1.2em auto">${I('key')}<span>Approving signs its device key with your personal root key. It made its keys in its own security chip; they never leave it.</span></div>
    <div class="rowf" style="justify-content:center">${B('Approve', 'risky', 'approveLink', 'pri')}${B("Codes don't match", 'linkPh', 'denied', 'dan')}</div></div>` };
  if (L.ph === 'done' || L.ph === 'denied') return { title: 'Link a device', body: `<div class="in" style="text-align:center;padding-top:2em">
    <span class="tile ${L.ph === 'done' ? 'ok' : 'bad'}" style="width:4em;height:4em;border-radius:50%;margin:0 auto 1em">${I(L.ph === 'done' ? 'check' : 'x')}</span>
    <div class="h1">${L.ph === 'done' ? 'Kitchen tablet is linked' : 'Linking stopped'}</div>
    <p class="lead" style="margin-inline:auto">${L.ph === 'done' ? 'Its keys are signed by your personal root key and it\'s hardware-backed. Every linked device was told.' : 'The code is used up and nothing was linked. If you didn\'t start this, someone may have seen the code.'}</p>
    ${B('Back to Linked devices', 'goRoot', 'devices', 'pri')}</div>` };
  const left = Math.max(0, Math.ceil((st.qr.until - Date.now()) / 1000));
  const mm = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const r = remote();
  const shown = st.qr.shown && left > 0;
  return { title: 'Link a device', body: `<div class="in">
    <div class="h1">Link a device</div>
    <p class="lead">On the new device, open ${G.app} and choose Scan QR code, Find nearby or Type it in.</p>
    ${r.length ? '' : `<div class="callout warn">${I('home')}<span style="flex:1">This device will only connect at home. Set up remote access?</span>${B('Set up', 'go', 'methods', 'sm')}</div>`}
    <div class="steplay"><div style="display:flex;flex-direction:column;align-items:flex-start;gap:.8em">
      <button type="button" class="qr ${shown ? '' : 'hid'}" data-a="qrShow" aria-label="${shown ? 'Link code' : 'Show the link code'}">${qrSvg()}${shown ? '' : '<span class="cover">Tap to show</span>'}</button>
      <div class="mut sm" id="qrtime" aria-live="polite">${shown ? `Single use. Expires in ${mm}.` : (st.qr.until && left === 0 ? 'That code expired. Tap to make a new one.' : 'Hidden until you tap it, so nobody nearby can copy it. Single use, 10 minutes.')}</div>
      <div class="mut sm">Sample pattern for this mockup. It encodes nothing.</div>
      ${shown ? `<div class="copy" style="width:100%"><div><div class="k">Or type it in</div><code>FLUID-7K3M-Q9TX-2PWD</code></div></div>${B('Simulate: a tablet scans it', 'linkPh', 'match', 'pri')}` : ''}
    </div><div class="card"><div style="font-weight:700;margin-bottom:.5em">What's in this code</div>
      <div class="lrow"><span>${I('home')}</span><div><div class="t">Addresses</div><div class="d">Home ${esc(G.lanAddr)}${r.map((m) => `<br>${short(m)}: https://${m === 'cloudflare' ? G.apihost : m === 'vpn' ? '100.64.0.7' : G.host}`).join('')}</div></div></div>
      <div class="lrow"><span>${I('lock')}</span><div><div class="t">TLS certificate fingerprint</div><div class="d"><code>${sampleFp(3)}…</code></div></div></div>
      <div class="lrow"><span>${I('shield')}</span><div><div class="t">Server identity key fingerprint</div><div class="d"><code>${sampleFp(9)}…</code><br>ML-DSA-87 with Ed25519</div></div></div>
      <div class="lrow"><span>${I('key')}</span><div><div class="t">Pairing code</div><div class="d">Single use, 10 minutes</div></div></div>
      <div class="lrow"><span>${I('link')}</span><div><div class="t">Gate credential</div><div class="d">${SRV.active.includes('cloudflare') ? 'None needed in the code: the new device makes a key in its security chip and a signing request, and the server returns its own client certificate. Devices that can\'t hold one get their own service token.' : 'None (no gate set up)'}</div></div></div>
      <div class="mut sm" style="margin-top:.6em">Sample fingerprints.</div></div></div></div>` };
}

function linkClient(st) {
  const L = st.link, tv = cur === 'tv';
  if (L.ph === 'choose') return { title: tv ? 'Link this TV' : 'Link this device', body: `<div class="in">
    ${tv ? '' : '<div class="h1">Link to your server</div>'}
    <p class="lead">At home, open the server's web page, go to Settings, Linked devices, Link a device. Then pick how to read its code.</p>
    <div class="stack">
      ${B(I('qr') + 'Scan QR code', 'linkPh', 'scan', 'wide' + (tv ? '' : ' pri'), tv ? 'disabled aria-describedby="nocam"' : '')}
      ${tv ? '<div class="mut sm" id="nocam" style="text-align:center">This TV has no camera.</div>' : ''}
      ${B(I('wifi') + 'Find nearby', 'linkPh', 'nearby', 'wide' + (tv ? ' pri' : ''))}
      ${B(I('type') + 'Type it in', 'linkPh', 'type', 'wide')}
    </div></div>` };
  if (L.ph === 'scan') return { title: 'Scan QR code', body: `<div class="in" style="text-align:center"><div class="view" aria-label="Camera view"></div>
    <p class="lead" style="margin-inline:auto">Point at the code on the server's Link a device page. Tap it there first to show it.</p>${B('Simulate a scan', 'linkPh', 'keys', 'pri')}</div>` };
  if (L.ph === 'nearby') return { title: 'Find nearby', body: `<div class="in"><p class="lead">Servers on this network:</p>
    <div class="card"><div class="lrow"><span class="tile acc">${I('music')}</span><div style="flex:1"><div class="t">${G.app} on home-server</div><div class="d">192.168.1.20</div></div>${B('Use', 'linkPh', 'type', 'pri sm')}</div></div>
    <p class="mut sm">Then type the code shown under the QR code on the server's page.</p></div>` };
  if (L.ph === 'type') return { title: 'Type it in', body: `<div class="in">
    <label class="fld"><span>Server address</span><input data-in="addr" value="${esc(st.inputs.addr || G.lanAddr)}"></label>
    <label class="fld"><span>Code from the server's page</span><input data-in="code" placeholder="FLUID-XXXX-XXXX-XXXX" value="${esc(st.inputs.code || '')}"></label>
    ${B('Link', 'linkPh', 'keys', 'pri')}</div>` };
  if (L.ph === 'keys') {
    const done = L.k || 0;
    const items = [`Device key, made inside ${tv ? 'the Android Keystore' : 'the security chip'}`, tv ? 'Presence key, unlocked with your app PIN' : 'Presence key, unlocked with fingerprint or device PIN', ...(SRV.active.includes('cloudflare') ? [tv ? 'Cloudflare service token for this TV (no hardware client certificate on this TV)' : 'Client certificate for Cloudflare, from a signing request; the private key stays in the chip'] : []), 'Checking the server identity key against the code', 'Starting the encrypted channel (X25519 with ML-KEM-1024)'];
    return { title: 'Linking', body: `<div class="in" style="max-width:34em;margin:0 auto;padding-top:1em">
      <div class="h1" style="font-size:1.35em">Creating this device's security keys…</div>
      <div class="card">${items.map((t, i) => `<div class="keyln">${i < done ? `<span class="mark-ok">${I('check')}</span>` : i === done ? '<span class="spin"></span>' : `<span class="mark-skip">${I('lock')}</span>`}<span class="${i > done ? 'mut' : ''}">${t}</span></div>`).join('')}</div>
      <p class="mut sm">The keys never leave this device. The server only keeps the public half.</p></div>` };
  }
  if (L.ph === 'match') return { title: 'Linking', body: `<div class="in" style="text-align:center;padding-top:1em">
    <div class="mut">Match code</div><div class="code" style="margin:.2em 0 .4em">482 913</div>
    <p class="lead" style="margin-inline:auto">Check that the same code shows on the server's page or your other device, then approve it there${tv ? '' : ' with your fingerprint'}.</p>
    <div class="card" style="max-width:30em;margin:0 auto;text-align:left"><div class="keyln"><span class="spin"></span><span>Waiting for approval on Pocket phone or the web UI…</span></div></div>
    <div style="margin-top:1.2em">${B('Simulate approval', 'linkPh', 'done', 'pri')}</div></div>` };
  const r = remote();
  return { title: 'Linked', body: `<div class="in" style="text-align:center;padding-top:1em">
    <span class="tile ok" style="width:4em;height:4em;border-radius:50%;margin:0 auto 1em">${I('check')}</span>
    <div class="h1">This ${tv ? 'TV' : 'device'} is linked</div>
    <p class="lead" style="margin-inline:auto">Its keys are signed by your personal root key and kept in ${tv ? 'the Android Keystore' : 'its security chip'}.</p>
    ${r.length ? `<div class="rowf" style="justify-content:center;margin-bottom:1em"><span class="mut">Away from home:</span>${r.map(chipFor).join(' ')}</div>` : `<div class="callout warn" style="text-align:left;max-width:34em;margin:0 auto 1em">${I('home')}<span>This ${tv ? 'TV' : 'device'} will only connect at home. Set up remote access?</span></div>`}
    <div class="rowf" style="justify-content:center">${r.length ? '' : B('Set up remote access', 'go', 'guide', 'pri')}${B(I('pulse') + 'Test connection', 'go', 'test', r.length ? 'pri' : '')}${B(r.length ? 'Done' : 'Not now', 'goRoot', 'devices', 'ghost')}</div></div>` };
}

S.guide = (st) => {
  const atHome = !SCN.away;
  return { title: 'Reach from anywhere', body: `<div class="in">
    ${cur === 'tv' || cur === 'phone' ? '' : `<div class="h1">Reach ${G.app} from anywhere</div>`}
    <p class="lead">Remote access is set up once, on your server. This ${cur === 'tv' ? 'TV' : 'device'} then uses it on its own: no VPN needed, and no login screen in the app.</p>
    <div class="card"><div class="rowf"><span class="mut">Away from home:</span>${SRV.active.length ? SRV.active.map(chipFor).join(' ') : '<span class="chip warn">Not set up</span>'}</div></div>
    <div class="h2">What's needed</div>
    <div class="card"><div class="lrow"><span>${I('globe')}</span><div><div class="t">One way in from outside</div><div class="d">Cloudflare Tunnel, your own tunnel on a VPS, your own domain, another hosted tunnel, or a VPN.</div></div></div>
    <div class="lrow"><span>${I('home')}</span><div><div class="t">About 10 to 30 minutes on the server's web page</div><div class="d">Every step has Copy buttons with your server's values and a Check button.</div></div></div>
    <div class="lrow"><span>${I('lock')}</span><div><div class="t">Nothing to change on this ${cur === 'tv' ? 'TV' : 'device'}</div><div class="d">Linked devices pick up new addresses by themselves, and keep working if you switch providers.</div></div></div></div>
    <div class="stack" style="margin-top:1.2em;max-width:30em">
      ${B(I('ext') + "Open the server's setup", 'toast', atHome ? `Opens ${G.lanAddr}/settings/remote in your browser.` : "You're away from home. The server's setup opens on your home network.", 'pri wide', atHome ? '' : '')}
      <div class="mut sm">${atHome ? `Opens ${esc(G.lanAddr)} in your browser.` : 'Works at home: the setup page is only on your home network until remote access is set up.'}</div>
      ${B('Show me the steps here', 'go', 'methods', 'wide')}</div></div>` };
};

function testRows() {
  const f = SCN.fault, rows = [], r = remote();
  let dead = false;
  const add = (l, state, v, fix) => rows.push({ l, state: dead && state !== 'info' ? 'skip' : state, v: dead && state !== 'info' ? 'Skipped' : v, fix: dead ? null : fix });
  add('Home network', SCN.away ? 'info' : 'ok', SCN.away ? "Not found. You're away from home, so that's expected." : 'Found at 192.168.1.20');
  if (!r.length) { add('Away from home', SCN.away ? 'bad' : 'info', 'Not set up. This device only connects at home.', SCN.away ? 'guide' : null); if (SCN.away) dead = true; }
  r.forEach((m, i) => {
    const off = f === 'offline' && i === 0;
    add(`${m === 'cloudflare' ? G.apihost : m === 'vpn' ? '100.64.0.7' : G.host} (${short(m)})`, off ? 'bad' : 'ok', off ? `${short(m)} is offline, check the server` : 'Reachable', off ? 'step:' + m : null);
  });
  if (f === 'offline' && r.length === 1 && SCN.away) dead = true;
  add('Secure connection', f === 'cert' ? 'bad' : 'ok', f === 'cert' ? 'Certificate changed; link this device again' : 'TLS 1.3, certificate pinned', f === 'cert' ? 'link' : null);
  if (f === 'cert') dead = true;
  add('Server identity', f === 'notyours' ? 'bad' : 'ok', f === 'notyours' ? "This isn't your server. Don't continue; link again at home" : 'Matches your server', f === 'notyours' ? 'link' : null);
  if (f === 'notyours') dead = true;
  const gated = SRV.active.includes('cloudflare') && SCN.away;
  add('Gate', f === 'gate' ? 'bad' : gated ? 'ok' : 'info', f === 'gate' ? 'Cloudflare is asking for a login; check its rule for apps (the apps hostname should use client certificates, not Access)' : gated ? (cur === 'tv' ? 'Passed (Cloudflare, Token gate)' : 'Passed (Cloudflare, client certificate)') : 'Not used', f === 'gate' ? 'gate' : null);
  if (f === 'gate') dead = true;
  add("This device's key", f === 'removed' ? 'bad' : 'ok', f === 'removed' ? 'This device was removed. Link it again' : 'Accepted (hardware-backed)', f === 'removed' ? 'link' : null);
  if (f === 'removed') dead = true;
  add('Encrypted channel', 'ok', 'Post-quantum hybrid ✓ (X25519 with ML-KEM-1024)');
  add('Sync', 'ok', 'Working. Last synced just now.');
  const path = SCN.away ? (r.filter((m, i) => !(f === 'offline' && i === 0))[0]) : 'Home';
  add('Path in use', path ? 'info' : 'bad', path ? (path === 'Home' ? 'Home' : short(path)) : 'None');
  return rows;
}

S.test = (st) => {
  const rows = testRows(), shown = st.test == null ? rows.length : st.test;
  const mk = { ok: `<span class="mark-ok">${I('check')}</span>`, bad: `<span class="mark-bad">${I('x')}</span>`, skip: '<span class="mark-skip">–</span>', info: `<span class="mark-info">•</span>` };
  const bad = rows.some((r) => r.state === 'bad');
  return { title: 'Test connection', body: `<div class="in">
    ${cur === 'tv' || cur === 'phone' ? '' : '<div class="h1">Test connection</div>'}
    <p class="lead">Checks each step from this ${cur === 'tv' ? 'TV' : 'device'} to your server, in order.</p>
    <div class="card" style="padding-block:.2em">${rows.map((r, i) => i < shown ? `<div class="trow">${mk[r.state]}<div class="l">${esc(r.l)}</div><div class="v ${r.state === 'skip' ? 'mut' : ''}">${esc(r.v)}${r.fix ? `<div style="margin-top:.4em">${B('Fix this', 'fix', r.fix, 'sm pri')}</div>` : ''}</div></div>` : i === shown ? `<div class="trow"><span class="spin"></span><div class="l">${esc(r.l)}</div><div class="v mut">Checking…</div></div>` : '').join('')}</div>
    ${shown >= rows.length ? `<div class="callout ${bad ? 'bad' : 'ok'}">${I(bad ? 'warn' : 'check')}<span>${bad ? 'Something needs fixing. Each failed step says what to do.' : 'Everything works.'}</span></div>` : ''}
    <div class="rowf" style="margin-top:1em">${B('Run again', 'runTest', '', 'pri')}${B(I('help') + 'Troubleshooting', 'go', 'trouble', 'ghost')}</div></div>` };
};

S.error = (st) => {
  const r = remote(), msg = r.length ? `${short(r[0])} is offline, so ${G.app} can't reach your server away from home. Downloads still play.` : `You're away from home and remote access isn't set up. Downloads still play.`;
  return { title: 'Home', body: `<div class="in">
    ${cur === 'tv' || cur === 'phone' ? '' : '<div class="h1">Good evening</div>'}
    <div class="callout bad" style="align-items:center">${I('warn')}<span style="flex:1"><b>Can't reach your server.</b> ${esc(msg)}</span>${B('Fix this', 'fix', r.length ? 'step:' + r[0] : 'guide', 'sm pri')}${B('Test connection', 'go', 'test', 'sm')}</div>
    <div class="albums" aria-hidden="true">${'<i></i>'.repeat(cur === 'phone' ? 6 : 12)}</div></div>` };
};

S.approve = (st) => {
  if (st.approve === 'done') return { title: 'Approved', body: `<div class="in" style="text-align:center;padding-top:2em"><span class="tile ok" style="width:4em;height:4em;border-radius:50%;margin:0 auto 1em">${I('check')}</span><div class="h1">Living room TV is linked</div><p class="lead" style="margin-inline:auto">Signed with your personal root key. Every linked device was told.</p>${B('Back to Linked devices', 'goRoot', 'devices', 'pri')}</div>` };
  if (st.approve === 'no') return { title: 'Not approved', body: `<div class="in" style="text-align:center;padding-top:2em"><span class="tile bad" style="width:4em;height:4em;border-radius:50%;margin:0 auto 1em">${I('x')}</span><div class="h1">Nothing was linked</div><p class="lead" style="margin-inline:auto">The code is used up. If you didn't start this, someone may have seen the code on your server's page.</p>${B('OK', 'goRoot', 'devices', 'pri')}</div>` };
  return { title: 'Approve a device', body: `<div class="in" style="text-align:center;padding-top:1em">
    <span class="tile acc" style="width:3.6em;height:3.6em;border-radius:50%;margin:0 auto 1em">${I('tv')}</span>
    <div class="mut">New device wants to link</div><div class="h1" style="margin:.2em 0 .4em">Living room TV</div><div class="mut sm">Android TV · on your home network · just now</div>
    <p class="lead" style="margin:1em auto .4em">Check that this code shows on the TV:</p><div class="code">482 913</div>
    <div class="callout info sm" style="text-align:left;max-width:30em;margin:1.2em auto">${I('key')}<span>Approving unseals your personal root key for a moment to sign the TV's key. It needs your fingerprint or device PIN.</span></div>
    <div class="stack" style="max-width:22em;margin:0 auto">${B('Approve', 'risky', 'approveIn', 'pri wide')}${B("Codes don't match", 'approveNo', '', 'dan wide')}</div></div>` };
};

S.unlock = (st) => {
  const tv = cur === 'tv';
  if (st.unlock === 'open') return { title: 'Unlocked', body: `<div class="in" style="text-align:center;padding-top:2em"><span class="tile ok" style="width:4em;height:4em;border-radius:50%;margin:0 auto 1em">${I('check')}</span>
    <div class="h1">Unlocked</div><p class="lead" style="margin-inline:auto">Your library's data keys are open for this session. ${G.app} locks again ${SRV.unlockAfter} after you leave it.</p>
    <div class="card" style="text-align:left;max-width:34em;margin:0 auto"><div style="font-weight:700;margin-bottom:.4em">When ${G.app} asks for you</div>
    <div class="lrow"><span>${I('lock')}</span><div><div class="t">Opening the app</div><div class="d">${tv ? 'App PIN, or approval from your phone' : 'Fingerprint or device PIN'}</div></div></div>
    <div class="lrow"><span>${I('pulse')}</span><div><div class="t">Background sync, backups, notifications</div><div class="d">Nothing. They use this device's key and move only encrypted data${SRV.strict ? ', and with Strict mode on they wait until you unlock' : ''}.</div></div></div>
    <div class="lrow"><span>${I('shield')}</span><div><div class="t">Risky actions</div><div class="d">Every time: removing devices, wiping, exports, keys and recovery words, approving a device.</div></div></div></div>
    <div style="margin-top:1.2em">${B('Lock again', 'unlockReset', '', '')}</div></div>` };
  if (tv) return { title: 'Locked', bare: true, body: `<div style="display:grid;place-items:center;min-height:100%;text-align:center"><div>
    <span class="tile acc" style="width:3em;height:3em;border-radius:50%;margin:0 auto .6em">${I('lock')}</span><div class="h1">Enter your app PIN</div>
    <div class="pins">${[0, 1, 2, 3, 4, 5].map((i) => `<i class="${i < st.pin.length ? 'f' : ''}"></i>`).join('')}</div>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, '⌫'].map((k) => k === '' ? '<span></span>' : `<button type="button" data-a="pin" data-v="${k}">${k}</button>`).join('')}</div>
    <div class="rowf" style="justify-content:center">${B('Unlock', 'unlockOk', '', 'pri')}${B('Approve on my phone instead', 'unlockOk', '')}</div>
    <p class="mut sm">This TV has no fingerprint reader, so it uses your app PIN or another linked device.</p></div></div>` };
  return { title: 'Locked', bare: true, body: `<div style="display:grid;place-items:center;min-height:100%;text-align:center;padding:2em"><div>
    <div class="mark" style="width:3.4em;height:3.4em;border-radius:1em;margin:0 auto 1em;display:grid;place-items:center;background:linear-gradient(160deg,#7D7BFF,#5E5CE6 55%,#3B39B8);color:#fff">${I('music')}</div>
    <div class="h1">${G.app} is locked</div><p class="lead" style="margin-inline:auto">Unlock to open your library on this ${cur === 'phone' ? 'phone' : 'computer'}.</p>
    <button type="button" data-a="unlockOk" style="background:none;border:0;padding:.5em" aria-label="Unlock with fingerprint">${FP}</button>
    <div class="mut sm">${cur === 'phone' ? 'Touch the fingerprint sensor' : 'Touch ID, Windows Hello or your device password'}</div>
    <div style="margin-top:1.2em">${B('Use device PIN', 'unlockOk', '', 'ghost')}</div></div></div>` };
};

S.security = (st) => {
  const lastTest = SRV.restoreDays;
  const rs = st.restore;
  const self = cur === 'web' ? 'Only Studio laptop' : cur === 'tv' ? 'Only Pocket phone' : 'Only this ' + (cur === 'phone' ? 'phone' : 'computer');
  return { title: 'Security and recovery', body: `<div class="in">
    ${cur === 'tv' || cur === 'phone' ? '' : '<div class="h1">Security and recovery</div>'}
    <div class="h2">Approving devices</div>
    <div class="card"><div class="lrow"><span class="tile acc">${I('key')}</span><div style="flex:1"><div class="t">Your personal root key</div><div class="d">Signs every device of yours. Sealed by ${DEV[cur].chip}, and only unsealed for a moment to approve a device or rotate keys. Fingerprint <code>${sampleFp(21)}</code></div></div></div>
    <div class="lrow" style="flex-wrap:wrap"><div style="flex:1;min-width:12em"><div class="t">Approve new devices on</div><div class="d">Where a new device can be approved.</div></div>
    <div class="segc" role="group" aria-label="Approve new devices on">${[['any', 'Any linked device'], ['one', self]].map(([v, l]) => `<button type="button" data-a="approveOn" data-v="${v}" aria-pressed="${SRV.approveOn === v}">${esc(l)}</button>`).join('')}</div></div></div>

    <div class="h2">Unlocking</div>
    <div class="card"><div class="lrow"><div style="flex:1"><div class="t">Strict mode</div><div class="d">When on, nothing runs unless you unlocked ${G.app} recently: sync, backups and notifications wait, and catch up the next time you open the app. Usually on for apps with personal records like budgets or messages, and off for music.</div></div>${sw(SRV.strict, 'strict', 'Strict mode')}</div>
    <div class="lrow"><div style="flex:1"><div class="t">Lock after leaving the app</div><div class="d">${cur === 'tv' ? 'Unlock with your app PIN, or approve from your phone.' : 'Unlock with fingerprint or device PIN, on top of any app PIN.'}</div></div>
    <div class="segc" role="group" aria-label="Lock after">${['1 minute', '5 minutes', '1 hour'].map((v) => `<button type="button" data-a="unlockAfter" data-v="${v}" aria-pressed="${SRV.unlockAfter === v}">${v}</button>`).join('')}</div></div>
    <div class="lrow"><div style="flex:1"><div class="t">Always ask again for risky actions</div><div class="d">Removing devices, wiping, exports, keys, recovery words, 2FA and approving devices always need a fresh ${cur === 'web' ? 'passkey' : cur === 'tv' ? 'PIN' : 'fingerprint or PIN'}. This can't be turned off.</div></div><span class="chip ok">Always on</span></div></div>

    <div class="h2">Recovery</div>
    <div class="card">
    ${lastTest > 90 && !rs ? `<div class="callout warn" style="margin-top:0">${I('warn')}<span>No restore has been tested in ${lastTest} days. Test one so you know your backups work.</span></div>` : ''}
    <div class="lrow"><div style="flex:1"><div class="t">Test restore</div><div class="d">${rs === 'run' ? '<span class="spin" style="display:inline-block;vertical-align:middle"></span> Restoring the latest backup into a scratch copy…' : rs === 'ok' ? `<span style="color:#4CE07A">✓ Restored last night's backup into a scratch copy and opened it: 4,812 songs, 37 playlists. Nothing was changed.</span>` : `Last tested ${lastTest} days ago.`}</div></div>${B('Test restore', 'restore', '', rs === 'run' ? '' : 'pri', rs === 'run' ? 'disabled' : '')}</div>
    <div class="lrow"><div style="flex:1"><div class="t">Recovery words</div><div class="d">Shown once at setup and checked then. Make new ones if your copy is lost or someone may have seen it; the old words stop working.</div></div>${B('Make new words', 'risky', 'words', '')}</div>
    <div class="lrow"><div style="flex:1"><div class="t">Lost device</div><div class="d">Cuts it off and rotates every key it could reach, in one step.</div></div>${B('Lost device', 'goRoot', 'devices', 'dan')}</div></div>
    <div class="callout bad">${I('warn')}<span><b>Lost recovery words and all devices means lost data. Nobody can reset this.</b></span></div>

    <details class="card" style="margin-top:1em"><summary style="cursor:pointer;font-weight:700">What protects your data</summary>
    <div class="sm" style="line-height:1.55;color:#C7C7CC;margin-top:.6em">
    <div class="lrow"><div><div class="t">Personal root key</div><div class="d">SLH-DSA with Ed25519. Restored from your 24 recovery words.</div></div></div>
    <div class="lrow"><div><div class="t">Server identity key</div><div class="d">ML-DSA-87 with Ed25519, pinned when you linked. Proves it's your server through any provider.</div></div></div>
    <div class="lrow"><div><div class="t">Device key</div><div class="d">Made inside this device's security chip, never leaves it. Signs every request.</div></div></div>
    <div class="lrow"><div><div class="t">Presence key</div><div class="d">A second chip key that works only after ${cur === 'tv' ? 'your PIN' : 'your fingerprint or PIN'}. Opens your data keys.</div></div></div>
    <div class="lrow"><div><div class="t">Data keys</div><div class="d">XChaCha20-Poly1305, one per database, file or backup.</div></div></div>
    <div class="lrow"><div><div class="t">Channel</div><div class="d">X25519 with ML-KEM-1024 inside HTTPS, with ratcheting keys, so providers only carry ciphertext.</div></div></div>
    <p class="mut">Hybrid means both a classic and a post-quantum algorithm must break. This design follows published standards and uses maintained, widely used libraries. It hasn't been reviewed by a third party yet. Full details: docs/security.md.</p></div></details></div>` };
};

S.trouble = (st) => ({ title: 'Troubleshooting', body: `<div class="in">
  ${cur === 'tv' || cur === 'phone' ? '' : '<div class="h1">Troubleshooting</div>'}
  <p class="lead">Common problems, with the fix for each.</p>
  <div class="card acc" style="padding-block:0">${G.trouble.map((t, i) => {
    const c = st.trouble[i];
    return `<details ${c ? 'open' : ''}><summary>${esc(t.q)}</summary><div class="body">${esc(fill(t.a))}
      <div class="rowf" style="margin-top:.7em">${B(esc(t.fix), 'tfix', t.go, 'sm pri')}${B('Check again', 'tcheck', String(i), 'sm')}</div>
      ${c === 'run' ? '<div class="res run"><div class="ln"><span class="spin"></span>Checking…</div></div>' : c === 'ok' ? `<div class="res ok"><div class="ln">${I('check')}Looks fine now.</div></div>` : c === 'bad' ? `<div class="res bad"><div class="ln">${I('x')}Still happening. Try the fix above, then check again.</div></div>` : ''}</div></details>`;
  }).join('')}</div></div>` });

/* ---------- Risky actions: a fresh presence check every time ---------- */
const RISKY = {
  approveLink: 'Approve Kitchen tablet', approveIn: 'Approve Living room TV', removeall: 'Remove all other devices', words: 'Make new recovery words'
};
function modalHtml(st) {
  const m = st.modal; if (!m) return '';
  let what = RISKY[m] || '';
  if (m.startsWith('remove:')) what = 'Remove ' + SRV.devices.find((d) => d.id === m.slice(7)).n;
  if (m.startsWith('lost:')) what = 'Mark ' + SRV.devices.find((d) => d.id === m.slice(5)).n + ' as lost';
  let body;
  if (cur === 'web') body = SCN.webRemote
    ? `<span class="tile acc">${I('key')}</span><h2>Confirm it's you</h2><p>${esc(what)}. You're signed in from away from home, so this needs your passkey, or your password and a 6-digit code.</p><div class="stack">${B('Use passkey', 'riskOk', '', 'pri')}${B('Use password and code', 'riskOk', '')}${B('Cancel', 'riskNo', '', 'ghost')}</div>`
    : `<span class="tile acc">${I('key')}</span><h2>Confirm with your passkey</h2><p>${esc(what)}. You're on your home network, so your passkey is enough.</p><div class="stack">${B('Use passkey', 'riskOk', '', 'pri')}${B('Cancel', 'riskNo', '', 'ghost')}</div>`;
  else if (cur === 'tv') body = `<span class="tile acc">${I('lock')}</span><h2>Enter your app PIN</h2><p>${esc(what)}. This TV has no fingerprint reader.</p><div class="stack">${B('Enter PIN (mockup)', 'riskOk', '', 'pri')}${B('Approve on my phone instead', 'riskOk', '')}${B('Cancel', 'riskNo', '', 'ghost')}</div>`;
  else body = `<div style="margin-bottom:.6em">${FP}</div><h2>Confirm it's you</h2><p>${esc(what)}. ${cur === 'phone' ? 'Touch the fingerprint sensor.' : 'Use Touch ID, Windows Hello or your device password.'}</p><div class="stack">${B('Simulate fingerprint', 'riskOk', '', 'pri')}${B('Use device PIN', 'riskOk', '')}${B('Cancel', 'riskNo', '', 'ghost')}</div>`;
  return `<div class="modalbg"><div class="modal" role="dialog" aria-modal="true" aria-label="Confirm it's you">${body}</div></div>`;
}
function doRisky(st, m) {
  if (m === 'approveLink') { st.link.ph = 'done'; return; }
  if (m === 'approveIn') { st.approve = 'done'; return; }
  if (m === 'words') return toast('New recovery words made. The old words no longer work. Write the new ones down now.');
  if (m === 'removeall') { const keep = DEV[cur].me; SRV.devices = SRV.devices.filter((d) => d.id === keep); return toast('All other devices removed and their keys rotated. You can undo this for 7 days.'); }
  const [kind, id] = m.split(':');
  const d = SRV.devices.find((x) => x.id === id);
  SRV.devices = SRV.devices.filter((x) => x.id !== id);
  toast(kind === 'lost'
    ? `${d.n} is cut off: its device key, presence key, sessions and gate credential are revoked, and the data keys it could reach are rotated.`
    : `${d.n} removed and the keys it could reach rotated. Undo within 7 days from Removed devices.`);
}

/* ---------- Frames ---------- */
function chrome(dev, scr) {
  const st = ST[dev], out = S[scr](st);
  const title = out.title, body = out.body, canBack = st.stack.length > 0;
  if (dev === 'web' || dev === 'desktop') {
    const url = dev === 'web' ? `<div class="url">${I('lock')}${SCN.webRemote ? 'https://' + G.host : G.lanAddr.replace('https://', 'https://')}/settings/devices</div>` : `<div class="dots"><i></i><i></i><i></i></div><div class="url" style="justify-content:center;background:none">${G.app}</div>`;
    const inner = out.bare ? `<div class="content" style="padding:0">${body}</div>` : `
      <nav class="side" aria-label="App"><div class="logo"><span class="mark">${I('music')}</span>${G.app}</div>
        ${[['home', 'Home'], ['lib', 'Library'], ['radio', 'Radio'], ['gear', 'Settings']].map(([i, l]) => `<span class="it ${l === 'Settings' ? 'on' : ''}">${I(i)}${l}</span>`).join('')}</nav>
      <nav class="snav" aria-label="Settings"><h3>Settings</h3>
        ${[['General', ''], ['Profiles', ''], ['Linked devices', 'devices'], ['Security and recovery', 'security'], ['Backups', ''], ['About', '']].map(([l, s]) => `<button type="button" class="${(s === 'devices' && !['security', 'trouble'].includes(scr)) || s === scr ? 'on' : ''}" data-a="${s ? 'goRoot' : 'toast'}" data-v="${s || 'Not part of this mockup.'}">${l}</button>`).join('')}</nav>
      <div class="content">${canBack ? `<div style="max-width:860px;margin:0 auto .6em">${B(I('back') + 'Back', 'back', '', 'ghost sm')}</div>` : ''}${body}</div>`;
    return `<div class="app win">${`<div class="wbar">${url}</div>`}<div class="wmain">${inner}</div>${modalHtml(st)}${toastHtml(st)}</div>`;
  }
  if (dev === 'phone') {
    return `<div class="app phapp"><div class="sbar"><span>9:41</span><span>${I('wifi')}</span></div>
      ${out.bare ? `<div class="phbody">${body}</div>` : `<div class="phhead">${canBack ? `<button type="button" class="btn ghost sm" data-a="back" aria-label="Back">${I('back')}</button>` : ''}<h1>${esc(title)}</h1></div><div class="phbody">${body}</div>`}
      <div class="tabs">${[['home', 'Home'], ['lib', 'Library'], ['search', 'Search'], ['gear', 'Settings']].map(([i, l]) => `<span class="${l === 'Settings' && scr !== 'error' || l === 'Home' && scr === 'error' ? 'on' : ''}">${I(i)}${l}</span>`).join('')}</div>
      ${modalHtml(st)}${toastHtml(st)}</div>`;
  }
  return `<div class="app tvapp"><div class="tvwrap"><nav class="tvrail" aria-label="App">${[['home', 'Home'], ['lib', 'Library'], ['search', 'Search'], ['gear', 'Settings']].map(([i, l]) => `<span class="${l === 'Settings' && scr !== 'error' || l === 'Home' && scr === 'error' ? 'on' : ''}" title="${l}">${I(i)}</span>`).join('')}</nav>
    <div class="tvmain">${out.bare ? body : `<div class="tvhead">${canBack ? `<button type="button" class="btn ghost" data-a="back" aria-label="Back">${I('back')}</button>` : ''}<h1>${esc(title)}</h1></div>${body}`}</div></div>${modalHtml(st)}${toastHtml(st)}</div>`;
}
const toastHtml = (st) => st.toastMsg ? `<div class="toast" role="status">${esc(st.toastMsg)}</div>` : '';
function toast(msg) { const st = ST[cur]; st.toastMsg = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => { st.toastMsg = null; render(); }, 4200); }

/* ---------- Storyboard ---------- */
function storyHtml() {
  const st = ST[cur];
  const opt = (key, val, label) => `<button type="button" data-a="scn" data-v="${key}=${val}" aria-pressed="${String(SCN[key] === val || (key === 'srv' && srvKey() === val))}">${label}</button>`;
  return `<h2>Screens: ${DEV[cur].label}</h2>
    ${SCREENS[cur].map(([k, l], i) => `<button type="button" class="sb" data-a="jump" data-v="${k}" aria-current="${st.scr === k}"><i>${i + 1}</i>${l}</button>`).join('')}
    <h2>Try different situations</h2>
    <div class="lbl">Server's remote access</div><div class="opt">${opt('srv', 'none', 'Not set up')}${opt('srv', 'cf', 'Cloudflare')}${opt('srv', 'cfvpn', 'Cloudflare + VPN')}</div>
    <div class="lbl">Check this step results</div><div class="opt">${opt('fail', false, 'Pass')}${opt('fail', true, 'Fail')}</div>
    ${cur === 'web' ? `<div class="lbl">Web UI opened from</div><div class="opt">${opt('webRemote', false, 'Home network')}${opt('webRemote', true, 'Away')}</div>` : `<div class="lbl">This device is</div><div class="opt">${opt('away', false, 'At home')}${opt('away', true, 'Away')}</div>
    <div class="lbl">Test connection problem</div><div class="opt">${opt('fault', 'none', 'None')}${opt('fault', 'offline', 'Provider offline')}${opt('fault', 'cert', 'Certificate changed')}${opt('fault', 'notyours', 'Not your server')}${opt('fault', 'gate', 'Gate login')}${opt('fault', 'removed', 'Device removed')}</div>`}
    <p>Every name, address, fingerprint, code and recovery word here is made up. The QR code is a sample pattern. Drawings of where to click are original, not screenshots.</p>
    <div class="opt" style="margin-top:12px"><button type="button" data-a="reset">Start over</button></div>`;
}
const srvKey = () => SRV.active.length === 0 ? 'none' : SRV.active.includes('vpn') ? 'cfvpn' : 'cf';

/* ---------- Render and fit ---------- */
const vp = document.getElementById('vp'), frame = document.getElementById('frame'), story = document.getElementById('story');
function render() {
  const st = ST[cur];
  const focusKey = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.in;
  vp.className = 'vp ' + (cur === 'phone' ? 'ph' : cur === 'tv' ? 'tvv' : 'wide');
  frame.innerHTML = chrome(cur, st.scr);
  story.innerHTML = storyHtml();
  document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dev === cur)));
  if (focusKey) { const el = frame.querySelector(`[data-in="${focusKey}"]`); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
  fit();
}
function fit() {
  const W = vp.clientWidth, H = vp.clientHeight;
  if (cur === 'phone') {
    const s = W <= 520 ? Math.min(W / 390, H / 844) : Math.min(1, (H - 40) / 844, (W - 40) / 390);
    Object.assign(frame.style, { width: '390px', height: '844px', inset: 'auto', left: (W - 390 * s) / 2 + 'px', top: (H - 844 * s) / 2 + 'px', transform: `scale(${s})`, borderRadius: W <= 520 ? '0' : '46px', overflow: 'hidden', boxShadow: W <= 520 ? 'none' : '0 0 0 10px #1C1C1F,0 0 0 11px #3A3A3F,0 40px 100px rgba(0,0,0,.7)' });
  } else if (cur === 'tv') {
    const s = Math.min(W / 1920, H / 1080);
    Object.assign(frame.style, { width: '1920px', height: '1080px', inset: 'auto', left: (W - 1920 * s) / 2 + 'px', top: (H - 1080 * s) / 2 + 'px', transform: `scale(${s})`, borderRadius: '0', overflow: 'hidden', boxShadow: 'none' });
  } else {
    Object.assign(frame.style, { width: '', height: '', inset: '', left: '', top: '', transform: '', borderRadius: '', overflow: '', boxShadow: '' });
  }
}
new ResizeObserver(fit).observe(vp);

/* ---------- Actions ---------- */
function go(st, scr) { st.stack.push({ scr: st.scr, method: st.method, step: st.step, ro: st.ro, failAt: st.failAt }); st.scr = scr; st.failAt = null; if (scr === 'link') { st.link = { ph: cur === 'web' ? 'qr' : 'choose' }; } if (scr === 'test') runTest(st); if (scr === 'approve') st.approve = 'ask'; }
function runTest(st) {
  st.test = 0; const n = testRows().length, me = ++tick;
  const step = () => { if (me !== tick) return; st.test++; render(); if (st.test < n) setTimeout(step, 380); };
  setTimeout(step, 380);
}
const A = {
  go: (st, v) => go(st, v),
  goRoot: (st, v) => { st.stack = []; st.scr = v; st.failAt = null; if (v === 'firstrun') st.rw = { ph: 'show' }; },
  jump: (st, v) => { st.stack = []; st.scr = v; st.ro = cur !== 'web'; st.failAt = null; st.modal = null; if (v === 'link') st.link = { ph: cur === 'web' ? 'qr' : 'choose' }; if (v === 'test') runTest(st); if (v === 'approve') st.approve = 'ask'; if (v === 'unlock') { st.unlock = 'locked'; st.pin = ''; } if (v === 'recovery') st.rw = { ph: 'show' }; },
  back: (st) => { const p = st.stack.pop(); if (p) Object.assign(st, p); },
  pick: (st, v) => { go(st, 'step'); st.method = v; st.step = SRV.progress[v] || 0; if (v === 'home') { st.scr = 'done'; if (cur === 'web' && !SRV.active.includes('home')) SRV.active.push('home'); } },
  stepNav: (st, v) => {
    const m = M(st.method), n = st.step + Number(v);
    if (n < 0) return A.back(st);
    if (n >= m.steps.length) { if (st.ro) return A.back(st); if (!SRV.active.includes(m.id)) SRV.active.push(m.id); SRV.active = SRV.active.filter((x) => x !== 'home' || m.id === 'home'); delete SRV.progress[m.id]; st.scr = 'done'; return; }
    st.step = n; st.failAt = null; if (!st.ro) SRV.progress[m.id] = n;
  },
  saveLeave: (st) => { SRV.progress[st.method] = st.step; A.goRoot(st, 'devices'); toast(`Saved. You'll continue ${M(st.method).name} at step ${ST[cur].step + 1}.`); },
  check: (st, key) => {
    const m = M(st.method), s = m.steps[st.step], me = ++tick;
    st.checks[key] = { state: 'run', n: 0 };
    const adv = () => { if (me !== tick) return; const c = st.checks[key]; if (c.n < s.run.length - 1) { c.n++; render(); setTimeout(adv, 650); } else { st.checks[key] = { state: SCN.fail ? 'bad' : 'ok' }; render(); } };
    setTimeout(adv, 650);
  },
  snip: (st, v) => { st.snip = v; },
  copy: (st, v) => { try { navigator.clipboard.writeText(v).then(() => toast('Copied.'), () => toast('Copy was blocked here. Select the text instead.')); } catch (e) { toast('Copy was blocked here. Select the text instead.'); } },
  toast: (st, v) => toast(v),
  qrShow: (st) => { if (!(st.qr.shown && st.qr.until > Date.now())) st.qr = { shown: true, until: Date.now() + 600000 }; },
  linkPh: (st, v) => {
    st.link.ph = v;
    if (v === 'keys') { st.link.k = 0; const me = ++tick; const adv = () => { if (me !== tick) return; st.link.k++; if (st.link.k > (SRV.active.includes('cloudflare') ? 4 : 3)) st.link.ph = 'match'; render(); if (st.link.ph === 'keys') setTimeout(adv, 650); }; setTimeout(adv, 650); }
    if (v === 'done' && cur !== 'web') toast('Approved on Pocket phone.');
  },
  risky: (st, v) => { st.modal = v; },
  riskOk: (st) => { const m = st.modal; st.modal = null; doRisky(st, m); },
  riskNo: (st) => { st.modal = null; },
  rename: (st, v) => { st.renaming = v; st.inputs.rename = SRV.devices.find((d) => d.id === v).n; },
  renameSave: (st, v) => { const d = SRV.devices.find((x) => x.id === v); const n = (st.inputs.rename || '').trim(); if (n) d.n = n.slice(0, 40); st.renaming = null; },
  fix: (st, v) => {
    if (v === 'guide') return go(st, 'guide');
    if (v === 'link') return go(st, 'link');
    if (v === 'gate') { go(st, 'step'); st.ro = cur !== 'web'; st.method = 'cloudflare'; st.step = 2; st.failAt = 'cloudflare2'; return; }
    const id = v.split(':')[1]; go(st, 'step'); st.ro = cur !== 'web'; st.method = id; st.step = 0; st.failAt = id + '0';
  },
  tfix: (st, v) => { if (v === 'check') return toast('Runs the check for this problem.'); if (v === 'gate') return A.fix(st, 'gate'); if (v === 'test' && cur === 'web') return go(st, 'devices'); if (v === 'link' && cur === 'web') return go(st, 'link'); go(st, v === 'test' && cur === 'web' ? 'devices' : v); },
  tcheck: (st, v) => { const me = ++tick; st.trouble[v] = 'run'; setTimeout(() => { if (me !== tick) return; st.trouble[v] = SCN.fail ? 'bad' : 'ok'; render(); }, 1100); },
  approveOn: (st, v) => { SRV.approveOn = v; },
  unlockAfter: (st, v) => { SRV.unlockAfter = v; },
  strict: () => { SRV.strict = !SRV.strict; toast(SRV.strict ? 'Strict mode on. Background work waits until you unlock.' : 'Strict mode off. Sync runs in the background with this device\'s key.'); },
  restore: (st) => { st.restore = 'run'; const me = ++tick; setTimeout(() => { if (me !== tick) return; st.restore = 'ok'; SRV.restoreDays = 0; render(); }, 1600); },
  approveNo: (st) => { st.approve = 'no'; },
  rw: (st, v) => {
    if (v === 'check') { const ok = (st.inputs.w4 || '').trim().toLowerCase() === 'tunnel' && (st.inputs.w11 || '').trim().toLowerCase() === 'saddle' && (st.inputs.w19 || '').trim().toLowerCase() === 'sparrow'; st.rw = ok ? { ph: 'done' } : { ph: 'verify', err: true }; return; }
    st.rw = { ph: v };
  },
  rwFill: (st) => { st.inputs.w4 = 'tunnel'; st.inputs.w11 = 'saddle'; st.inputs.w19 = 'sparrow'; },
  unlockOk: (st) => { st.unlock = 'open'; },
  unlockReset: (st) => { st.unlock = 'locked'; st.pin = ''; },
  pin: (st, v) => { if (v === '⌫') st.pin = st.pin.slice(0, -1); else if (st.pin.length < 6) st.pin += v; },
  runTest: (st) => runTest(st),
  scn: (st, v) => {
    const [k, raw] = v.split('=');
    if (k === 'srv') { SRV.active = raw === 'none' ? [] : raw === 'cf' ? ['cloudflare'] : ['cloudflare', 'vpn']; }
    else SCN[k] = raw === 'true' ? true : raw === 'false' ? false : raw;
    if (st.scr === 'test') runTest(st);
  },
  reset: () => { for (const k in DEV) ST[k] = fresh(k); SRV.active = []; SRV.progress = {}; SRV.strict = false; SRV.restoreDays = 112; location.reload(); }
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const st = ST[cur], a = b.dataset.a;
  if (a === 'dev') { cur = b.dataset.v; try { localStorage.setItem('ra-dev', cur); } catch (_) {} location.hash = cur; render(); return; }
  if (A[a]) { A[a](st, b.dataset.v); render(); }
});
document.addEventListener('input', (e) => { const k = e.target.dataset && e.target.dataset.in; if (k) ST[cur].inputs[k] = e.target.value; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ST[cur].modal) { ST[cur].modal = null; render(); } });
setInterval(() => { const st = ST[cur]; if (cur === 'web' && st.scr === 'link' && st.qr.shown) { const el = document.getElementById('qrtime'); const left = Math.max(0, Math.ceil((st.qr.until - Date.now()) / 1000)); if (el && left > 0) el.textContent = `Single use. Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`; else if (el && left === 0) render(); } }, 1000);

const fromHash = () => { const h = location.hash.slice(1); if (DEV[h]) cur = h; };
fromHash(); window.addEventListener('hashchange', () => { fromHash(); render(); });
render();
}
