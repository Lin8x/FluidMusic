  connLabel() { const s = this.state; if (s.conn === 'tor') return 'Tor'; if (s.conn === 'vpn') { const v = VPN_PRESETS.find((x) => x.id === s.vpnSel) || {}; return v.manual === 'wg' ? 'WireGuard' : v.manual === 'ovpn' ? 'OpenVPN' : v.n || 'VPN'; } if (s.conn === 'proxy') return 'SOCKS5 proxy'; return 'Direct'; }
  log(to, what) { const at = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); const via = this.state.tRouteLookups && /musicbrainz|acoustid|discogs|wikipedia|lrclib|coverart/.test(to) ? 'Your server' : this.connLabel(); this.setState({ netLog: [{ to, what, at, via }].concat(this.state.netLog).slice(0, 40) }); }
  playStation(id) { const s = this.state; if (s.tOffline) { this.say('Offline mode is on. Radio needs the internet.'); return; } const st = STATIONS.concat(RADIO_DIR, s.myStations).find((x) => x.id === id); this.setState({ radio: id, playing: true, menu: null }); if (st && st.real) this.log(ST_HOST[id] || 'radio stream', 'Played ' + st.t); else if (st && st.mine) this.log(st.city, 'Played a station you added'); }
  visFor(id) { const s = this.state; if (s.tCalm) return 'Off'; const b = this.db.T[id]; return (b && s.visTr[id]) || (b && b.al && s.visAl[b.al]) || s.visual; }
  setF(k, v) { const key = this.fkey(); const s = this.state; const F = s.filt[key] || {}; this.setState({ filt: { ...s.filt, [key]: { ...F, [k]: v } } }); }
  isLossless(t) { return /FLAC|ALAC|DSD|WAV/.test(t.fmt || ''); }
  applyF(list) { const s = this.state; const F = s.filt[this.fkey()]; if (!F) return list; const lk = this.liked();
    return list.filter((id) => { const t = this.trk(id); if (!t) return false; if (F.g && F.g !== 'Any genre' && t.genre !== F.g) return false;
      if (F.f === 'Lossless' && !this.isLossless(t)) return false; if (F.f === 'Lossy' && (this.isLossless(t) || t.video)) return false; if (F.f === 'Music videos' && !t.video) return false;
      const bpm = Number(t.bpm) || 0; if (F.tempo === 'Slow (under 90 BPM)' && bpm >= 90) return false; if (F.tempo === 'Medium (90 to 120)' && (bpm < 90 || bpm > 120)) return false; if (F.tempo === 'Fast (over 120 BPM)' && bpm <= 120) return false;
      if (F.dec && F.dec !== 'Any year' && String(t.year).slice(0, 3) !== F.dec.slice(0, 3)) return false;
      if (F.liked && !lk[id]) return false; if (F.off && !['done', 'local'].includes(this.dlState(id))) return false; if (F.unplayed && (t.plays || 0) > 20) return false; return true; }); }
  logLookups(what) { const s = this.state; const on = s.metaSrc.filter((m) => m.on); if (!on.length) return; if (s.tRouteLookups) { this.log(s.servers.find((x) => x.main).url.replace(/^https?:\/\//, ''), 'Looked up ' + what + ' through your server'); return; }
    const H = { mb: 'musicbrainz.org', acoustid: 'api.acoustid.org', caa: 'coverartarchive.org', discogs: 'api.discogs.com', lrclib: 'lrclib.net', wiki: 'wikidata.org' };
    on.slice().reverse().forEach((m) => this.log(m.custom ? m.url.replace(/^https?:\/\//, '').split('/')[0] : H[m.id], 'Looked up ' + what)); }
  extra(s, c) {
    const decoy = c.decoy; const sel = (opts, cur) => opts.map((o) => ({ o, sel: o === cur }));
    const seg = (opts, cur, set) => opts.map(([k, t]) => ({ t, on: cur === k ? 'true' : 'false', bg: cur === k ? '#5E5CE6' : 'transparent', color: cur === k ? '#FFFFFF' : '#D1D1D6', pick: () => set(k) }));
    // visual
    const visStyle = c.station ? (s.tCalm ? 'Off' : s.visual) : this.visFor(c.curId);
    const bpm = c.station ? 104 : Number(c.ct.bpm) || 100;
    const vis = fmVisual(visStyle, s.tVisBeat ? bpm : 96, s.playing, 40);
    const visPrev = fmVisual(s.tCalm ? 'Off' : s.visual, 110, true, 28);
    const scope = s.visScope || 'all';
    const setVis = (v) => { if (scope === 'song' && !c.station) this.setState({ visTr: { ...s.visTr, [c.curId]: v } }); else if (scope === 'album' && c.ct.al) this.setState({ visAl: { ...s.visAl, [c.ct.al]: v } }); else this.setState({ visual: v }); };
    const visOptsFull = VISUALS.map((v) => ({ t: v, on: visStyle === v ? 'true' : 'false', bg: visStyle === v ? '#F5F5F7' : 'rgba(255,255,255,.1)', color: visStyle === v ? '#141416' : '#F5F5F7', pick: () => setVis(v) }));
    const L = LYRICS[c.curId]; let lyrLine = ''; let lyrNext = '';
    if (L && !c.station) { for (let k = 0; k < L.length; k++) { if (s.t >= L[k][0]) { lyrLine = L[k][1]; lyrNext = L[k + 1] ? L[k + 1][1] : ''; } } }
    const visSel = (cur, set) => ['Use default'].concat(VISUALS).map((o) => ({ o, sel: (cur || 'Use default') === o, set }));
    // theme
    const colors = fmThemeColors(s.theme, s.themeCustom);
    const themes = THEMES.map((t) => ({ n: t.n, bg: t.c.bg, side: t.c.side, card: t.c.card, accent: t.c.accent, ink: t.c.ink, muted: t.c.muted, on: s.theme === t.id ? 'true' : 'false', ring: s.theme === t.id ? '2px solid #FFFFFF' : '2px solid transparent', mark: s.theme === t.id ? (Object.keys(s.themeCustom).length ? 'In use, with your changes' : 'In use') : (t.id === 'fluid' ? 'Default' : ''),
      pick: () => { this.setState({ theme: t.id, themeCustom: {} }); this.say(t.n + ' theme'); } }));
    const parts = THEME_PARTS.map(([k, label]) => ({ label, val: colors[k], hex: colors[k].toUpperCase(), changed: !!s.themeCustom[k], set: (e) => this.setState({ themeCustom: { ...this.state.themeCustom, [k]: e.target.value } }) }));
    // decoy picker
    const dq = s.dq.trim().toLowerCase(); const dm = (x) => !dq || String(x).toLowerCase().includes(dq);
    let dItems = [];
    if (s.dTab === 'Albums') dItems = ALBUMS.map((a) => { const e = this.alb(a.id); return { id: a.id, t: e.t, sub: e.ar + ' · ' + e.y + ' · ' + a.ids.length + ' songs', img: e.img, on: !!s.decoyAl[a.id], round: '6px', flip: () => this.setState({ decoyAl: { ...this.state.decoyAl, [a.id]: !this.state.decoyAl[a.id] } }), m: dm(e.t + ' ' + e.ar + ' ' + e.g) }; });
    if (s.dTab === 'Artists') dItems = [...new Set(ALBUMS.map((a) => a.ar))].map((n) => { const als = ALBUMS.filter((a) => a.ar === n); const on = als.every((a) => s.decoyAl[a.id]); return { id: n, t: n, sub: als.length + (als.length === 1 ? ' album' : ' albums'), img: (ARTISTS[n] || {}).img || B.libradio, on, round: '50%', flip: () => { const m = { ...this.state.decoyAl }; als.forEach((a) => { m[a.id] = !on; }); this.setState({ decoyAl: m }); }, m: dm(n) }; });
    if (s.dTab === 'Playlists') dItems = [{ id: 'liked', t: 'Liked songs', img: B.liked }, { id: 'late', t: 'Late night drives', img: B.late }, { id: 'focus', t: 'Focus · no lyrics', img: B.focus }, { id: 'repeat', t: 'On repeat', img: B.repeat }].map((p) => ({ ...p, sub: 'Playlist · only songs from albums you show', on: !!s.decoyPl[p.id], round: '6px', flip: () => this.setState({ decoyPl: { ...this.state.decoyPl, [p.id]: !this.state.decoyPl[p.id] } }), m: dm(p.t) }));
    const dShown = dItems.filter((x) => x.m && (!s.dOnly || x.on)).map((x) => ({ ...x, check: x.on ? 'true' : 'false', box: x.on ? '#5E5CE6' : 'transparent', boxBd: x.on ? '#5E5CE6' : '#5A5A60', tick: x.on ? 'block' : 'none' }));
    const dAlN = ALBUMS.filter((a) => s.decoyAl[a.id]).length; const dPlN = Object.keys(s.decoyPl).filter((k) => s.decoyPl[k]).length;
    const setAllShown = (v) => { if (s.dTab === 'Playlists') { const m = { ...s.decoyPl }; dShown.forEach((x) => { m[x.id] = v; }); this.setState({ decoyPl: m }); } else if (s.dTab === 'Artists') { const m = { ...s.decoyAl }; dShown.forEach((x) => ALBUMS.filter((a) => a.ar === x.id).forEach((a) => { m[a.id] = v; })); this.setState({ decoyAl: m }); } else { const m = { ...s.decoyAl }; dShown.forEach((x) => { m[x.id] = v; }); this.setState({ decoyAl: m }); } };
    // vpn
    const vp = VPN_PRESETS.find((v) => v.id === s.vpnSel) || VPN_PRESETS[0]; const F = s.vpnF[vp.id] || {};
    const fld = (k, label, ph, mono, type) => ({ k, label, ph: ph || '', val: F[k] || '', type: type || 'text', font: mono ? 'ui-monospace, Menlo, monospace' : 'inherit', change: (e) => this.setState({ vpnF: { ...this.state.vpnF, [vp.id]: { ...(this.state.vpnF[vp.id] || {}), [k]: e.target.value } }, vpnUp: 'off' }) });
    const vpnFields = vp.manual === 'wg' ? [fld('priv', 'Private key', 'Base64 key from your server', true, 'password'), fld('addr', 'Address', '10.66.0.2/32', true), fld('dns', 'DNS', '10.66.0.1', true), fld('pub', 'Server public key', 'Base64 key', true), fld('psk', 'Preshared key (optional)', '', true, 'password'), fld('end', 'Endpoint', 'vpn.example.org:51820', true), fld('ips', 'Allowed IPs', '0.0.0.0/0, ::/0', true), fld('ka', 'Persistent keepalive (seconds)', '25', true)]
      : vp.manual === 'ovpn' ? [fld('host', 'Server', 'vpn.example.org', true), fld('port', 'Port', '1194', true), fld('proto', 'Protocol (UDP or TCP)', 'UDP'), fld('user', 'Username', ''), fld('pass', 'Password', '', false, 'password'), fld('ca', 'CA certificate', 'Paste or import from your .ovpn file', true)]
      : [fld('acct', vp.field, vp.id === 'mullvad' ? '16-digit account number' : vp.id === 'proton' ? 'Paste the WireGuard config' : '', true, 'password')];
    const locs = { mullvad: ['Fastest', 'Sweden · Stockholm', 'Netherlands · Amsterdam', 'Switzerland · Zurich', 'Canada · Toronto'], proton: ['Fastest', 'Switzerland', 'Iceland', 'Netherlands'], ivpn: ['Fastest', 'Switzerland', 'Sweden', 'Canada'] }[vp.id] || null;
    const ready = vpnFields.some((x) => x.val) || vp.id === 'tailscale' && !!F.acct;
    const vpnLoc = F.loc || (locs ? locs[0] : '');
    const connDesc = { direct: 'FluidMusic talks to your server and to lookup services directly.', tor: 'All FluidMusic traffic goes through Tor. Your server is reached at its onion address. Slower, but nobody on the network can see what you play.', vpn: 'Only FluidMusic uses this VPN. The rest of this computer keeps its normal connection.', proxy: 'Send FluidMusic traffic through a SOCKS5 proxy, for example one run by Tor Browser or your router.' }[s.conn];
    const torUp = s.conn === 'tor' && !s.tOffline;
    // servers
    const servers = s.servers.map((x, i) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), mainTag: x.main ? 'Main' : 'Backup', tagBg: x.main ? '#5E5CE6' : '#3A3A3F', dot: s.tOffline ? '#98989F' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961', stText: s.tOffline ? 'Offline mode' : x.st === 'ok' ? 'Connected' + (s.conn !== 'direct' ? ' through ' + this.connLabel() : '') : x.st === 'test' ? 'Checking' : 'Not reachable', notMain: !x.main, editing: s.srvEdit === x.id,
      makeMain: () => { this.setState({ servers: this.state.servers.map((y) => ({ ...y, main: y.id === x.id })) }); this.say(x.n + ' is now your main server'); },
      edit: () => this.setState({ srvEdit: s.srvEdit === x.id ? null : x.id }),
      onN: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, n: e.target.value } : y) }), onUrl: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, url: e.target.value, st: 'test' } : y) }),
      done: () => { this.setState({ srvEdit: null }); this.to4 = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: /^https?:\/\/.+\..+/.test(y.url) ? 'ok' : 'bad' } : y) }), 900); },
      remove: () => { if (s.servers.length === 1) { this.say('Add another server before removing your only one'); return; } const rest = s.servers.filter((y) => y.id !== x.id); if (x.main) rest[0] = { ...rest[0], main: true }; this.setState({ servers: rest, srvEdit: null }); this.say(x.n + ' removed' + (x.main ? '. ' + rest[0].n + ' is now your main server.' : '')); } }));
    const sf = s.srvForm;
    // metadata sources
    const msList = s.metaSrc.map((m, i) => ({ ...m, rank: String(i + 1), on: m.on, aria: m.on ? 'true' : 'false', tbg: m.on ? '#5E5CE6' : '#3A3A3F', left: m.on ? '21px' : '3px', isCustom: !!m.custom, sub: m.custom ? m.k + ' · ' + m.url : m.k, upOff: i === 0, downOff: i === s.metaSrc.length - 1,
      flip: () => this.setState({ metaSrc: this.state.metaSrc.map((y) => y.id === m.id ? { ...y, on: !y.on } : y) }),
      up: () => { if (!i) return; const a = s.metaSrc.slice(); [a[i - 1], a[i]] = [a[i], a[i - 1]]; this.setState({ metaSrc: a }); },
      down: () => { if (i === s.metaSrc.length - 1) return; const a = s.metaSrc.slice(); [a[i + 1], a[i]] = [a[i], a[i + 1]]; this.setState({ metaSrc: a }); },
      remove: () => { this.setState({ metaSrc: s.metaSrc.filter((y) => y.id !== m.id) }); this.say(m.n + ' removed'); } }));
    const mf = s.msForm;
    // library tree
    const smp = this.trk('salt-0'); const smp2 = this.trk('salt-1'); const pd = this.db.T['pod:signal:0']; const vd = this.trk('neon-2');
    const parts2 = (path) => path.replace(s.libRoot + '/', '').split('/');
    const tree = [{ d: 0, t: s.libRoot.split('/').pop() + '/', dir: true }];
    const add = (path) => { const ps = parts2(path); ps.forEach((seg, k) => { const key = ps.slice(0, k + 1).join('/'); if (!tree.find((x) => x.key === key)) tree.push({ key, d: k + 1, t: seg + (k < ps.length - 1 ? '/' : ''), dir: k < ps.length - 1 }); }); };
    add(fmLayoutPath(s.libRoot, s.layout, smp)); add(fmLayoutPath(s.libRoot, s.layout, smp2));
    const albDir = fmLayoutPath(s.libRoot, s.layout, smp).split('/').slice(0, -1).join('/');
    add(albDir + '/cover.jpg'); add(albDir + '/01 ' + smp.title + '.lrc');
    add(fmLayoutPath(s.libRoot, s.layout, vd)); add(fmLayoutPath(s.libRoot, s.layout, pd)); add(s.libRoot + '/Playlists/Late night drives.m3u8');
    const treeRows = tree.map((x) => ({ t: x.t, pad: (x.d * 18) + 'px', color: x.dir ? '#F5F5F7' : '#98989F', weight: x.dir ? '600' : '400', icon: x.dir ? 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' : 'M6 3h8l4 4v14H6zM14 3v4h4' }));
    // podcasts
    const shows = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, n: p.eps.length + ' episodes', open: () => this.go('podcast', p.id), play: () => this.playList(p.ids, 0) }));
    const latest = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).map((id) => { const t = this.db.T[id]; const on = !c.station && c.curId === id; const st = this.dlState(id);
      return { t: t.title, show: t.pod.t, img: t.pod.img, date: t.date, len: fmT(t.dur), left: s.podPos[id] ? fmT(t.dur - s.podPos[id]) + ' left' : '', color: on ? '#B8B7FF' : '#F5F5F7', play: () => { this.playList([id].concat(PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).filter((x) => x !== id)), 0); if (s.podPos[id]) this.setState({ t: s.podPos[id] }); },
        dlText: st === 'done' ? 'Downloaded' : ['dl', 'queued'].includes(st) ? 'Downloading' : st === 'wait' ? 'Waiting for Wi-Fi' : 'Download', dlColor: st === 'done' ? '#30D158' : '#F5F5F7', dl: () => { if (st === 'server') this.queueDl([id]); else this.removeDl([id]); }, open: () => this.go('podcast', t.pod.id) }; });
    const allShows = PODCASTS.filter((p) => !s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, follow: () => { this.setState({ subs: this.state.subs.concat([p.id]) }); this.say('Following ' + p.t); } }));
    // player extras
    const isPod = !c.station && !!(this.db.T[c.curId] || {}).pod;
    const ns = (x) => ({ ok: x, no: !x });
    return {
      lookText: c.lookText, themeVars: fmThemeVars(s.theme, s.themeCustom), vis, visPrev, visOptsFull, lyrLine, lyrNext, hasLyrLine: !!lyrLine, noLyrLine: !lyrLine,
      visScopes: seg([['all', 'Everywhere'], ['album', 'This album'], ['song', 'This song']], scope, (k) => this.setState({ visScope: k })),
      npFullOn: s.npFull, openFull: () => this.setState({ npFull: true }), closeFull: () => this.setState({ npFull: false }), npAlbumLine: c.np.album || '', visOff: vis.off, visOnFull: !vis.off,
      visDefault: VISUALS.map((v) => ({ t: v, on: s.visual === v ? 'true' : 'false', bg: s.visual === v ? '#5E5CE6' : '#26262B', color: s.visual === v ? '#FFFFFF' : '#F5F5F7', pick: () => this.setState({ visual: v }) })),
      tVisBeat: this.tg('tVisBeat', 'Move with the beat'), tCalm: this.tg('tCalm', 'Calm mode'),
      trVisOpts: visSel(s.visTr[s.infoId], null), onTrVis: (e) => { const v = e.target.value; const m = { ...s.visTr }; if (v === 'Use default') delete m[s.infoId]; else m[s.infoId] = v; this.setState({ visTr: m }); },
      alVisOpts: visSel(s.visAl[s.infoAl], null), onAlVis: (e) => { const v = e.target.value; const m = { ...s.visAl }; if (v === 'Use default') delete m[s.infoAl]; else m[s.infoAl] = v; this.setState({ visAl: m }); },
      themes, parts, resetTheme: () => { this.setState({ themeCustom: {} }); this.say('Colors reset to the theme'); }, themeChanged: Object.keys(s.themeCustom).length > 0,
      // filters
      filt: c.filt, filtOn: !!this.fkey(), filtEmpty: c.filtEmpty,
      // podcasts
      shows, latest, noShows: !shows.length, allShows, hasAllShows: allShows.length > 0, pod: c.pod || {}, rss: s.rss, onRss: (e) => this.setState({ rss: e.target.value }),
      addRss: () => { const u = s.rss.trim(); if (!/^https?:\/\/.+\..+/.test(u)) { this.say('Paste the full RSS link, starting with https://'); return; } this.log(u.replace(/^https?:\/\//, '').split('/')[0], 'Fetched a podcast feed'); this.setState({ rss: '' }); this.say('Feed added. In the real app its episodes show up here.'); },
      isPod, notPod: !isPod, speedText: s.speed + '×', cycleSpeed: () => { const o = [1, 1.25, 1.5, 2]; this.setState({ speed: o[(o.indexOf(s.speed) + 1) % o.length] }); },
      back15: () => this.setState({ t: Math.max(0, s.t - 15) }), fwd30: () => this.setState({ t: Math.min(c.dur - 1, s.t + 30) }),
      // radio
      rq: s.rq, onRq: (e) => this.setState({ rq: e.target.value }), rqOn: !!s.rq.trim(), noRq: !s.rq.trim(), rqText: s.rq.trim() ? 'Results from Radio Browser, a free and open directory of over 40,000 stations' : '',
      tunerScan: () => this.say('No tuner found. Plug in an RTL-SDR USB stick, then try again.'),
      // decoy
      dpDraft: s.dpDraft, onDp: (e) => this.setState({ dpDraft: e.target.value.replace(/\D/g, '').slice(0, 4) }),
      saveDp: () => { const v = s.dpDraft; if (v.length !== 4) { this.say('A decoy PIN has 4 digits'); return; } if (v === '1234') { this.say('Pick a decoy PIN that is different from your main PIN'); return; } this.setState({ decoyPin: v, dpDraft: '' }); this.say('Decoy PIN saved'); },
      decoyPinMask: s.tDecoy ? 'Set · ' + '•'.repeat(4) : 'Off', decoySummary: dAlN + (dAlN === 1 ? ' album' : ' albums') + ' and ' + dPlN + (dPlN === 1 ? ' playlist' : ' playlists') + ' shown',
      openDecoyPick: () => this.setState({ decoyPick: true, dq: '' }), closeDecoyPick: () => this.setState({ decoyPick: false }), decoyPickOn: s.decoyPick,
      dq: s.dq, onDq: (e) => this.setState({ dq: e.target.value }), dTabs: ['Albums', 'Artists', 'Playlists'].map((t) => ({ t, on: s.dTab === t ? 'true' : 'false', bg: s.dTab === t ? '#F5F5F7' : 'transparent', color: s.dTab === t ? '#141416' : '#D1D1D6', pick: () => this.setState({ dTab: t }) })),
      dShown, dNone: dShown.length === 0, dOnlyOn: s.dOnly ? 'true' : 'false', dOnlyBg: s.dOnly ? 'rgba(94,92,230,.22)' : '#26262B', dOnlyColor: s.dOnly ? '#D4D3FF' : '#F5F5F7', toggleDOnly: () => this.setState({ dOnly: !s.dOnly }),
      dSelAll: () => setAllShown(true), dClear: () => setAllShown(false), dCount: dAlN + ' of ' + ALBUMS.length + ' albums · ' + dPlN + (dPlN === 1 ? ' playlist' : ' playlists'), dResult: dShown.length + (dShown.length === 1 ? ' result' : ' results'),
      tryDecoyStart: () => { this.home('decoy'); this.say('This is how FluidMusic opens now. Lock it and type your main PIN to see everything.'); },
      tBio: this.tg('tBio', 'Unlock with Touch ID or Windows Hello'), bioOn: s.tBio, bioSel: sel(['Full library', 'Decoy mode'], s.bioOpens), onBioOpens: (e) => this.setState({ bioOpens: e.target.value }), decoyOn: s.tDecoy,
      tPrivate: this.tg('tPrivate', 'Private session'), tOffline: this.tg('tOffline', 'Offline mode'), tRouteLookups: this.tg('tRouteLookups', 'Route lookups through my server'), privateOn: s.tPrivate,
      netLog: s.netLog.map((x) => ({ ...x })), noLog: !s.netLog.length, clearLog: () => this.setState({ netLog: [] }),
      exportData: () => this.say('Saved fluidmusic-export.zip: likes, playlists, history and settings as open JSON and M3U files'),
      wipeHistory: () => this.say('Play history and Rewind data deleted on this computer and on your servers'),
      // lock
      pinBoxes: [0, 1, 2, 3].map((i) => ({ dot: i < s.pin.length ? 'block' : 'none', bd: s.pinErr ? '#FF6961' : i === s.pin.length ? '#FFFFFF' : 'rgba(255,255,255,.22)', bg: i < s.pin.length ? 'rgba(255,255,255,.14)' : 'rgba(255,255,255,.06)' })),
      keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => ({ k, press: () => this.pinKey(k) })), key0: () => this.pinKey('0'), keyDel: () => this.setState({ pin: s.pin.slice(0, -1), pinErr: false }),
      bioLabel: 'Touch ID', noBio: !s.tBio, lockTitle: decoy ? 'FluidMusic' : 'FluidMusic is locked',
      // connection
      connOpts: seg([['direct', 'Direct'], ['tor', 'Tor'], ['vpn', 'VPN'], ['proxy', 'SOCKS5 proxy']], s.conn, (k) => { this.setState({ conn: k, vpnUp: 'off' }); if (k === 'tor') this.say('Connecting through Tor'); }), connDesc,
      cTor: s.conn === 'tor', cVpn: s.conn === 'vpn', cProxy: s.conn === 'proxy', cAny: s.conn !== 'direct', tBridges: this.tg('tBridges', 'Use bridges'), bridgesOn: s.tBridges, bridges: s.bridges, onBridges: (e) => this.setState({ bridges: e.target.value }),
      torStatus: torUp ? 'Connected to the Tor network · server reached at its onion address' : 'Not connected', torDot: torUp ? '#30D158' : '#98989F',
      vpnPresets: VPN_PRESETS.map((v) => ({ n: v.n, k: v.k, on: s.vpnSel === v.id ? 'true' : 'false', bd: s.vpnSel === v.id ? '#5E5CE6' : '#2C2C31', bg: s.vpnSel === v.id ? 'rgba(94,92,230,.14)' : '#1F1F23', i: v.manual ? (v.manual === 'wg' ? 'WG' : 'OV') : v.n[0], pick: () => this.setState({ vpnSel: v.id, vpnUp: 'off' }) })),
      vpnName: vp.n, vpnFields, vpnManual: !!vp.manual, vpnIsWg: vp.manual === 'wg', vpnIsOvpn: vp.manual === 'ovpn', hasLocs: !!locs, locOpts: (locs || []).map((o) => ({ o, sel: o === vpnLoc })),
      onLoc: (e) => this.setState({ vpnF: { ...s.vpnF, [vp.id]: { ...F, loc: e.target.value } } }),
      importConf: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; f.text().then((txt) => { const m = {}; const map = { privatekey: 'priv', address: 'addr', dns: 'dns', publickey: 'pub', presharedkey: 'psk', endpoint: 'end', allowedips: 'ips', persistentkeepalive: 'ka', remote: 'host' }; txt.split(/\r?\n/).forEach((line) => { const mm = line.match(/^\s*([A-Za-z]+)\s*[= ]\s*(.+?)\s*$/); if (mm && map[mm[1].toLowerCase()]) { if (mm[1].toLowerCase() === 'remote') { const [h, pt, pr] = mm[2].split(/\s+/); m.host = h; if (pt) m.port = pt; if (pr) m.proto = pr.toUpperCase(); } else m[map[mm[1].toLowerCase()]] = mm[2]; } }); const n = Object.keys(m).length; this.setState({ vpnF: { ...this.state.vpnF, [vp.id]: { ...(this.state.vpnF[vp.id] || {}), ...m } } }); this.say(n ? 'Imported ' + n + ' settings from ' + f.name : 'No settings found in ' + f.name); }); e.target.value = ''; },
      vpnBtn: s.vpnUp === 'on' ? 'Disconnect' : s.vpnUp === 'busy' ? 'Connecting' : 'Connect', vpnBtnBg: s.vpnUp === 'on' ? '#26262B' : '#5E5CE6',
      vpnStatus: s.vpnUp === 'on' ? 'Connected · ' + vp.n + (locs ? ' · ' + vpnLoc : '') + ' · only FluidMusic uses it' : s.vpnUp === 'busy' ? 'Connecting' : ready ? 'Ready to connect' : 'Fill in the details above', vpnDot: s.vpnUp === 'on' ? '#30D158' : s.vpnUp === 'busy' ? '#FF9F0A' : '#98989F',
      vpnGo: () => { if (s.vpnUp === 'on') { this.setState({ vpnUp: 'off' }); this.say('VPN disconnected'); return; } if (!ready) { this.say('Fill in ' + (vp.manual ? 'the settings' : 'your ' + vp.field.toLowerCase()) + ' first'); return; } this.setState({ vpnUp: 'busy' }); this.to5 = setTimeout(() => { this.setState({ vpnUp: 'on' }); this.say('Connected through ' + vp.n); }, 1300); },
      proxy: s.proxy, pxFields: [['host', 'Host', '127.0.0.1'], ['port', 'Port', '9050'], ['user', 'Username (optional)', ''], ['pass', 'Password (optional)', '']].map(([k, label, ph]) => ({ label, ph, val: s.proxy[k], type: k === 'pass' ? 'password' : 'text', change: (e) => this.setState({ proxy: { ...this.state.proxy, [k]: e.target.value } }) })),
      // servers
      servers, srvFormOn: !!sf, srvF: sf || {}, openSrvForm: () => this.setState({ srvForm: { n: '', url: '' } }), closeSrvForm: () => this.setState({ srvForm: null }),
      onSfN: (e) => this.setState({ srvForm: { ...this.state.srvForm, n: e.target.value } }), onSfUrl: (e) => this.setState({ srvForm: { ...this.state.srvForm, url: e.target.value } }),
      addSrv: () => { const u = (sf.url || '').trim(); if (!/^https?:\/\/.+\..+|\.onion/.test(u)) { this.say('Enter the full address, like https://music.example.org'); return; } const id = 's' + Date.now(); this.setState({ servers: s.servers.concat([{ id, n: (sf.n || '').trim() || u.replace(/^https?:\/\//, '').split(/[/:]/)[0], url: u, main: false, st: 'test' }]), srvForm: null }); this.to4 = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === id ? { ...y, st: 'ok' } : y) }), 1100); this.say('Server added as a backup'); },
      syncOpts: sel(['Every 5 minutes', 'Every 15 minutes', 'Every hour', 'Every 6 hours', 'Once a day', 'Only when I tap Sync now'], s.syncEvery), onSyncEvery: (e) => this.setState({ syncEvery: e.target.value }),
      redundOpts: sel(['Keep a full copy on every server', 'Use backups only when the main server is down'], s.redund), onRedund: (e) => this.setState({ redund: e.target.value }),
      tSyncOpen: this.tg('tSyncOpen', 'Only sync while FluidMusic is open'), tSyncWifi: this.tg('tSyncWifi', 'Only sync on Wi-Fi or Ethernet'), srvCount: s.servers.length + (s.servers.length === 1 ? ' server' : ' servers'),
      // metadata
      msList, msFormOn: !!mf, msF: mf || {}, openMsForm: () => this.setState({ msForm: { n: '', url: '', type: 'MusicBrainz-compatible server' } }), closeMsForm: () => this.setState({ msForm: null }),
      onMsN: (e) => this.setState({ msForm: { ...this.state.msForm, n: e.target.value } }), onMsUrl: (e) => this.setState({ msForm: { ...this.state.msForm, url: e.target.value } }), onMsType: (e) => this.setState({ msForm: { ...this.state.msForm, type: e.target.value } }),
      msTypes: sel(['MusicBrainz-compatible server', 'JSON API (FluidMusic format)', 'Beets library', 'Folder of .json or .nfo files'], (mf || {}).type),
      addMs: () => { const u = (mf.url || '').trim(); if (!u) { this.say('Enter an address or folder'); return; } const n = (mf.n || '').trim() || u.replace(/^https?:\/\//, '').split('/')[0]; this.setState({ metaSrc: s.metaSrc.concat([{ id: 'c' + Date.now(), n, k: mf.type, url: u, custom: true, on: true }]), msForm: null }); this.say(n + ' added. Move it up to prefer it.'); },
      conflictOpts: sel(['Use the highest source in the list', 'Ask me every time', 'Only fill in empty fields'], s.conflict), onConflict: (e) => this.setState({ conflict: e.target.value }),
      // library
      libRoot: s.libRoot, onLibRoot: (e) => this.setState({ libRoot: e.target.value.replace(/\/+$/, '') }), layoutOpts: LAYOUTS.map(([k, t]) => ({ o: t, k, sel: s.layout === k })), onLayout: (e) => { const m = LAYOUTS.find((x) => x[1] === e.target.value); this.setState({ layout: m ? m[0] : 'standard' }); },
      treeRows, resetRoot: () => this.setState({ libRoot: '~/Music/FluidMusic' }), rootChanged: s.libRoot !== '~/Music/FluidMusic',
      // about
      verifyText: { idle: 'Verify this build', busy: 'Checking', done: 'Matches the published source' }[s.verify], verifyColor: s.verify === 'done' ? '#30D158' : '#F5F5F7',
      verify: () => { this.setState({ verify: 'busy' }); this.log('github.com', 'Downloaded the build checksum'); this.to6 = setTimeout(() => this.setState({ verify: 'done' }), 1400); }
    };
  }

