/* FluidMusic connections: a clickable mockup. Plain JS, no framework, nothing
   real: made-up devices, addresses and codes, and a pattern that isn't a QR code. */
{
const G = GUIDE;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, r = document) => r.querySelector(s);
const P = {
  ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', no: '<path d="M6 6l12 12M18 6L6 18"/>', back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>', phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  computer: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 19h18"/>', tv: '<rect x="3" y="5" width="18" height="12" rx="1.5"/><path d="M9 21h6"/>',
  tablet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M11 18h2"/>', server: '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/>',
  script: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M13 15h4"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2"/>',
  out: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  finger: '<path d="M7 9a6 6 0 0 1 10 0M5.5 13a7 7 0 0 1 13-1M9 19c-1-2-1.5-3.5-1.5-6a4.5 4.5 0 0 1 9 0v2M12 13c0 3 1 5 2.500 7"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.900 4.900l2.100 2.100M17 17l2.100 2.100M4.900 19.100L7 17M17 7l2.100-2.100"/>'
};
const I = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;

/* ---------- The made-up world ---------- */
const DEVS = { browser: 'Server page', phone: 'Phone', computer: 'Computer', tv: 'TV', term: 'Command line' };
const ME = { browser: 'web', phone: 'phone', computer: 'computer', tv: 'tv' };
const seed = () => [
  { id: 'computer', i: 'computer', n: 'Studio computer', k: 'Computer', p: 'Full app', key: 'Security chip', by: 'The server’s own screen', seen: 'Now' },
  { id: 'phone', i: 'phone', n: 'Pocket phone', k: 'Phone', p: 'Full app', key: 'Security chip', by: 'Studio computer', seen: 'Now' },
  { id: 'tv', i: 'tv', n: 'Living room TV', k: 'TV', p: 'Full app', key: 'Security chip', by: 'Pocket phone', seen: 'Yesterday' },
  { id: 'tablet', i: 'tablet', n: 'Old tablet', k: 'Tablet', p: 'Full app', key: 'Software key', by: 'Linked before this version', seen: '3 weeks ago', old: true },
  { id: 'backup', i: 'server', n: 'Attic server', k: 'Server', p: 'Store backups', key: 'Security chip', by: 'Studio computer', seen: '1 hour ago' },
  { id: 'script', i: 'script', n: 'Nightly script', k: 'Script', p: 'Sync only', key: 'Software key', by: 'Studio computer', seen: 'Last night' }
];
const W = { dev: 'browser', pair: null, task: null, tasks: {}, stuck: [], slow: {}, away: false, fail: false, broken: 'none', methods: [], dom: 'example.com', devices: seed(), inp: {}, saved: {}, clip: '', chk: {}, make: -1, link: null, qr: false, never: false, strict: false, lock: 5, sync: 'done', wordsOk: false, wordErr: false, veil: null, seen: Date.now(), name: null };
const ST = {}; const home = { browser: 'devices', phone: 'lib', computer: 'lib', tv: 'lib', term: 'term' };
for (const d in DEVS) ST[d] = [home[d]];
const TASKS = [
  ['words', 'Save your recovery words', 'Your server is new and shows its first screen.'],
  ['away', 'Use FluidMusic away from home', 'Your server asks a question. Answer it and finish what it starts.'],
  ['phone', 'Link a new phone', 'You just installed FluidMusic on a phone. Your computer is next to you.'],
  ['tv', 'Link your TV', 'FluidMusic is open on the TV. Your phone is in your hand.'],
  ['fix', 'Get it working again', 'You’re out, and the app can’t reach your server.'],
  ['lost', 'Deal with a lost phone', 'You left your phone on a train. You have your computer.'],
  ['cli', 'Link a server with no screen', 'You only have a command line.']
];
const via = () => {
  if (!W.away) return 'Home network';
  if (W.methods.includes('vpn')) return 'Tailscale';
  const m = W.methods.find((x) => x !== 'home');
  if (!m || W.never || W.broken !== 'none') return null;
  return { cloudflare: 'Cloudflare', cfmanual: 'Cloudflare', self: 'Pangolin', other: 'Your tunnel', domain: 'Your domain' }[m];
};
const dv = (id) => W.devices.find((d) => d.id === id);
const M = (id) => G.methods.find((m) => m.id === id);

/* ---------- Drawings (original, no real product's look) ---------- */
const mock = (nav, hi, press) => `<svg class="art" viewBox="0 0 480 190" role="img" aria-label="Where to click: ${esc(nav[hi])}, then ${esc(press)}"><rect width="130" height="190" fill="#232329"/>${nav.map((n, i) => `<rect x="10" y="${20 + i * 38}" width="110" height="28" rx="7" fill="${i === hi ? '#5E5CE6' : 'none'}"/><text x="20" y="${39 + i * 38}" font-size="12.500" font-weight="${i === hi ? 700 : 400}" fill="${i === hi ? '#fff' : '#A6A6AD'}">${esc(n)}</text>`).join('')}<rect x="156" y="26" width="150" height="12" rx="6" fill="#3A3A42"/><rect x="156" y="52" width="290" height="8" rx="4" fill="#2B2B32"/><rect x="156" y="68" width="230" height="8" rx="4" fill="#2B2B32"/><rect x="156" y="104" width="${50 + press.length * 8}" height="38" rx="9" fill="#F5F5F7"/><text x="${181 + press.length * 4}" y="128" font-size="14" font-weight="700" fill="#141416" text-anchor="middle">${esc(press)}</text><path d="M${190 + press.length * 8} 158l-4-26 21 16-11 2z" fill="#FFC46B"/></svg>`;
const scene = (k) => {
  const house = '<path d="M40 150V84l56-44 56 44v66z" fill="#2B2A55"/><path d="M28 92l68-54 68 54" fill="none" stroke="#7D7BFF" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/><rect x="74" y="96" width="44" height="20" rx="4" fill="#5E5CE6"/><rect x="74" y="120" width="44" height="20" rx="4" fill="#5E5CE6"/><circle cx="83" cy="106" r="3" fill="#A5F0BB"/><circle cx="83" cy="130" r="3" fill="#A5F0BB"/>';
  const ph = (x, c = '#A5F0BB') => `<rect x="${x}" y="46" width="60" height="104" rx="11" fill="#3A3A42"/><rect x="${x + 5}" y="53" width="50" height="90" rx="6" fill="#141416"/><circle cx="${x + 30}" cy="98" r="14" fill="${c}"/>`;
  const wrap = (s, l) => `<svg class="art" viewBox="0 0 480 170" role="img" aria-label="${l}">${s}<rect x="0" y="150" width="480" height="20" fill="#26262C"/></svg>`;
  if (k === 'away') return wrap(`${house}<path d="M168 104C230 40 300 40 368 92" fill="none" stroke="#A5F0BB" stroke-width="5" stroke-dasharray="2 13" stroke-linecap="round"/><path d="M252 150V108m0 0c-16 0-24-12-18-24 2-18 34-18 36 0 7 12-2 24-18 24z" fill="#1F4A2C" stroke="#1F4A2C" stroke-width="6"/>${ph(376)}`, 'Your phone outside, connected to the server in your house');
  if (k === 'pair') return wrap(`<rect x="60" y="40" width="180" height="96" rx="9" fill="#3A3A42"/><rect x="68" y="48" width="164" height="80" rx="4" fill="#141416"/><text x="150" y="97" text-anchor="middle" font-size="26" font-weight="800" fill="#fff">482 913</text><path d="M44 142h212l-8 8H52z" fill="#55555E"/><rect x="330" y="24" width="86" height="126" rx="13" fill="#3A3A42"/><rect x="337" y="32" width="72" height="110" rx="7" fill="#141416"/><text x="373" y="93" text-anchor="middle" font-size="16" font-weight="800" fill="#fff">482 913</text><path d="M262 88h48" stroke="#A5F0BB" stroke-width="5" stroke-dasharray="2 12" stroke-linecap="round"/>`, 'The same code on two screens');
  return wrap(`<path d="M240 24l74 26v40c0 38-34 58-74 60-40-2-74-22-74-60V50z" fill="#2B2A55" stroke="#7D7BFF" stroke-width="6"/><circle cx="240" cy="78" r="15" fill="#FFC46B"/><path d="M240 90v34M240 112h14" stroke="#FFC46B" stroke-width="8" stroke-linecap="round"/>`, 'A shield with a key');
};
const qr = () => { let x = 11, c = ''; for (let r = 0; r < 25; r++) for (let k = 0; k < 25; k++) { if ((r < 8 && (k < 8 || k > 16)) || (r > 16 && k < 8)) continue; x = (x * 1103515245 + 12345) >>> 0; if ((x >>> 17) & 1) c += `M${k} ${r}h1v1h-1z`; } const f = (a, b) => `<path d="M${a} ${b}h7v7h-7zm1 1v5h5v-5zm1 1h3v3h-3z" fill-rule="evenodd"/>`; return `<svg viewBox="0 0 25 25" role="img" aria-label="A sample pattern, not a real code" fill="#141416"><path d="${c}"/>${f(0, 0)}${f(18, 0)}${f(0, 18)}</svg>`; };

