  snapK(keys) { const o = {}; keys.forEach((k) => { o[k] = this.state[k]; }); return o; }
  people() { return this.state.people || []; }
  pbg(n) { const p = this.people().find((x) => x.n === n); return p ? this.avBg(p.bg, p.img) : '#3A3A44'; }
  avBg(bg, img) { return img ? 'url(' + img + ') center / cover no-repeat, ' + bg : bg; }
  pi(n) { const p = this.people().find((x) => x.n === n); return p && p.img ? '' : (n || '?')[0]; }
  suPhoto(e) { const f = e && e.target && e.target.files && e.target.files[0]; if (!f) return; if (!/^image\//.test(f.type)) { this.say('Pick an image file'); return; }
    const r = new FileReader(); r.onload = () => { const im = new Image(); im.onload = () => { const S = 256; const cv = document.createElement('canvas'); cv.width = S; cv.height = S; const k = Math.min(im.width, im.height); cv.getContext('2d').drawImage(im, (im.width - k) / 2, (im.height - k) / 2, k, k, 0, 0, S, S);
      this.setState({ setup: { ...this.state.setup, img: cv.toDataURL('image/jpeg', 0.85) } }); }; im.onerror = () => this.say('That image could not be opened'); im.src = r.result; }; r.readAsDataURL(f); if (e.target) e.target.value = ''; }
  pdef(n) { return { sec: { lockKind: 'PIN', pin1: '', tPin: false, tDecoy: false, decoyPin: '', tDecoyStart: false, decoyAl: { juniper: true, quiet: true }, decoyPl: { focus: true }, tBio: false, bioOpens: 'Full library' }, real: { ...FM_SET_DEFAULT }, decoy: null }; }
  suStart(mode) { const s = this.state; const n = this.people().length; this.setState({ setup: mode === 'edit' ? { mode, step: 'name', name: s.profile, bg: (this.people().find((x) => x.n === s.profile) || {}).bg || FM_COLORS[0], img: (this.people().find((x) => x.n === s.profile) || {}).img || '', pin: '', orig: s.profile } : { mode, step: 'name', name: '', bg: FM_COLORS[n % FM_COLORS.length], pin: '' }, whoPick: false, avatar: false, menu: null }); }
  suNext() { const s = this.state; const u = s.setup; if (!u) return; const name = (u.name || '').trim();
    if (u.step === 'name') { if (!name) { this.say('Type a name first'); return; } if (this.people().some((p) => p.n.toLowerCase() === name.toLowerCase() && p.n !== u.orig)) { this.say('Someone on this device already uses that name'); return; }
      if (u.mode === 'edit') { this.renameP(u.orig, name, u.bg, u.img || ''); this.setState({ setup: null }); this.say('Profile saved'); return; }
      this.setState({ setup: { ...u, name, step: 'pin' } }); return; }
    if (u.pin && this.pshort(u.pin, u.kind)) { this.say(this.pshort(u.pin, u.kind)); return; } this.suFinish(u.pin || ''); }
  kindOf(n) { const s = this.state; return ((n && n !== s.profile ? this.pget(n).sec.lockKind : s.lockKind) || 'PIN'); }
  pclean(v, kind) { return kind === 'Password' ? String(v).slice(0, 64) : String(v).replace(/\D/g, '').slice(0, 12); }
  pmax(kind) { return kind === 'Password' ? 64 : 12; }
  pmin(kind) { return kind === 'Password' ? 8 : 1; }
  pshort(v, kind) { if (v.length >= this.pmin(kind)) return ''; return kind === 'Password' ? 'Use at least 8 characters' : 'Enter a PIN'; }
  kw(kind) { return kind === 'Password' ? 'password' : 'PIN'; }
  setKind(k) { const s = this.state; if ((s.lockKind || 'PIN') === k) return; this.setState({ lockKind: k, pin1: '', decoyPin: '', tPin: false, tDecoy: false, pinDraft: '', dpDraft: '' }); this.say(k === 'Password' ? 'Now using a password. Set a new one to turn the lock back on.' : 'Now using a PIN. Set a new one to turn the lock back on.'); }
  pinGo() { const v = this.state.pin; if (!v) { this.setState({ pinErr: false }); return; } this.unlock ? this.unlock(v) : this.tryPin(v); }
  suFinish(pin) { const s = this.state; const u = s.setup; const n = u.name.trim(); const d = this.pdef(n); d.sec = { ...d.sec, lockKind: u.kind || 'PIN', pin1: pin, tPin: !!pin };
    const first = !this.people().length; const store = { ...s.pstore }; if (s.profile) store[s.profile] = this.pget(s.profile); store[n] = d;
    const likes = { ...(s.likes || {}) }; if (first && likes.__seed) likes[n] = likes.__seed;
    this.setState({ people: this.people().concat([{ n, bg: u.bg, img: u.img || '' }]), pstore: store, likes, setup: null });
    this.loadP(n, 'real'); this.say(first ? 'Welcome, ' + n + '. Everything you change here is just for you.' : n + ' added. You’re now listening as ' + n + '.'); }
  renameP(o, n, bg, img) { const s = this.state; const mv = (obj) => { if (!obj || !(o in obj) || o === n) return obj; const r = { ...obj }; r[n] = r[o]; delete r[o]; return r; };
    this.setState({ people: this.people().map((p) => p.n === o ? { n, bg, img: img === undefined ? p.img : img } : p), pstore: mv(s.pstore), likes: mv(s.likes), profile: s.profile === o ? n : s.profile, lockFor: s.lockFor === o ? n : s.lockFor }); }
  removeP(n) { const s = this.state; if (this.people().length === 1) { this.say('This is the only profile. Add another one before removing it.'); return; }
    const st = { ...s.pstore }; delete st[n]; const lk = { ...(s.likes || {}) }; delete lk[n];
    this.setState({ people: this.people().filter((p) => p.n !== n), pstore: st, likes: lk, setup: null });
    if (s.profile === n) this.setState({ profile: '', whoPick: true, who: true, stage: 'pick', locked: false, lockFor: null });
    this.say(n + ' was removed from this device. Their PIN, likes and settings here are gone.'); }
  previewDecoy() { const s = this.state; if (s.mode === 'decoy') return; this.loadP(s.profile, 'decoy'); this.setState({ preview: true }); this.say('This is what someone sees with your decoy PIN. Press Exit preview to come back.'); }
  exitPreview() { this.loadP(this.state.profile, 'real'); this.setState({ preview: false }); }
  playAny(ids) { if (!ids || !ids.length) return; if (this.playList) this.playList(ids, 0); else this.play(ids, 0); }
  discOn() { return this.state.tDisc !== false && this.state.mode !== 'decoy'; }
  extOk(x) { const s = this.state; return !!x && (s.svcOn ? s.svcOn[x.svc] !== false : true) && (!s.discFree || x.free); }
  mixList(visIds) { return FM_MIXES.map((m) => { const lib = [].concat(...m.seed.map((a) => (ALBUMS.find((x) => x.id === a) || { ids: [] }).ids)).filter((id) => visIds.includes(id)); if (!lib.length) return null;
      const ext = this.discOn() ? m.ext.filter((id) => this.extOk(EXT.find((e) => e.id === id))) : []; const nNew = ext.length; const pool = ext.slice(); const ids = [];
      lib.slice().sort((a, b) => fmH(m.id + a) - fmH(m.id + b)).slice(0, 10).forEach((id, i) => { ids.push(id); if (i % 3 === 2 && pool.length) ids.push(pool.shift()); }); ids.push(...pool);
      const al = ALBUMS.find((x) => x.id === m.seed[0]); return { id: m.id, t: m.t, sub: m.sub, img: al.img, ids, newText: nNew ? nNew + ' new to you' : 'From your library', n: ids.length }; }).filter(Boolean); }
  newToYou() { if (!this.discOn()) return []; return EXT.filter((x) => this.extOk(x)).map((x) => { const al = ALBUMS.find((a) => a.id === FM_RELATED[x.id]); return { ...x, why: al ? 'Because you play ' + al.ar : 'New to you', svcName: SVC_NAME[x.svc], tag: x.free ? 'Free' : 'Preview' }; }); }
  songMix(id) { const t = this.db.T[id]; if (!t) return []; const al = ALBUMS.find((a) => a.id === t.al); const g = al ? al.g : ''; const lib = ALBUMS.filter((a) => a.g === g || a.id === t.al).map((a) => a.ids).reduce((x, y) => x.concat(y), []).filter((x) => x !== id);
    const ext = this.discOn() ? EXT.filter((x) => this.extOk(x) && (FM_RELATED[x.id] === t.al || x.g === g)) : []; const out = [id]; lib.sort((a, b) => fmH(id + a) - fmH(id + b)).slice(0, 12).forEach((x, i) => { out.push(x); if (i % 3 === 1 && ext.length) out.push(ext.shift().id); }); ext.forEach((x) => out.push(x.id));
    if (this.discOn()) this.log('api.jamendo.com', 'Asked for songs like “' + t.title + '” (genre and artist name only)'); return out; }
  cycShuffle() { const s = this.state; const cur = s.queue[s.qi];
    if (s.shuffle === 'disc') { const base = (s.qPre || s.queue).filter((id) => !String(id).startsWith('x:') || id === cur); const qi = base.indexOf(cur); this.setState({ shuffle: false, queue: base, qi: qi < 0 ? 0 : qi, qPre: null }); this.say('Shuffle off. Suggested songs left your queue.'); return; }
    if (!s.shuffle) { this.setState({ shuffle: true }); this.say(this.discOn() ? 'Shuffle on. Press again for discovery shuffle.' : 'Shuffle on'); return; }
    if (!this.discOn()) { this.setState({ shuffle: false }); this.say('Shuffle off'); return; }
    const up = s.queue.slice(s.qi + 1).filter((id) => !String(id).startsWith('x:')); const pool = EXT.filter((x) => this.extOk(x) && !s.queue.includes(x.id)); const used = {}; const out = [];
    up.forEach((id, i) => { out.push(id); if (i % 2 === 1) { const t = this.db.T[id]; const x = pool.find((e) => FM_RELATED[e.id] === (t && t.al) && !used[e.id]) || pool.find((e) => !used[e.id]); if (x) { used[x.id] = 1; out.push(x.id); } } });
    if (!up.length) pool.slice(0, 3).forEach((e) => { used[e.id] = 1; out.push(e.id); });
    const n = Object.keys(used).length; this.setState({ shuffle: 'disc', qPre: s.queue, queue: s.queue.slice(0, s.qi + 1).concat(out) });
    if (n) this.log('api.jamendo.com', 'Asked for songs like the ones in your queue (genres and artist names only)');
    this.say(n ? 'Discovery shuffle: ' + n + ' songs you don’t have yet are mixed into your queue' : 'Discovery shuffle is on, but no services you turned on have suggestions'); }
  outVals(s) { const dev = this.dev(); const IC = { computer: 'M4 5h16v11H4zM2 19h20', phone: 'M8 2h8a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM11 18h2', tablet: 'M5 3h14a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2', TV: 'M3 5h18v12H3zM8 21h8', head: 'M4 15v-3a8 8 0 0 1 16 0v3M4 15h3v6H4zM17 15h3v6h-3z', spk: 'M6 2h12v20H6zM12 11a3 3 0 1 0 0 6 3 3 0 1 0 0-6zM12 6h.01', web: 'M3 4h18v16H3zM3 9h18' };
    const out = s.outDev || 'this'; const paired = s.btPaired || ['bt1', 'bt2'];
    const BT = { bt1: { n: 'Pebble Buds', sub: 'Bluetooth headphones · 80% battery', ic: IC.head }, bt2: { n: 'Kitchen speaker', sub: 'Bluetooth speaker', ic: IC.spk }, bt3: { n: 'Trail headphones', sub: 'Bluetooth headphones · just paired', ic: IC.head } };
    const NET = [{ id: 'net1', n: 'Living room speaker', sub: 'AirPlay speaker on your Wi-Fi', ic: IC.spk }, { id: 'net2', n: 'Bedroom display', sub: 'Cast speaker on your Wi-Fi', ic: IC.spk }];
    const FMD = [{ id: 'fm-computer', k: 'computer', n: 'MacBook', ic: IC.computer }, { id: 'fm-phone', k: 'phone', n: 'iPhone', ic: IC.phone }, { id: 'fm-tablet', k: 'tablet', n: 'iPad', ic: IC.tablet }, { id: 'fm-TV', k: 'TV', n: 'Living room TV', ic: IC.TV }, { id: 'fm-web', k: 'web', n: 'Firefox on the work laptop', ic: IC.web, off: true }].filter((d) => d.k !== dev);
    const selfName = 'This ' + (dev === 'TV' ? 'TV' : dev); const all = {};
    const item = (id, n, sub, ic, x) => { all[id] = n; const on = out === id; return { id, n, sub, ic, on: on ? 'true' : 'false', color: on ? '#B8B7FF' : '#F5F5F7', subColor: on ? '#B8B7FF' : '#98989F', check: on, op: x && x.off ? '.45' : '1', pick: () => { if (x && x.off) { this.say(n + ' is offline. Open FluidMusic on it first.'); return; } this.setState({ outDev: id, outOpen: false }); this.say(id === 'this' ? 'Playing on ' + selfName.toLowerCase() : x && x.fm ? 'Now playing on ' + n + '. This ' + (dev === 'TV' ? 'TV' : dev) + ' is the remote.' : 'Playing on ' + n); } }; };
    const groups = [{ h: 'This device', items: [item('this', selfName, dev === 'TV' ? 'TV speakers or whatever is plugged in' : dev === 'computer' ? 'Speakers or headphones plugged in here' : 'Speaker or headphones plugged in here', IC[dev] || IC.computer)] },
      { h: 'Bluetooth', items: paired.map((k) => item(k, BT[k].n, BT[k].sub, BT[k].ic)) },
      { h: 'Speakers on your Wi-Fi', items: NET.map((d) => item(d.id, d.n, d.sub, d.ic)) },
      { h: 'FluidMusic on your server', items: FMD.map((d) => item(d.id, d.n, d.off ? 'Offline · last seen Nov 30' : 'Plays straight from your server', d.ic, { fm: true, off: d.off })) }];
    const isBt = out.startsWith('bt'); const remote = out !== 'this'; const name = all[out] || selfName; const scanning = !!s.btScan;
    return { outGroups: groups, outOn: !!s.outOpen, openOut: () => this.setState({ outOpen: !this.state.outOpen }), closeOut: () => this.setState({ outOpen: false, btScan: false }), outName: name, outRemote: remote, outLocal: !remote,
      outBar: 'Playing on ' + name, outIc: (groups.flatMap((g) => g.items).find((i) => i.id === out) || {}).ic || IC.computer, outBtn: remote ? '#B8B7FF' : '#C7C7CC', outBtnBg: remote ? 'rgba(94,92,230,.28)' : 'transparent',
      outNote: isBt ? 'Bluetooth sends a compressed copy, so lossless files won’t sound lossless on ' + name + '.' : out.startsWith('fm-') ? 'Your controls here change what plays on ' + name + '. Each device keeps its own volume.' : '', outHasNote: isBt || out.startsWith('fm-'),
      pairText: scanning ? 'Looking for Bluetooth devices…' : paired.includes('bt3') ? 'Pair another Bluetooth device' : 'Pair a new Bluetooth device',
      pairNew: () => { if (this.state.btScan) return; this.setState({ btScan: true }); setTimeout(() => { const pp = this.state.btPaired || ['bt1', 'bt2']; this.setState({ btScan: false, btPaired: pp.includes('bt3') ? pp : pp.concat(['bt3']) }); this.say(pp.includes('bt3') ? 'No new devices found nearby' : 'Trail headphones paired'); }, 1400); } }; }
  shufVals(s) { const d = s.shuffle === 'disc'; return { shuffleDisc: d, shuffleLabel: d ? 'Discovery shuffle' : s.shuffle ? 'Shuffle' : 'Shuffle off', toggleShuffle: () => this.cycShuffle() }; }
  pget(n) { const s = this.state; const st = s.pstore[n] || this.pdef(n); if (n !== s.profile) return st; return { ...st, sec: this.snapK(FM_SEC), [s.mode]: this.snapK(FM_SET) }; }
  loadP(n, mode) { const s = this.state; const store = { ...s.pstore }; if (s.profile) store[s.profile] = this.pget(s.profile); const t = store[n] || this.pdef(n);
    const set = mode === 'decoy' ? (t.decoy || { ...FM_SET_DEFAULT }) : t.real;
    this.setState({ ...t.sec, ...set, pstore: store, profile: n, mode, locked: false, lockFor: null, whoPick: false, pin: '', pinErr: false, decoyPick: false, srvAll: false, bkAdd: false, palette: false });
    this.home(mode); }
  tryPin(v) { const s = this.state; const n = s.lockFor || s.profile; const sec = this.pget(n).sec;
    if (sec.tPin && v === sec.pin1) { this.loadP(n, 'real'); return; }
    if (sec.tPin && sec.tDecoy && sec.decoyPin && v === sec.decoyPin) { this.loadP(n, 'decoy'); return; }
    this.setState({ pin: '', pinErr: true }); }
  bioTry() { const s = this.state; const n = s.lockFor || s.profile; const sec = this.pget(n).sec; this.loadP(n, sec.bioOpens === 'Decoy mode' && sec.tDecoy ? 'decoy' : 'real'); }
  pickWho(n) { const sec = this.pget(n).sec;
    if (sec.tPin && sec.tDecoy && sec.tDecoyStart && sec.decoyPin) { this.loadP(n, 'decoy'); return; }
    if (sec.tPin && sec.pin1) { this.setState({ whoPick: false, locked: true, lockFor: n, pin: '', pinErr: false }); return; }
    this.loadP(n, 'real'); this.say('Switched to ' + n); }
  lockOrPick() { const s = this.state; if (s.tPin && s.pin1) this.setState({ locked: true, lockFor: null, pin: '', pinErr: false, avatar: false, menu: null }); else this.setState({ whoPick: true, avatar: false }); }
  pinGuard(key, on) { const s = this.state;
    if (key === 'tDecoy' && on) { if (!s.tPin || !s.pin1) { this.setState({ tDecoy: false }); this.say('Turn on the app PIN first. Decoy mode only works with a PIN.'); return; }
      if (!s.decoyPin || s.decoyPin === s.pin1) { this.setState({ decoyPin: '' }); this.say('Now set a decoy PIN. It has to be different from your PIN.'); } }
    if (key === 'tPin' && !on) { this.setState({ tDecoy: false, tDecoyStart: false }); this.say('App PIN off. Decoy mode is off too, because it needs a PIN.'); }
    if (key === 'tPin' && on && !s.pin1) { this.setState({ tPin: false }); this.say('Type a 4-digit PIN in the box below first'); }
    if (key === 'tDecoyStart' && on && !s.tDecoy) { this.setState({ tDecoyStart: false }); this.say('Turn on decoy mode first'); }
    if (key === 'tBio' && on && !s.tPin) { this.setState({ tBio: false }); this.say('Turn on the app PIN first'); } }
  stopDl(ids) { const dl = { ...this.state.dl }; let n = 0; ids.forEach((id) => { if (dl[id] && dl[id].s !== 'done') { delete dl[id]; n++; } }); this.setState({ dl }); this.say(n ? 'Download stopped. Songs that finished stay on this ' + this.dev() + '.' : 'Nothing was downloading'); }
  t12(v) { const [h, m] = String(v || '0:00').split(':').map(Number); return ((h % 12) || 12) + ':' + String(m || 0).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); }
  bkSum(d) { const u = d.every === 1 ? d.unit.replace(/s$/, '') : d.every + ' ' + d.unit; const when = d.mode === 'save' ? 'Every time something changes' : d.mode === 'cron' ? 'Cron: ' + d.cron : 'Every ' + u + (['days', 'weeks', 'months'].includes(d.unit) ? ' at ' + this.t12(d.at) : '') + (d.unit === 'weeks' ? ' on ' + d.day + 's' : '');
    const keep = d.keep === 'last' ? 'keeps the last ' + d.keepN : 'keeps ' + d.gfs[0] + ' daily, ' + d.gfs[1] + ' weekly, ' + d.gfs[2] + ' monthly'; return when + ' · ' + keep; }
  pickDir(target) { if (this.dev() !== 'computer') { this.setState({ sysPick: target }); return; } const set = (name) => { const v = name ? name : ''; if (!v) return; this.dirDone(target, v); };
    if (window.showDirectoryPicker && window.self === window.top) { window.showDirectoryPicker().then((h) => set(h.name)).catch(() => {}); return; }
    const el = document.getElementById('fm-dir-' + target); if (el) el.click(); }
  onDirInput(target) { return (e) => { const f = e.target.files && e.target.files[0]; const name = f ? (f.webkitRelativePath || f.name).split('/')[0] : ''; e.target.value = ''; if (name) this.dirDone(target, name); }; }
  dirDone(target, name) { const s = this.state; const base = this.dev() === 'computer' ? '~/' + name : name;
    if (target === 'root') { this.setState({ libRoot: base.replace(/\/FluidMusic$/, '') + '/FluidMusic' }); this.say('FluidMusic will keep everything in ' + base + '/FluidMusic'); }
    if (target === 'watch') { this.setState({ watch: (s.watch || []).concat([{ p: base, n: 'Scanning' }]) }); this.say('Watching ' + base); }
    if (target === 'bk') { this.setState({ bkForm: { ...s.bkForm, path: base + '/FluidMusic Backups' } }); } }
  dev() { return this.props.dev || (this.state.tab !== undefined ? 'phone' : 'computer'); }
  extra2(s, c) {
    const dev = this.dev(); const decoy = s.mode === 'decoy';
    const sel = (opts, cur) => opts.map((o) => ({ o, sel: o === cur }));
    const chip = (t, on, go) => ({ t, on: on ? 'true' : 'false', bg: on ? '#5E5CE6' : '#26262B', color: on ? '#FFFFFF' : '#F5F5F7', go });
    // profiles
    const who = this.people().map((p) => { const sec = this.pget(p.n).sec; return { n: p.n, i: this.pi(p.n), bg: this.pbg(p.n), cur: s.profile === p.n && !s.locked, sub: s.profile === p.n && !s.locked ? 'Using now' : sec.tPin ? (sec.lockKind === 'Password' ? 'Password' : 'PIN') : 'No lock', pick: () => this.pickWho(p.n) }; });
    const meP = { n: s.profile, bg: this.pbg(s.profile) }; const lockN = s.lockFor || s.profile || ''; const lockP = { n: lockN, bg: this.pbg(lockN) }; const lockSec = this.pget(lockN).sec;
    // servers full screen
    const q = (s.srvQ || '').toLowerCase(); const sf = s.srvFilt || 'All';
    const allSrv = s.servers.map((x) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), tag: x.main ? 'Main' : 'Backup', tagBg: x.main ? '#5E5CE6' : '#3A3A3F', dot: s.tOffline ? '#98989F' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961',
      stText: s.tOffline ? 'Offline mode' : x.st === 'ok' ? 'Online · seen ' + (x.seen || 'just now').toLowerCase() : x.st === 'test' ? 'Checking' : 'Not reachable · last seen ' + (x.seen || 'a while ago'), notMain: !x.main, sub: (x.loc ? x.loc + ' · ' : '') }));
    const srvShown = allSrv.filter((x) => (!q || (x.n + ' ' + x.host + ' ' + (x.loc || '')).toLowerCase().includes(q)) && (sf === 'All' || (sf === 'Online' ? x.st === 'ok' : sf === 'Not reachable' ? x.st === 'bad' : x.main)));
    const srvRows = srvShown.map((x) => ({ ...x,
      makeMain: () => { this.setState({ servers: this.state.servers.map((y) => ({ ...y, main: y.id === x.id })) }); this.say(x.n + ' is now your main server'); },
      test: () => { this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: 'test' } : y) }); this.log(x.host.split(/[/:]/)[0], 'Tested the connection'); this.to7 = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: y.id === 's5' ? 'bad' : 'ok', seen: 'Just now' } : y) }), 900); },
      remove: () => { if (s.servers.length === 1) { this.say('Add another server before removing your only one'); return; } if (x.main) { this.say('Make another server the main one first'); return; } this.setState({ servers: s.servers.filter((y) => y.id !== x.id) }); this.say(x.n + ' removed'); } }));
    const nOk = s.servers.filter((x) => x.st === 'ok').length; const mainS = s.servers.find((x) => x.main) || s.servers[0];
    // backups
    const B0 = s.bk; const dests = B0.dests.map((d) => { const T = BK_TYPES.find((t) => t.id === d.type) || BK_TYPES[0]; const open = s.bkEdit === d.id;
      const upd = (k, v) => this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.map((y) => y.id === d.id ? { ...y, [k]: v } : y) } });
      return { ...d, tn: T.n, sum: this.bkSum(d), open, openAria: open ? 'true' : 'false', lastText: d.last ? (d.ok ? 'Last backup ' + d.last : 'Failed ' + d.last + ' · retrying with backoff') : 'Never backed up', lastColor: d.ok ? '#30D158' : '#FF9F0A', next: d.next || '',
        toggle: () => this.setState({ bkEdit: open ? null : d.id }),
        modeOpts: sel(['Every', 'Cron expression', 'Every time something changes'], d.mode === 'cron' ? 'Cron expression' : d.mode === 'save' ? 'Every time something changes' : 'Every'), onMode: (e) => upd('mode', e.target.value === 'Cron expression' ? 'cron' : e.target.value === 'Every' ? 'interval' : 'save'),
        isInt: d.mode === 'interval', isCron: d.mode === 'cron', every: String(d.every), onEvery: (e) => upd('every', Math.max(1, parseInt(e.target.value, 10) || 1)),
        unitOpts: sel(['minutes', 'hours', 'days', 'weeks', 'months'], d.unit), onUnit: (e) => upd('unit', e.target.value), hasAt: ['days', 'weeks', 'months'].includes(d.unit) && d.mode === 'interval', onAt: (e) => upd('at', e.target.value),
        hasDay: d.unit === 'weeks' && d.mode === 'interval', dayOpts: sel(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], d.day), onDay: (e) => upd('day', e.target.value),
        onCron: (e) => upd('cron', e.target.value), keepOpts: sel(['Keep the last few', 'Keep daily, weekly and monthly copies'], d.keep === 'last' ? 'Keep the last few' : 'Keep daily, weekly and monthly copies'), onKeep: (e) => upd('keep', e.target.value === 'Keep the last few' ? 'last' : 'gfs'),
        isLast: d.keep === 'last', isGfs: d.keep !== 'last', keepN: String(d.keepN), onKeepN: (e) => upd('keepN', Math.max(1, parseInt(e.target.value, 10) || 1)),
        g0: String(d.gfs[0]), g1: String(d.gfs[1]), g2: String(d.gfs[2]), onG: [0, 1, 2].map((k) => (e) => { const g = d.gfs.slice(); g[k] = Math.max(0, parseInt(e.target.value, 10) || 0); upd('gfs', g); }),
        tSkip: { aria: d.skip ? 'true' : 'false', bg: d.skip ? '#30D158' : '#3A3A3F', left: d.skip ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('skip', !d.skip) },
        tWifiB: { aria: d.wifi ? 'true' : 'false', bg: d.wifi ? '#30D158' : '#3A3A3F', left: d.wifi ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('wifi', !d.wifi) },
        tChg: { aria: d.chg ? 'true' : 'false', bg: d.chg ? '#30D158' : '#3A3A3F', left: d.chg ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('chg', !d.chg) },
        now: () => { upd('last', 'just now'); upd('ok', true); this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Uploaded an encrypted backup (38 MB)'); this.setState({ bk: { ...this.state.bk, hist: [{ at: 'Just now', dest: d.n, size: '38 MB', ok: true, note: 'Encrypted · zstd' }].concat(this.state.bk.hist) } }); this.say('Backed up to ' + d.n); },
        test: () => { this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Tested a backup destination'); this.say(d.n + ': connected, can write, ' + (d.type === 'local' ? '412 GB free' : 'bucket found')); },
        remove: () => { this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.filter((y) => y.id !== d.id) }, bkEdit: null }); this.say(d.n + ' removed. Backups already there stay where they are.'); } }; });
    const T0 = BK_TYPES.find((t) => t.id === s.bkType) || null; const bf = s.bkForm || {};
    const bkGroups = ['On this device', 'S3 storage', 'Cloud drives', 'Your own server'].map((g) => ({ g, items: BK_TYPES.filter((t) => t.g === g && (!t.apple || dev !== 'tv')).map((t) => ({ n: t.n, on: s.bkType === t.id ? 'true' : 'false', bd: s.bkType === t.id ? '#5E5CE6' : '#2C2C31', pick: () => this.setState({ bkType: t.id, bkForm: { n: t.n }, bkTest: 'idle' }) })) }));
    const bkFields = T0 ? T0.f.map(([k, label, ph, kind]) => ({ k, label, ph, val: bf[k] || '', type: kind === 'pw' ? 'password' : 'text', isDir: kind === 'dir', notDir: kind !== 'dir', change: (e) => this.setState({ bkForm: { ...this.state.bkForm, [k]: e.target.value } }), pick: () => this.pickDir('bk') })) : [];
    const rs = s.bkRestore;
    // updates
    const via = dev !== 'computer' ? { n: 'AltStore', how: 'Updates open in AltStore with one tap. App Store and TestFlight builds update there instead.' } : { n: 'Homebrew', how: 'Updates run brew upgrade --cask fluidmusic for you, so Homebrew stays in charge of its files.' };
    const updText = { idle: 'Check for updates', checking: 'Checking', avail: 'Check again', getting: 'Backing up, then downloading', ready: 'Restart to finish', none: 'Up to date' }[s.updSt];
    // devices
    const devs = s.devs.map((d) => ({ ...d, notMe: !d.me, revoke: () => { this.setState({ devs: this.state.devs.filter((y) => y.id !== d.id) }); this.log(mainS.url.replace(/^https?:\/\//, ''), 'Revoked a device and rotated sync keys'); this.say(d.n + ' can no longer sync. Your sync keys were rotated.'); } }));
    // command palette
    const cmds = [['Go to Home', () => this.go('home', null)], ['Go to Albums', () => this.go('albums', null)], ['Go to Podcasts', () => this.go('podcasts', null)], ['Go to Radio', () => this.go('radio', null)], ['Open Settings', () => this.go('settings', null)],
      ['Play or pause', () => this.setState({ playing: !this.state.playing })], ['Lock FluidMusic', () => this.lockOrPick()], ['Switch profile', () => this.setState({ whoPick: true })], ['Private session on or off', () => { this.setState({ tPrivate: !this.state.tPrivate }); this.say(this.state.tPrivate ? 'Private session ended' : 'Private session is on'); }],
      ['Offline mode on or off', () => { this.setState({ tOffline: !this.state.tOffline }); }], ['Back up now', () => { (dests[0] || { now: () => {} }).now(); }], ['Check for updates', () => this.checkUpd2()], ['Manage servers', () => this.setState({ srvAll: true })], ['Copy diagnostics', () => this.copyDiag()]]
      .filter(([t]) => !decoy || !/servers|Back up|Switch/.test(t));
    const pq = (s.pq || '').toLowerCase(); const cmdRows = cmds.filter(([t]) => !pq || t.toLowerCase().includes(pq)).map(([t, f], i) => ({ t, bg: i === 0 ? 'rgba(94,92,230,.22)' : 'transparent', run: () => { this.setState({ palette: false, pq: '' }); f(); } }));
    const scope = (k) => k === 'me' ? 'Only for ' + s.profile + (decoy ? ' (decoy mode)' : '') + ' on this ' + dev : k === 'dev' ? 'For everyone on this ' + dev : 'For everyone, on every device. Syncs to your servers.';
    return {
      themeVars: fmVars(s.theme, s.themeCustom, s.appear), appearOpts: chip, appear: s.appear,
      appearSeg: ['Dark', 'Light', 'Match system'].map((t) => ({ t, on: s.appear === t ? 'true' : 'false', bg: s.appear === t ? '#5E5CE6' : 'transparent', color: s.appear === t ? '#FFFFFF' : '#F5F5F7', pick: () => this.setState({ appear: t }) })), lightNote: s.appear !== 'Dark' ? 'In light mode, a theme sets the accent color.' : '',
      // profiles
      whoOn: !!s.whoPick && !s.setup, whoList: who, openWho: () => this.setState({ whoPick: true, avatar: false }), closeWho: () => this.setState({ whoPick: false }), whoCanClose: !s.locked && !!s.profile, addProfile: () => this.suStart('add'), editProfile: () => this.suStart('edit'),
      ...(() => { const u = s.setup || {}; const first = u.mode === 'first'; return { suOn: !!s.setup, suName: u.name || '', onSuName: (e) => this.setState({ setup: { ...this.state.setup, name: e.target.value.slice(0, 20) } }),
        suColors: FM_COLORS.map((c) => ({ c, on: u.bg === c ? 'true' : 'false', ring: u.bg === c ? '3px solid #FFFFFF' : 'none', label: 'Color ' + c, pick: () => this.setState({ setup: { ...this.state.setup, bg: c } }) })),
        suStepName: u.step === 'name', suStepPin: u.step === 'pin', suPin: u.pin || '', onSuPin: (e) => this.setState({ setup: { ...this.state.setup, pin: this.pclean(e.target.value, this.state.setup.kind) } }),
        suKinds: ['PIN', 'Password'].map((t) => { const on = (u.kind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? '#5E5CE6' : 'transparent', color: on ? '#FFFFFF' : '#F5F5F7', pick: () => this.setState({ setup: { ...this.state.setup, kind: t, pin: '' } }) }; }),
        suIsPw: u.kind === 'Password', suIsPinKind: u.kind !== 'Password', suPinMode: u.kind === 'Password' ? 'text' : 'numeric', suPinMax: String(this.pmax(u.kind)), suPinPh: u.kind === 'Password' ? 'At least 8 characters' : 'PIN', suPinWidth: u.kind === 'Password' ? '280px' : '200px', suPwCount: (u.pin || '').length + ' / ' + this.pmax(u.kind), suPwShort: u.kind === 'Password' && (u.pin || '').length > 0 && (u.pin || '').length < 8, suPwColor: u.kind !== 'Password' ? '#8E8E93' : (u.pin || '').length >= 8 ? '#30D158' : '#8E8E93', suPwHint: u.kind !== 'Password' ? '' : (u.pin || '').length >= 8 ? 'Long enough' : 'At least 8 characters', suCountW: u.kind === 'Password' ? '280px' : '200px',
        suTitle: first ? 'Welcome to FluidMusic' : u.mode === 'add' ? 'Add a profile' : 'Edit profile', suSub: u.step === 'pin' ? 'A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers and symbols. You can change it later in Settings.' : first ? 'What should we call you? Each person who uses this ' + dev + ' gets their own profile, with their own likes, settings and PIN.' : u.mode === 'add' ? 'Who else listens on this ' + dev + '?' : 'Change the name or color.',
        suPinTitle: 'Add a PIN or password?', suInitial: u.img ? '' : ((u.name || '').trim()[0] || '?').toUpperCase(), suBg: this.avBg(u.bg || '#5E5CE6', u.img), onSuPhoto: (e) => this.suPhoto(e), suHasPhoto: !!u.img, suPhotoText: u.img ? 'Change photo' : 'Add a photo', suNoPhoto: () => this.setState({ setup: { ...this.state.setup, img: '' } }),
        suPics: ALBUMS.slice(0, 6).map((a) => ({ bg: 'url(' + a.img + ') center / cover no-repeat', label: 'Use the ' + a.t + ' cover', on: u.img === a.img ? 'true' : 'false', ring: u.img === a.img ? '3px solid #FFFFFF' : 'none', pick: () => this.setState({ setup: { ...this.state.setup, img: a.img } }) })),
        suNextText: u.step === 'pin' ? (u.pin ? 'Finish' : 'Skip for now') : u.mode === 'edit' ? 'Save' : 'Continue', suNext: () => this.suNext(),
        suCanBack: u.step === 'pin' || !first, suBackText: u.step === 'pin' ? 'Back' : 'Cancel', suBack: () => u.step === 'pin' ? this.setState({ setup: { ...u, step: 'name', pin: '' } }) : this.setState({ setup: null, whoPick: u.mode === 'add' && !s.profile }),
        suIsEdit: u.mode === 'edit', suRemove: () => this.removeP(u.orig), suRemoveText: 'Remove ' + (u.orig || '') + ' from this ' + dev, suNameKey: (e) => { if (e.key === 'Enter') this.suNext(); } }; })(),
      previewOn: !!s.preview, previewDecoy: () => this.previewDecoy(), exitPreview: () => this.exitPreview(), canPreview: !decoy,
      ...this.shufVals(s), ...this.outVals(s), mixes: this.mixList(c.visIds || []).map((m) => ({ ...m, play: () => this.playAny(m.ids), open: () => this.playAny(m.ids) })), newFinds: this.newToYou().map((x) => ({ ...x, play: () => this.playAny([x.id]) })), hasMixes: !decoy && this.mixList(c.visIds || []).length > 0, hasFinds: !decoy && this.discOn() && this.newToYou().length > 0,
      tDisc: this.tg ? this.tg('tDisc', 'Suggest new music') : null, tDiscFree: this.tg ? this.tg('discFree', 'Only free and Creative Commons songs') : null, discLevelOpts: sel(['Familiar', 'Balanced', 'Adventurous'], s.discLevel || 'Balanced'), onDiscLevel: (e) => this.setState({ discLevel: e.target.value }),
      discSeg: ['Familiar', 'Balanced', 'Adventurous'].map((t) => ({ t, on: (s.discLevel || 'Balanced') === t ? 'true' : 'false', bg: (s.discLevel || 'Balanced') === t ? '#5E5CE6' : 'transparent', color: (s.discLevel || 'Balanced') === t ? '#FFFFFF' : '#F5F5F7', pick: () => this.setState({ discLevel: t }) })),
      lockName: lockN, lockBg: lockP.bg, lockInitial: this.pi(lockN), lockSub: s.pinErr ? 'Wrong ' + this.kw(lockSec.lockKind) + '. Try again.' : 'Enter your ' + this.kw(lockSec.lockKind),
      lockIsPin: (lockSec.lockKind || 'PIN') !== 'Password', lockIsPw: lockSec.lockKind === 'Password', lockMax: String(this.pmax(lockSec.lockKind)), lockMode: lockSec.lockKind === 'Password' ? 'text' : 'numeric',
      pin: s.pin || '', pinTyped: Array.from({ length: (s.pin || '').length }, (_, i) => ({ i })), pinEmpty: !(s.pin || '').length, pinEmptyText: lockSec.lockKind === 'Password' ? 'Password' : 'PIN',
      pinDots: Array.from({ length: (s.pin || '').length }, () => ({ fill: '#FFFFFF' })),
      onPin: (e) => this.setState({ pin: this.pclean(e.target.value, lockSec.lockKind), pinErr: false }), onPinKey: (e) => { if (e.key === 'Enter') this.pinGo(); }, pinGo: () => this.pinGo(),
      pinMsg: s.pinErr ? 'Wrong ' + this.kw(lockSec.lockKind) + '. Try again.' : lockSec.lockKind === 'Password' ? 'Type your password, then press Enter' : 'Type your PIN or use the keypad, then press Unlock', pinWord: s.pinErr ? 'Wrong ' + this.kw(lockSec.lockKind) + '. Try again.' : 'Enter your ' + this.kw(lockSec.lockKind),
      keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => ({ k, press: () => this.pinKey(k) })), lockBio: lockSec.tBio, lockNoBio: !lockSec.tBio, switchFromLock: () => this.setState({ whoPick: true, pin: '', pinErr: false }),
      meName: s.profile, meBg: meP.bg, meInitial: this.pi(s.profile), scopeMe: scope('me'), scopeDev: scope('dev'), scopeAll: scope('all'),
      pinDraft: s.pinDraft || '', onPinDraft: (e) => this.setState({ pinDraft: this.pclean(e.target.value, s.lockKind) }), onDp: (e) => this.setState({ dpDraft: this.pclean(e.target.value, s.lockKind) }),
      kw: this.kw(s.lockKind), kwCap: s.lockKind === 'Password' ? 'Password' : 'PIN', pinInMode: s.lockKind === 'Password' ? 'text' : 'numeric', pinInMax: String(this.pmax(s.lockKind)), pinPh: s.lockKind === 'Password' ? 'New password' : 'New PIN', pinRule: s.lockKind === 'Password' ? ' Passwords are 8 to 64 characters.' : '', pinCount: (s.pinDraft || '').length + ' / ' + this.pmax(s.lockKind), dpCount: (s.dpDraft || '').length + ' / ' + this.pmax(s.lockKind),
      lockKinds: ['PIN', 'Password'].map((t) => { const on = (s.lockKind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? '#5E5CE6' : 'transparent', color: on ? '#FFFFFF' : '#F5F5F7', pick: () => this.setKind(t) }; }),
      savePin: () => { const v = s.pinDraft || ''; const w = this.kw(s.lockKind); if (this.pshort(v, s.lockKind)) { this.say(this.pshort(v, s.lockKind)); return; } if (s.tDecoy && v === s.decoyPin) { this.say('Your ' + w + ' has to be different from your decoy ' + w); return; } this.setState({ pin1: v, pinDraft: '', tPin: true }); this.say('Your ' + w + ' is saved'); },
      pinMask: s.tPin && s.pin1 ? 'Set · ' + '•'.repeat(6) : 'Not set yet', decoyAllowed: s.tPin && !!s.pin1, decoyBlocked: !(s.tPin && s.pin1), decoyOpacity: s.tPin && s.pin1 ? '1' : '.45',
      saveDp2: () => { const v = s.dpDraft || ''; const w = this.kw(s.lockKind); if (this.pshort(v, s.lockKind)) { this.say(this.pshort(v, s.lockKind)); return; } if (v === s.pin1) { this.say('Pick a decoy ' + w + ' that is different from your ' + w); return; } this.setState({ decoyPin: v, dpDraft: '' }); this.say('Decoy ' + w + ' saved'); },
      copyToDecoy: () => { if (decoy) return; const me = this.pget(s.profile); this.setState({ pstore: { ...s.pstore, [s.profile]: { ...me, decoy: this.snapK(FM_SET) } } }); this.say('Decoy mode now looks and plays like your normal mode. Its music stays separate.'); },
      decoyLook: (this.pget(s.profile).decoy ? 'Has its own theme and settings' : 'Uses the default look') + '. You can change them while in decoy mode.',
      // servers
      srvAllOn: !!s.srvAll, openSrvAll: () => this.setState({ srvAll: true, srvQ: '', srvFilt: 'All' }), closeSrvAll: () => this.setState({ srvAll: false, srvForm: null }), srvQ: s.srvQ || '', onSrvQ: (e) => this.setState({ srvQ: e.target.value }),
      srvFilts: ['All', 'Main', 'Online', 'Not reachable'].map((t) => chip(t, sf === t, () => this.setState({ srvFilt: t }))), srvRows, srvNone: !srvRows.length,
      srvCountText: s.servers.length + ' servers · ' + nOk + ' online' + (s.servers.length - nOk ? ' · ' + (s.servers.length - nOk) + ' not reachable' : ''), srvShownText: srvRows.length === s.servers.length ? 'Showing all ' + s.servers.length : 'Showing ' + srvRows.length + ' of ' + s.servers.length,
      mainName: mainS.n, mainHost: mainS.url.replace(/^https?:\/\//, ''), backupN: (s.servers.length - 1) + (s.servers.length === 2 ? ' backup server' : ' backup servers'),
      // backups
      bkDests: dests, bkNone: !dests.length, bkHist: B0.hist.slice(0, 6).map((h) => ({ ...h, okText: h.ok ? 'Done' : 'Failed', okColor: h.ok ? '#30D158' : '#FF6961', restore: () => this.setState({ bkRestore: { h, step: 'pick' } }) })),
      bkEnc: { aria: B0.enc ? 'true' : 'false', bg: B0.enc ? '#30D158' : '#3A3A3F', left: B0.enc ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => { this.setState({ bk: { ...B0, enc: !B0.enc } }); this.say(B0.enc ? 'Backups will not be encrypted. Anyone who gets the file can read it.' : 'Backups are encrypted again'); } },
      bkMedia: { aria: B0.media ? 'true' : 'false', bg: B0.media ? '#30D158' : '#3A3A3F', left: B0.media ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => this.setState({ bk: { ...B0, media: !B0.media } }) },
      bkEncText: B0.enc ? 'On · XChaCha20-Poly1305 · key kept in this ' + dev + '’s secure storage' : 'Off · backups can be read by anyone who has the file', bkEncColor: B0.enc ? '#98989F' : '#FF9F0A',
      bkStatus: dests.length ? 'Last backup ' + (B0.dests[0].last || 'never') + ' · next ' + (B0.dests[0].next || 'soon') : 'No backups yet', bkNoteDev: dev !== 'computer' ? 'On iPhone and iPad, iOS picks the exact moment a background backup runs, so it can be a little late. Android runs it on time.' : 'FluidMusic quits when you close its window. If a backup was due while it was closed, it runs as soon as you open the app.',
      bkAddOn: !!s.bkAdd, openBkAdd: () => this.setState({ bkAdd: true, bkType: null, bkForm: {}, bkTest: 'idle' }), closeBkAdd: () => this.setState({ bkAdd: false }), bkGroups, bkTypeOn: !!T0, bkTypeName: T0 ? T0.n : '', bkFields, bkOauth: !!(T0 && T0.oauth), bkSignedIn: !!bf.signed,
      bkSign: () => { this.setState({ bkForm: { ...bf, signed: true } }); this.say('Signed in. FluidMusic can only see its own folder.'); }, bkName: bf.n || '', onBkName: (e) => this.setState({ bkForm: { ...this.state.bkForm, n: e.target.value } }),
      bkTestText: { idle: 'Test connection', busy: 'Testing', ok: 'Connected · can write', bad: 'Could not connect' }[s.bkTest || 'idle'], bkTestColor: s.bkTest === 'ok' ? '#30D158' : s.bkTest === 'bad' ? '#FF6961' : '#F5F5F7',
      bkTestGo: () => { if (!T0) return; const need = T0.f.filter(([k, , , kind]) => kind !== 'pw' && !bf[k] && !/optional/i.test(k)); this.setState({ bkTest: 'busy' }); this.to8 = setTimeout(() => this.setState({ bkTest: need.length && !T0.oauth ? 'bad' : 'ok' }), 900); },
      bkSave: () => { if (!T0) { this.say('Pick where to back up first'); return; } const where = bf.path || bf.url || bf.bucket || bf.host || bf.endpoint || T0.n; this.setState({ bk: { ...B0, dests: B0.dests.concat([{ id: 'b' + Date.now(), type: T0.id, n: bf.n || T0.n, where, mode: 'interval', every: 1, unit: 'days', at: '03:00', day: 'Sunday', cron: '0 3 * * *', skip: true, wifi: true, chg: dev === 'phone', keep: 'gfs', keepN: 10, gfs: [7, 4, 6], last: '', ok: true, next: 'Tonight 3:00 AM' }]) }, bkAdd: false }); this.say((bf.n || T0.n) + ' added. First backup tonight at 3:00 AM.'); },
      bkNoType: !T0, rsNeedCheck: !!rs && rs.step === 'pick', rsCanDry: !!rs && rs.step === 'checked', rsCanGo: !!rs && rs.step === 'dry',
      rsCheckText: !rs ? '' : rs.step === 'pick' ? 'Makes sure the file is complete and was made with your key' : rs.step === 'busy' ? 'Checking' : 'Checksums match · encrypted with your key · format version 1',
      rsDryText: !rs ? '' : ['dry', 'done'].includes(rs.step) ? 'Would restore 7 playlists, 1,204 likes, 3 profiles and your settings. Nothing would be deleted.' : 'Shows what would change, without changing anything', rsDryOp: rs && ['checked', 'dry', 'done'].includes(rs.step) ? '1' : '.5',
      rsGoText: !rs ? '' : rs.step === 'done' ? 'Done. Your data from before was saved as a backup first.' : 'Backs up what you have now, then restores', rsGoOp: rs && ['dry', 'done'].includes(rs.step) ? '1' : '.5', rsCloseText: rs && rs.step === 'done' ? 'Close' : 'Cancel',
      restoreOn: !!rs, rsDest: rs ? rs.h.dest + ' · ' + rs.h.at + ' · ' + rs.h.size : '', rsPick: rs && rs.step === 'pick', rsChecked: rs && ['checked', 'dry', 'done'].includes(rs.step), rsDry: rs && ['dry', 'done'].includes(rs.step), rsDone: rs && rs.step === 'done', rsBusy: rs && rs.step === 'busy',
      rsCheck: () => { this.setState({ bkRestore: { ...rs, step: 'busy' } }); this.to9 = setTimeout(() => this.setState({ bkRestore: { ...this.state.bkRestore, step: 'checked' } }), 900); },
      rsDryGo: () => this.setState({ bkRestore: { ...rs, step: 'dry' } }), rsGo: () => { this.setState({ bkRestore: { ...rs, step: 'done' } }); this.say('Restored. Your current data was backed up first, just in case.'); }, rsClose: () => this.setState({ bkRestore: null }),
      // updates and about
      updText, updBusy: ['checking', 'getting'].includes(s.updSt), checkUpd2: () => this.checkUpd2(), updAvail: s.updSt === 'avail', updReady: s.updSt === 'ready',
      updGo: () => { this.setState({ updSt: 'getting' }); this.log('github.com', 'Downloaded FluidMusic 0.10.0 and its signature'); this.to10 = setTimeout(() => this.setState({ updSt: 'ready' }), 1400); },
      updRestart: () => { this.setState({ updSt: 'none', ver: '0.10.0' }); this.say('Updated to 0.10.0. Your data was backed up first and nothing unsynced was lost.'); },
      updLast: s.updLast, ver: s.ver, updAutoOpts: sel(['Every day', 'Every week', 'Only when I check'], s.updAuto), onUpdAuto: (e) => this.setState({ updAuto: e.target.value }),
      updModeOpts: sel(['Tell me when one is ready', 'Download it, then ask before installing'], s.updMode), onUpdMode: (e) => this.setState({ updMode: e.target.value }),
      updChan: ['Stable', 'Beta'].map((t) => ({ t, on: s.updChan === t ? 'true' : 'false', bg: s.updChan === t ? '#5E5CE6' : 'transparent', color: s.updChan === t ? '#FFFFFF' : '#F5F5F7', pick: () => { this.setState({ updChan: t }); if (t === 'Beta') this.say('Beta builds come from GitHub pre-releases. They can have bugs.'); } })),
      notes: FM_NOTES.slice(1), notesHead: FM_NOTES[0], viaName: via.n, viaHow: via.how, fpr: FM_FPR, verOk: s.verify === 'done',
      copyDiag: () => this.copyDiag(),
      // devices
      devs2: devs,
      // palette
      paletteOn: !!s.palette, pq: s.pq || '', onPq: (e) => this.setState({ pq: e.target.value }), cmdRows, closePalette: () => this.setState({ palette: false, pq: '' }), openPalette: () => this.setState({ palette: true, pq: '' }),
      palKey: (e) => { if (e.key === 'Enter' && cmdRows[0]) cmdRows[0].run(); if (e.key === 'Escape') this.setState({ palette: false }); },
      // folders
      pickRoot: () => this.pickDir('root'), pickWatch: () => this.pickDir('watch'), dirRoot: this.onDirInput('root'), dirWatch: this.onDirInput('watch'), dirBk: this.onDirInput('bk'),
      watchRows: (s.watch || []).map((f) => ({ ...f, rescan: () => this.say('Rescanning ' + f.p), remove: () => this.setState({ watch: this.state.watch.filter((y) => y.p !== f.p) }) })),
      sysPickOn: !!s.sysPick, sysPickTitle: dev !== 'computer' ? 'Choose a location' : 'Choose a folder', sysPickDirs: [dev === 'tablet' ? 'On My iPad' : 'On My iPhone', 'iCloud Drive', 'Downloads', 'USB drive · SANDISK', 'Nextcloud'].map((n) => ({ n, go: () => { const t = this.state.sysPick; this.setState({ sysPick: null }); this.dirDone(t, n); } })), openSysPick: (t) => this.setState({ sysPick: t }), closeSysPick: () => this.setState({ sysPick: null }), rootH: dev === 'tablet' ? '100%' : '100vh', rootMinH: dev === 'tablet' ? '0' : '680px', syncOpenNote: dev === 'tablet' ? 'The tablet pauses FluidMusic when you leave it, so it only syncs while the app is open. Your servers keep copying to each other on their own.' : "FluidMusic quits when you close its window, so this computer only syncs while it's open. Your servers keep copying to each other on their own."
    };
  }
  scopeVals(s) { if (!s.stab) return {}; const k = { playback: 'me', appearance: 'me', downloads: 'me', services: 'me', privacy: 'me', library: 'dev', connection: 'dev', about: 'dev', metadata: 'all', sync: 'all', backups: 'all' }[s.stab] || 'me'; const meP = { bg: this.pbg(s.profile) };
    const dev = this.dev(); return { scopeText: k === 'me' ? 'These settings are only for ' + s.profile + (s.mode === 'decoy' ? ' in this mode' : '') + ' on this ' + dev + '.' : k === 'dev' ? 'These settings are for everyone who uses this ' + dev + '.' : 'These settings are shared by everyone on every device, because they keep your data safe.', scopeBg: k === 'me' ? meP.bg : k === 'dev' ? '#3A3A44' : '#30D158', scopeIc: k === 'me' ? (s.profile || '?')[0] : k === 'dev' ? '•' : '✓' }; }
  checkUpd2() { this.setState({ updSt: 'checking' }); this.log('api.github.com', 'Checked for updates (no personal data sent)'); this.to11 = setTimeout(() => this.setState({ updSt: 'avail', updLast: 'just now' }), 900); }
  copyDiag() { const s = this.state; const txt = 'FluidMusic ' + s.ver + ' · ' + this.dev() + '\nServers: ' + s.servers.length + ' (' + s.servers.filter((x) => x.st === 'ok').length + ' online)\nConnection: ' + this.connLabel() + '\nSync: ' + s.syncEvery + '\nBackups: ' + s.bk.dests.length + ' destinations\nNo names, addresses, keys or library contents are included.';
    try { navigator.clipboard.writeText(txt); } catch (e) {} this.say('Diagnostics copied. Names, addresses and keys are left out.'); }
