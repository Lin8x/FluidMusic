/* FluidMusic simple start: a clickable mockup. Everything in it is made up. */
{
const $ = (s) => document.querySelector(s);
const DEVS = { computer: 'Computer', phone: 'Android phone', iphone: 'iPhone', tv: 'TV', web: 'Browser' };
const CASES = { found: 'Has songs', none: 'No songs', no: 'Presses “Don’t allow”' };
// How many presses of the main button it takes today to reach Home (names typed aren't counted).
const TODAY = { computer: 16, phone: 18, iphone: 15, tv: 18, web: 17 };
const SONGS = [['neon', 'Neon Arcade'], ['salt', 'Salt Roads'], ['glass', 'Glass Hours'], ['juniper', 'Juniper'], ['quiet', 'Quiet Rooms'], ['paper', 'Paper Boats']];
const S = { dev: 'computer', kase: 'found', at: 'welcome', sys: '', playing: '', presses: 0, songs: false };
const asks = () => ({ phone: 'Allow <b>FluidMusic</b> to access music and audio on this device?', tv: 'Allow <b>FluidMusic</b> to access music and audio on this device?', computer: '“FluidMusic” would like to access files in your Music folder.', web: 'Your browser’s own window opens here: choose your Music folder.' }[S.dev]);
// iPhone has nothing to ask. A computer only asks on a Mac, so the mockup shows it in the "Don't allow" case.
const needsAsk = () => S.dev !== 'iphone' && (S.dev !== 'computer' || S.kase === 'no');

const ring = `<div class="ring" aria-hidden="true">${Array.from({ length: 60 }, (_, i) => `<i style="transform:rotate(${i * 6}deg);--h:${9 + Math.round(13 * Math.abs(Math.sin(i * 2.3)))}%"></i>`).join('')}<img src="images/icon.svg" alt=""></div>`;
const V = {
  welcome: () => `<div class="view wel"><div class="in">${ring}<h2 class="word">FluidMusic</h2><p class="tag">Your music, all in one place.</p>
    <button class="big" data-a="start">Start listening</button><button class="lnk" data-a="have">I already use FluidMusic</button></div></div>`,
  have: () => `<div class="view ask"><div class="in"><h2>Where do you use it now?</h2>
    <button class="opt v" data-a="near"><b>On another phone or computer</b><small>Brings your playlists and likes here.</small></button>
    <button class="opt" data-a="server"><b>On a home server</b><small>If someone set one up for you.</small></button>
    <button class="lnk" data-a="back">Back</button></div></div>`,
  near: () => `<div class="view ask"><div class="in"><h2>Open FluidMusic on your other device</h2><p>It shows up here by itself. Check that both screens show the same six numbers.</p>
    <button class="opt v" data-a="linked"><b>Kitchen phone</b><small>Found nearby. Press to connect.</small></button><button class="lnk" data-a="have">Back</button></div></div>`,
  server: () => `<div class="view ask"><div class="in"><h2>Choose your server</h2>
    <button class="opt v" data-a="linked"><b>Home server</b><small>Found on your Wi-Fi. Press to connect.</small></button><button class="lnk" data-a="say">Type an address instead</button><button class="lnk" data-a="have">Back</button></div></div>`,
  address: () => `<div class="view ask"><div class="in"><h2>Type your server’s address</h2><label for="addr">The person who set it up can tell you.</label>
    <input id="addr" placeholder="music.home:8920" autocomplete="off" spellcheck="false"><button class="big v" data-a="linked">Connect</button><button class="lnk" data-a="server">Back</button></div></div>`,
  home: () => `<div class="view home"><h2>Good evening</h2>${S.songs ? full() : empty()}</div>${S.playing ? `<div class="now"><img src="images/${S.playing[0]}.jpg" alt=""><div><b>${S.playing[1]}</b><small>Playing now</small></div></div>` : ''}`
};
const full = () => `<button class="play" data-a="play"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#fff"/><path d="M19 14l16 10-16 10z" fill="#5E5CE6"/></svg><span>Play my music<small>214 songs found</small></span></button>
  <h3>Your albums</h3><div class="grid">${SONGS.map(([f, n]) => `<div><img src="images/${f}.jpg" alt=""><span>${n}</span></div>`).join('')}</div>`;
const thing = () => ({ tv: 'TV', web: 'folder', computer: 'computer' }[S.dev] || 'phone');
const empty = () => S.kase === 'no' && S.dev !== 'iphone'
  ? `<div class="card"><h3>FluidMusic can’t see your songs yet</h3><p>It needs your OK first. It only plays them. Nothing is changed or sent anywhere.</p><button class="big v" data-a="retry">Find my songs</button><button class="lnk" data-a="radio">Play the radio instead</button></div>`
  : `<div class="card"><h3>No songs on this ${thing()} yet</h3><p>You can listen to free radio right now.</p><button class="big v" data-a="radio">Play the radio</button><button class="lnk" data-a="add">Add my own songs</button></div>`;

function draw(focus) {
  const pick = (o, cur, a) => Object.entries(o).map(([k, n]) => `<button type="button" data-${a}="${k}" aria-pressed="${k === cur}">${n}</button>`).join('');
  $('#devs').innerHTML = pick(DEVS, S.dev, 'dev');
  $('#cases').innerHTML = pick(CASES, S.kase, 'case');
  const top = /phone/.test(S.dev) ? '<div class="stat"><span>9:41</span><span>100%</span></div>' : S.dev === 'tv' ? '' : `<div class="bar">${S.dev === 'web' ? 'FluidMusic in a browser' : 'FluidMusic'}</div>`;
  const d = $('#dev');
  d.className = S.dev;
  d.innerHTML = top + V[S.at]() + (S.sys ? `<div class="sys" role="dialog" aria-label="A question from the device"><div><p>${S.sys}</p><button data-a="yes">${S.dev === 'web' ? 'Choose folder' : 'Allow'}</button><button data-a="deny">${S.dev === 'web' ? 'Cancel' : 'Don’t allow'}</button></div></div>` : '');
  $('#count').innerHTML = S.at === 'home' && !S.sys
    ? `In the app after <b>${S.presses} ${S.presses === 1 ? 'press' : 'presses'}</b>. Today it takes ${TODAY[S.dev]} and typing a name.`
    : 'Press whatever stands out most.';
  if (focus) (d.querySelector('.sys button') || d.querySelector('.big,.opt.v,.play'))?.focus({ preventScroll: true });
}
const reset = () => Object.assign(S, { at: 'welcome', sys: '', playing: '', presses: 0, songs: false });
const land = (ok) => Object.assign(S, { at: 'home', sys: '', songs: ok });
const A = {
  restart: reset,
  start() { if (needsAsk()) S.sys = asks(); else land(S.kase === 'found'); },
  yes() { land(S.kase !== 'none'); },
  deny() { land(false); S.kase = 'no'; },
  retry() { S.sys = asks(); },
  have() { S.at = 'have'; }, back() { S.at = 'welcome'; }, near() { S.at = 'near'; }, server() { S.at = 'server'; },
  linked() { land(true); },
  play() { S.playing = ['neon', 'Neon Arcade']; }, radio() { S.playing = ['quiet', 'Harbor Radio']; },
  add() { S.songs = true; }, say() { S.at = 'address'; }
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const { a, dev, case: k } = b.dataset;
  if (dev) { S.dev = dev; reset(); } else if (k) { S.kase = k; reset(); } else {
    if (S.at !== 'home') S.presses++;
    A[a]?.();
  }
  draw(!!a);
});
draw();
}