/* ---------- Small parts ---------- */
const B = (l, a, v = '', c = '') => `<button type="button" class="btn ${c}" data-a="${a}" data-v="${esc(v)}">${l}</button>`;
const msg = (c, i, t) => `<div class="msg ${c}" role="status">${I(i)}<div>${t}</div></div>`;
const copy = ([k, v]) => `<div class="copy"><div><small>${esc(k)}</small><pre>${esc(v)}</pre></div>${B(I('copy') + 'Copy', 'copy', v, 's')}</div>`;
const nav = (t, s, a, v) => `<button type="button" class="row" data-a="${a}" data-v="${v}"><div><b>${t}</b>${s ? `<small>${s}</small>` : ''}</div>${I('next')}</button>`;
const tech = (h) => `<details><summary>Technical details</summary>${h}</details>`;
const field = (id, label, ph, secret) => W.saved[id]
  ? `<div class="copy"><div><small>${esc(label)}</small><span class="ok">Saved</span></div>${B('Replace', 'replace', id, 's')}</div>`
  : `<label class="fld"><span>${esc(label)}</span><input id="f-${id}" data-in="${id}" type="${secret ? 'password' : 'text'}" autocomplete="off" placeholder="${esc(ph || '')}" value="${esc(W.inp[id] || '')}"></label>${W.inp[id] ? '' : `<div style="margin:-.4em 0 1em">${B(I('copy') + 'Paste', 'paste', id, 's')}</div>`}`;

/* ---------- Screens: one instruction, one main button ---------- */
const S = {};
S.lib = (d) => {
  const v = via(), off = !v;
  return { t: d === 'phone' || d === 'computer' ? 'Good evening' : 'Listen now', bare: true, wide: true, b: `
    ${off ? `<div class="msg err" role="status">${I('warn')}<div><b>Can’t reach your server.</b> ${W.methods.length ? 'Your changes are saved here and will sync when it’s back.' : 'FluidMusic isn’t set up for use away from home yet.'}<div style="margin-top:.7em">${B('Fix this', 'to', W.methods.length ? 'test' : 'ask', 's pri')}</div></div></div>` : ''}
    <div class="now"><i></i><div><b>Paper Lanterns</b><br><span class="mut">The Quiet Harbor</span></div></div>
    <p class="mut">${off ? 'Playing from this device. Songs you downloaded still work.' : `Connected through: ${v}`}</p>`, go: [[I('gear') + 'Settings', 'to', 'settings', '']] };
};
S.settings = () => ({ t: 'Settings', b: `<div class="box">${nav('Linked devices', `${W.devices.length} devices`, 'to', 'devices')}${nav('Connect away from home', W.methods.length ? `On: ${M(W.methods[0]).name}` : 'Not set up', 'to', W.methods.length ? 'ways' : 'ask')}${nav('Test connection', via() ? `Connected through: ${via()}` : 'Not connected', 'to', 'test')}${nav('Security and recovery', 'Lock, recovery words', 'to', 'security')}${nav('Something isn’t working', '', 'to', 'trouble')}</div>` });
S.devices = (d) => ({ t: 'Linked devices', b: `<div class="box">${W.devices.map((x) => nav(esc(x.n) + (ME[d] === x.id ? ' <span class="tag">This device</span>' : ''), `${x.k} · ${x.old ? '<span class="warn">Security can be upgraded</span>' : `last seen ${x.seen.toLowerCase()}`}`, 'to', 'd:' + x.id)).join('')}</div>${d === 'browser' ? `<div class="box">${nav('Connect away from home', W.methods.length ? `On: ${M(W.methods[0]).name}` : 'Not set up', 'to', W.methods.length ? 'ways' : 'ask')}${nav('Test connection', '', 'to', 'test')}${nav('Security and recovery', '', 'to', 'security')}${nav('Something isn’t working', '', 'to', 'trouble')}</div>` : ''}`, go: [['Link a device', 'showlink', '', 'pri']] });
S.d = (d, id) => {
  const x = dv(id); if (!x) return S.devices(d);
  const me = ME[d] === id;
  return { t: esc(x.n), b: `${x.old ? msg('care', 'key', 'This device still works. Upgrading gives it its own key, so a copy of its files is useless to anyone else.') : ''}
    <div class="box">${[['Type', x.k], ['Allowed to', { 'Full app': 'Use the full app', 'Store backups': 'Store backups only', 'Sync only': 'Sync only' }[x.p]], ['Connected through', x.seen === 'Now' ? via() || 'Not connected' : 'Offline'], ['Key', x.key === 'Security chip' ? 'Kept in its security chip' : 'Software key'], ['Approved by', x.by], ['Last seen', x.seen]].map(([k, v]) => `<div class="row"><div class="mut">${k}</div><b>${v}</b></div>`).join('')}</div>
    ${W.name === id ? `<label class="fld"><span>New name</span><input id="f-name" data-in="name" value="${esc(W.inp.name ?? x.n)}"></label>${B('Save name', 'savename', id, 's pri')}` : ''}`,
  go: [x.old ? ['Upgrade security', 'upgrade', id, 'pri'] : null, me || W.name === id ? null : ['I lost this device', 'lost', id, 'red'], ['Rename', 'rename', id, W.name === id ? 'hide' : ''], me ? null : ['Remove', 'remove', id, 'link red']].filter((b) => b && b[3] !== 'hide') };
};
S.gone = (d, id) => ({ mid: true, art: `<div class="disc">${I('ok')}</div>`, t: `${esc(W.goneName || 'That device')} is cut off`, p: 'It can’t connect any more, and it can’t open anything new. Your other devices have fresh keys already.', why: 'Changed your mind? You can undo this for 7 days.', go: [['Done', 'reset', 'devices', 'pri'], ['Undo', 'undo', '', 'link']] });

