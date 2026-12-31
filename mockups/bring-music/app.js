/* FluidMusic, bringing music over: a clickable mockup. Everything in it is made up. */
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const DEVS = { computer: 'Computer', phone: 'Phone' };
const STEPS = { get: 'Get your file', ready: 'Choose', find: 'Finding songs', missing: 'Not found', down: 'Downloads', album: 'Album covers' };
const NOTES = {
  get: 'Press Open Exportify. This time your browser doesn’t open, so you can see what the app says.',
  ready: 'One button brings everything. Choosing is optional, and you can set a size limit.',
  find: 'Press Stop, then Continue. It keeps its place, also after the app was closed.',
  missing: 'Every song that wasn’t found. Search, sort, try all again, find one yourself, or remove them all.',
  down: 'Everything on its way, in order. Press × to take a song out before it downloads.',
  album: 'An album made from a playlist now shows each song’s own cover.',
};
const A1 = ['Neon', 'Salt', 'Paper', 'Harbor', 'Quiet', 'Glass', 'Copper', 'Winter'];
const A2 = ['Lanterns', 'Tide', 'Orchard', 'Signal', 'Rooms', 'Avenue', 'Weather'];
const WHO = ['Mira Vale', 'Juniper Coast', 'The Low Lights', 'Odd Hours', 'Brandt'];
const PICS = ['neon', 'salt', 'glass', 'juniper', 'quiet', 'paper'];
const song = (i) => ({ id: i, t: `${A1[i % 8]} ${A2[(i * 3 + (i >> 3)) % 7]}`, a: WHO[(i * 2) % 5], pic: PICS[(i * 5 + 1) % 6], day: 2019 + (i * 7) % 6 });
const LISTS = [['Liked songs', 120], ['Road trip', 48], ['Rainy days', 36], ['Gym', 36]].map(([n, c], l) => ({ n, songs: Array.from({ length: c }, (_, i) => song(i + l * 11)) }));
const TOTAL = LISTS.reduce((n, l) => n + l.songs.length, 0);
const fresh = () => ({ found: 0, run: true, tab: 'songs', gone: [], again: 0, words: '', sort: 'Playlist order', dl: 0, dlRun: true, failed: [5, 11], choosing: false, open: -1, period: 'any', order: 'same', most: 0, size: 0, dlWords: '', listWords: '', albumWords: '', cut: 0, dlGone: [], off: new Set(), toast: null, picking: null });
const S = { dev: innerWidth < 720 ? 'phone' : 'computer', at: 'get', ...fresh() };
const N = 120, DL = 24;
const miss = () => LISTS[0].songs.map((s, i) => ({ ...s, i })).filter((s) => s.i % 9 === 4 && s.i < (S.cut || S.found) && !S.gone.includes(s.i));
const songs = (n) => `${n.toLocaleString()} ${n === 1 ? 'song' : 'songs'}`;
const some = (l, li) => {
  if (S.off.has(`${li}`)) return 0;
  const y = { any: 0, month: 2025, year: 2024, years5: 2020 }[S.period];
  const n = l.songs.filter((s, i) => !S.off.has(`${li}:${i}`) && s.day >= y).length;
  return S.most ? Math.min(n, S.most) : n;
};
// About what a song takes once it's downloaded.
const MB = 3.4;
const mb = (n) => (n * MB >= 1000 ? `${(n * MB / 1000).toFixed(1)} GB` : `${Math.round(n * MB)} MB`);
const sel = (k, o) => `<select data-set="${k}" id="${k}">${o.map(([v, n]) => `<option value="${v}"${String(S[k]) === String(v) ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
const bar = (p) => `<div class="pb"><i style="width:${Math.round(p * 100)}%"></i></div>`;
const hero = (art, name, sub, btns) => `<div class="hero">${art}<div><h2 class="t">${name}</h2><p class="m" style="margin:0 0 12px">${sub}</p><div class="row">${btns}</div></div></div>`;

const V = {
  get: () => `<div class="w"><h2 class="t">Spotify</h2><p class="m">Bring all your playlists in two steps.</p>
    <div class="step"><i>1</i><div><p>Open Exportify, sign in with Spotify and press Export All.</p><button class="btn v" data-a="exportify">Open Exportify</button></div></div>
    <div class="step"><i>2</i><div><p>Choose the file it saved.</p><button class="btn" data-a="file">Choose the file</button></div></div></div>`,
  ready() {
    const all = LISTS.reduce((x, l, i) => x + some(l, i), 0);
    const n = S.size ? Math.min(all, Math.floor(S.size / MB)) : all;
    if (S.open >= 0) {
      const l = LISTS[S.open], li = S.open;
      const w = S.listWords.toLowerCase().trim(), shown = l.songs.map((s, i) => ({ s, i })).filter(({ s }) => `${s.t} ${s.a}`.toLowerCase().includes(w));
      const every = shown.every(({ i }) => !S.off.has(`${li}:${i}`));
      return `<div class="w"><div class="top"><div class="row"><button class="lnk" data-a="closeList">‹ Back</button><b class="nm">${l.n}</b>${shown.length ? `<button class="lnk" data-a="tickAll">${every ? 'Untick all' : 'Tick all'}</button>` : ''}</div>
        <input class="find" id="listWords" type="search" placeholder="Find a song or artist" aria-label="Find a song or artist" value="${esc(S.listWords)}"></div>
        <p class="m">${shown.length ? 'Untick the songs you don’t want.' : 'No songs match.'}</p>
        ${shown.map(({ s, i }) => `<div class="li"><label><input type="checkbox" data-off="${li}:${i}"${S.off.has(`${li}:${i}`) ? '' : ' checked'}><span class="tx"><b>${s.t}</b><small>${s.a} · added ${s.day}</small></span></label></div>`).join('')}</div>
        <div class="go w"><button class="big" data-a="closeList">Done</button></div>`;
    }
    if (!S.choosing) return `<div class="w"><h2 class="t">Your music is ready</h2><p class="m">${LISTS.length} playlists, ${songs(TOTAL)}, about ${mb(TOTAL)} if you download them</p>
      <button class="big" data-a="bring">Bring everything</button><br><button class="lnk" data-a="choose" style="margin-top:10px">Choose what to bring</button></div>`;
    return `<div class="w"><div class="top"><button class="lnk" data-a="unchoose">‹ Back</button></div><h2 class="t">Choose what to bring</h2>
      <div class="set"><label for="period">Songs you added</label>${sel('period', [['any', 'Any time'], ['month', 'In the past month'], ['year', 'In the past year'], ['years5', 'In the past 5 years']])}</div>
      <div class="set"><label for="order">Order</label>${sel('order', [['same', 'Same as now'], ['newest', 'Newest first'], ['oldest', 'Oldest first']])}</div>
      <div class="set"><label for="most">From each playlist</label>${sel('most', [[0, 'All songs'], [25, 'The first 25 songs'], [50, 'The first 50 songs'], [100, 'The first 100 songs']])}</div>
      <div class="set"><label for="size">Size limit</label>${sel('size', [[0, 'No limit'], [250, '250 MB'], [500, '500 MB'], [1000, '1 GB'], [2000, '2 GB'], [5000, '5 GB'], [10000, '10 GB']])}</div>
      <p class="m">${n < all ? `The first ${songs(n)} fit.` : `About ${mb(n)} if you download them all.`}</p>
      <h3>Playlists</h3>${LISTS.map((l, i) => `<div class="li"><label><input type="checkbox" data-off="${i}"${S.off.has(`${i}`) ? '' : ' checked'}><span class="tx"><b>${l.n}</b><small>${some(l, i) === l.songs.length ? songs(l.songs.length) : `${some(l, i)} of ${songs(l.songs.length)}`}</small></span></label>${S.off.has(`${i}`) ? '' : `<button class="btn" data-a="openList" data-i="${i}">Choose songs</button>`}</div>`).join('')}</div>
      <div class="go w"><button class="big" data-a="bring"${n ? '' : ' disabled'}>${n ? `Bring ${songs(n)}` : 'Nothing chosen'}</button></div>`;
  },
  find: () => list('songs'),
  missing: () => list('missing'),
  down() {
    const line = LISTS[1].songs.slice(0, DL).map((x, i) => ({ ...x, i })).filter((x) => x.i >= S.dl && !S.dlGone.includes(x.i));
    const live = line.length > 0, w = S.dlWords.toLowerCase().trim(), total = DL - S.dlGone.length;
    const shown = line.filter((x) => `${x.t} ${x.a}`.toLowerCase().includes(w));
    const failed = S.dl > 11 ? S.failed : [];
    const here = total - line.length - failed.length;
    return `<h2 class="t">Downloads</h2>
      ${live ? `<div class="box${S.dlRun ? '' : ' off'}"><div class="row"><div><p><b>${S.dlRun ? 'Downloading' : 'Stopped'}</b></p><small>${songs(line.length)} to go</small></div><div class="row">${S.dlRun ? '<button class="btn" data-a="dlStop">Stop</button>' : '<button class="btn v" data-a="dlGo">Continue</button>'}<button class="lnk bad" data-a="dlClear">Cancel the rest</button></div></div>${bar(here / total)}</div>` : ''}
      ${failed.length ? `<div class="box"><div class="row"><div><p><b>${songs(failed.length)} didn’t download</b></p><small>YouTube didn’t answer</small></div><div class="row"><button class="btn v" data-a="dlRetry">Try all again</button><button class="lnk bad" data-a="dlFailClear">Remove all</button></div></div>
        ${failed.map((f) => { const x = LISTS[1].songs[f]; return `<div class="tr"><img src="images/${x.pic}.jpg" alt=""><div class="tx"><b>${x.t}</b><small>${x.a}</small></div><button class="btn" data-a="dlOne" data-i="${f}">Try again</button></div>`; }).join('')}</div>` : ''}
      ${live ? `<h3>Up next</h3><input class="find" id="dlWords" type="search" placeholder="Find a song or artist" aria-label="Find a song or artist" value="${esc(S.dlWords)}">
        ${shown.map((x) => `<div class="tr"><img src="images/${x.pic}.jpg" alt=""><div class="tx"><b>${x.t}</b><small>${x.a} · ${!S.dlRun ? 'Stopped' : x.i === line[0].i ? 'Downloading…' : 'Waiting…'}</small></div><button class="x" data-a="dlDrop" data-i="${x.i}" aria-label="Don’t download ${x.t}">×</button></div>`).join('') || '<p class="m">No songs match.</p>'}` : '<p class="m">Nothing is downloading. The songs are in Your Library.</p>'}`;
  },
  album: () => hero('<img src="images/salt.jpg" alt="">', 'Road trip', `Album from your playlist · ${songs(12)}`, '<button class="btn v" data-a="play">Play</button><button class="btn" data-a="play">Shuffle</button>') +
    `<div class="top"><input class="find" id="albumWords" type="search" placeholder="Find a song or artist" aria-label="Find a song or artist" value="${esc(S.albumWords)}"></div>` + (
    LISTS[1].songs.slice(0, 12).map((s, i) => `${s.t} ${s.a}`.toLowerCase().includes(S.albumWords.toLowerCase().trim()) && `<div class="tr"><span>${i + 1}</span><img src="images/${s.pic}.jpg" alt="Cover of ${s.t}"><div class="tx"><b>${s.t}</b><small>${s.a}</small></div></div>`).filter(Boolean).join('') || '<p class="m">No songs match.</p>'),
};
function list(tab) {
  const m = miss(), here = LISTS[0].songs.slice(0, S.cut || S.found).filter((s, i) => i % 9 !== 4 && !S.gone.includes(i));
  const live = S.found < N;
  const w = S.words.toLowerCase().trim();
  let shown = m.filter((s) => `${s.t} ${s.a}`.toLowerCase().includes(w));
  if (S.sort !== 'Playlist order') shown = shown.sort((a, b) => (S.sort === 'A to Z' ? a.t.localeCompare(b.t) : a.a.localeCompare(b.a) || a.t.localeCompare(b.t)));
  return hero('<div class="art">♥</div>', 'Liked songs', songs(here.length), '<button class="btn v" data-a="play">Play</button><button class="btn" data-a="dlStart">Download songs</button>') +
    (live ? `<div class="box${S.run ? '' : ' off'}"><div class="row"><div><p><b>${S.run ? 'Finding your songs' : 'Stopped'}</b></p><small>${S.found} of ${N}${S.run ? '' : '. It keeps its place.'}</small></div>${S.run ? '<button class="btn" data-a="stop">Stop</button>' : '<div class="row"><button class="btn v" data-a="go">Continue</button><button class="lnk bad" data-a="cancelRest">Cancel the rest</button></div>'}</div>${bar(S.found / N)}</div>` : '') +
    `<div><div class="seg" role="group" aria-label="Show"><button data-a="tabSongs" aria-pressed="${tab === 'songs'}">Songs ${here.length}</button><button data-a="tabMissing" aria-pressed="${tab === 'missing'}">Not found ${m.length}</button></div></div>` +
    (tab === 'songs' ? here.slice(0, 60).map((s, i) => `<div class="tr"><span>${i + 1}</span><img src="images/${s.pic}.jpg" alt=""><div class="tx"><b>${s.t}</b><small>${s.a}</small></div></div>`).join('')
      : m.length ? `<div class="row" style="margin-bottom:10px"><input class="find" id="words" type="search" placeholder="Find a song or artist" aria-label="Find a song or artist" value="${esc(S.words)}">${sel('sort', ['Playlist order', 'A to Z', 'Artist'].map((x) => [x, x])).replace('<select', '<select class="btn" aria-label="Sort songs"')}<button class="btn v" data-a="allAgain">Try all again</button><button class="lnk bad" data-a="allGone">Remove all</button></div>
        ${shown.map((s, i) => `<div class="tr"><span>${i + 1}</span><div class="tx"><b>${s.t}</b><small>${s.a}</small></div><button class="btn" data-a="pick" data-i="${s.i}">Find</button><button class="x" data-a="drop" data-i="${s.i}" aria-label="Remove ${s.t}">×</button></div>`).join('') || '<p class="m">No songs match.</p>'}`
        : `<p class="m">${live ? 'Nothing here so far.' : 'Every song was found.'}</p>`);
}
function pickPage() {
  const s = LISTS[0].songs[S.picking];
  return `<div class="w"><button class="lnk" data-a="unpick">‹ Back</button><h2 class="t">Choose the right song</h2><p class="m">Looking for “${s.t}” by ${s.a}</p>
    ${['', ' (Live)', ' (Official audio)'].map((x, i) => `<div class="tr"><img src="images/${PICS[i * 2]}.jpg" alt=""><div class="tx"><b>${s.t}${x}</b><small>${s.a} · 3:${12 + i * 9}</small></div><button class="btn v" data-a="use">Use this one</button></div>`).join('')}</div>`;
}
let drawn = '';
function draw() {
  const pick = (o, cur, a) => Object.entries(o).map(([k, n]) => `<button type="button" data-${a}="${k}" aria-pressed="${k === cur}">${n}</button>`).join('');
  $('#steps').innerHTML = pick(STEPS, S.at, 'step');
  $('#devs').innerHTML = pick(DEVS, S.dev, 'dev');
  $('#note').textContent = NOTES[S.at];
  const key = `${S.dev} ${S.at} ${S.choosing} ${S.open} ${S.picking}`, top = drawn === key ? $('.view').scrollTop : 0;
  const foc = document.activeElement, id = foc?.id, at = foc?.selectionStart, act = foc?.dataset?.a, i = foc?.dataset?.i;
  const d = $('#dev');
  d.className = S.dev;
  const side = `<aside><b><img src="images/icon.svg" alt="">FluidMusic</b>${['Home', 'Search', 'Your Library', 'Downloads', 'Radio'].map((x) => `<p${x === 'Downloads' && S.at === 'down' ? ' class="on"' : ''}>${x}</p>`).join('')}<h2>Playlists</h2><p${/find|missing/.test(S.at) ? ' class="on"' : ''}>Liked songs</p><p>Road trip</p></aside>`;
  d.innerHTML = side + `<div class="view">${S.picking !== null ? pickPage() : V[S.at]()}</div>` + (S.toast ? `<div class="toast" role="status"><span>${S.toast.text}</span>${S.toast.label ? `<button data-a="toast">${S.toast.label}</button>` : ''}</div>` : '');
  drawn = key;
  $('.view').scrollTop = top;
  const back = id ? document.getElementById(id) : act ? d.querySelector(`[data-a="${act}"]${i ? `[data-i="${i}"]` : ''}`) : null;
  back?.focus({ preventScroll: true });
  if (/words/i.test(id ?? '') && back) back.setSelectionRange(at, at);
}
let timer = 0;
function toast(text, label, run) {
  clearTimeout(timer);
  S.toast = { text, label, run };
  timer = setTimeout(() => { S.toast = null; draw(); }, 6000);
}
const go = (at) => { S.at = at; S.picking = null; S.open = -1; S.toast = null; if (at === 'missing' && S.found < N) { S.found = N; } };
const A = {
  exportify() { toast('Your browser didn’t open.', 'Copy the link', () => toast('Link copied')); },
  file() { go('ready'); },
  choose() { S.choosing = true; }, unchoose() { S.choosing = false; },
  openList(i) { S.open = i; S.listWords = ''; },
  tickAll() { const li = S.open, w = S.listWords.toLowerCase().trim(), k = LISTS[li].songs.flatMap((s, i) => (`${s.t} ${s.a}`.toLowerCase().includes(w) ? [`${li}:${i}`] : [])), on = k.every((x) => !S.off.has(x)); k.forEach((x) => (on ? S.off.add(x) : S.off.delete(x))); }, closeList() { S.open = -1; },
  bring() { go('find'); S.found = 0; S.cut = 0; S.run = true; S.gone = []; toast('Added your playlists', 'Undo', () => go('ready')); },
  cancelRest() { const was = S.found; S.cut = was; S.found = N; toast(`Kept the songs it found. ${songs(N - was)} left out`, 'Undo', () => { S.found = was; S.cut = 0; }); },
  stop() { S.run = false; }, go() { S.run = true; },
  tabSongs() { S.at = 'find'; }, tabMissing() { S.at = 'missing'; },
  allAgain() { const m = miss(), hit = m.filter((_, i) => i % 3 === 0).map((s) => s.i); S.gone.push(...hit); toast(hit.length ? `Found ${songs(hit.length)} more` : 'None of them were found'); },
  allGone() { const was = [...S.gone], m = miss().map((x) => x.i); S.gone.push(...m); S.at = 'find'; toast(`Removed ${songs(m.length)}`, 'Undo', () => { S.gone = was; S.at = 'missing'; }); },
  pick(i) { S.picking = i; }, unpick() { S.picking = null; },
  use() { S.gone.push(S.picking); S.picking = null; toast('Added to Liked songs'); },
  drop(i) { S.gone.push(i); toast(`Removed ${LISTS[0].songs[i].t}`, 'Undo', () => { S.gone = S.gone.filter((x) => x !== i); }); },
  dlStart() { go('down'); S.dl = 0; S.dlRun = true; S.failed = [5, 11]; S.dlGone = []; },
  dlStop() { S.dlRun = false; }, dlGo() { S.dlRun = true; },
  dlClear() { const was = S.dl; S.dl = DL; toast('Removed the songs still to come', 'Undo', () => { S.dl = was; }); },
  dlDrop(i) { S.dlGone.push(i); toast(`${LISTS[1].songs[i].t} won’t be downloaded`, 'Undo', () => { S.dlGone = S.dlGone.filter((x) => x !== i); }); },
  dlFailClear() { const was = S.failed; S.failed = []; toast('Removed them', 'Undo', () => { S.failed = was; }); },
  dlRetry() { S.failed = []; toast('Downloaded them this time'); }, dlOne(i) { S.failed = S.failed.filter((x) => x !== i); toast('Downloaded it this time'); },
  play() { toast('Playing'); },
  toast() { const run = S.toast?.run; S.toast = null; run?.(); },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const { a, dev, step, i } = b.dataset;
  if (dev) S.dev = dev; else if (step) go(step); else A[a]?.(i === undefined ? undefined : Number(i));
  draw();
});
document.addEventListener('change', (e) => {
  const { set, off } = e.target.dataset;
  if (set) S[set] = /most|size/.test(set) ? Number(e.target.value) : e.target.value;
  else if (off !== undefined) e.target.checked ? S.off.delete(off) : S.off.add(off);
  else return;
  draw();
});
document.addEventListener('input', (e) => { if (/words/i.test(e.target.id)) { S[e.target.id] = e.target.value; draw(); } });
setInterval(() => {
  // Not while a menu is open: drawing again would close it.
  if (document.activeElement?.tagName === 'SELECT' || S.picking !== null) return;
  if (/find|missing/.test(S.at) && S.run && S.found < N) { S.found = Math.min(N, S.found + 4); draw(); }
  if (S.at === 'down' && S.dlRun && S.dl < DL) { do S.dl++; while (S.dl < DL && S.dlGone.includes(S.dl)); draw(); }
}, 900);
draw();
}