/* Recovery words */
S.w = (d, k) => k === '1' ? { n: [1, 2], t: 'Write down these 24 words', p: 'Use paper. Keep it somewhere safe at home.', why: 'If you lose every device, these words are the only way to get your data back. Nobody can reset them for you.', b: `<ol class="words">${G.words.map((w) => `<li>${w}</li>`).join('')}</ol>`, go: [['I wrote them down', 'to', 'w:2', 'pri']] }
  : { n: [2, 2], t: 'What’s word 11?', p: 'Look at your paper and type it. This makes sure your copy is right.', b: `<label class="fld"><span>Word 11</span><input id="f-w11" data-in="w11" autocomplete="off" autocapitalize="none" value="${esc(W.inp.w11 || '')}"></label>${W.wordErr ? msg('err', 'warn', 'That’s not word 11. Count again on your paper, or go back to see the words.') : ''}`, go: [['Check', 'wordcheck', '', 'pri'], ['Show the words again', 'back', '', 'link']] };
S.wdone = () => ({ mid: true, art: `<div class="disc">${I('ok')}</div>`, t: 'Your words are right', p: 'Keep that paper safe.', go: [['Continue', 'to', 'ask', 'pri']] });

/* Connect away from home */
S.ask = (d) => ({ art: scene('away'), t: `Do you want to use ${G.app} away from home?`, p: d === 'tv' ? 'It’s easier to set up on your phone or computer.' : 'Play your music and sync on any internet connection.', go: [['Yes', 'to', d === 'tv' ? 'tvsend' : 'cf:1', 'pri'], ['Not now', 'notnow', '', 'link']] });
S.tvsend = () => ({ art: scene('away'), t: 'Open FluidMusic on your phone', p: 'We sent the setup there. It’s waiting for you.', why: 'Typing is easier on a phone.', go: [['OK', 'reset', 'lib', 'pri'], ['Set it up on this TV', 'to', 'cf:1', 'link']] });
S.methods = () => ({ t: 'Choose how to connect', b: `<div role="radiogroup" aria-label="Ways to connect">${G.methods.map((m) => `<button type="button" class="opt" role="radio" aria-checked="${(W.pick || 'cloudflare') === m.id}" data-a="pick" data-v="${m.id}"><div><b>${m.name}${m.tag ? `<span class="tag ${m.warn ? 'warn' : ''}">${m.tag}</span>` : ''}</b><small>${m.line}</small></div></button>`).join('')}</div>`, go: [['Continue', 'gomethod', '', 'pri']] });
S.need = (d, id) => { const m = M(id); return { t: m.name, p: m.line, b: `${m.warn ? msg('care', 'warn', m.warn) : ''}<div class="box"><div class="row"><div><small>You need</small><b>${m.need}</b></div></div><div class="row"><div><small>Takes</small><b>${m.time}</b></div></div></div>`, go: [['Start', 'to', `m:${id}:0`, 'pri'], m.warn ? ['Use Cloudflare instead', 'to', 'cf:1', 'link'] : null].filter(Boolean) }; };
S.m = (d, id, n) => {
  const m = M(id), s = m.steps[+n], c = W.chk[id + n], key = id + n, last = +n === m.steps.length - 1;
  const ready = !s.input || W.inp[key] || W.saved[key];
  return { n: [+n + 1, m.steps.length + 1], art: s.nav ? mock(s.nav, s.hi, s.press) : '', t: s.t, p: s.d, why: s.why,
    b: `${(s.copy || []).map(copy).join('')}${s.input ? field(key, s.input, s.ph, s.secret) : ''}${c === 'run' ? msg('note', 'ok', 'Checking…').replace(/<svg.*?<\/svg>/, '<span class="spin"></span>') : c === 'ok' ? msg('good', 'ok', s.ok) : c === 'bad' ? msg('err', 'warn', s.bad) : ''}`,
    go: [c === 'ok' ? [last ? 'Test everything' : 'Next', last ? 'finish' : 'to', last ? id : `m:${id}:${+n + 1}`, 'pri'] : c === 'bad' ? [s.fix, 'fixstep', key, 'pri'] : ready ? [s.self || 'Check', 'check', key, 'pri' + (c === 'run' ? ' busy' : '')] : [I('out') + (s.open || 'Continue'), 'provider', key, 'pri'], s.open && (ready || c) && c !== 'ok' ? [I('out') + s.open, 'provider', key, ''] : null].filter(Boolean) };
};
S.cf = (d, n) => {
  if (n === '1') return { n: [1, 4], art: scene('key'), t: 'Protect your Cloudflare account', p: 'Cloudflare is a free service that gives your server a private way in. Turn on a passkey there first.', why: 'Whoever controls that account controls your connection.', go: W.openedCf ? [['My passkey is on', 'to', 'cf:2', 'pri'], [I('out') + 'Open Cloudflare again', 'provider', 'cfpass', '']] : [[I('out') + 'Open Cloudflare', 'provider', 'cfpass', 'pri'], ['It’s already on', 'to', 'cf:2', 'link'], ['More options', 'to', 'methods', 'link']] };
  if (n === '2') return { n: [2, 4], t: 'Create a setup token', p: 'The right boxes are already ticked. Press Create on that page, then copy the token.', why: 'A setup token lets FluidMusic do the setup for you, once. You’ll delete it at the end.', b: `<div class="box">${G.token.map(([a]) => `<div class="row"><span class="ok">${I('ok')}</span><div>${a}</div></div>`).join('')}</div>${tech(`<div class="box">${G.token.map(([a, t]) => `<div class="row"><div><b>${t}</b><small>${a}. Only for the domain you choose.</small></div></div>`).join('')}</div>`)}`, go: W.clip ? [['I copied it', 'to', 'cf:3', 'pri'], [I('out') + 'Open the page again', 'provider', 'cftoken', '']] : [[I('out') + 'Open the token page', 'provider', 'cftoken', 'pri'], ['I already have one', 'to', 'cf:3', 'link']] };
  if (n === '3') {
    if (W.make >= 0) return { n: [3, 4], t: W.make > G.creates.length - 1 ? 'All set up' : 'Setting it up…', b: `<div class="box">${G.creates.map(([a, b], i) => `<div class="row">${i < W.make ? `<span class="ok">${I('ok')}</span>` : i === W.make ? '<span class="spin"></span>' : '<span class="dot"></span>'}<div><b>${a}</b><small>${b}</small></div></div>`).join('')}</div>`, go: W.make > G.creates.length - 1 ? [['Test it', 'to', 'cf:4', 'pri']] : [] };
    const c = W.chk.cftoken;
    if (c !== 'ok') return { n: [3, 4], t: 'Paste your setup token', b: `${field('cftoken', 'Setup token', '', true)}${c === 'run' ? '<div class="msg note" role="status"><span class="spin"></span><div>Checking the token…</div></div>' : c === 'bad' ? msg('err', 'warn', 'This token can’t add addresses. One box was unticked on the token page.') : ''}`, go: c === 'bad' ? [[I('out') + 'Make a new token', 'fixtoken', '', 'pri']] : W.inp.cftoken ? [['Continue', 'checktoken', '', 'pri']] : [] };
    if (!W.domOk) return { n: [3, 4], t: 'Which domain should it use?', p: 'We found these in your Cloudflare account.', b: `<div role="radiogroup" aria-label="Domain">${['example.com', 'example.net'].map((x) => `<button type="button" class="opt" role="radio" aria-checked="${W.dom === x}" data-a="dom" data-v="${x}"><div><b>${x}</b><small>Your apps will use music-api.${x}</small></div></button>`).join('')}</div>`, go: [['Continue', 'domok', '', 'pri']] };
    return { n: [3, 4], t: 'Here’s what we’ll add', b: `<div class="box">${G.creates.map(([a, b]) => `<div class="row"><div><b>${a.replace('example.com', W.dom)}</b><small>${b}</small></div></div>`).join('')}</div><p>Nothing else in your account is changed or deleted.</p>`, go: [['Set it up', 'make', '', 'pri']] };
  }
  const t = W.final ?? -1, rows = ['A stranger is blocked', 'A linked device gets through', 'It’s really your server', 'Everything is encrypted'];
  if (t < 0) return { n: [4, 4], t: 'Test it from outside', p: 'We’ll connect the way your phone does when you’re out.', go: [['Start the test', 'final', '', 'pri']] };
  if (t < rows.length) return { n: [4, 4], t: 'Testing…', b: `<div class="box">${rows.map((r, i) => `<div class="row">${i < t ? `<span class="ok">${I('ok')}</span>` : i === t ? '<span class="spin"></span>' : '<span class="dot"></span>'}<div>${r}</div></div>`).join('')}</div>`, go: [] };
  return { n: [4, 4], t: 'Now delete the setup token', p: 'It worked, and we’ve already forgotten it. Delete it in Cloudflare too, so nobody can use it.', b: tech('<p class="mut">Your server keeps a separate, smaller key that can only add and remove device passes. It’s encrypted and never shown.</p>'), go: W.tokenGone ? [['Finish', 'cfdone', '', 'pri']] : [[I('out') + 'Open the token page', 'provider', 'cfdelete', 'pri'], ['I’ll do it later', 'cfdone', '', 'link']] };
};
S.anywhere = () => ({ mid: true, art: `<div class="disc">${I('ok')}</div>`, t: `You can now use ${G.app} anywhere`, p: 'Your linked devices know already. You don’t need to change anything on them.', go: [['Link a device', 'showlink', '', 'pri'], ['Done', 'reset', '', 'link']] });
S.ways = () => ({ t: 'Connect away from home', p: 'Your devices use your home network when they can, and switch by themselves.', b: `<div class="box">${W.methods.map((id) => `<div class="row"><span class="${W.broken === 'tunnel' ? 'bad' : 'ok'}">${I(W.broken === 'tunnel' ? 'warn' : 'ok')}</span><div><b>${M(id).name}</b><small>${W.broken === 'tunnel' ? 'Not working' : 'Working'}</small></div>${B('Turn off', 'off', id, 's')}</div>`).join('')}</div><div class="box"><div class="row"><div><b>Never use a public address</b><small>This device then needs your home network or a VPN.</small></div><button type="button" class="sw" role="switch" aria-checked="${W.never}" aria-label="Never use a public address" data-a="never"></button></div></div>`, go: [['Test connection', 'to', 'test', 'pri'], ['Add another way', 'to', 'methods', '']] });

/* Test connection: the same rows everywhere */
S.test = () => {
  const m = W.methods.filter((x) => !['vpn', 'home'].includes(x)), v = via(), br = W.away && m.length ? W.broken : 'none';
  const R = [
    ['Home network', !W.away ? ['ok', 'Connected'] : ['idle', 'You’re away from home']],
    ['VPN', W.methods.includes('vpn') ? ['ok', 'Tailscale is on'] : ['idle', 'Not set up. That’s fine.']],
    ['Away-from-home address', !m.length ? ['idle', 'Not set up', 'Set up', 'to', 'ask'] : br === 'tunnel' ? ['bad', 'The tunnel on your server has stopped.', 'Start it again', 'fixbroken', ''] : W.never ? ['idle', 'Turned off on this device'] : ['ok', `${G.apps.replace('example.com', W.dom)} answers`]],
    ['This is your server', br === 'wrong' ? ['bad', 'Something else answered. We stopped before sending anything.', 'See what to do', 'to', 'wrong'] : v ? ['ok', 'Its key matches'] : ['wait', 'Waiting for a connection']],
    ['This device is approved', v ? ['ok', 'Approved'] : ['wait', 'Waiting for a connection']],
    ['Gate', br === 'gate' ? ['bad', 'This device’s pass ran out.', 'Get a new pass', 'fixbroken', ''] : !m.length ? ['idle', 'Only used away from home'] : v ? ['ok', 'Strangers are blocked'] : ['wait', 'Waiting for a connection']],
    ['Encryption', v ? ['ok', 'Only this device and your server can read it'] : ['wait', 'Waiting for a connection']],
    ['Sync', v ? ['ok', 'Up to date'] : ['wait', '3 changes waiting on this device']],
    [`Connected through: ${v || 'nothing yet'}`, v ? ['ok', ''] : ['wait', '']]
  ];
  const bad = R.find((r) => r[1][0] === 'bad') || (v ? null : R.find((r) => r[1][2]));
  const ic = { ok: `<span class="ok">${I('ok')}</span>`, bad: `<span class="bad">${I('warn')}</span>`, idle: '<span class="dot"></span>', wait: '<span class="dot"></span>' };
  if (W.fixing) return { t: 'Fixing it…', b: '<div class="msg note" role="status"><span class="spin"></span><div>This takes a few seconds.</div></div>' };
  return { t: bad && !v ? 'We found the problem' : v ? 'Everything works' : 'Not connected', wide: false, b: `${bad && !v && bad[1][0] === 'bad' ? msg('err', 'warn', bad[1][1]) : ''}<div class="box">${R.map(([l, [s, t]]) => `<div class="row">${ic[s]}<div><b>${l}</b>${t ? `<small>${t}</small>` : ''}</div></div>`).join('')}</div>`, go: bad && !v ? [[bad[1][2], bad[1][3], bad[1][4], 'pri'], ['Test again', 'retest', '', 'link']] : v ? [['Done', 'testdone', '', 'pri'], ['Test again', 'retest', '', 'link']] : [['Test again', 'retest', '', 'pri']] };
};
S.wrong = () => ({ mid: true, art: `<div class="disc b">${I('no')}</div>`, t: 'This isn’t your server', p: 'Something else answered at your address, so FluidMusic stopped. Nothing was sent to it.', why: 'This happens when an address changes hands, or when Wi-Fi in a hotel or café takes over the connection.', go: [['Try another way in', 'fixbroken', '', 'pri'], ['Work offline for now', 'reset', 'lib', 'link']] });
S.trouble = () => ({ t: 'What’s wrong?', b: `<div class="box">${G.trouble.map((t, i) => nav(t.q, '', 'to', 't:' + i)).join('')}</div>` });
S.t = (d, i) => { const t = G.trouble[+i]; return { t: t.q, p: t.a, go: [[t.b, 'trouble', t.go, 'pri']] }; };
S.security = () => ({ t: 'Security and recovery', b: `<div class="box">
  <div class="row wrap"><div><b>Lock after leaving the app</b><small>Then it asks for your fingerprint, or your PIN.</small></div>${B(W.lock === 60 ? '1 hour' : W.lock + (W.lock === 1 ? ' minute' : ' minutes'), 'lock', '', 's')}</div>
  <div class="row"><div><b>Pause sync while locked</b><small>Usually off for music.</small></div><button type="button" class="sw" role="switch" aria-checked="${W.strict}" aria-label="Pause sync while locked" data-a="strict"></button></div>
  <div class="row wrap"><div><b>Test restore</b><small>${W.restored ? '<span class="ok">Worked just now. Nothing was changed.</span>' : 'Checks that your last backup opens.'}</small></div>${B('Test', 'restore', '', 's')}</div>
  <div class="row wrap"><div><b>Recovery words</b><small>Make new ones if you lost your paper.</small></div>${B('Make new words', 'words', '', 's')}</div></div>
  ${msg('care', 'warn', 'If you lose every device and your recovery words, your data is gone. Nobody can reset this.')}${tech('<p class="mut">Your server can read your music files, because it streams them. Your playlists, likes and history are encrypted so that only your devices can read them.</p>')}` });

/* Linking. L.ph: idle, code, match, done */
const newName = () => W.link.dev === 'tv' ? 'Bedroom TV' : W.link.dev === 'computer' ? 'Kitchen computer' : 'New phone';
S.showlink = () => W.qr
  ? { mid: true, t: 'Scan this with the new device', b: `<div class="qr">${qr()}</div><p class="mut">Works once, for 10 minutes.</p><details style="text-align:left"><summary>It has no camera</summary><p>Type this on the new device:</p>${copy(['Address', G.home])}${copy(['Code', 'K7MQ-4XRD'])}</details>`, go: [] }
  : { mid: true, t: 'Open FluidMusic on the new device', p: 'Then show it this code.', b: '<button type="button" class="qr hid" data-a="qr">Tap to show the code</button>', go: [['Show the code', 'qr', '', 'pri']] };
S.l = (d, k) => {
  if (k === 'start') return d === 'tv'
    ? { mid: true, t: 'Open FluidMusic on your phone', p: 'It will ask if this TV may link. Both screens show the same number.', b: '<div class="big">482 913</div>', go: [['Find my server again', 'nearby', '', ''], ['Type an address', 'to', 'l:type', 'link']] }
    : { art: scene('pair'), t: 'Link to your server', p: d === 'phone' ? 'On a device you already use, open Linked devices and press “Link a device”.' : 'We found your server on this network.', go: d === 'phone' ? [['Scan the code', 'to', 'l:scan', 'pri'], ['Find my server nearby', 'nearby', '', 'link'], ['Type an address', 'to', 'l:type', 'link']] : [['Link to it', 'nearby', '', 'pri'], ['Type an address', 'to', 'l:type', 'link']] };
  if (k === 'scan') return { t: 'Point at the code', p: W.qr ? '' : 'It’s hidden until you tap it on the other screen.', b: '<div class="cam" role="img" aria-label="Camera view"></div>', go: W.qr ? [['Scan (mockup)', 'match', '', 'pri']] : [['I don’t see a code', 'to', 'l:type', 'link']] };
  if (k === 'type') return { t: 'Type the address and code', p: 'Both are on the other screen, under “It has no camera”.', b: `<label class="fld"><span>Address</span><input id="f-ad" data-in="ad" value="${esc(W.inp.ad ?? G.home)}"></label><label class="fld"><span>Code</span><input id="f-co" data-in="co" value="${esc(W.inp.co || '')}" autocomplete="off" autocapitalize="characters" placeholder="8 letters and numbers"></label>${W.codeErr ? msg('err', 'warn', W.codeErr) : ''}`, go: [['Continue', 'typed', '', 'pri']] };
  if (k === 'match') return { mid: true, t: 'Does the other screen show this number?', b: '<div class="big">482 913</div>', p: '', why: 'Say yes on the other screen. If the numbers differ, press “It’s different”.', go: [['It’s different', 'nomatch', '', '']] };
  return { mid: true, art: `<div class="disc">${I('ok')}</div>`, t: 'Connected', p: d === 'tv' ? 'Your music is ready.' : 'Your music is ready, at home and away.', go: [['Start listening', 'linkdone', '', 'pri']] };
};
S.approve = () => ({ mid: true, t: `Link “${newName()}”?`, p: 'Check that it shows this number.', b: '<div class="big">482 913</div>', go: [['Yes, it’s the same', 'approve', '', 'pri'], ['No, it’s different', 'nomatch', '', 'red']] });
S.approved = () => ({ mid: true, art: `<div class="disc">${I('ok')}</div>`, t: `${newName()} is linked`, p: 'It can use the full app.', go: [['Done', 'reset', '', 'pri']] });
S.nomatch = () => ({ mid: true, art: `<div class="disc b">${I('no')}</div>`, t: 'Stopped, and nothing was linked', p: 'Someone else may be trying to link at the same time. Start again with a new code.', go: [['Start again', 'startlink', W.link ? W.link.dev : 'phone', 'pri']] });

/* ---------- Command line ---------- */
const FP = '7Q4K-M2XD-9RTB-W6HF';
const CLI = {
  'fluidmusic-server status': () => `Your server       Studio server\nKey fingerprint   ${FP}\nHome address      ${G.home}\nAway from home    ${W.methods.length ? M(W.methods[0]).name + ', working' : 'not set up. Run: fluidmusic-server away'}\nLinked devices    ${W.devices.length}`,
  'fluidmusic-server link-code': () => { W.cliCode = true; return `Scan this with the new device, or type the address and code.\n\n    █▀▀▀▀▀█ ▄▀ ▄ █▀▀▀▀▀█\n    █ ███ █ ▀█▄▀ █ ███ █\n    █ ▀▀▀ █ █ ▄▀ █ ▀▀▀ █\n    ▀▀▀▀▀▀▀ ▀▄█▄ ▀▀▀▀▀▀▀\n    ▀▄█▀▄▀▀█▄ ▀█▀▄█▄▀ ▄█\n    █▀▀▀▀▀█ ▄█▀▄ ▀▄█▀▄▀▄\n    █ ███ █ ▀▄ █▀█▄▀ ▄█▀\n    █▄▄▄▄▄█ █▀▄▀ ▄▀█▄▀ ▄   (sample, not a real code)\n\nAddress           ${G.home}\nCode              K7MQ-4XRD\nKey fingerprint   ${FP}\n\nWorks once, for 10 minutes. You still approve the device after this.`; },
  'fluidmusic-server link 192.168.1.20': () => { setTimeout(() => ask('Code from your main server', 'k'), 0); return 'Found Studio server.\nCode: '; },
  'fluidmusic-server test': () => `✓ Home network\n– VPN                       not set up. That’s fine.\n${W.methods.length ? '✓' : '–'} Away-from-home address    ${W.methods.length ? 'answers' : 'not set up'}\n✓ This is your server       its key matches\n✓ This device is approved\n${W.methods.length ? '✓' : '–'} Gate                      ${W.methods.length ? 'strangers are blocked' : 'only used away from home'}\n✓ Encryption\n✓ Sync                      up to date\n✓ Connected through: Home network`,
  'fluidmusic-server devices': () => W.devices.map((d) => `${d.n.padEnd(20)}${d.p.padEnd(16)}${d.key.padEnd(16)}${d.seen}`).join('\n'),
  'fluidmusic-server revoke "Old tablet"': () => { if (!dv('tablet')) return 'There’s no device called “Old tablet”. Run: fluidmusic-server devices'; W.devices = W.devices.filter((d) => d.id !== 'tablet'); return '✓ Old tablet is cut off. Your other devices have fresh keys.\n  Undo within 7 days: fluidmusic-server revoke --undo "Old tablet"'; }
};
let log = [`<span class="mut">Press a command below to run it.</span>`], prompt = '';
function ask(label) { prompt = label; render(); }
S.term = () => null;
const term = () => `<div class="log" tabindex="0" aria-label="Command line">${log.join('\n\n')}</div><div class="cmds">${prompt === 'Code from your main server' ? B('Type the code: K7MQ-4XRD', 'cli2', '', 's') : prompt === 'match' ? B('Type y: the numbers match', 'cli3', '', 's') + B('Type n: they don’t', 'cli4', '', 's') : Object.keys(CLI).map((c) => `<button type="button" data-a="cli" data-v="${esc(c)}">${esc(c.replace('fluidmusic-server ', ''))}</button>`).join('')}</div>`;

/* ---------- The other company's page (a drawing) ---------- */
const PV = {
  cfpass: ['Cloudflare: sign-in settings', mock(['Profile', 'Sign-in', 'API tokens'], 1, 'Add a passkey'), 'Add a passkey', () => { W.openedCf = true; }],
  cftoken: ['Cloudflare: new token', `<div class="box">${G.token.map(([, t]) => `<div class="row"><span class="ok">${I('ok')}</span><div>${t}</div></div>`).join('')}</div>`, 'Create and copy the token', () => { W.clip = 'sample-setup-token'; }],
  cfdelete: ['Cloudflare: your tokens', '<div class="box"><div class="row"><div><b>FluidMusic setup</b><small>Created today</small></div></div></div>', 'Delete it', () => { W.tokenGone = true; }]
};
const veil = (d) => {
  const v = W.veil; if (!v) return '';
  if (v.k === 'page') { let p = PV[v.id]; if (!p) { const m = G.methods.find((x) => v.id.startsWith(x.id) && x.steps?.[+v.id.slice(x.id.length)]), s = m.steps[+v.id.slice(m.id.length)]; p = [s.open ? s.open.replace('Open ', '') : m.name, s.nav ? mock(s.nav, s.hi, s.press) : '', s.input ? 'Copy it' : 'Done', () => { if (s.input) W.clip = 'sample-value'; else W.inp[v.id] = '1'; }]; v.p = p; } else v.p = p;
    return `<div class="veil"><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(p[0])}"><p class="mut">Another website opens here. This is a drawing of it.</p><h1 tabindex="-1">${esc(p[0])}</h1>${p[1]}<div class="go">${B(p[2], 'pageok', '', 'pri')}${B('Close', 'veilno', '', 'link')}</div></div></div>`; }
  const how = { phone: ['Touch the fingerprint sensor', 'Touch (mockup)', 'Use my PIN'], computer: ['Use your fingerprint or face on this computer', 'Confirm (mockup)', 'Use my PIN'], browser: ['Use your passkey', 'Use passkey (mockup)', 'Use password and code'], tv: ['Enter your PIN', '', 'Approve on my phone'] }[d];
  return `<div class="veil"><div class="sheet mid" role="dialog" aria-modal="true" aria-label="Confirm it’s you"><div class="disc v">${I('finger')}</div><h1 tabindex="-1">${esc(v.t)}</h1><p>${how[0]}.</p>${d === 'tv' ? `<div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-a="pin" data-v="${n}">${n}</button>`).join('')}</div>` : ''}<div class="go">${how[1] ? B(how[1], 'veilok', '', 'pri') : ''}${B(how[2], 'veilok', '', '')}${B('Cancel', 'veilno', '', 'link')}</div></div></div>`;
};
const sure = (t, then) => { W.veil = { k: 'me', dev: W.act, t, then }; };

/* ---------- Drawing it ---------- */
const parse = (id) => { const [k, ...a] = id.split(':'); return [k, a]; };
function frame(d, pair) {
  const id = ST[d].at(-1), [k, a] = parse(id);
  let inner;
  if (d === 'term') inner = term();
  else {
    const s = S[k](d, ...a), canBack = ST[d].length > 1 && s.go?.length !== 0 || (ST[d].length > 1 && k !== 'cf');
    inner = `${s.bare ? '' : `<div class="head">${canBack ? `<button type="button" data-a="back">${I('back')}Back</button>` : ''}${s.n ? `<span class="n">Step ${s.n[0]} of ${s.n[1]}</span>` : ''}</div>${s.n ? `<div class="bar"><i style="width:${s.n[0] / s.n[1] * 100}%"></i></div>` : ''}`}
      <div class="scr"><div class="one ${s.wide ? 'wide' : ''} ${s.mid ? 'mid' : ''}">${s.art || ''}<h1 tabindex="-1">${s.t}</h1>${s.p ? `<p>${s.p}</p>` : ''}${s.why ? `<p class="why">${s.why}</p>` : ''}${s.b || ''}${s.go?.length ? `<div class="go">${s.go.map(([l, ac, v, c]) => B(l, ac, v, c || '')).join('')}</div>` : ''}</div></div>`;
  }
  const top = d === 'phone' ? '<div class="stat" aria-hidden="true"><span>9:41</span><span>●●● ▮</span></div>' : d === 'browser' || d === 'computer' || d === 'term' ? `<div class="wbar" aria-hidden="true"><i></i><i></i><i></i><span>${d === 'browser' ? 'FluidMusic · your server' : d === 'term' ? 'Command line' : 'FluidMusic'}</span></div>` : '';
  const lab = W.pair ? `<div class="pairlab">${W.link && d === W.link.dev ? 'The new device' : 'Already linked'}</div>` : '';
  return `<div class="dev ${d} ${pair ? 'pair' : ''} ${W.pair ? 'has' : ''}" data-dev="${d}">${lab}${top}${inner}${W.veil && W.veil.dev === d ? veil(d) : ''}</div>`;
}
let lastKey = '';
function render() {
  $('#devs').innerHTML = Object.entries(DEVS).map(([k, l]) => `<button type="button" data-a="dev" data-v="${k}" aria-pressed="${W.dev === k}">${l}</button>`).join('');
  const slow = Object.entries(W.slow).filter(([, s]) => s >= 25), n = Object.values(W.tasks).filter(Boolean).length;
  $('#rail').innerHTML = `<h2>Try these without help</h2>
    ${TASKS.map(([id, t]) => `<button type="button" class="task ${W.tasks[id] ? 'done' : ''}" data-a="task" data-v="${id}" aria-current="${W.task === id}"><b>${W.tasks[id] ? '✓' : ''}</b><span>${t}</span></button>`).join('')}
    ${W.task ? `<p>${TASKS.find((t) => t[0] === W.task)[2]}</p>` : ''}
    ${W.stuck.length || slow.length ? `<h2>Screens to make simpler</h2><ul>${W.stuck.map((s) => `<li>${esc(s)}</li>`).join('')}${slow.map(([s, t]) => `<li>${esc(s)} (${t} s)</li>`).join('')}</ul>` : ''}
    ${n || W.stuck.length ? `<div class="pick">${`<button type="button" data-a="results">Copy my results</button>`}</div>` : ''}
    <h2>Change what happens</h2>
    <div class="pick" style="margin-bottom:8px">${[['away', false, 'At home'], ['away', true, 'Away']].map(([k, v, l]) => `<button type="button" data-a="sim" data-v="${k}:${v}" aria-pressed="${W[k] === v}">${l}</button>`).join('')}</div>
    <div class="pick"><button type="button" data-a="sim" data-v="fail:${!W.fail}" aria-pressed="${W.fail}">Checks find a problem</button><button type="button" data-a="sim" data-v="broken:tunnel" aria-pressed="${W.broken === 'tunnel'}">Tunnel stops</button><button type="button" data-a="sim" data-v="broken:wrong" aria-pressed="${W.broken === 'wrong'}">Fake server</button><button type="button" data-a="sim" data-v="broken:gate" aria-pressed="${W.broken === 'gate'}">Gate blocks</button></div>`;
  $('#hint').innerHTML = `<span>${W.task ? TASKS.find((t) => t[0] === W.task)[2] : 'Look around, or pick a task.'}</span><button type="button" data-a="rail">Tasks</button>`;
  const act = document.activeElement?.id;
  $('#stage').innerHTML = frame(W.dev) + (W.pair ? frame(W.pair, true) : '');
  const key = W.dev + ST[W.dev].at(-1) + (W.veil ? W.veil.k : '');
  if (act && act.startsWith('f-') && $('#' + act)) $('#' + act).focus();
  else if (key !== lastKey && lastKey) { const root = $(W.veil ? '.veil' : `.dev[data-dev="${W.dev}"]`); (W.dev === 'tv' ? $('.go .btn', root) || $('button', root) : $('h1', root))?.focus({ preventScroll: true }); }
  if (key !== lastKey) { lastKey = key; W.seen = Date.now(); }
  const l = $('.log'); if (l) l.scrollTop = l.scrollHeight;
}
let sayT;
const say = (t) => { const e = $('#say'); e.textContent = t; e.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => e.classList.remove('on'), 3600); };
const titleNow = () => ($(`.dev[data-dev="${W.dev}"] h1`)?.textContent || DEVS[W.dev]);
const leave = () => { const s = Math.round((Date.now() - W.seen) / 1000), t = titleNow(); if (W.task && s >= 25 && s < 600) W.slow[t] = Math.max(W.slow[t] || 0, s); };
const done = (id) => { if (!W.tasks[id]) { W.tasks[id] = true; say('Task done: ' + TASKS.find((t) => t[0] === id)[1]); } };
const to = (id) => { leave(); ST[W.act].push(id); };
const later = (ms, f) => setTimeout(() => { f(); render(); }, ms);
const startLink = (dev) => { W.link = { dev }; W.qr = false; W.codeErr = ''; W.inp.co = ''; W.dev = dev; W.pair = dev === 'phone' ? 'computer' : 'phone'; ST[dev] = ['l:start']; ST[W.pair] = dev === 'phone' ? ['devices'] : ['lib', 'approve']; };

/* ---------- What the buttons do ---------- */
const A = {
  dev: (v) => { W.dev = v; W.pair = null; W.veil = null; },
  to: (v) => to(v), back: () => { leave(); W.wordErr = false; if (ST[W.act].length > 1) ST[W.act].pop(); },
  reset: (v) => { ST[W.act] = [v || home[W.act]]; if (v === 'lib') return; if (W.pair && W.act === W.pair && W.link?.ok) { W.pair = null; } },
  sim: (v) => { const [k, x] = v.split(':'); if (k === 'broken') { W.broken = W.broken === x ? 'none' : x; if (W.broken !== 'none') { W.away = true; if (!W.methods.length) W.methods = ['cloudflare']; } } else W[k] = x === 'true'; },
  rail: () => $('#rail').scrollIntoView({ block: 'start' }),
  stuck: () => { const t = `${titleNow()} (${DEVS[W.dev]})`; if (!W.stuck.includes(t)) W.stuck.push(t); say('Noted. Carry on, or tell Claude what was unclear.'); },
  results: () => { const t = `Done: ${TASKS.filter((x) => W.tasks[x[0]]).map((x) => x[1]).join('; ') || 'nothing yet'}\nNot sure at: ${W.stuck.join('; ') || 'nowhere'}\nPaused at: ${Object.entries(W.slow).map(([a, b]) => `${a} (${b} s)`).join('; ') || 'nowhere'}`; put(t, 'Copied. Paste it to Claude.'); },
  task: (v) => {
    $('main').scrollTop = 0;
    W.task = v; W.pair = null; W.link = null; W.veil = null; W.broken = 'none'; W.away = false; W.fail = false; W.devices = seed();
    if (v === 'words') { W.dev = 'browser'; ST.browser = ['w:1']; W.inp.w11 = ''; W.wordErr = false; }
    if (v === 'away') { Object.assign(W, { dev: 'browser', methods: [], make: -1, final: -1, domOk: false, openedCf: false, tokenGone: false, clip: '' }); W.chk = {}; W.saved = {}; W.inp = {}; ST.browser = ['ask']; }
    if (v === 'phone') startLink('phone');
    if (v === 'tv') startLink('tv');
    if (v === 'fix') { W.dev = 'computer'; W.away = true; W.methods = ['cloudflare']; W.broken = 'tunnel'; ST.computer = ['lib']; }
    if (v === 'lost') { W.dev = 'computer'; ST.computer = ['lib']; }
    if (v === 'cli') { W.dev = 'term'; prompt = ''; log = ['<span class="mut">You’re on the new server. Your main server is at 192.168.1.20.\nPress a command below to run it.</span>']; }
  },
  copy: (v) => put(v, 'Copied'), paste: (v) => { W.inp[v] = W.clip || 'sample-value'; delete W.chk[v]; }, replace: (v) => { delete W.saved[v]; W.inp[v] = ''; delete W.chk[v]; },
  provider: (v) => { W.veil = { k: 'page', id: v, dev: W.act }; }, pageok: () => { const v = W.veil; v.p[3](); W.veil = null; if (v.id === 'cftoken') say('Token copied'); if (v.id === 'cftoken' && ST[W.act].at(-1) === 'cf:3') { W.inp.cftoken = ''; delete W.chk.cftoken; } },
  veilno: () => { W.veil = null; }, veilok: () => { const f = W.veil.then; W.veil = null; f(); }, pin: () => { W.pinN = (W.pinN || 0) + 1; if (W.pinN >= 4) { W.pinN = 0; A.veilok(); } else say('•'.repeat(W.pinN)); },
  wordcheck: () => { if ((W.inp.w11 || '').trim().toLowerCase() === G.words[10]) { W.wordErr = false; to('wdone'); done('words'); } else W.wordErr = true; },
  notnow: () => { ST[W.act] = [home[W.act]]; say('You can turn it on later in Linked devices.'); },
  pick: (v) => { W.pick = v; }, gomethod: () => { const v = W.pick || 'cloudflare'; if (v === 'home') { W.methods = []; ST[W.act] = [home[W.act]]; say('Home only. You can change this any time.'); } else to(v === 'cloudflare' ? 'cf:1' : 'need:' + v); },
  check: (k) => { W.chk[k] = 'run'; later(1100, () => { W.chk[k] = W.fail ? 'bad' : 'ok'; if (!W.fail && W.inp[k] && W.inp[k] !== '1') { W.saved[k] = true; W.inp[k] = ''; } }); },
  fixstep: (k) => { W.fail = false; delete W.chk[k]; say('Fixed in this mockup. Check it again.'); },
  finish: (v) => { if (!W.methods.includes(v)) W.methods.push(v); if (v === 'cfmanual') W.methods = ['cloudflare']; ST[W.act] = [home[W.act], 'anywhere']; done('away'); },
  checktoken: () => { W.chk.cftoken = 'run'; later(1100, () => { W.chk.cftoken = W.fail ? 'bad' : 'ok'; }); }, fixtoken: () => { W.fail = false; W.clip = ''; delete W.chk.cftoken; W.inp.cftoken = ''; A.provider('cftoken'); },
  dom: (v) => { W.dom = v; }, domok: () => { W.domOk = true; },
  make: () => { W.make = 0; const step = () => { W.make++; if (W.make < G.creates.length) later(800, step); }; later(800, step); },
  final: () => { W.final = 0; const step = () => { W.final++; if (W.final < 4) later(700, step); }; later(700, step); },
  cfdone: () => { W.inp.cftoken = ''; W.methods = ['cloudflare', ...W.methods.filter((m) => m !== 'cloudflare')]; ST[W.act] = [home[W.act], 'anywhere']; done('away'); },
  off: (v) => { W.methods = W.methods.filter((m) => m !== v); if (!W.methods.length) A.back(); say(`${M(v).name} is off.`); }, never: () => { W.never = !W.never; },
  fixbroken: () => { W.fixing = true; if (ST[W.act].at(-1) === 'wrong') ST[W.act].pop(); if (ST[W.act].at(-1) !== 'test') ST[W.act].push('test'); later(1500, () => { W.fixing = false; W.broken = 'none'; if (W.task === 'fix') done('fix'); }); },
  retest: () => say('Tested again'), testdone: () => { ST[W.act] = [home[W.act]]; },
  trouble: (v) => { if (v === 'wrong') to('wrong'); else if (v === 'gatefix') { A.fixbroken(); } else if (v === 'words') A.words(); else if (v === 'quality') say('Away from home, music now plays in “Good” quality.'); else if (v === 'resume') say('Uploads are running again.'); else to(v); },
  lock: () => { W.lock = { 1: 5, 5: 60, 60: 1 }[W.lock]; }, strict: () => sure('Change this security setting', () => { W.strict = !W.strict; }), restore: () => { later(900, () => { W.restored = true; }); say('Testing your last backup…'); }, words: () => sure('Make new recovery words', () => { W.inp.w11 = ''; to('w:1'); }),
  rename: (v) => { W.name = v; W.inp.name = dv(v).n; }, savename: (v) => { dv(v).n = (W.inp.name || '').trim() || dv(v).n; W.name = null; },
  remove: (v) => sure(`Remove ${dv(v).n}`, () => gone(v)), lost: (v) => sure(`Cut off ${dv(v).n}`, () => { gone(v); if (v === 'phone') done('lost'); }),
  undo: () => { W.devices = W.undo; ST[W.act] = [home[W.act], 'devices']; say('It’s linked again.'); },
  upgrade: (v) => { const d = dv(v); d.old = false; d.key = 'Security chip'; say(`${d.n} will ask to confirm next time it’s opened.`); },
  showlink: () => { if (!W.pair) { W.link = { dev: W.act === 'phone' ? 'computer' : 'phone' }; W.dev = W.act; W.pair = W.link.dev; ST[W.pair] = ['l:start']; } W.qr = false; to('showlink'); },
  startlink: (v) => { const p = W.dev; startLink(v); if (p !== v) { W.pair = v; W.dev = p; } }, qr: () => { W.qr = true; },
  nearby: () => { A.match(); }, typed: () => { const c = (W.inp.co || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c !== 'K7MQ4XRD') { W.codeErr = c ? 'That code isn’t right. Check it on the other screen.' : 'Type the code from the other screen.'; return; } W.codeErr = ''; A.match(); },
  match: () => { const n = W.link?.dev || W.act, o = W.dev === n ? W.pair : W.dev; if (!W.link) { startLink(W.act); return; } ST[n].push('l:match'); if (o) ST[o] = [home[o], 'approve']; },
  approve: () => sure(`Link ${newName()}`, () => { const n = W.link.dev; W.link.ok = true; ST[n] = ['l:done']; ST[W.act] = [home[W.act], 'approved']; W.devices.push({ id: 'new' + W.devices.length, i: n, n: newName(), k: DEVS[n], p: 'Full app', key: 'Security chip', by: dv(ME[W.act])?.n || 'The server page', seen: 'Now' }); if (W.task === 'phone' && n === 'phone') done('phone'); if (W.task === 'tv' && n === 'tv') done('tv'); }),
  nomatch: () => { ST[W.dev] = [home[W.dev], 'nomatch']; if (W.pair) ST[W.pair] = [home[W.pair], 'nomatch']; },
  linkdone: () => { ST[W.act] = [home[W.act]]; W.dev = W.act; W.pair = null; W.link = null; },
  cli: (v) => { log.push(`<u>$</u> ${esc(v)}\n${esc(CLI[v]())}`); },
  cli2: () => { log[log.length - 1] += '••••-••••\n\nCheck that this number shows on the device you approve with:\n\n    482 913\n\nWhat this server may do: store backups only\nDo the numbers match? [y/n] '; prompt = 'match'; },
  cli3: () => { log[log.length - 1] += 'y\nWaiting for approval on Studio computer… approved.\n\n✓ Connected. This server stores backups for Studio server.'; prompt = ''; done('cli'); },
  cli4: () => { log[log.length - 1] += 'n\nStopped, and nothing was linked. Run link-code on your main server for a new code.'; prompt = ''; }
};
function gone(v) { W.undo = [...W.devices]; W.goneName = dv(v).n; W.devices = W.devices.filter((d) => d.id !== v); ST[W.act] = [home[W.act], 'gone']; }
function put(t, m) { W.clip = t; navigator.clipboard?.writeText(t).then(() => say(m), () => say(m)); if (!navigator.clipboard) say(m); }

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  W.act = b.closest('.dev')?.dataset.dev || W.dev;
  A[b.dataset.a]?.(b.dataset.v); render();
});
document.addEventListener('input', (e) => { const k = e.target.dataset.in; if (!k) return; const had = !!W.inp[k]; W.inp[k] = e.target.value; W.codeErr = ''; if (had !== !!W.inp[k] && (k === 'cftoken' || /\d$/.test(k)) && k !== 'w11') render(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input')) { const m = $('.go .pri', e.target.closest('.dev')); m?.click(); return; }
  if (e.key === 'Escape' && W.veil) { W.veil = null; render(); return; }
  if (W.dev !== 'tv' || !e.key.startsWith('Arrow') || e.target.matches('input')) return;
  const root = $('.dev.tv .veil') || $('.dev.tv'), all = [...root.querySelectorAll('button,summary,input')]; if (!all.length) return;
  e.preventDefault(); const i = all.indexOf(document.activeElement); all[Math.max(0, Math.min(all.length - 1, i + (/Down|Right/.test(e.key) ? 1 : -1)))].focus();
});
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ tasks: W.tasks, stuck: W.stuck, slow: W.slow }));
const boot = (d) => { Object.assign(W, { tasks: d?.tasks || {}, stuck: d?.stuck || [], slow: d?.slow || {} }); A.task('away'); W.act = 'browser'; render(); };
if (hot?.ready) hot.ready(boot); else boot(hot?.data);
window.__W = W; window.__ST = ST;
}
