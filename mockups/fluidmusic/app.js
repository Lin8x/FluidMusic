/* FluidMusic mockup: a tiny template engine, the made-up library, the three apps and the page shell. */
/* ---- engine.js ---- */
/* FluidMusic prototype: a tiny template renderer.
   Templates use {{path}} holes, <sc-if>, <sc-for> and <dc-import>.
   Each app is a class with state, setState() and renderVals(). */
(function () {
  const WHOLE = /^\{\{\s*([\w$.]+)\s*\}\}$/;
  const ANY = /\{\{\s*([\w$.]+)\s*\}\}/g;
  const PROPS = { value: 1, checked: 1, disabled: 1, selected: 1 };

  function lookup(path, scopes) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    const parts = path.split('.');
    let v;
    let found = false;
    for (const sc of scopes) {
      if (sc && Object.prototype.hasOwnProperty.call(sc, parts[0])) { v = sc[parts[0]]; found = true; break; }
    }
    if (!found) return undefined;
    for (let i = 1; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  function interp(str, scopes) {
    return str.replace(ANY, (_, p) => { const v = lookup(p, scopes); return v == null ? '' : String(v); });
  }
  function evType(el, name) {
    const n = name.slice(2).toLowerCase();
    if (n === 'doubleclick') return 'dblclick';
    if (n === 'change') {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (el.tagName === 'INPUT' && t !== 'checkbox' && t !== 'radio' && t !== 'file') return 'input';
      if (el.tagName === 'TEXTAREA') return 'input';
      return 'change';
    }
    return n;
  }
  function bind(el) {
    if (!el.__h) return;
    el.__b = el.__b || {};
    for (const t in el.__h) {
      if (el.__b[t]) continue;
      el.__b[t] = true;
      el.addEventListener(t, (e) => { const f = el.__h && el.__h[t]; if (typeof f === 'function') f(e); });
    }
  }
  function applyProps(el, p) {
    for (const k in p) {
      const v = p[k];
      if (k === 'value') { const s = v == null ? '' : String(v); if (el.value !== s) el.value = s; }
      else if (el[k] !== !!v) el[k] = !!v;
    }
  }
  function morph(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.replaceWith(b); return; }
    if (a.nodeType === 3) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
    if (a.__comp || b.__comp) { if (a.__comp !== b.__comp) a.replaceWith(b); return; }
    for (const at of Array.from(a.attributes)) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
    for (const at of Array.from(b.attributes)) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    a.__h = b.__h; bind(a);
    if (b.__p) applyProps(a, b.__p);
    const ac = Array.from(a.childNodes), bc = Array.from(b.childNodes);
    for (let i = 0; i < bc.length; i++) { if (i < ac.length) morph(ac[i], bc[i]); else a.appendChild(bc[i]); }
    for (let i = bc.length; i < ac.length; i++) ac[i].remove();
  }

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(o) {
      const patch = typeof o === 'function' ? o(this.state, this.props) : o;
      this.state = Object.assign({}, this.state, patch);
      if (this.__host) this.__host.schedule();
    }
    forceUpdate() { if (this.__host) this.__host.schedule(); }
  }

  const registry = {};
  class Host {
    constructor(name, props) {
      const def = registry[name];
      this.tpl = document.getElementById(def.tpl);
      this.inst = new def.cls(props || {});
      if (props && props.__init) this.inst.state = Object.assign({}, this.inst.state, props.__init);
      this.inst.__host = this;
      this.kids = new Map();
      this.pending = false;
      this.el = null;
    }
    mount(container) {
      this.el = this.build();
      this.attach();
      container.appendChild(this.el);
      if (this.inst.componentDidMount) this.inst.componentDidMount();
      return this;
    }
    unmount() {
      for (const k of this.kids.values()) k.unmount();
      this.kids.clear();
      if (this.inst.componentWillUnmount) this.inst.componentWillUnmount();
      this.inst.__host = null;
    }
    schedule() {
      if (this.pending || !this.el) return;
      this.pending = true;
      requestAnimationFrame(() => { this.pending = false; if (this.inst.__host) { morph(this.el, this.build()); this.attach(); } });
    }
    attach() {
      for (const ph of this.el.querySelectorAll('x-comp')) {
        const kid = ph.__comp;
        if (kid && kid.el.parentNode !== ph) { ph.appendChild(kid.el); kid.attach(); }
      }
    }
    build() {
      let vals;
      try { vals = this.inst.renderVals(); if (window.fmScaleVals) vals = window.fmScaleVals(this.inst, vals); } catch (err) { console.error(err); vals = {}; }
      /* Adaptive layout: the window's shape, set by the page that hosts the app (see fmAdaptive). */
      const st = this.inst.state || {};
      vals = Object.assign({}, vals, { shapeW: st.shapeW || 'large', shapeH: st.shapeH || 'regular', phW: st.fill ? '100%' : '390px', phH: st.fill ? '100%' : '844px' });
      this.seen = new Set();
      const root = document.createElement('div');
      root.style.display = 'contents';
      this.walk(this.tpl.content, [vals], root, 'r');
      for (const [k, kid] of this.kids) if (!this.seen.has(k)) { kid.unmount(); this.kids.delete(k); }
      return root;
    }
    walk(tplParent, scopes, out, path) {
      const nodes = tplParent.childNodes;
      for (let i = 0; i < nodes.length; i++) {
        const c = nodes[i];
        if (c.nodeType === 3) {
          const t = c.nodeValue;
          out.appendChild(document.createTextNode(t.indexOf('{{') >= 0 ? interp(t, scopes) : t));
          continue;
        }
        if (c.nodeType !== 1) continue;
        const tag = c.localName;
        if (tag === 'sc-if') {
          const m = WHOLE.exec(c.getAttribute('value') || '');
          if (m && lookup(m[1], scopes)) this.walk(c, scopes, out, path + '.' + i);
          continue;
        }
        if (tag === 'sc-for') {
          const m = WHOLE.exec(c.getAttribute('list') || '');
          const list = m ? lookup(m[1], scopes) : null;
          const as = c.getAttribute('as') || 'item';
          if (Array.isArray(list)) list.forEach((item, idx) => { const sc = { $index: idx }; sc[as] = item; this.walk(c, [sc].concat(scopes), out, path + '.' + i + ':' + idx); });
          continue;
        }
        if (tag === 'dc-import') {
          const name = c.getAttribute('name');
          const key = path + '.' + i + '#' + name;
          this.seen.add(key);
          let kid = this.kids.get(key);
          if (!kid) {
            kid = new Host(name, {});
            kid.el = kid.build();
            kid.attach();
            this.kids.set(key, kid);
            setTimeout(() => { if (kid.inst.__host && kid.inst.componentDidMount) kid.inst.componentDidMount(); }, 0);
          }
          const ph = document.createElement('x-comp');
          ph.style.display = 'contents';
          ph.__comp = kid;
          out.appendChild(ph);
          continue;
        }
        const el = c.cloneNode(false);
        for (const at of Array.from(c.attributes)) {
          const name = at.name, val = at.value;
          const isEvent = name.length > 2 && name.slice(0, 2) === 'on';
          const isProp = PROPS[name] === 1;
          const isSrc = name === 'x-src';
          if (!isEvent && !isProp && !isSrc && val.indexOf('{{') < 0) continue;
          const m = WHOLE.exec(val);
          const raw = m ? lookup(m[1], scopes) : (val.indexOf('{{') >= 0 ? interp(val, scopes) : val);
          if (isEvent) { el.removeAttribute(name); el.__h = el.__h || {}; el.__h[evType(el, name)] = raw; continue; }
          if (isProp) {
            el.removeAttribute(name);
            el.__p = el.__p || {};
            el.__p[name] = name === 'value' ? raw : (m ? !!raw : true);
            continue;
          }
          if (isSrc) { el.removeAttribute(name); if (raw) el.setAttribute('src', String(raw)); continue; }
          if (m && !/^(aria-|data-|role$)/.test(name) && (raw === false || raw == null)) { el.removeAttribute(name); continue; }
          el.setAttribute(name, raw === true && !/^aria-/.test(name) ? '' : String(raw));
        }
        if (el.__p) applyProps(el, el.__p);
        bind(el);
        this.walk(c, scopes, el, path + '.' + i);
        out.appendChild(el);
      }
    }
  }

  window.FM = {
    DCLogic,
    define(name, tplId, cls) { registry[name] = { tpl: tplId, cls }; },
    mount(name, container, props) { return new Host(name, props).mount(container); }
  };
  window.DCLogic = DCLogic;
})();


/* ---- data.js ---- */
/* Sample library: every name, cover and number here is made up. */
const B = {salt:'images/salt.jpg',paper:'images/paper.jpg',quiet:'images/quiet.jpg',juniper:'images/juniper.jpg',brandt:'images/brandt.jpg',neon:'images/neon.jpg',glass:'images/glass.jpg',liked:'images/liked.jpg',late:'images/latenight.jpg',focus:'images/focus.jpg',repeat:'images/onrepeat.jpg',radio:'images/radio.jpg',libradio:'images/libradio.jpg',vUnder:'images/vid_underpass.jpg',
a_harbor:'images/a_harbor.jpg',a_mira:'images/a_mira.jpg',alt_neon:'images/alt_neon.jpg',alt_salt1:'images/alt_salt1.jpg',alt_salt2:'images/alt_salt2.jpg',r_classic:'images/r_classic.jpg',r_harbor:'images/r_harbor.jpg',r_lofi:'images/r_lofi.jpg',r_talk:'images/r_talk.jpg',r_world:'images/r_world.jpg',x_drift:'images/x_drift.jpg',x_ferry:'images/x_ferry.jpg',x_lantern:'images/x_lantern.jpg',x_moss:'images/x_moss.jpg',x_static:'images/x_static.jpg',x_sundial:'images/x_sundial.jpg',x_tape:'images/x_tape.jpg',x_tidal:'images/x_tidal.jpg',p_signal:'images/p_signal.jpg',p_liner:'images/p_liner.jpg',p_open:'images/p_open.jpg',p_slow:'images/p_slow.jpg',s_kexp:'images/s_kexp.jpg',s_paradise:'images/s_paradise.jpg',s_groove:'images/s_groove.jpg',s_fip:'images/s_fip.jpg'};
const ALBUMS = [
  {id:'salt',t:'Salt & Static',ar:'Harbor Lights',y:2026,g:'Indie pop',img:B.salt,fmt:'FLAC 24/96',codec:'FLAC',sr:'96 kHz',bd:'24-bit',br:2900,ext:'flac',where:'local',label:'Tidewater Records',cat:'TWR-041',type:'Album',added:'Nov 28, 2026',alt:[B.alt_salt1,B.alt_salt2],
   tr:['Low Tide Letters','Static Bloom','Northern Pier','Breakwater','Copper Wire','Salt in the Radio','Harbor Lights (Reprise)','Long Way Home'],d:[257,224,301,198,211,246,132,318]},
  {id:'paper',t:'Paper Satellites',ar:'Mira Okafor',y:2025,g:'Art pop',img:B.paper,fmt:'ALAC 16/44',codec:'ALAC',sr:'44.1 kHz',bd:'16-bit',br:1010,ext:'m4a',where:'server',label:'Loft & Lantern',cat:'LL-0112',type:'Album',added:'Oct 3, 2026',alt:[B.a_mira],
   tr:['Paper Satellites','Orbit for Two','Kitchen Light','Signal Flare','Weightless','Postcards from Low Orbit'],d:[231,205,189,244,262,276]},
  {id:'neon',t:'Neon Cartography',ar:'Northbound Static',y:2026,g:'Synthwave',img:B.neon,fmt:'AAC 256',codec:'AAC-LC',sr:'48 kHz',bd:'n/a',br:256,ext:'m4a',where:'server',label:'Gridline Audio',cat:'GLA-007',type:'Album',added:'Dec 1, 2026',alt:[B.alt_neon],video:2,
   tr:['Neon Cartography','Grid Lines','Underpass Choir','Afterglow Atlas','Night Drive Protocol','Static Coastline'],d:[244,213,238,262,281,229]},
  {id:'quiet',t:'Quiet Engines',ar:'The Quiet Engines',y:2024,g:'Post-rock',img:B.quiet,fmt:'Opus 160',codec:'Opus',sr:'48 kHz',bd:'n/a',br:160,ext:'opus',where:'server',label:'Self-released',cat:'none',type:'Album',added:'Aug 19, 2026',alt:[],
   tr:['First Light Engine','Ferrous','A Slow Machine','Rivets & Rain','Idle Hum'],d:[412,355,498,301,387]},
  {id:'juniper',t:'Juniper Hours',ar:'Juniper Vale',y:2025,g:'Folk',img:B.juniper,fmt:'MP3 320',codec:'MP3 (LAME)',sr:'44.1 kHz',bd:'n/a',br:320,ext:'mp3',where:'local',label:'Fieldnote',cat:'FN-22',type:'Album',added:'Jul 7, 2026',alt:[],
   tr:['Juniper Hours','Woodsmoke','Three Rivers','The Orchard Gate','Lantern Song','Winter Wheat'],d:[203,187,226,241,199,265]},
  {id:'brandt',t:'Live at Brandt Hall',ar:'Ola Brandt Trio',y:2023,g:'Jazz',img:B.brandt,fmt:'DSD64',codec:'DSD (DSF)',sr:'2.8 MHz',bd:'1-bit',br:5645,ext:'dsf',where:'server',label:'Brandt Hall Live',cat:'BHL-003',type:'Live album',added:'May 2, 2026',alt:[],
   tr:['Opening (Live)','Blue Hour Waltz (Live)','Brandt Hall Blues (Live)','Night Tram (Live)','Small Hours (Live)'],d:[94,412,367,455,328]},
  {id:'glass',t:'Glass Orchard',ar:'Mira Okafor',y:2026,g:'Art pop',img:B.glass,fmt:'FLAC 16/44',codec:'FLAC',sr:'44.1 kHz',bd:'16-bit',br:880,ext:'flac',where:'server',label:'Loft & Lantern',cat:'LL-0130',type:'Single',added:'Nov 14, 2026',alt:[B.a_mira],
   tr:['Glass Orchard','Glass Orchard (Live)'],d:[236,242]}
];
const ARTISTS = {
  'Harbor Lights':{img:B.a_harbor,from:'Halifax, Nova Scotia',since:'Formed 2017',kind:'Band',members:'Tess Marrow, Jonah Ekwueme, Ruth Calder',genres:'Indie pop, dream pop',bio:'Harbor Lights write slow-burning indie pop about coastal towns and late radio. They recorded Salt & Static in an old ferry terminal over one winter, keeping the room noise in every take.',mbid:'5c1e0a7b-34f2-4d9e-9a61-0be2c7d8f310',links:'Official site, Bandcamp, Wikidata'},
  'Mira Okafor':{img:B.a_mira,from:'Leeds, England',since:'Active since 2019',kind:'Person',members:'Solo artist',genres:'Art pop, electronic',bio:'Mira Okafor builds songs out of field recordings and paper-thin synths. Paper Satellites was her second album; Glass Orchard is the first single from the next one.',mbid:'a9d3e771-0c55-4b8a-8f2e-61b4d0e9c7a2',links:'Official site, Wikidata'},
  'Northbound Static':{img:B.neon,from:'Rotterdam, Netherlands',since:'Formed 2020',kind:'Duo',members:'Pim Aalders, Noor Haddad',genres:'Synthwave, electronic',bio:'A duo who score imaginary night drives. Every track on Neon Cartography comes with a music video shot on the same stretch of motorway.',mbid:'0f7b2c94-8e13-4a6d-b5c0-3d9e1a2f4b68',links:'Official site, Bandcamp'},
  'The Quiet Engines':{img:B.quiet,from:'Tromsø, Norway',since:'Formed 2014',kind:'Band',members:'Four members',genres:'Post-rock, ambient',bio:'Long, patient instrumentals built from guitars and old factory machinery recorded on tape.',mbid:'7e4a19d0-2b6c-4f83-9e15-c8a0d3b2f914',links:'Bandcamp'},
  'Juniper Vale':{img:B.juniper,from:'Asheville, North Carolina',since:'Active since 2016',kind:'Person',members:'Solo artist',genres:'Folk, Americana',bio:'Juniper Vale writes small, warm folk songs on a borrowed parlour guitar.',mbid:'c2b8f4e1-9a07-4d3c-8b52-e6f1a0d7c935',links:'Official site'},
  'Ola Brandt Trio':{img:B.brandt,from:'Gothenburg, Sweden',since:'Formed 2009',kind:'Trio',members:'Ola Brandt, Sami Lind, Edda Rask',genres:'Jazz, piano trio',bio:'A piano trio known for long live sets. Live at Brandt Hall was captured straight to DSD in one night.',mbid:'3d6f0b28-7c41-4e9a-a2d5-9b0e8c1f7a46',links:'Official site, Wikidata'}
};
const STATIONS = [
  {id:'lib',t:'Library radio',s:'An endless mix from your own music',img:B.libradio,g:'Your library',city:'This device',kbps:'Original',np:'From your library'},
  {id:'kexp',t:'KEXP 90.3',s:'Indie and eclectic · Seattle',img:B.s_kexp,g:'Indie',city:'Seattle',kbps:'160 kbps AAC',np:'Live from Seattle',real:true},
  {id:'paradise',t:'Radio Paradise',s:'Eclectic, listener-supported · lossless',img:B.s_paradise,g:'Eclectic',city:'California',kbps:'FLAC',np:'Main Mix',real:true},
  {id:'groove',t:'SomaFM Groove Salad',s:'Ambient and downtempo · listener-supported',img:B.s_groove,g:'Chill',city:'San Francisco',kbps:'128 kbps AAC',np:'Ambient beats and grooves',real:true},
  {id:'fip',t:'FIP',s:'Eclectic · Radio France',img:B.s_fip,g:'Eclectic',city:'Paris',kbps:'AAC',np:'Live from Paris',real:true},
  {id:'wfmu',t:'WFMU 91.1',s:'Freeform · listener-supported',img:B.r_harbor,g:'Freeform',city:'Jersey City',kbps:'128 kbps MP3',np:'Freeform radio',real:true},
  {id:'kcsm',t:'KCSM Jazz 91',s:'Jazz · public radio',img:B.radio,g:'Jazz',city:'San Mateo',kbps:'128 kbps MP3',np:'Jazz, all day',real:true},
  {id:'wqxr',t:'WQXR 105.9',s:'Classical · public radio',img:B.r_classic,g:'Classical',city:'New York',kbps:'128 kbps AAC',np:'Classical music',real:true},
  {id:'nts',t:'NTS 1',s:'Underground and experimental',img:B.r_lofi,g:'Eclectic',city:'London',kbps:'128 kbps MP3',np:'Live from London',real:true},
  {id:'bbcws',t:'BBC World Service',s:'International news and talk',img:B.r_talk,g:'News',city:'London',kbps:'96 kbps AAC',np:'News and talk',real:true}
];
const PODCASTS = [
  {id:'signal',t:'Signal & Noise',by:'Two developers',img:B.p_signal,d:'A weekly show about privacy, self-hosting and the tools that respect you.',eps:[['Running your own music server',3120,'Dec 4'],['What metadata says about you',2710,'Nov 27'],['Tor for normal people',2955,'Nov 20'],['Backups you will actually restore',2580,'Nov 13']]},
  {id:'liner',t:'The Liner Notes',by:'Indie radio collective',img:B.p_liner,d:'The stories behind albums, told by the people who made them.',eps:[['Recording in a ferry terminal',2240,'Dec 2'],['Why live albums sound different',1980,'Nov 25'],['The lost art of the B-side',2105,'Nov 18']]},
  {id:'open',t:'Open Source Hour',by:'Community podcast',img:B.p_open,d:'Maintainers talk about building software in the open.',eps:[['Reproducible builds, explained',3480,'Dec 1'],['Funding a project without ads',3300,'Nov 24'],['Licenses without the headache',3010,'Nov 17']]},
  {id:'slow',t:'Slow Radio Stories',by:'Audio essay series',img:B.p_slow,d:'Calm stories for late nights. No ads, no hurry.',eps:[['The night tram',1520,'Nov 30'],['Harbor at four in the morning',1430,'Nov 16']]}
];

const META_SOURCES = [
  {id:'mb',n:'MusicBrainz',k:'Titles, artists, release info and IDs'},
  {id:'acoustid',n:'AcoustID',k:'Recognizes songs by their sound'},
  {id:'caa',n:'Cover Art Archive',k:'Album covers in full size'},
  {id:'discogs',n:'Discogs',k:'Labels, credits and pressings. Needs your free token.'},
  {id:'lrclib',n:'LRCLIB',k:'Synced lyrics'},
  {id:'wiki',n:'Wikipedia and Wikidata',k:'Artist bios and links'}
];
const ST_HOST = {kexp:'kexp.streamguys1.com',paradise:'stream.radioparadise.com',groove:'ice1.somafm.com',fip:'icecast.radiofrance.fr',wfmu:'stream0.wfmu.org',kcsm:'ice5.securenetsystems.net',wqxr:'stream.wqxr.org',nts:'stream-relay-geo.ntslive.net',bbcws:'stream.live.vc.bbcmedia.co.uk'};
const RADIO_DIR = [
  {id:'d1',t:'SomaFM Drone Zone',s:'Ambient · listener-supported',g:'Chill',city:'San Francisco',kbps:'128 kbps AAC',np:'Atmospheric textures',img:B.r_world,real:true},
  {id:'d2',t:'Radio Swiss Jazz',s:'Jazz · public radio',g:'Jazz',city:'Basel',kbps:'128 kbps MP3',np:'Jazz and soul',img:B.radio,real:true},
  {id:'d3',t:'Radio Swiss Classic',s:'Classical · public radio',g:'Classical',city:'Zurich',kbps:'128 kbps MP3',np:'Classical music',img:B.r_classic,real:true},
  {id:'d4',t:'SomaFM Secret Agent',s:'Lounge · listener-supported',g:'Chill',city:'San Francisco',kbps:'128 kbps AAC',np:'Spy lounge',img:B.r_lofi,real:true},
  {id:'d5',t:'WWOZ 90.7',s:'Jazz and heritage · New Orleans',g:'Jazz',city:'New Orleans',kbps:'128 kbps MP3',np:'Live from New Orleans',img:B.r_harbor,real:true},
  {id:'d6',t:'Dublab',s:'Freeform · listener-supported',g:'Freeform',city:'Los Angeles',kbps:'128 kbps MP3',np:'Freeform radio',img:B.r_world,real:true}
];
const VPN_PRESETS = [
  {id:'mullvad',n:'Mullvad',k:'WireGuard · sign in with your account number',field:'Account number'},
  {id:'proton',n:'Proton VPN',k:'WireGuard · paste the config from your account',field:'WireGuard config'},
  {id:'ivpn',n:'IVPN',k:'WireGuard · sign in with your account ID',field:'Account ID'},
  {id:'tailscale',n:'Tailscale',k:'Reach your home server privately',field:'Auth key'},
  {id:'wg',n:'Your own WireGuard',k:'Enter every setting by hand or import a .conf file',manual:'wg'},
  {id:'ovpn',n:'Your own OpenVPN',k:'Server, port, protocol and login, or import a .ovpn file',manual:'ovpn'}
];
const THEMES = [
  {id:'fluid',n:'Fluid',c:{accent:'#7A5CFF',bg:'#141416',side:'#1B1B1F',card:'#1F1F23',bar:'#1C1C20',ink:'#F5F5F7',muted:'#98989F'}},
  {id:'midnight',n:'Midnight',c:{accent:'#1F8BFF',bg:'#050507',side:'#0D0D11',card:'#15151B',bar:'#0F0F14',ink:'#F5F5F7',muted:'#9A9AA6'}},
  {id:'aurora',n:'Aurora',c:{accent:'#14C8A2',bg:'#0E1715',side:'#13201D',card:'#182824',bar:'#14211E',ink:'#F1F7F5',muted:'#93A8A2'}},
  {id:'ember',n:'Ember',c:{accent:'#FF5722',bg:'#17120F',side:'#1F1814',card:'#251D18',bar:'#1E1713',ink:'#F8F3EF',muted:'#A89A90'}},
  {id:'rose',n:'Rose',c:{accent:'#FF2D72',bg:'#170F13',side:'#1F141A',card:'#26181F',bar:'#1E1419',ink:'#F8F1F4',muted:'#AB959F'}},
  {id:'graphite',n:'Graphite',c:{accent:'#A3A3B4',bg:'#121212',side:'#181818',card:'#1E1E1E',bar:'#191919',ink:'#F2F2F2',muted:'#A0A0A0'}}
];
const THEME_PARTS = [['accent','Accent'],['bg','Background'],['side','Sidebar and menus'],['card','Cards'],['bar','Player bar'],['ink','Text'],['muted','Secondary text']];
const VISUALS = ['Off','Waves','Bars','Pulse','Orbit'];
function fmMix(hex, to, t){const a=parseInt(hex.slice(1),16),b=parseInt(to.slice(1),16);const r=Math.round(((a>>16)&255)*(1-t)+((b>>16)&255)*t),g=Math.round(((a>>8)&255)*(1-t)+((b>>8)&255)*t),bl=Math.round((a&255)*(1-t)+(b&255)*t);return '#'+((1<<24)+(r<<16)+(g<<8)+bl).toString(16).slice(1);}
function fmThemeVars(themeId, custom){const t=(THEMES.find((x)=>x.id===themeId)||THEMES[0]).c;const c=Object.assign({},t,custom||{});
  return '--accent:'+c.accent+';--accent-ink:'+fmMix(c.accent,'#FFFFFF',.22)+';--bg:'+c.bg+';--side:'+c.side+';--panel:'+fmMix(c.bg,c.side,.5)+';--card:'+c.card+';--ctl:'+fmMix(c.card,'#FFFFFF',.05)+';--bar:'+c.bar+';--line:'+fmMix(c.card,'#FFFFFF',.06)+';--line2:'+fmMix(c.card,'#FFFFFF',.13)+';--ink:'+c.ink+';--ink2:'+fmMix(c.ink,c.muted,.45)+';--muted:'+c.muted+';';}
function fmThemeColors(themeId, custom){return Object.assign({},(THEMES.find((x)=>x.id===themeId)||THEMES[0]).c,custom||{});}
function fmVisual(style, bpm, playing, n){
  const beat=60/Math.max(50,Math.min(200,Number(bpm)||100));
  const v={style,off:style==='Off',waves:style==='Waves',bars:style==='Bars',pulse:style==='Pulse',orbit:style==='Orbit',state:playing?'running':'paused',dur:beat.toFixed(3)+'s',wdur:(beat*8).toFixed(2)+'s',odur:(beat*16).toFixed(2)+'s'};
  v.list=[];for(let i=0;i<(n||32);i++){const h=fmH('v'+i);v.list.push({h:(30+(h%70))+'%',d:(-((h%1000)/1000)*beat*2).toFixed(2)+'s',o:(0.55+(h%45)/100).toFixed(2)});}
  v.rings=[0,1,2,3].map((i)=>({d:(-i*beat).toFixed(2)+'s'}));
  v.dots=[];for(let i=0;i<12;i++){const a=i/12*Math.PI*2;v.dots.push({x:(50+38*Math.cos(a)).toFixed(1)+'%',y:(50+38*Math.sin(a)).toFixed(1)+'%',s:(6+(i%3)*4)+'px'});}
  return v;
}
function fmLayoutPath(root, layout, t){
  const two=(n)=>String(n).padStart(2,'0');
  if(t.pod) return root+'/Podcasts/'+t.artist+'/'+t.date+' - '+t.title+'.mp3';
  if(t.video) return root+'/Music Videos/'+t.albumArtist+'/'+t.title+'.mp4';
  const ext=t.fx||'flac';
  if(layout==='disc') return root+'/Music/'+t.albumArtist+'/'+t.album+'/1-'+two(t.i+1)+' '+t.title+'.'+ext;
  if(layout==='genre') return root+'/Music/'+String(t.genre).split(',')[0]+'/'+t.albumArtist+'/'+t.album+' ('+t.year+')/'+two(t.i+1)+' '+t.title+'.'+ext;
  return root+'/Music/'+t.albumArtist+'/'+t.album+' ('+t.year+')/'+two(t.i+1)+' '+t.title+'.'+ext;
}
const LAYOUTS = [['standard','Artist / Album (Year) / 01 Title'],['disc','Artist / Album / 1-01 Title'],['genre','Genre / Artist / Album (Year) / 01 Title']];
function fmCands(kind, t, sources){
  const on=sources.filter((x)=>x.on);
  return on.filter((x)=>x.id!=='lrclib'&&x.id!=='caa').map((x,k)=>{const base=kind==='album'?{label:t.label,cat:t.cat,type:t.type,y:String(t.y)}:{composer:t.composer||'',year:t.year,bpm:t.bpm};
    const score=x.id==='mb'?98:x.id==='acoustid'?96:x.id==='discogs'?91:x.custom?88:84;
    const extra=x.id==='discogs'?(kind==='album'?{g:t.g+', Dream pop',cat:t.cat+'-LP'}:{genre:t.genre+', Dream pop'}):x.id==='wiki'?(kind==='album'?{g:t.g}:{genre:t.genre}):(kind==='album'?{g:t.g+', Dream pop'}:{genre:t.genre+', Dream pop'});
    return {src:x.n,score:score+'% match',sub:kind==='album'?(t.type+' · '+t.y+' · '+t.label+' · '+(extra.g||t.g)):(t.album+' · '+t.year+' · '+(extra.genre||t.genre)+(t.composer?' · '+t.composer:'')),data:Object.assign(base,extra)};}).slice(0,4);
}
const EXT = [
  {id:'x:ferry',svc:'jamendo',t:'Midnight Ferry',ar:'Kestrel Bay',g:'Jazz',dur:242,img:B.x_ferry,lic:'CC BY-SA 4.0',free:true},
  {id:'x:lantern',svc:'jamendo',t:'Two Lanterns',ar:'Odile Marchetti',g:'Folk',dur:198,img:B.x_lantern,lic:'CC BY 4.0',free:true},
  {id:'x:tape',svc:'archive',t:'Tape Loop for Rainy Harbors',ar:'Fenwick Tapes',g:'Ambient',dur:366,img:B.x_tape,lic:'Public domain',free:true},
  {id:'x:sundial',svc:'bandcamp',t:'Sundial',ar:'Amber Coast',g:'Indie pop',dur:221,img:B.x_sundial,price:'$1',free:false},
  {id:'x:drift',svc:'bandcamp',t:'Drift Signal',ar:'Velvet Relay',g:'Synthwave',dur:254,img:B.x_drift,price:'$7 album',free:false},
  {id:'x:moss',svc:'fma',t:'Moss Garden',ar:'Ilse Varga',g:'Folk',dur:187,img:B.x_moss,lic:'CC BY-NC 4.0',free:true},
  {id:'x:static',svc:'jamendo',t:'Static Harbor',ar:'Night Relay',g:'Electronic',dur:233,img:B.x_static,lic:'CC BY 4.0',free:true},
  {id:'x:tidal',svc:'bandcamp',t:'Tidal Choir',ar:'Low Orbit Club',g:'Post-rock',dur:402,img:B.x_tidal,price:'$1',free:false}
];
// Any list that can grow (services, plugins, shows, genres) shows a few, with
// Find and Show all, so it reads the same with 5 items or 500.
function fmCap(app, key, list, max, text, noun) {
  const st = app.state; const raw = (st.capQ || {})[key] || ''; const q = raw.trim().toLowerCase(); const all = !!(st.capAll || {})[key];
  const hit = q ? list.filter((x) => text(x).toLowerCase().includes(q)) : list;
  const capped = !q && !all && hit.length > max;
  return { items: capped ? hit.slice(0, max) : hit, find: list.length > max, q: raw,
    onQ: (e) => app.setState({ capQ: { ...(app.state.capQ || {}), [key]: e.target.value } }),
    more: capped || (all && !q && hit.length > max), moreT: capped ? 'Show all ' + hit.length + ' ' + noun : 'Show fewer',
    toggle: () => app.setState({ capAll: { ...(app.state.capAll || {}), [key]: !all } }), none: !!q && hit.length === 0, noneT: 'Nothing matches “' + raw.trim() + '”' };
}
const FM_FAKE_GENRES = ['Shoegaze', 'Dream pop', 'Bossa nova', 'Afrobeat', 'Krautrock', 'Drum and bass', 'Trip hop', 'Bluegrass', 'Soul', 'Funk', 'Grime', 'House', 'Techno', 'Dub', 'Reggae', 'Cumbia', 'Fado', 'City pop', 'Math rock', 'Post-punk', 'Chillwave', 'Vaporwave', 'Gospel', 'Blues', 'Country', 'Emo', 'Hardcore', 'Garage', 'Disco', 'Highlife', 'Tango', 'Flamenco', 'K-pop', 'J-rock', 'Drone', 'Minimal', 'Baroque', 'Opera', 'Swing', 'Bebop'];
// Updates work like FluidMessages: one switch, and when a new version is out a
// dialog asks once (Update / Later). Update downloads it, checks the signature
// and installs; the computer restarts into it, the phone hands it to Android.
function fmUpdVals(app) {
  const s = app.state; const d = s.updDlg; const phone = app.constructor.name === 'PhoneApp';
  const next = FM_NOTES[0].replace(/^Version (\S+).*$/, '$1');
  const done = () => { app.setState({ updDlg: null, updSt: 'none', ver: next }); app.say && app.say('Updated to ' + next + '. Your music and settings are all here.'); };
  return { updDlgOn: !!d, updDlgAvail: d === 'avail', updDlgGetting: d === 'getting', updDlgReady: d === 'ready',
    updDlgTitle: d === 'avail' ? 'Update available' : d === 'getting' ? 'Updating FluidMusic' : phone ? 'Ready to install' : 'Ready to restart',
    updDlgSub: d === 'avail' ? 'FluidMusic ' + next + ' is out. You have ' + s.ver + '.' : d === 'getting' ? 'Downloading ' + next + ' and checking its signature. Keep listening, the music won\'t stop.'
      : phone ? 'The signature checks out. Android asks you to confirm, then FluidMusic opens again where you left off.' : 'The signature checks out. Restart to finish, and the song picks up where it left off.',
    updDlgNotes: FM_NOTES.slice(1, 4).map((n) => ({ n })),
    updDlgHow: phone ? 'Your data is backed up first. If the install fails, nothing changes.' : 'Installed with Homebrew, so this runs brew upgrade for you. Your data is backed up first.',
    updDlgGoT: d === 'avail' ? 'Update' : phone ? 'Install' : 'Restart now', updDlgLaterT: d === 'ready' && !phone ? 'When I quit' : 'Later',
    updDlgGo: () => { if (d === 'avail') { app.setState({ updDlg: 'getting' }); app.log && app.log('github.com', 'Downloaded FluidMusic ' + next + ' and its signature'); setTimeout(() => app.state.updDlg === 'getting' && app.setState({ updDlg: 'ready' }), 1500); } else if (d === 'ready') done(); },
    updDlgLater: () => { app.setState({ updDlg: null, updSt: d === 'ready' ? 'ready' : 'avail' }); app.say && app.say(d === 'ready' && !phone ? 'It installs the next time you quit FluidMusic' : 'Update any time from Settings › About and updates'); },
    updAutoTg: app.tg ? app.tg('updAutoOn', 'Check automatically') : {}, updBetaTg: app.tg ? app.tg('updBeta', 'Beta versions') : {},
    updStatus: { idle: 'Last checked ' + s.updLast, checking: 'Checking GitHub…', avail: 'FluidMusic ' + next + ' is available', getting: 'Downloading ' + next + '…', ready: next + ' installs when you restart', none: 'You have the latest version · checked ' + s.updLast }[s.updSt] || '',
    updOpen: () => app.setState({ updDlg: s.updSt === 'ready' ? 'ready' : 'avail' }), updCanOpen: ['avail', 'ready'].includes(s.updSt) && !d };
}
// ---------- One search across everything, with filters for every factor ----------
// Search looks in your library, radio, and every service and plugin that can
// search. Each result says what it is and where it comes from, and the filters
// (kind, source, can-I-keep-it, quality, length, year, genre, license, leave out)
// only list values that are in the results, so they stay short with 100 sources.
const FM_SEARCH_PLUG = {
  yts: [
    { id: 'y:1', t: 'Low Tide Letters (official video)', ar: 'Harbor Lights', g: 'Indie pop', kind: 'Video', dur: 262, year: 2026, img: B.salt },
    { id: 'y:2', t: 'Static Bloom, live session', ar: 'Harbor Lights', g: 'Indie pop', kind: 'Video', dur: 241, year: 2026, img: B.alt_salt1, live: true },
    { id: 'y:3', t: 'Harbor lofi mix, 1 hour', ar: 'Night Relay', g: 'Lo-fi', kind: 'Video', dur: 3600, year: 2025, img: B.r_lofi },
    { id: 'y:4', t: 'Harbor Lights (acoustic cover)', ar: 'Tamsin Reyes', g: 'Folk', kind: 'Video', dur: 214, year: 2024, img: B.juniper, cover: true },
  ],
  sps: [
    { id: 's:1', t: 'Northern Pier', ar: 'Harbor Lights', g: 'Indie pop', kind: 'Song', dur: 301, year: 2026, img: B.salt },
    { id: 's:2', t: 'Harbor Static', ar: 'Rue Calder', g: 'Alt rock', kind: 'Album', n: 11, year: 2023, img: B.neon, explicit: true },
    { id: 's:3', t: 'Glasshouse', ar: 'Rue Calder', g: 'Alt rock', kind: 'Song', dur: 233, year: 2023, img: B.neon, explicit: true },
  ],
  scs: [
    { id: 'c:1', t: 'Harbor Nights (free download)', ar: 'Lumen Fields', g: 'Electronic', kind: 'Song', dur: 288, year: 2025, img: B.x_static, free: true, lic: 'CC BY' },
    { id: 'c:2', t: 'Static Bloom (Harbor remix)', ar: 'mixwell', g: 'Remix', kind: 'Song', dur: 305, year: 2026, img: B.x_drift, remix: true },
    { id: 'c:3', t: 'harbor demo 3', ar: 'Okon & Vale', g: 'Electronic', kind: 'Song', dur: 176, year: 2026, img: B.x_tidal },
  ],
};
// What each service and plugin needs, and what you can change about it.
const FM_CFG = {
  yts: { n: 'YouTube search', how: 'Works like Playlist links: it reads YouTube\'s public search results, so there\'s no key or account to set up.', what: 'Finds songs, live sessions and covers on YouTube. They play as videos inside FluidMusic, and if a song is also free on one of your services, you can save that copy instead.' },
  sps: { n: 'Spotify search', how: 'Works like Playlist links: it reads Spotify\'s public pages for song, album and artist names, so there\'s no key, Premium or account needed.', what: 'Finds songs, albums and artists on Spotify, then plays a copy from your library or your free services. If there isn\'t one, it goes on your Wishlist.' },
  scs: { n: 'SoundCloud search', how: 'Works like Playlist links: it reads SoundCloud\'s public search, so there\'s no API key or Artist Pro needed.', what: 'Finds tracks on SoundCloud and plays the ones artists share publicly. Tracks with free downloads turned on save to your library.' },
  jamendo: { n: 'Jamendo', what: 'Free Creative Commons music you can stream and download, with the license saved in the tags.', key: { label: 'Jamendo client ID', need: false, help: 'Optional. FluidMusic comes with one, so it works without signing up.' } },
  bandcamp: { n: 'Bandcamp', what: 'Search, 30-second previews, and buying. Purchases download into your library in FLAC.', signIn: 'Bandcamp account, for purchases' },
  archive: { n: 'Internet Archive', what: 'Public-domain music and live recordings, free to stream and download.' },
  radio: { n: 'Radio Browser', what: 'Over 40,000 internet radio stations. Free, nothing to set up.' },
};
function fmCfgVals(app) {
  const s = app.state; const id = s.cfgFor; const c = id && (FM_CFG[id] || { n: (PLUG_ALL.find((p) => p.id === id) || SERVICES_ALL.find((p) => p.id === id) || { n: id }).n, what: (PLUG_ALL.find((p) => p.id === id) || SERVICES_ALL.find((p) => p.id === id) || {}).k || '' });
  if (!c) return { cfgOn: false };
  const st = (s.cfg || {})[id] || {}; const keyOk = !c.key || !c.key.need || !!st.key;
  const set = (o) => app.setState({ cfg: { ...(app.state.cfg || {}), [id]: { ...((app.state.cfg || {})[id] || {}), ...o } } });
  const tog = (k, label, sub, def) => { const on = st[k] !== undefined ? st[k] : def; return { label, sub, aria: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--line2)', left: on ? '21px' : '3px', flip: () => set({ [k]: !on }) }; };
  const routes = ['Straight to the service', 'Through your server', 'Through Tor'];
  return { cfgOn: true, cfgTitle: c.n, cfgWhat: c.what + (c.how ? ' ' + c.how : ''), cfgStatus: keyOk ? 'Ready · searching' : 'Needs ' + (c.key ? c.key.label : 'setting up') + ' before it can search', cfgStColor: keyOk ? '#30D158' : '#FFB340',
    cfgHasKey: !!c.key, cfgKeyLabel: c.key ? c.key.label + (c.key.need ? '' : ' (optional)') : '', cfgKeyHelp: c.key ? c.key.help : '', cfgKey: st.key || '', onCfgKey: (e) => set({ key: e.target.value }),
    cfgHasSign: !!c.signIn, cfgSign: c.signIn || '', cfgSignT: st.signed ? 'Signed in · Sign out' : 'Sign in', cfgSignGo: () => set({ signed: !st.signed }),
    cfgTogs: [tog('search', 'Use in search', 'Include it when you search', true), tog('home', 'Suggestions on Home', 'Let it fill shelves like New releases', true), tog('explicit', 'Show explicit results', '', true)],
    cfgHasQuota: !!c.quota, cfgQuota: c.quota ? c.quota[0] + ' of ' + c.quota[1] + ' ' + c.quota[2] : '', cfgQuotaW: c.quota ? Math.round(100 * c.quota[0] / c.quota[1]) + '%' : '0%',
    cfgRoutes: routes.map((r) => ({ o: r, sel: (st.route || routes[1]) === r })), onCfgRoute: (e) => set({ route: e.target.value }),
    cfgClose: () => app.setState({ cfgFor: null }), cfgDone: () => { app.setState({ cfgFor: null }); app.say && app.say(c.n + (keyOk ? ' saved' : ' saved. It starts searching once it has its key.')); } };
}
function fmSearchVals(app, v) {
  const s = app.state; const q = (s.q || '').trim().toLowerCase(); if (!q || !('sExt' in v)) return {};
  const m = (x) => String(x || '').toLowerCase().includes(q); const sf = s.sf || {};
  const hash = (str) => [...str].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const plugOn = (id) => { const p = PLUG_ALL.find((x) => x.id === id); if (!p || !app.plugGet) return false; const g = app.plugGet(p); return g.inst && g.on; };
  const cfgOk = (id) => { const c = FM_CFG[id]; const st = (s.cfg || {})[id] || {}; return (!c || !c.key || !c.key.need || !!st.key) && st.search !== false; };
  const items = [];
  // Your library
  (v.rows || []).forEach((r) => { const t = app.trk && app.trk(r.id); if (!t) return; const a = t.a || {}; const dur = a.d ? a.d[t.i] : 0;
    items.push({ type: 'row', ref: r, src: 'Your library', kind: 'Song', avail: 'In your library', qual: /FLAC|ALAC|WAV/.test(a.codec || '') ? 'Lossless' : 'High (320 kbps)', dur, year: +t.year || 0, gen: t.genre, lic: '', live: /live/i.test(t.title), remix: /remix/i.test(t.title) }); });
  (v.sAlbums || []).forEach((r) => { const a = ALBUMS.find((x) => x.t === r.t) || {}; items.push({ type: 'alb', ref: r, src: 'Your library', kind: 'Album', avail: 'In your library', qual: /FLAC|ALAC/.test(a.codec || '') ? 'Lossless' : 'High (320 kbps)', year: a.y || 0, gen: a.g, live: /live/i.test(r.t) }); });
  (v.sArtists || []).forEach((r) => items.push({ type: 'art', ref: r, src: 'Your library', kind: 'Artist' }));
  (v.sStations || []).forEach((r) => items.push({ type: 'st', ref: r, src: 'Radio', kind: 'Station', avail: 'Stream only', gen: r.g }));
  // Services
  const svcOn = (id) => (s.svcAdded || []).includes(id) && !(s.svcOn && s.svcOn[id] === false) && cfgOk(id);
  EXT.filter((x) => svcOn(x.svc) && (m(x.t) || m(x.ar) || m(x.g))).forEach((x) => items.push({ type: 'ext', x, src: SVC_NAME[x.svc], kind: (typeof FM_TYPES !== 'undefined' && FM_TYPES[x.id]) || 'Song', avail: x.free ? 'Free download' : 'Buy (with preview)',
    qual: x.free ? 'High (320 kbps)' : 'Lossless', dur: x.dur, year: 2015 + (hash(x.id) % 12), gen: x.g, lic: x.free ? x.lic : 'All rights reserved', remix: /remix/i.test(x.t) }));
  // Search plugins
  const PN = { yts: 'YouTube', sps: 'Spotify', scs: 'SoundCloud' };
  Object.keys(FM_SEARCH_PLUG).filter((id) => plugOn(id) && cfgOk(id)).forEach((id) => FM_SEARCH_PLUG[id].filter((x) => m(x.t) || m(x.ar) || m(x.g)).forEach((x) => items.push({ type: 'plug', pid: id, x, src: PN[id], kind: x.kind,
    avail: id === 'yts' ? 'Watch only' : id === 'sps' ? (ALBUMS.some((al) => al.tr.includes(x.t)) ? 'In your library' : 'Find a copy elsewhere') : x.free ? 'Free download' : 'Stream only', qual: id === 'yts' ? 'Video' : id === 'sps' ? '' : x.free ? 'High (320 kbps)' : 'Standard',
    dur: x.dur, year: x.year, gen: x.g, lic: x.lic || 'All rights reserved', live: !!x.live, remix: !!x.remix, cover: !!x.cover, explicit: !!x.explicit })));
  // Filters
  const LEN = { 'Under 3 min': (d) => d && d < 180, '3 to 6 min': (d) => d >= 180 && d <= 360, 'Over 6 min': (d) => d > 360 };
  const dec = (y) => (y ? Math.floor(y / 10) * 10 + 's' : '');
  const multi = { src: (i) => i.src, avail: (i) => i.avail, qual: (i) => i.qual, dec: (i) => dec(i.year), gen: (i) => i.gen, lic: (i) => i.lic };
  const pass = (i, skip) => {
    for (const k of Object.keys(multi)) { if (k === skip) continue; const sel = Object.keys(sf[k] || {}).filter((x) => sf[k][x]); if (sel.length && !sel.includes(multi[k](i))) return false; }
    if (skip !== 'len' && sf.len && sf.len !== 'Any length' && !(LEN[sf.len] && LEN[sf.len](i.dur))) return false;
    const hide = sf.hide || {}; if (skip !== 'hide' && ((hide.Explicit && i.explicit) || (hide['Live versions'] && i.live) || (hide.Remixes && i.remix) || (hide.Covers && i.cover))) return false;
    if (skip !== 'kind' && s.sKind && s.sKind !== 'All' && i.kind !== s.sKind) return false;
    return true; };
  const shown = items.filter((i) => pass(i));
  // Kind chips (only kinds there are)
  const KO = ['Song', 'Album', 'Artist', 'Video', 'Episode', 'Station'], KP = { Song: 'Songs', Album: 'Albums', Artist: 'Artists', Video: 'Videos', Episode: 'Episodes', Station: 'Stations' };
  const kindBase = items.filter((i) => pass(i, 'kind')); const kinds = KO.filter((k) => kindBase.some((i) => i.kind === k));
  const kSel = kinds.includes(s.sKind) ? s.sKind : 'All';
  const sTabs = ['All'].concat(kinds).map((k) => { const on = k === kSel; const n = k === 'All' ? kindBase.length : kindBase.filter((i) => i.kind === k).length; return { t: (k === 'All' ? 'All' : KP[k]) + ' ' + n, on: on ? 'true' : 'false', bg: on ? 'var(--ink)' : 'var(--ctl)', color: on ? 'var(--bg)' : 'var(--ink)', pick: () => app.setState({ sKind: k }) }; });
  // Filter sections: values present in the results, with counts
  const setSF = (k, val) => app.setState({ sf: { ...(app.state.sf || {}), [k]: val } });
  const sec = (k, title, getter, order) => {
    const base = items.filter((i) => pass(i, k)); const vals = [...new Set(base.map(getter).filter(Boolean))];
    if (order) vals.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)); else vals.sort();
    const cur = sf[k] || {};
    const its = vals.map((val) => { const on = !!cur[val]; return { t: val, n: base.filter((i) => getter(i) === val).length, on: on ? 'true' : 'false', box: on ? 'var(--accent)' : 'transparent', bd: on ? 'var(--accent)' : 'var(--line2)', tick: on ? '✓' : '', pick: () => setSF(k, { ...cur, [val]: !on }) }; });
    // services and plugins not set up yet show up too, so they can be fixed from here
    if (k === 'src') Object.keys(FM_SEARCH_PLUG).filter((id) => plugOn(id) && !cfgOk(id)).forEach((id) => its.push({ t: PN[id], n: 'Set up', on: 'false', box: 'transparent', bd: '#FFB340', tick: '!', pick: () => app.setState({ cfgFor: id }) }));
    const cap = fmCap(app, 'sf_' + k, its, 6, (x) => x.t, 'options');
    return { k, title, items: cap.items, find: cap.find, q: cap.q, onQ: cap.onQ, more: cap.more, moreT: cap.moreT, toggle: cap.toggle, has: its.length > 0, cfg: k === 'src', cfgT: 'Set up sources', cfgGo: () => app.setState({ cfgFor: 'yts' }) };
  };
  const single = (k, title, opts, def) => ({ k, title, items: opts.map((o) => { const on = (sf[k] || def) === o; return { t: o, n: '', on: on ? 'true' : 'false', box: on ? 'var(--accent)' : 'transparent', bd: on ? 'var(--accent)' : 'var(--line2)', tick: on ? '●' : '', pick: () => setSF(k, o) }; }), find: false, q: '', onQ: () => {}, more: false, moreT: '', toggle: () => {}, has: true, cfg: false });
  const hideSec = { k: 'hide', title: 'Leave out', items: ['Explicit', 'Live versions', 'Remixes', 'Covers'].map((o) => { const on = !!(sf.hide || {})[o]; return { t: o, n: '', on: on ? 'true' : 'false', box: on ? 'var(--accent)' : 'transparent', bd: on ? 'var(--accent)' : 'var(--line2)', tick: on ? '✓' : '', pick: () => setSF('hide', { ...(sf.hide || {}), [o]: !on }) }; }), find: false, q: '', onQ: () => {}, more: false, moreT: '', toggle: () => {}, has: true, cfg: false };
  const sfSecs = [sec('src', 'Where it comes from', (i) => i.src, ['Your library', 'Radio']), sec('avail', 'Can I keep it', (i) => i.avail, ['In your library', 'Free download', 'Buy (with preview)', 'Stream only', 'Watch only', 'Find a copy elsewhere']),
    sec('qual', 'Quality', (i) => i.qual, ['Lossless', 'High (320 kbps)', 'Standard', 'Video']), single('len', 'Length', ['Any length', 'Under 3 min', '3 to 6 min', 'Over 6 min'], 'Any length'),
    sec('dec', 'Year', (i) => dec(i.year)), sec('gen', 'Genre', (i) => i.gen), sec('lic', 'License', (i) => i.lic, ['Public domain', 'CC BY', 'CC BY-SA', 'All rights reserved']), hideSec].filter((x) => x.has);
  // Active filters as removable chips
  const active = [];
  Object.keys(multi).forEach((k) => Object.keys(sf[k] || {}).filter((x) => sf[k][x]).forEach((x) => active.push({ t: x, x: () => setSF(k, { ...sf[k], [x]: false }) })));
  if (sf.len && sf.len !== 'Any length') active.push({ t: sf.len, x: () => setSF('len', 'Any length') });
  Object.keys(sf.hide || {}).filter((x) => sf.hide[x]).forEach((x) => active.push({ t: 'No ' + x.toLowerCase(), x: () => setSF('hide', { ...sf.hide, [x]: false }) }));
  // Rebuild what the page shows from the filtered items
  const fmtD = (d) => (d >= 3600 ? Math.floor(d / 3600) + ' h' : d ? Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0') : '');
  const sExt = shown.filter((i) => i.type === 'ext' || i.type === 'plug').map((i) => { const x = i.x; const id = x.id; const done = (s.saved || {})[id] || (s.wish || {})[id];
    const kindT = i.kind === 'Album' ? 'Album · ' + (x.n || 9) + ' songs' : i.kind + (i.dur ? ' · ' + fmtD(i.dur) : '');
    const yt = i.pid === 'yts', sp = i.pid === 'sps';
    return { t: x.t, ar: x.ar, g: kindT + (i.explicit ? ' · Explicit' : '') + ' · ' + (x.g || ''), img: x.img, svc: i.src, lic: i.avail, color: 'var(--ink)',
      playText: yt ? 'Watch' : sp ? (i.avail === 'In your library' ? 'Play yours' : 'Find a copy') : i.avail.startsWith('Buy') ? 'Preview' : 'Play',
      play: () => { if (i.type === 'ext' && app.playList) app.playList([id], 0); app.say && app.say(yt ? 'Playing the video from YouTube' : sp ? 'No free copy of “' + x.t + '” on your services yet, so it\'s on your Wishlist. FluidMusic tells you when one turns up.' : 'Playing ' + x.t + ' from ' + i.src); },
      actText: done ? (yt ? 'In a playlist' : 'Saved') : yt ? 'Add to playlist' : sp ? (i.avail === 'In your library' ? 'Like' : 'Wishlist') : i.avail === 'Free download' ? 'Save to library' : i.avail.startsWith('Buy') ? 'Buy' : 'Like',
      actBg: done ? 'var(--ctl)' : 'var(--accent)', actColor: done ? '#30D158' : '#FFFFFF',
      act: () => { app.setState({ saved: { ...(app.state.saved || {}), [id]: true } }); app.say && app.say(yt ? 'Added the video to a playlist. It plays from YouTube.' : sp ? 'On your Wishlist. FluidMusic tells you when a copy turns up.' : 'Saved ' + x.t); } }; });
  const keep = (type) => shown.filter((i) => i.type === type).map((i) => i.ref);
  const srcN = new Set(items.map((i) => i.src)).size;
  return { sTabs, sExt, sExtShow: sExt.length > 0, rows: keep('row'), sSongsShow: keep('row').length > 0, sAlbums: keep('alb'), sAlbumsShow: keep('alb').length > 0, sArtists: keep('art'), sArtistsShow: keep('art').length > 0, sStations: keep('st'), sStationsShow: keep('st').length > 0,
    extSources: 'Searched ' + srcN + ' sources', noResults: shown.length === 0,
    sfBtnT: active.length ? 'Filters · ' + active.length : 'Filters', sfBtnBg: active.length ? 'var(--accent)' : 'var(--ctl)', sfBtnColor: active.length ? '#FFFFFF' : 'var(--ink)',
    sfOpen: !!s.sfOpen, sfToggle: () => app.setState({ sfOpen: !s.sfOpen }), sfSecs, sfActive: active, sfHasActive: active.length > 0, sfClear: () => app.setState({ sf: {}, sKind: 'All' }),
    sfSum: shown.length + (shown.length === 1 ? ' result' : ' results') + ' from ' + srcN + ' sources' };
}
window.fmScaleVals = (app, v) => {
  if (app.state && 'sExt' in v) { v = { ...v, ...fmSearchVals(app, v), ...fmCfgVals(app) }; } else if (app.state) v = { ...v, ...fmCfgVals(app) };
  if (app.state && 'updDlg' in app.state) v = { ...v, ...fmUpdVals(app) };
  const many = app.state && app.state.svcScale === 'many';
  const fake = (list, extra) => (many && list.length ? list.concat(extra(list[0])) : list);
  const t = (x) => [x.n, x.t, x.k, x.by, x.capText, x.d].filter(Boolean).join(' ');
  const out = { ...v };
  if (v.svcs) { v = { ...v, svcs: v.svcs.map((x) => ({ ...x, cfg: () => app.setState({ cfgFor: (SERVICES_ALL.find((y) => y.n === x.n) || {}).id || x.n }) })) }; out.svcs = v.svcs; }
  if (v.svcs) out.capSvcs = fmCap(app, 'svcs', fake(v.svcs, (a) => FM_FAKE_SVC.filter((x) => x.con).map((x) => ({ ...a, n: x.n, i: x.n[0], k: x.role, capText: x.role, removable: true }))), 6, t, 'connected services');
  if (v.svcAvail) out.capSvcAvail = fmCap(app, 'svcAvail', fake(v.svcAvail, (a) => FM_FAKE_SVC.filter((x) => !x.con).map((x) => ({ ...a, n: x.n, i: x.n[0], k: x.role, capText: x.role, form: false, add: () => app.say && app.say(x.n + ' connected') }))), 6, t, 'services');
  if (v.plugRows) { v = { ...v, plugRows: v.plugRows.map((x) => ({ ...x, cfg: () => app.setState({ cfgFor: (PLUG_ALL.find((y) => y.n === x.n) || {}).id || x.n }) })) }; out.plugRows = v.plugRows; }
  if (v.plugRows) out.capPlug = fmCap(app, 'plug', fake(v.plugRows, (a) => FM_FAKE_SVC.slice(0, 40).map((x) => ({ ...a, n: x.n + ' plugin' }))), 6, t, 'plugins');
  if (v.plugCatRows) out.capPlugCat = fmCap(app, 'plugCat', fake(v.plugCatRows, (a) => FM_FAKE_SVC.map((x) => ({ ...a, n: x.n, d: x.role }))), 6, t, 'plugins');
  if (v.allShows) out.capShows = fmCap(app, 'shows', fake(v.allShows, (a) => FM_FAKE_SVC.slice(0, 60).map((x) => ({ ...a, t: x.n + ' Weekly', by: x.n.split(' ')[0] + ' Media' }))), 6, t, 'shows');
  const gen = (list) => fake(list, (a) => FM_FAKE_GENRES.map((g, i) => ({ ...a, t: g, bg: ['#2F6DA8', '#B14A6B', '#3B2A8C', '#4D6B35', '#6B4A2E', '#6C3D74'][i % 6] })));
  if (v.hGenres) out.capHGen = fmCap(app, 'hGen', gen(v.hGenres), 8, t, 'genres');
  if (v.genres && Array.isArray(v.genres)) out.capGen = fmCap(app, 'gen', gen(v.genres), 8, t, 'genres');
  return out;
};
// Mockup only: extra services for the "100 services" switch, to show Add music scaling.
const FM_FAKE_SVC = (() => { const a = ['North', 'Vinyl', 'Echo', 'Paper', 'Night', 'Open', 'Copper', 'Little', 'Wild', 'Blue', 'Field', 'Tape']; const b = ['Archive', 'Records', 'Tapes', 'Sound', 'Library', 'Waves', 'Crate', 'Radio'];
  const out = []; a.forEach((x, i) => b.forEach((y, j) => { if (out.length < 92) out.push({ id: 'fx' + out.length, n: x + ' ' + y, role: ['Free downloads', 'Preview and buy', 'Your other server', 'Import playlists'][(i + j) % 4], con: (i * 7 + j * 3) % 5 === 0, bad: (i + j * 5) % 17 === 0 }); })); return out; })();
const SERVICES_ALL = [
  {id:'server',n:'Home server',k:'Your FluidMusic server · fluid.home.lan',caps:['Play','Search','Sync'],fixed:true},
  {id:'jamendo',n:'Jamendo',k:'Free music under Creative Commons',caps:['Search','Play','Download']},
  {id:'bandcamp',n:'Bandcamp',k:'Search, preview, buy. Purchases download into your library.',caps:['Search','Preview','Buy']},
  {id:'radio',n:'Radio Browser',k:'Over 40,000 internet radio stations',caps:['Radio']},
  {id:'spotify',n:'Spotify',k:'Import playlists and likes with your own API key',caps:['Import']},
  {id:'archive',n:'Internet Archive',k:'Public domain and live recordings',caps:['Search','Play','Download']},
  {id:'fma',n:'Free Music Archive',k:'Free to stream and download',caps:['Search','Play','Download']},
  {id:'subsonic',n:'Navidrome or Subsonic server',k:'Any OpenSubsonic-compatible server',caps:['Play','Search'],needsUrl:true},
  {id:'apple',n:'Apple Music',k:'Import your library file',caps:['Import']},
  {id:'ytm',n:'YouTube Music',k:'Import from a Google Takeout file',caps:['Import']},
  {id:'tidal',n:'Tidal',k:'Import playlists and favorites',caps:['Import']},
  {id:'deezer',n:'Deezer',k:'Import public playlists by link',caps:['Import']},
  {id:'podcasts',n:'Podcasts',k:'Any RSS feed',caps:['Play','Download']},
  {id:'listenbrainz',n:'ListenBrainz',k:'Keep a private copy of your listening history',caps:['History']},
  {id:'discogs',n:'Discogs',k:'Extra release details and credits',caps:['Metadata']}
];
const SVC_NAME = {jamendo:'Jamendo',bandcamp:'Bandcamp',archive:'Internet Archive',fma:'Free Music Archive'};
const LYRICS = {'salt-0':[[0,'Folded the morning into a letter'],[14,'left it where the tide could read it'],[29,'every word went out with the water'],[44,'every word came back as static'],[60,'Low tide, low tide'],[72,'I can hear you on the radio'],[86,'Low tide, low tide'],[98,'saying all the things you never said'],[118,'Gulls on the wire, lights on the pier'],[133,'nothing but the hum of the harbor here'],[150,'Low tide, low tide'],[165,'I can hear you on the radio']]};
function fmH(str){let h=2166136261;for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;}
function fmHex(seed,n){let o='',x=seed;for(let i=0;i<n;i++){x=Math.imul(x^(x>>>15),2246822507)>>>0;x=(x+0x9e3779b9)>>>0;o+=(x%16).toString(16);}return o;}
function fmUuid(seed){const h=fmHex(seed,32);return h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32);}
function fmT(s){s=Math.max(0,Math.floor(s));return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
function fmTracks(){
  const T={};const order=[];
  ALBUMS.forEach((a)=>{a.ids=[];a.tr.forEach((t,i)=>{const id=a.id+'-'+i;const h=fmH(id);a.ids.push(id);
    const comp={'Harbor Lights':'T. Marrow, J. Ekwueme','Mira Okafor':'M. Okafor','Northbound Static':'P. Aalders, N. Haddad','The Quiet Engines':'The Quiet Engines','Juniper Vale':'J. Vale','Ola Brandt Trio':'O. Brandt'}[a.ar];
    const vid=a.video===i;
    T[id]={id,al:a.id,i,title:t,artist:a.ar,dur:a.d[i],plays:(h%180)+(a.id==='salt'&&i===0?214:3),skips:h%7,bpm:72+(h%70),key:['C major','A minor','D major','E minor','G major','F major','B♭ major'][h%7],composer:comp,
      fmt:vid?'MP4 video':a.fmt,codec:vid?'H.264 1080p + AAC':a.codec,fx:vid?'mp4':a.ext,
      sizeMB:Math.round(a.d[i]*(vid?4200:a.br)/8/1024*10)/10,rg:'-'+(5+(h%60)/10).toFixed(1)+' dB',isrc:'XX-FM'+String(26)+'-'+String(h%100000).padStart(5,'0'),
      mbid:fmUuid(h),acoustid:fmUuid(h^0x5bd1e995),lastPlayed:['Today, 9:14 AM','Yesterday','Dec 2','Nov 30','Nov 21','Oct 30'][h%6],video:vid};
    order.push(id);});});
  PODCASTS.forEach((p)=>{p.ids=[];p.eps.forEach((e,i)=>{const id='pod:'+p.id+':'+i;p.ids.push(id);T[id]={id,pod:p,i,title:e[0],artist:p.t,dur:e[1],date:e[2],plays:0,fmt:'Podcast · MP3',codec:'MP3',img:p.img,sizeMB:Math.round(e[1]*128/8/1024*10)/10};});});
  EXT.forEach((x)=>{T[x.id]={id:x.id,al:null,ext:x,title:x.t,artist:x.ar,dur:x.dur,plays:0,fmt:x.free?'MP3 320':'Preview',codec:'MP3',img:x.img};});
  return {T,order};
}
const FM_LIGHT={bg:'#F2F2F7',side:'#FFFFFF',card:'#FFFFFF',bar:'#FFFFFF',ink:'#1C1C1E',muted:'#6E6E73'};
function fmVars(themeId, custom, appear){const t=(THEMES.find((x)=>x.id===themeId)||THEMES[0]).c;const c=Object.assign({},t,custom||{});
  let light=appear==='Light';if(appear==='Match system'){try{light=window.matchMedia('(prefers-color-scheme: light)').matches;}catch(e){light=false;}}
  if(!light) return fmThemeVars(themeId, custom);
  const L=FM_LIGHT;return '--accent:'+c.accent+';--accent-ink:'+fmMix(c.accent,'#000000',.18)+';--bg:'+L.bg+';--side:'+L.side+';--panel:#F7F7FA;--card:'+L.card+';--ctl:#E8E8ED;--bar:'+L.bar+';--line:#E3E3E8;--line2:#D1D1D6;--ink:'+L.ink+';--ink2:#3A3A3C;--muted:'+L.muted+';color-scheme:light;';}
const FM_SEC=['lockKind','pin1','tPin','tDecoy','decoyPin','tDecoyStart','decoyAl','decoyPl','tBio','bioOpens'];
const FM_SET=['theme','themeCustom','appear','visual','visAl','visTr','tVisBeat','tCalm','tGapless','tCross','tNorm','streamQ','dlQ','tAuto','tPrivate','speed','tDisc','discLevel','discFree'];
const FM_SET_DEFAULT={theme:'fluid',themeCustom:{},appear:'Dark',visual:'Waves',visAl:{},visTr:{},tVisBeat:true,tCalm:false,tGapless:true,tCross:false,tNorm:true,streamQ:'Original',dlQ:'Original',tAuto:true,tPrivate:false,speed:1,tDisc:true,discLevel:'Balanced',discFree:false};
const FM_PROFILES=[
  {n:'Dan',bg:'#5E5CE6',sec:{pin1:'1234',tPin:true,tDecoy:true,decoyPin:'0000',tDecoyStart:false,decoyAl:{juniper:true,quiet:true},decoyPl:{focus:true},tBio:true,bioOpens:'Full library'},set:{}},
  {n:'Maya',bg:'#C2385A',sec:{pin1:'2580',tPin:true,tDecoy:false,decoyPin:'',tDecoyStart:false,decoyAl:{},decoyPl:{},tBio:false,bioOpens:'Full library'},set:{theme:'rose',visual:'Pulse'}},
  {n:'Guest',bg:'#3A3A44',sec:{pin1:'',tPin:false,tDecoy:false,decoyPin:'',tDecoyStart:false,decoyAl:{},decoyPl:{},tBio:false,bioOpens:'Full library'},set:{visual:'Off'}}
];
const SEED_SERVERS=[{id:'s1',n:'Home server',url:'https://fluid.home.lan',main:true,st:'ok',loc:'Living room closet',seen:'Just now'},{id:'s2',n:'Backup NAS',url:'https://nas.home.lan:4533',main:false,st:'ok',loc:'Office',seen:'2 min ago'},{id:'s3',n:'Office mini PC',url:'https://music.office.lan',main:false,st:'ok',loc:'Work',seen:'1 hour ago'},{id:'s4',n:'Cloud VPS',url:'https://fm.example.net',main:false,st:'ok',loc:'Frankfurt',seen:'5 min ago'},{id:'s5',n:'Parents’ house',url:'https://fm-parents.example.org',main:false,st:'bad',loc:'Ohio',seen:'3 days ago'},{id:'s6',n:'Onion mirror',url:'http://fluidm3x7qk2a.onion',main:false,st:'ok',loc:'Tor',seen:'12 min ago'}];
const BK_TYPES=[
  {id:'local',n:'Folder or drive',g:'On this device',f:[['path','Folder','~/Backups/FluidMusic','dir']]},
  {id:'s3',n:'Amazon S3',g:'S3 storage',f:[['endpoint','Endpoint','https://s3.amazonaws.com'],['region','Region','us-east-1'],['bucket','Bucket','fluid-backups'],['key','Access key ID',''],['secret','Secret key','','pw']]},
  {id:'minio',n:'MinIO',g:'S3 storage',f:[['endpoint','Endpoint','https://minio.home.lan:9000'],['bucket','Bucket','fluid-backups'],['key','Access key ID',''],['secret','Secret key','','pw']]},
  {id:'b2',n:'Backblaze B2',g:'S3 storage',f:[['endpoint','Endpoint','https://s3.us-west-004.backblazeb2.com'],['bucket','Bucket','fluid-backups'],['key','Key ID',''],['secret','Application key','','pw']]},
  {id:'r2',n:'Cloudflare R2',g:'S3 storage',f:[['endpoint','Endpoint','https://ACCOUNT.r2.cloudflarestorage.com'],['bucket','Bucket','fluid-backups'],['key','Access key ID',''],['secret','Secret key','','pw']]},
  {id:'wasabi',n:'Wasabi',g:'S3 storage',f:[['endpoint','Endpoint','https://s3.wasabisys.com'],['bucket','Bucket','fluid-backups'],['key','Access key',''],['secret','Secret key','','pw']]},
  {id:'gdrive',n:'Google Drive',g:'Cloud drives',oauth:true,f:[['path','Folder','FluidMusic Backups']]},
  {id:'onedrive',n:'OneDrive',g:'Cloud drives',oauth:true,f:[['path','Folder','FluidMusic Backups']]},
  {id:'dropbox',n:'Dropbox',g:'Cloud drives',oauth:true,f:[['path','Folder','/Apps/FluidMusic']]},
  {id:'icloud',n:'iCloud Drive',g:'Cloud drives',oauth:true,apple:true,f:[['path','Folder','FluidMusic']]},
  {id:'webdav',n:'WebDAV or Nextcloud',g:'Your own server',f:[['url','Address','https://cloud.example.org/remote.php/dav/files/you/'],['user','Username',''],['pass','App password','','pw']]},
  {id:'ftp',n:'FTP or FTPS',g:'Your own server',f:[['host','Host','ftp.example.org'],['port','Port','21'],['user','Username',''],['pass','Password','','pw'],['path','Folder','/backups']]},
  {id:'sftp',n:'SFTP',g:'Your own server',f:[['host','Host','backup.example.org'],['port','Port','22'],['user','Username',''],['pass','Password or key','','pw'],['path','Folder','/srv/backups/fluid']]},
  {id:'smb',n:'SMB (Windows share)',g:'Your own server',f:[['host','Server','nas.home.lan'],['share','Share','backups'],['user','Username',''],['pass','Password','','pw']]},
  {id:'nfs',n:'NFS',g:'Your own server',f:[['host','Server','nas.home.lan'],['path','Export path','/volume1/backups']]},
  {id:'http',n:'HTTP or HTTPS upload',g:'Your own server',f:[['url','Address','https://backup.example.org/upload'],['method','Method (PUT or POST)','PUT'],['auth','Auth header (optional)','Authorization: Bearer …','pw']]},
  {id:'custom',n:'Custom host and port',g:'Your own server',f:[['host','Host','10.0.0.5'],['port','Port','9000'],['proto','Protocol','sftp']]}
];
const FM_FPR='7F3A 9C21 5B0E 44D8 A1C6  2E90 D37B 18F5 6A4C 0B92';
const FM_NOTES=['Version 0.10.0 · Dec 4, 2026','New: profiles keep their own PIN, decoy mode and settings','New: backups to S3, WebDAV, SFTP and more, on any schedule','Fixed: downloads can be stopped mid-way'];

const FM_COLORS=['#5E5CE6','#C2385A','#1FA88F','#E0582B','#0A84FF','#BF5AF2','#C9A227','#3A3A44'];
const FM_MIXES=[
  {id:'mix:calm',t:'Calm mix',seed:['juniper','quiet'],ext:['x:lantern','x:moss','x:tape'],sub:'Juniper Vale, The Quiet Engines and more'},
  {id:'mix:night',t:'Late night mix',seed:['neon','brandt'],ext:['x:drift','x:static','x:ferry'],sub:'Northbound Static, Ola Brandt Trio and more'},
  {id:'mix:bright',t:'Bright mix',seed:['salt','paper','glass'],ext:['x:sundial'],sub:'Harbor Lights, Mira Okafor and more'},
  {id:'mix:deep',t:'Deep cuts',seed:['quiet','paper','brandt','salt'],ext:['x:tidal'],sub:'Songs you rarely play'}
];
const FM_RELATED={'x:ferry':'brandt','x:lantern':'juniper','x:tape':'quiet','x:sundial':'salt','x:drift':'neon','x:moss':'juniper','x:static':'neon','x:tidal':'quiet'};
function fmHex2Hsl(hex){let h=String(hex||'#000000').replace('#','');if(h.length===3)h=h.split('').map((c)=>c+c).join('');const r=parseInt(h.slice(0,2),16)/255,g=parseInt(h.slice(2,4),16)/255,b=parseInt(h.slice(4,6),16)/255;
  const mx=Math.max(r,g,b),mn=Math.min(r,g,b);let H=0,S=0;const L=(mx+mn)/2;if(mx!==mn){const d=mx-mn;S=L>.5?d/(2-mx-mn):d/(mx+mn);H=mx===r?(g-b)/d+(g<b?6:0):mx===g?(b-r)/d+2:(r-g)/d+4;H*=60;}
  return [Math.round(H),Math.round(S*100),Math.round(L*100)];}
function fmHsl2Hex(H,S,L){S/=100;L/=100;const k=(n)=>(n+H/30)%12;const a=S*Math.min(L,1-L);const f=(n)=>L-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));
  return '#'+[f(0),f(8),f(4)].map((x)=>Math.round(x*255).toString(16).padStart(2,'0')).join('').toUpperCase();}
const PLUG_ALL = [
  {id:'yts',n:'YouTube search',by:'FluidMusic',rev:true,kind:'Search',ver:'1.0.0',inst:true,on:true,bg:'#FF453A',k:'Search YouTube from FluidMusic, the same way Playlist links reads a link: from the public page, no key or account. Results play as videos; audio isn\'t saved.',perms:['Network: youtube.com only','No sign-in needed']},
  {id:'sps',n:'Spotify search',by:'FluidMusic',rev:true,kind:'Search',ver:'1.0.0',inst:true,on:true,bg:'#1DB954',k:'Search Spotify\'s catalog from its public pages, no key or Premium, then play a copy from your library or free services.',perms:['Network: open.spotify.com only','No sign-in needed']},
  {id:'scs',n:'SoundCloud search',by:'Community',rev:true,kind:'Search',ver:'0.8.0',inst:true,on:true,bg:'#FF7700',k:'Search SoundCloud from its public pages, no API key. Plays what artists share publicly; free downloads save to your library.',perms:['Network: soundcloud.com only','No sign-in needed']},
  {id:'links',n:'Playlist links',by:'FluidMusic',rev:true,kind:'Import',ver:'1.2.0',inst:true,on:true,bg:'#5E5CE6',k:'Paste a playlist link from YouTube, Spotify, Deezer, Apple Music or SoundCloud. Copies the song list only and matches it to your music.',perms:['Read the playlist pages you paste','No sign-in needed']},
  {id:'bcp',n:'Bandcamp purchases',by:'Community',rev:true,kind:'Source',ver:'0.9.3',inst:true,on:true,bg:'#30B0C7',k:'Downloads albums you bought on Bandcamp, in FLAC, straight into your library.',perms:['Your Bandcamp sign-in','Network: bandcamp.com only','Add files to your library']},
  {id:'ia',n:'Internet Archive',by:'Community',rev:true,kind:'Source',ver:'2.1.0',inst:true,on:true,bg:'#8E8E93',k:'Search and download public-domain and live recordings the archive allows.',perms:['Network: archive.org only','Add files to your library']},
  {id:'lrc',n:'Lyrics Plus',by:'Community',rev:false,kind:'Lyrics',ver:'0.4.1',inst:true,on:false,crash:3,bg:'#FF9F0A',k:'Looks for lyrics on two extra sites.',perms:['Network: 2 sites'],err:'Timed out after 10 seconds'},
  {id:'nc',n:'Nextcloud music',by:'Community',rev:true,kind:'Source',ver:'1.0.2',inst:false,on:false,bg:'#0A84FF',k:'Plays and downloads music from your own Nextcloud or WebDAV storage.',perms:['Your Nextcloud sign-in','Network: one address you choose','Add files to your library']},
  {id:'scf',n:'SoundCloud free downloads',by:'Community',rev:true,kind:'Source',ver:'0.7.0',inst:false,on:false,bg:'#BF5AF2',k:'Downloads tracks only when the artist has turned on free downloads.',perms:['Network: soundcloud.com only','Add files to your library']},
  {id:'jam',n:'Jamendo',by:'Community',rev:true,kind:'Source',ver:'1.1.0',inst:false,on:false,bg:'#34C759',k:'Free Creative Commons music. Downloads songs the artist allows, with the license saved in the tags.',perms:['Network: jamendo.com only','Add files to your library']},
  {id:'fmaf',n:'Free Music Archive',by:'Community',rev:true,kind:'Source',ver:'0.8.4',inst:false,on:false,bg:'#64D2FF',k:'Free-to-download music, each track with its license.',perms:['Network: freemusicarchive.org only','Add files to your library']},
  {id:'ccm',n:'ccMixter',by:'Community',rev:true,kind:'Source',ver:'0.3.0',inst:false,on:false,bg:'#AC8E68',k:'Remixes and samples under Creative Commons.',perms:['Network: ccmixter.org only','Add files to your library']},
  {id:'aud',n:'Audius',by:'Community',rev:true,kind:'Source',ver:'0.6.2',inst:false,on:false,bg:'#BF5AF2',k:'Downloads tracks only when the artist has turned on downloads.',perms:['Network: audius.co only','Add files to your library']},
  {id:'qbz',n:'Qobuz purchases',by:'Community',rev:true,kind:'Store',ver:'0.5.0',inst:false,on:false,bg:'#5856D6',k:'Downloads hi-res albums you bought in the Qobuz store. Streaming isn\'t downloaded.',perms:['Your Qobuz sign-in','Network: qobuz.com only','Add files to your library']},
  {id:'hdt',n:'HDtracks purchases',by:'Community',rev:true,kind:'Store',ver:'0.4.1',inst:false,on:false,bg:'#FF9F0A',k:'Downloads hi-res albums you bought.',perms:['Your HDtracks sign-in','Network: hdtracks.com only','Add files to your library']},
  {id:'7dg',n:'7digital purchases',by:'Community',rev:true,kind:'Store',ver:'0.4.0',inst:false,on:false,bg:'#FF453A',k:'Downloads songs and albums you bought.',perms:['Your 7digital sign-in','Network: 7digital.com only','Add files to your library']},
  {id:'btp',n:'Beatport purchases',by:'Community',rev:true,kind:'Store',ver:'0.7.3',inst:false,on:false,bg:'#30D158',k:'Downloads tracks you bought, in WAV, AIFF or FLAC.',perms:['Your Beatport sign-in','Network: beatport.com only','Add files to your library']},
  {id:'amz',n:'Amazon MP3 purchases',by:'Community',rev:true,kind:'Store',ver:'0.3.2',inst:false,on:false,bg:'#FFD60A',k:'Downloads MP3s you bought. Amazon Music streaming isn\'t downloaded.',perms:['Your Amazon sign-in','Network: amazon.com only','Add files to your library']},
  {id:'nas',n:'Network or NAS folder',by:'FluidMusic',rev:true,kind:'Source',ver:'1.0.0',inst:false,on:false,bg:'#8E8E93',k:'Copies music from a shared folder on your network (SMB or NFS), or plays it in place.',perms:['The folder address and sign-in you enter','Network: that address only']},
  {id:'acct',n:'Any site with your account',by:'FluidMusic',rev:true,kind:'Source',ver:'0.9.0',inst:false,on:false,bg:'#636366',k:'Sign in to a music site and download what your account is offered as a file, like purchases or artist downloads. It can\'t download streams or protected files.',perms:['The address and sign-in you enter','Network: that site only','Add files to your library']},
  {id:'spi',n:'Spotify library',by:'FluidMusic',rev:true,kind:'Import',ver:'1.0.0',inst:false,on:false,bg:'#30D158',k:'Imports your playlists, liked songs and saved albums, then matches them to your music. Audio isn\'t downloaded, because Spotify doesn\'t allow it.',perms:['Your Spotify sign-in (read only)','Network: spotify.com only']},
  {id:'yti',n:'YouTube and YouTube Music',by:'FluidMusic',rev:true,kind:'Import',ver:'1.0.0',inst:false,on:false,bg:'#FF453A',k:'Imports your playlists and likes from a link, your account or a Google Takeout file. Audio isn\'t downloaded, because YouTube doesn\'t allow it.',perms:['Your Google sign-in (read only), or a Takeout file','Network: youtube.com only']},
  {id:'ami',n:'Apple Music library',by:'FluidMusic',rev:true,kind:'Import',ver:'1.0.0',inst:false,on:false,bg:'#FF375F',k:'Imports playlists and loves from your library file or account. Songs you bought on iTunes can be copied from your computer.',perms:['Your library file, or your Apple sign-in (read only)']},
  {id:'tdi',n:'Tidal, Deezer and Amazon Music',by:'FluidMusic',rev:true,kind:'Import',ver:'1.0.0',inst:false,on:false,bg:'#0A84FF',k:'Imports playlists and favorites from each service. Their streams aren\'t downloaded.',perms:['Your sign-in for each service (read only)','Network: those services only']},
  {id:'sci',n:'SoundCloud likes',by:'FluidMusic',rev:true,kind:'Import',ver:'1.0.0',inst:false,on:false,bg:'#FF9F0A',k:'Imports your likes and playlists. Tracks the artist allows can download with the SoundCloud downloads plugin.',perms:['Your SoundCloud sign-in (read only)','Network: soundcloud.com only']},
  {id:'dsc',n:'Discogs collection',by:'Community',rev:true,kind:'Import',ver:'1.3.0',inst:false,on:false,bg:'#3A3A3F',k:'Imports your record collection and marks what you already have.',perms:['Your Discogs username','Network: discogs.com only']},
  {id:'lfm',n:'Last.fm history',by:'Community',rev:true,kind:'Import',ver:'0.5.2',inst:false,on:false,bg:'#FF375F',k:'Imports your scrobbles into History and Rewind.',perms:['Your Last.fm username','Network: last.fm only']},
  {id:'side',n:'my-plugin.fmplugin',by:'Unknown developer',rev:false,kind:'Source',ver:'0.1.0',inst:false,on:false,bg:'#48484A',k:'Installed from a file. Nobody has reviewed it.',perms:['Network: any site','Add files to your library'],side:true}
];
const IMPORT_FREE = [{t:'Paper Lanterns',a:'Ilse Moreau',w:'Free on Jamendo · CC BY-SA'},{t:'Tidewater Waltz',a:'The Halvard Set',w:'Free on Internet Archive · public domain'}];
const IMPORT_MISS = [{t:'Glasshouse',a:'Rue Calder'},{t:'Northern Spur',a:'Okon & Vale'},{t:'Small Hours',a:'Tamsin Reyes'}];


/* ---- apps.js ---- */
/* The three FluidMusic apps and the Rewind story. */

/* Round 6: what Home can honestly show for a given library, services and history.
   Nothing on Home claims music you don't have: mixes need 5 of your songs (3 in
   the mix), suggestions and free songs need a music service, stations need radio,
   and Jump back in, Deep cuts and Rewind need listening history. */
function fmHomeCtx(app, SONGS, size) {
  const s = app.state; const decoy = s.mode === 'decoy';
  const svc = s.svcMode || 'all'; const hist = (s.histMode || 'some') === 'some' && SONGS.length > 0;
  // Network: offline mode keeps everything on this device; radio and suggestions go through your
  // server, so they stop when it can't be reached; Radio Browser itself can be down.
  const net = s.netMode || 'online'; const offline = !!s.tOffline || net === 'offline';
  // No internet is noticed on its own (not a setting): what needs the internet steps aside and comes back by itself. With the home server on the same Wi-Fi, the library still plays.
  const noInet = !offline && (net === 'nonet' || net === 'nonet-away'); const away = net === 'nonet-away'; const srvs = (s.servers && s.servers.length ? s.servers : [{ n: 'Home server', main: true, st: 'ok' }]);
  const srvUp = (x) => !offline && !away && net !== 'server' && (x.st0 || x.st) === 'ok' && !(net === 'main' && x.main);
  const upList = srvs.filter(srvUp); const mainS = srvs.find((x) => x.main) || srvs[0];
  const serverDown = net === 'server' || (away && !offline) || (net === 'main' && !upList.length);
  const mainDown = net === 'main' && !serverDown;
  const srvCount = upList.length + ' of ' + srvs.length + ' servers up';
  const srvRows = (serverDown || mainDown) && !away && srvs.length > 1 ? srvs.filter((x) => x.main || x === upList[0]).map((x) => { const up = srvUp(x); return { n: x.n + (x.main ? ' (main)' : ''), dot: up ? '#30D158' : '#FF6961', st: up ? (mainDown && x === upList[0] ? 'Up · in use' : 'Up') : (x.st0 || x.st) === 'ok' ? 'Not answering' : 'Down since ' + (x.seen || 'a while') }; }) : [];
  const others = srvs.filter((x) => !(x.main || x === upList[0])); const othersUp = others.filter(srvUp).length;
  const srvMoreText = !srvRows.length || !others.length ? '' : '+ ' + others.length + (others.length === 1 ? ' other server' : ' other servers') + ': ' + (othersUp ? othersUp + ' up' : '') + (othersUp && others.length - othersUp ? ', ' : '') + (others.length - othersUp ? (others.length - othersUp) + ' not answering' : '');
  const goServers = () => { app.setState({ amOn: false }); if (app.go) app.go('settings', null); else app.setState({ tab: 'settings', stack: [] }); app.setState({ srvAll: true, srvQ: '', srvFilt: 'Not reachable' }); };
  const noSrvText = srvs.length > 1 ? 'Can\'t reach any of your ' + srvs.length + ' servers' : 'Can\'t reach ' + mainS.n;
  const svcOk = (id) => (s.svcAdded || []).includes(id) && !(s.svcOn && s.svcOn[id] === false);
  const online = !offline && !serverDown && !noInet;
  const catalog = !decoy && online && (svc === 'free' || svc === 'all') && (svcOk('jamendo') || svcOk('bandcamp'));
  const disc = !decoy && online && app.discOn() && (svc === 'free' || svc === 'all') && (svcOk('jamendo') || svcOk('bandcamp'));
  const radioOn = !decoy && (svc === 'radio' || svc === 'all') && svcOk('radio');
  const radio = radioOn && online && net !== 'radio';
  const radioErr = radioOn && online && net === 'radio';
  const T = (id) => app.trk(id);
  const names = (ar) => ar.length > 2 ? ar.slice(0, 2).join(', ') + ' and more' : ar.join(' and ');
  const myAlbums = [...new Set(SONGS.map((id) => T(id).al))];
  const mixes = decoy || SONGS.length < 5 ? [] : FM_MIXES.map((m) => {
    if (m.id === 'mix:deep' && !hist) return null;
    const lib = [].concat(...m.seed.map((a) => (ALBUMS.find((x) => x.id === a) || { ids: [] }).ids)).filter((id) => SONGS.includes(id));
    if (lib.length < 3) return null;
    const ext = disc ? m.ext.filter((id) => { const e = EXT.find((x) => x.id === id); return app.extOk(e) && (svc !== 'free' || e.free); }) : []; const pool = ext.slice(); const ids = [];
    lib.slice().sort((a, b) => fmH(m.id + a) - fmH(m.id + b)).slice(0, 10).forEach((id, i) => { ids.push(id); if (i % 3 === 2 && pool.length) ids.push(pool.shift()); }); ids.push(...pool);
    const ar = [...new Set(lib.map((id) => T(id).artist))];
    return { id: m.id, t: m.t, sub: m.id === 'mix:deep' ? 'Songs you rarely play' : names(ar), img: T(lib[0]).img, ids, n: ids.length,
      newText: ext.length ? ext.length + ' new to you' : lib.length + ' of your songs', play: () => app.playAny(ids), open: () => app.playAny(ids) };
  }).filter(Boolean);
  if (!decoy && !mixes.length && SONGS.length) {
    [...new Set(SONGS.map((id) => T(id).artist))].slice(0, 3).forEach((ar) => {
      const lib = SONGS.filter((id) => T(id).artist === ar); const als = [...new Set(lib.map((id) => T(id).al))];
      const ext = disc ? EXT.filter((x) => als.includes(FM_RELATED[x.id]) && app.extOk(x) && (svc !== 'free' || x.free)).concat(EXT.filter((x) => !als.includes(FM_RELATED[x.id]) && app.extOk(x) && (svc !== 'free' || x.free)).sort((a, b) => fmH(ar + a.id) - fmH(ar + b.id)).slice(0, 3)).map((x) => x.id) : [];
      const ids = lib.concat(ext);
      mixes.push({ id: 'mix:ar:' + ar, t: ar + ' mix', sub: ext.length ? ar + ' and similar artists' : 'Your songs by ' + ar, img: T(lib[0]).img, ids, n: ids.length,
        newText: ext.length ? lib.length + ' of yours + ' + ext.length + ' new' : (lib.length === 1 ? '1 song' : lib.length + ' songs') + ' · grows as you add music', play: () => app.playAny(ids), open: () => app.playAny(ids) });
    });
  }
  const finds = !disc ? [] : app.newToYou().filter((x) => myAlbums.includes(FM_RELATED[x.id]) && (svc !== 'free' || x.free)).map((x) => {
    const al = ALBUMS.find((a) => a.id === FM_RELATED[x.id]);
    return { ...x, why: (hist ? 'Because you play ' : 'Because you have ') + (al ? al.ar : 'your music') };
  });
  const netText = offline ? 'Offline mode is on. Only songs downloaded to this device play. Radio, suggestions and free songs need the internet.'
    : away ? 'No internet connection. Songs downloaded to this device still play. Your library, radio and suggestions come back on their own when you reconnect.'
    : noInet ? 'No internet right now. Your home server is on this Wi-Fi, so your whole library still plays. Radio, services and suggestions come back on their own.'
    : serverDown ? noSrvText + (srvs.length > 1 ? ' (' + srvCount + ')' : '') + '. Songs you downloaded still play. Your library, radio and suggestions come back when one is reachable.'
    : mainDown ? mainS.n + ' (your main server) isn\'t answering, so FluidMusic switched to ' + upList[0].n + '. Everything still works · ' + srvCount + '.' : '';
  const radioState = decoy ? 'ok' : !radioOn ? 'off' : offline ? 'offline' : noInet ? 'nonet' : serverDown ? 'server' : net === 'radio' ? 'down' : 'ok';
  const radioMsg = { off: ['Radio is turned off', 'Turn on Radio in Settings › Services to listen to live stations from Radio Browser.', 'Services'],
    offline: ['Radio needs the internet', 'Offline mode is on, so nothing leaves this device. Turn it off to listen to live stations.', 'Turn off offline mode'],
    nonet: ['No internet right now', 'Live radio needs the internet. It comes back on its own when you reconnect.', 'Try again'],
    server: [noSrvText, 'Radio is found through your servers. It comes back when one of them is reachable.', 'Try again'],
    down: ['Radio isn\'t answering right now', 'Radio Browser, where the stations come from, didn\'t reply. Your own music still plays.', 'Try again'] }[radioState] || ['', '', ''];
  const svcSearch = [['jamendo', 'Jamendo'], ['bandcamp', 'Bandcamp'], ['archive', 'Internet Archive'], ['fma', 'Free Music Archive']].filter(([id]) => svcOk(id)).map(([id, n]) => ({ id, n, kind: 'Service', live: true, err: '' }));
  const plugSearch = decoy || !app.plugGet ? [] : PLUG_ALL.filter((p) => (p.kind === 'Source' || p.kind === 'Store') && FM_SRC_RESULTS[p.id]).map((p) => ({ p, g: app.plugGet(p) })).filter((x) => x.g.inst)
    .map(({ p, g }) => ({ id: p.id, n: p.n, kind: p.rev ? 'Plugin' : 'Plugin · not reviewed', live: g.on && g.crash < 3, err: g.crash >= 3 ? 'Stopped after crashing 3 times' : !g.on ? 'Turned off' : (s.plugTimeout || {})[p.id] ? 'Didn\'t answer in 10 seconds' : '' }))
    .filter((x) => !SERVICES_ALL.some((y) => y.n === x.n));
  const many = !decoy && s.svcScale === 'many';
  const extraSrc = many ? FM_FAKE_SVC.filter((x) => x.con && x.role !== 'Import playlists').map((x) => ({ id: x.id, n: x.n, kind: 'Service', live: true, err: x.bad ? 'Didn\'t answer in 10 seconds' : '' })) : [];
  const sources = svcSearch.concat(plugSearch, extraSrc);
  const liveSources = sources.filter((x) => x.live && !x.err);
  const freeSvc = !decoy && liveSources.length > 0;
  const freeWhy = decoy ? 'Not in decoy mode' : !freeSvc ? (sources.length ? 'None of your sources can search right now' : 'Connect a music service in Settings › Services, or install a source plugin') : offline ? 'Needs the internet. Offline mode is on.' : noInet ? 'No internet right now' : serverDown ? noSrvText + ' right now' + (srvs.length > 1 ? ' · ' + srvCount : '') : '';
  const radioWhy = radioState === 'ok' ? '' : radioState === 'off' ? 'Turn on Radio in Settings › Services first' : radioState === 'offline' ? 'Needs the internet. Offline mode is on.' : radioState === 'nonet' ? 'No internet right now' : radioState === 'server' ? noSrvText + ' right now' + (srvs.length > 1 ? ' · ' + srvCount : '') : 'Radio Browser isn\'t answering right now';
  const dev = app.dev && app.dev() === 'phone' ? 'phone' : 'computer';
  const goServices = () => { if (app.go) app.go('settings', null); if (app.setState) app.setState({ stab: 'services', tab: app.state.tab === undefined ? undefined : 'settings' }); app.say && app.say('Settings › Services'); };
  const bump = () => app.setState({ amOn: false, libSize: size === 'none' ? 'one' : size === 'one' ? 'few' : 'many' });
  const fixFor = (why) => !why ? null
    : /plugin/.test(why) ? ['Browse plugins', () => { app.setState({ amOn: false, plugCat: true }); if (app.go) app.go('settings', null); else app.setState({ tab: 'settings', stack: [] }); app.setState({ stab: 'plugins' }); }]
    : /Settings/.test(why) ? ['Open Settings › Services', () => { app.setState({ amOn: false }); goServices(); }]
    : /No internet/.test(why) ? ['Try again', () => app.say && app.say('Still no internet. FluidMusic keeps checking and reconnects on its own.')]
    : /Offline/.test(why) ? ['Turn off offline mode', () => { window.__fmSetNet ? window.__fmSetNet('online') : app.setState({ tOffline: false }); }]
    : /decoy/i.test(why) ? null
    : ['Try again', () => app.say && app.say(why.replace(/ right now/, ' yet'))];
  const amOpts = [
    { t: 'From this ' + dev, tag: 'Always available', sub: 'Point FluidMusic at a folder you already keep music in, or copy song files into your music folder. They are sorted by artist and album for you.', d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', ok: true, why: '',
      btns: [['Add a folder', () => { bump(); app.say && app.say('Folder added. New songs show up on their own.'); }, true], ['Choose songs', () => { bump(); app.say && app.say('Songs copied into your music folder, filed by artist and album'); }, false]] },
    { t: 'Search for music', tag: liveSources.length ? liveSources.length + (liveSources.length === 1 ? ' source' : ' sources') : 'Services and plugins', sub: 'Search every service and source plugin you have at once: ' + (sources.length ? sources.map((x) => x.n).slice(0, 4).join(', ') + (sources.length > 4 ? ' and more' : '') : 'none yet') + '. Listen first, then add what you like.', d: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', ok: online && freeSvc, why: freeWhy,
      btns: [['Search', () => app.setState({ amView: 'search', amQ: '' }), true]] },
    { t: 'Add a radio station', tag: 'Live radio', sub: 'Browse thousands of live stations from Radio Browser and save the ones you like next to your music.', d: 'M3 9h18v11H3zM7 9l10-5M8 15a1.5 1.5 0 1 0 0-.01M14 13h4M14 16h4', ok: radioState === 'ok', why: radioWhy,
      btns: [['Browse stations', () => { app.setState({ amOn: false }); if (app.go) app.go('radio', null); else app.setState({ tab: 'radio', stack: [] }); }, true]] },
  ].map((o) => { const fx = o.ok ? null : fixFor(o.why); return { ...o, dis: !o.ok, op: o.ok ? '1' : '.5',
    tag: o.ok ? o.tag : 'Not available', tagBg: o.ok ? 'color-mix(in srgb, var(--accent) 20%, transparent)' : 'color-mix(in srgb, #FF9F0A 18%, transparent)', tagColor: o.ok ? 'var(--accent-ink)' : '#FFB340',
    iconBg: o.ok ? 'color-mix(in srgb, var(--accent) 24%, transparent)' : 'var(--ctl)', iconColor: o.ok ? 'var(--accent-ink)' : 'var(--muted)', border: o.ok ? 'var(--line2)' : 'var(--line)',
    hasFix: !!fx, fixT: fx ? fx[0] : '', fixGo: fx ? fx[1] : () => {},
    btns: o.btns.map(([t, go, main]) => ({ t, go: o.ok ? go : () => {}, dis: !o.ok, bg: o.ok && main ? 'var(--accent)' : 'var(--ctl)', color: o.ok && main ? '#FFFFFF' : 'var(--ink)', op: o.ok ? '1' : '.4', cur: o.ok ? 'pointer' : 'not-allowed' })) }; });
  const q = (s.amQ || '').trim().toLowerCase(); const off = s.amSrcOff || {};
  const srcRows = sources.map((x) => { const on = !off[x.id]; const bad = !x.live || !!x.err;
    return { ...x, on: on && !bad ? 'true' : 'false', tick: on && !bad ? '✓' : '', dot: bad ? '#FF6961' : on ? '#30D158' : 'var(--muted)', st: bad ? x.err : on ? x.kind : x.kind + ' · skipped', bg: on && !bad ? 'color-mix(in srgb, var(--accent) 18%, var(--card))' : 'var(--card)', bd: on && !bad ? 'color-mix(in srgb, var(--accent) 45%, transparent)' : 'var(--line)',
      flip: () => { if (bad) { app.say(x.n + ': ' + x.err.toLowerCase() + '. Check it in Settings › Plugins.'); return; } app.setState({ amSrcOff: { ...off, [x.id]: on } }); } }; });
  const amRes = []; const seen = new Set();
  srcRows.filter((x) => x.on === 'true').forEach((x) => (FM_SRC_RESULTS[x.id] || []).forEach((r) => {
    const e = typeof r === 'string' ? EXT.find((y) => y.id === r) : r; if (!e || seen.has(e.id)) return;
    if (q && !(e.t + ' ' + e.ar + ' ' + (e.g || '')).toLowerCase().includes(q)) return; seen.add(e.id);
    const tag = e.owned ? 'Your purchase' : e.free ? 'Free download' : 'Preview · ' + (e.price || 'buy to own');
    const type = e.type || FM_TYPES[e.id] || (/album/i.test(e.price || '') ? 'Album' : 'Song');
    // What it is, with the detail that matters for that kind: songs in an album, length of a song, video or episode.
    const TRK = { Album: e.n || 9, EP: e.n || 4 }; const len = e.mins ? (e.mins >= 60 ? Math.floor(e.mins / 60) + ' h ' + (e.mins % 60) + ' min' : e.mins + ' min') : e.dur ? Math.floor(e.dur / 60) + ':' + String(e.dur % 60).padStart(2, '0') : '';
    const kindT = TRK[type] ? type + ' · ' + TRK[type] + ' songs' : len ? type + ' · ' + len : type;
    const noun = { Album: ' album', EP: ' EP', Video: ' video', Episode: ' episode' }[type] || '';
    amRes.push({ t: e.t, type, kindT, sub: e.ar + ' · ' + x.n, img: e.img, tag, tagColor: e.free || e.owned ? '#30D158' : 'var(--accent-ink)',
      w: type === 'Video' ? '76px' : '52px', round: type === 'Video' ? '4px' : '8px', vid: type === 'Video',
      act: (e.free || e.owned ? 'Add' : 'Buy') + noun, play: () => app.say((e.free || e.owned ? 'Playing ' : 'Playing a preview of ') + e.t + ' from ' + x.n),
      add: () => { app.say(e.free || e.owned ? e.t + ' is downloading into your library from ' + x.n : 'Opening ' + x.n + ' to buy ' + e.t + '. It downloads into your library after.'); if ((e.free || e.owned) && size !== 'many') app.setState({ libSize: size === 'none' ? 'one' : size === 'one' ? 'few' : 'many' }); } });
  }));
  const amResAll = amRes.splice(0, amRes.length);
  const typeOrder = ['Song', 'Album', 'EP', 'Single', 'Video', 'Episode', 'Live station'];
  const typeList = typeOrder.filter((t) => amResAll.some((r) => r.type === t));
  const tf = typeList.includes(s.amType) ? s.amType : 'All';
  amResAll.filter((r) => tf === 'All' || r.type === tf).forEach((r) => amRes.push(r));
  const plural = { Song: 'Songs', Album: 'Albums', EP: 'EPs', Single: 'Singles', Video: 'Videos', Episode: 'Episodes', 'Live station': 'Stations' };
  const amTypes = ['All'].concat(typeList).map((t) => { const on = t === tf; const n = t === 'All' ? amResAll.length : amResAll.filter((r) => r.type === t).length;
    return { t: (t === 'All' ? 'All' : plural[t]) + ' · ' + n, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--ctl)', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => app.setState({ amType: t }) }; });
  const failing = srcRows.filter((x) => x.on !== 'true' && x.dot === '#FF6961');
  // Scales to any number of sources: a one-line summary, the first few that are on, and a searchable chooser for the rest.
  const onRows = srcRows.filter((x) => x.on === 'true');
  const fewSrc = srcRows.length <= 6;
  const srcChips = fewSrc ? srcRows : onRows.slice(0, 4);
  const sq = (s.amSrcQ || '').trim().toLowerCase();
  const srcList = srcRows.filter((x) => !sq || x.n.toLowerCase().includes(sq)).sort((a, b) => (a.dot === '#FF6961') - (b.dot === '#FF6961'));
  const srcPick = !!s.amSrcPick && !fewSrc;
  const amSearchVals = { amSearch: s.amView === 'search', amMain: s.amView !== 'search', amBack: () => app.setState({ amView: null }), amQ: s.amQ || '', onAmQ: (e) => app.setState({ amQ: e.target.value }),
    amSrc: srcChips, amRes, amTypes, amTypesOn: typeList.length > 1,
    amSrcSum: srcRows.length === 0 ? 'No sources yet' : onRows.length === srcRows.length ? 'All ' + srcRows.length + ' sources' : onRows.length + ' of ' + srcRows.length + ' sources' + (failing.length ? ' · ' + failing.length + ' not answering' : ''),
    amSrcMany: !fewSrc, amSrcMore: !fewSrc && !srcPick, amSrcMoreT: srcRows.length - srcChips.length > 0 ? 'Choose from all ' + srcRows.length : 'Choose sources',
    amSrcPickOn: srcPick, amSrcChipsOn: !srcPick, amSrcToggle: () => app.setState({ amSrcPick: !s.amSrcPick, amSrcQ: '' }), amSrcToggleT: srcPick ? 'Done' : 'Choose',
    amSrcQ: s.amSrcQ || '', onAmSrcQ: (e) => app.setState({ amSrcQ: e.target.value }), amSrcList: srcList.slice(0, 60),
    amSrcListMore: srcList.length > 60 ? 'Showing 60 of ' + srcList.length + '. Type to find the rest.' : srcList.length ? '' : 'No source called “' + (s.amSrcQ || '').trim() + '”',
    amSrcAllOn: () => app.setState({ amSrcOff: {} }), amSrcAllOff: () => app.setState({ amSrcOff: Object.fromEntries(srcRows.map((x) => [x.id, true])) }), amHasRes: amRes.length > 0, amNoRes: amRes.length === 0,
    amNoResText: !srcRows.some((x) => x.on === 'true') ? 'Turn on at least one source above.' : 'Nothing found for “' + (s.amQ || '').trim() + '” in the sources you picked.',
    amResHead: amRes.length + (amRes.length === 1 ? ' result' : ' results') + ' from ' + srcRows.filter((x) => x.on === 'true').length + ' of ' + srcRows.length + ' sources' + (failing.length ? ' · ' + failing.length + ' not answering' : ''),
    amTries: ['harbor', 'folk', 'ambient', 'remix'].map((t) => ({ t, go: () => app.setState({ amQ: t }) })),
    amPlugins: () => { app.setState({ amOn: false, amView: null }); if (app.go) app.go('settings', null); else app.setState({ tab: 'settings', stack: [] }); app.setState({ stab: 'plugins', plugCat: true }); } };
  // Services as Add music options: connected ones work now, the rest connect in one tap.
  const SVC_ROLE = { jamendo: ['Free downloads', 'Search'], archive: ['Free downloads', 'Search'], fma: ['Free downloads', 'Search'], bandcamp: ['Preview and buy', 'Search'], subsonic: ['Your other server', 'Search'],
    radio: ['Live radio', 'Radio'], podcasts: ['Follow shows by RSS', 'Podcasts'], spotify: ['Import playlists', 'Import'], ytm: ['Import playlists', 'Import'], apple: ['Import playlists', 'Import'], tidal: ['Import playlists', 'Import'], deezer: ['Import playlists', 'Import'] };
  const SVC_BG = { jamendo: '#34C759', archive: '#8E8E93', fma: '#64D2FF', bandcamp: '#30B0C7', subsonic: '#5E5CE6', radio: '#FF9F0A', podcasts: '#BF5AF2', spotify: '#1DB954', ytm: '#FF453A', apple: '#FF375F', tidal: '#0A84FF', deezer: '#A238FF' };
  const svcTiles = decoy ? [] : SERVICES_ALL.filter((x) => SVC_ROLE[x.id]).map((x) => {
    const con = svcOk(x.id); const [role, act] = SVC_ROLE[x.id];
    const needNet = act !== 'Import' || true; const why = !con ? '' : act === 'Radio' && radioState !== 'ok' ? radioWhy : needNet && offline ? 'Needs the internet. Offline mode is on.' : needNet && noInet ? 'No internet right now' : needNet && serverDown ? noSrvText + ' right now' : '';
    const go = !con ? () => { app.setState({ svcAdded: [...new Set((app.state.svcAdded || []).concat([x.id]))], svcOn: { ...(app.state.svcOn || {}), [x.id]: true } }); app.say(x.needsUrl ? 'Enter your server\'s address to finish connecting' : x.n + ' connected'); }
      : act === 'Search' ? () => app.setState({ amView: 'search', amQ: '', amSrcOff: Object.fromEntries(SERVICES_ALL.map((y) => [y.id, y.id !== x.id]).concat(PLUG_ALL.map((y) => [y.id, true]))) })
      : act === 'Radio' ? () => { app.setState({ amOn: false }); if (app.go) app.go('radio', null); else app.setState({ tab: 'radio', stack: [] }); }
      : act === 'Podcasts' ? () => { app.setState({ amOn: false }); if (app.go) app.go('podcasts', null); else app.setState({ tab: 'podcasts', stack: [] }); app.say('Paste an RSS link or search for a show'); }
      : () => app.say('Paste a ' + x.n + ' playlist link, or sign in to import your playlists and likes');
    const btn = !con ? 'Connect' : act === 'Search' ? 'Search ' + x.n.split(' ')[0] : act === 'Radio' ? 'Browse stations' : act === 'Podcasts' ? 'Find a show' : 'Import';
    return { n: x.n, i: x.n[0], bg: SVC_BG[x.id], role, k: x.k, con, st: !con ? 'Not connected' : why ? why : 'Connected', stColor: !con ? 'var(--muted)' : why ? '#FFB340' : '#30D158',
      btn, go: why ? () => {} : go, dis: !!why, bBg: !con ? 'var(--ctl)' : 'var(--accent)', bColor: !con ? 'var(--ink)' : '#FFFFFF', op: why ? '.5' : '1', sort: con ? 0 : 1 };
  }).concat(many ? FM_FAKE_SVC.map((x) => ({ n: x.n, i: x.n[0], bg: ['#5E5CE6', '#30B0C7', '#FF9F0A', '#34C759', '#BF5AF2', '#FF375F'][x.n.length % 6], role: x.role, con: x.con,
      st: !x.con ? 'Not connected' : x.bad ? 'Didn\'t answer in 10 seconds' : 'Connected', stColor: !x.con ? 'var(--muted)' : x.bad ? '#FFB340' : '#30D158',
      btn: !x.con ? 'Connect' : x.role === 'Import playlists' ? 'Import' : 'Search ' + x.n.split(' ')[0], go: () => app.say(x.con ? 'Searching ' + x.n : x.n + ' connected'), dis: false,
      bBg: !x.con ? 'var(--ctl)' : 'var(--accent)', bColor: !x.con ? 'var(--ink)' : '#FFFFFF', op: '1', sort: x.con ? 0 : 1 })) : []).sort((a, b) => a.sort - b.sort);
  const svq = (s.amSvcQ || '').trim().toLowerCase();
  const svcHit = svcTiles.filter((x) => !svq || (x.n + ' ' + x.role).toLowerCase().includes(svq));
  const SVC_CAP = 8; const svcCapped = !svq && !s.amSvcAll && svcHit.length > SVC_CAP;
  const searchable = liveSources.length > 0 && online;
  const amTop = { amSvcTiles: svcCapped ? svcHit.slice(0, SVC_CAP) : svcHit.slice(0, 120),
    amSvcFindOn: svcTiles.length > SVC_CAP, amSvcQ: s.amSvcQ || '', onAmSvcQ: (e) => app.setState({ amSvcQ: e.target.value }),
    amSvcMoreOn: svcCapped || (!!s.amSvcAll && !svq && svcHit.length > SVC_CAP), amSvcMoreT: svcCapped ? 'Show all ' + svcHit.length + ' services' : 'Show fewer', amSvcMore: () => app.setState({ amSvcAll: !s.amSvcAll }),
    amSvcNone: !!svq && svcHit.length === 0, amSvcNoneT: 'No service matches “' + (s.amSvcQ || '').trim() + '”', amSvcCon: svcTiles.filter((x) => x.con).length + ' of ' + svcTiles.length + ' connected',
    amSearchHint: searchable ? 'Search ' + liveSources.slice(0, 2).map((x) => x.n).join(', ') + (liveSources.length > 2 ? ' and ' + (liveSources.length - 2) + ' more' : '') : freeWhy || 'Connect a service below to search for music',
    amCanSearch: searchable, amSearchOp: searchable ? '1' : '.6', amOpenSearch: () => { if (searchable) app.setState({ amView: 'search', amQ: '', amSrcOff: {} }); },
    amDevice: amOpts[0] };
  const amCount = amOpts.filter((o) => o.ok).length;
  const amIntro = amCount === 3 ? 'Pick where your music comes from.' : 'Pick where your music comes from. ' + (3 - amCount) + (3 - amCount === 1 ? ' option needs' : ' options need') + ' something first, shown below.';
  return { amSearchVals: { ...amSearchVals, ...amTop }, srvMoreText, goServers, svc, hist, disc, catalog, radio, radioErr, mixes, finds, offline, serverDown, mainDown, srvRows, srvCount, netText, radioState, radioMsg, amOpts, amIntro,
    netBtn: offline ? 'Turn off' : 'Try again', netWarn: !mainDown,
    netAct: () => { if (offline) { window.__fmSetNet ? window.__fmSetNet('online') : app.setState({ tOffline: false }); } else if (noInet) { app.say && app.say('Still no internet. FluidMusic keeps checking and reconnects on its own.'); } else { app.say && app.say(mainDown ? 'Still no answer from ' + mainS.n + '. Staying on ' + upList[0].n + '.' : 'Still ' + noSrvText.replace('Can\'t', 'can\'t')); } },
    radioRetry: () => { app.say && app.say('Radio Browser still isn\'t answering. Try again in a minute.'); },
    noSvcNote: !decoy && online && svc === 'none',
    goServices };
}


/* New releases from artists in your library, as the services you connected list them (mockup data). */
const FM_NEW_REL = {
  'Harbor Lights': [{ t: 'Lantern Season', k: 'Single', d: 'Dec 4', img: B.x_lantern, free: true, svc: 'jamendo' }, { t: 'Low Tide (Live)', k: 'EP', d: 'Nov 20', img: B.x_tidal, free: false, svc: 'bandcamp' }],
  'Northbound Static': [{ t: 'Night Relay Remixes', k: 'EP', d: 'Dec 1', img: B.x_static, free: true, svc: 'jamendo' }, { t: 'Afterglow Grid', k: 'Single', d: 'Nov 28', img: B.x_drift, free: false, svc: 'bandcamp' }],
  'Mira Okafor': [{ t: 'Orchard Light', k: 'Single', d: 'Dec 9', img: B.x_sundial, free: false, svc: 'bandcamp' }, { t: 'Paper Moons', k: 'Single', d: 'Nov 14', img: B.x_moss, free: true, svc: 'jamendo' }],
  'Juniper Vale': [{ t: 'Moss & Ember', k: 'Album', d: 'Dec 5', img: B.x_moss, free: true, svc: 'jamendo' }],
  'The Quiet Engines': [{ t: 'Long Exposure', k: 'Album', d: 'Dec 2', img: B.x_tape, free: false, svc: 'bandcamp' }],
};
/* Shelves both Home screens share. A song stands on its own unless you have 2+ songs from its album,
   so one song shows as a song, never as an album. */
function fmShelves(app, SONGS, c, nav) {
  const s = app.state; const T = (id) => app.trk(id);
  const groups = ALBUMS.map((a) => ({ a, ids: a.ids.filter((id) => SONGS.includes(id)) })).filter((g) => g.ids.length);
  const played = (k) => (c.hist ? (fmH(k + 'p') % 9) + 1 : 0);
  const units = [];
  groups.forEach(({ a, ids }) => {
    if (ids.length >= 2) units.push({ key: 'album:' + a.id, kind: 'album', t: a.t, ar: a.ar, sub: 'Album · ' + a.ar, img: a.img, round: '10px', added: new Date(a.added).getTime(), played: played(a.id), open: () => nav.album(a.id), play: () => app.playList(ids, 0) });
    else { const t = T(ids[0]); units.push({ key: 'song:' + ids[0], kind: 'song', t: t.title, ar: t.artist, sub: 'Song · ' + t.artist, img: t.img, round: '10px', added: new Date(a.added).getTime(), played: played(ids[0]), open: () => app.playList([ids[0]], 0), play: () => app.playList([ids[0]], 0) }); }
  });
  const arts = [...new Set(groups.map((g) => g.a.ar))].map((n) => ({ n, songs: groups.filter((g) => g.a.ar === n).reduce((m, g) => m + g.ids.length, 0), plays: c.hist ? groups.filter((g) => g.a.ar === n).reduce((m, g) => m + played(g.a.id), 0) : 0 }))
    .sort((x, y) => y.plays - x.plays || y.songs - x.songs || x.n.localeCompare(y.n));
  // New releases from <artist>: needs the internet, your server and a music service to look them up.
  const relFor = (n) => (FM_NEW_REL[n] || []).filter((r) => c.svc !== 'free' || r.free);
  const relArtist = c.catalog ? arts.find((x) => relFor(x.n).length) : null;
  const newRel = relArtist ? relFor(relArtist.n).map((r) => ({ t: r.t, sub: r.k + ' · ' + r.d + ' · ' + SVC_NAME[r.svc], tag: r.free ? 'Free' : 'Preview', img: r.img, round: '10px',
    open: () => app.say((r.free ? 'Playing ' : 'Playing a preview of ') + r.t + ' from ' + SVC_NAME[r.svc]), play: () => app.say((r.free ? 'Playing ' : 'Playing a preview of ') + r.t + ' from ' + SVC_NAME[r.svc]) })) : [];
  // Music from your top artists: needs listening history (otherwise nothing is "top") and 2+ artists.
  const top = arts.slice(0, 3).map((x) => x.n);
  const topMusic = c.hist && arts.length >= 2 ? units.filter((u) => top.includes(u.ar)).sort((x, y) => top.indexOf(x.ar) - top.indexOf(y.ar) || y.played - x.played).slice(0, 10) : [];
  // Your songs: works from the very first song.
  const order = SONGS.slice().sort((x, y) => (c.hist ? played(y) - played(x) : 0) || SONGS.indexOf(y) - SONGS.indexOf(x));
  const liked = app.liked();
  const yourSongs = order.slice(0, 8).map((id) => { const t = T(id); const lk = !!liked[id]; return { t: t.title, sub: t.artist, img: t.img, play: () => app.playList(order, order.indexOf(id)),
    likeLabel: lk ? 'Remove ' + t.title + ' from liked songs' : 'Like ' + t.title, heartColor: lk ? '#FF6482' : 'var(--muted)', heartFill: lk ? 'currentColor' : 'none',
    like: () => { app.like(id); app.say(lk ? 'Removed from Liked songs' : 'Added to Liked songs'); } }; });
  const day = new Date().toLocaleDateString('en-US', { weekday: 'long' });
  return { units, newRel, newRelTitle: relArtist ? 'New releases from ' + relArtist.n : '', newRelSub: 'From ' + (c.svc === 'free' ? 'free music services' : 'the services you connected'),
    topMusic, yourSongs, yourSongsTitle: SONGS.length === 1 ? 'Your song' : 'Your songs', yourSongsSub: c.hist ? 'Most played first' : 'Newest first',
    dropsTitle: day + ' drops picked for you', dropsSub: 'New songs from your services, picked from ' + (c.hist ? 'what you play' : 'the music you have') + ' · new every day' };
}

/* What a file is. FluidMusic guesses from tags, length and folder, and you can always correct it. */
const FM_KINDS = [
  { k: 'song', t: 'Song', sub: 'In your music, mixes, Home and Rewind', to: 'your music' },
  { k: 'podcast', t: 'Podcast episode', sub: 'In Podcasts, remembers where you stopped, left out of mixes', to: 'Podcasts' },
  { k: 'audiobook', t: 'Audiobook chapter', sub: 'In Audiobooks, remembers where you stopped, never shuffled', to: 'Audiobooks' },
  { k: 'memo', t: 'Voice memo or recording', sub: 'In Recordings, left out of mixes, Home and Rewind', to: 'Recordings' },
  { k: 'other', t: 'Sound or other audio', sub: 'Kept with your files, hidden from music, mixes and Rewind', to: 'your files' },
];
const fmKindOf = (app, id) => ((app.state.kinds || {})[id]) || 'song';
function fmKindVals(app) {
  const s = app.state; const kp = s.kindPick; if (!kp) return { kindOn: false, kindOpts: [], kindTitle: '', kindSub: '', kindClose: () => {} };
  const cur = fmKindOf(app, kp.ids[0]);
  return { kindOn: true, kindTitle: 'What is “' + kp.t + '”?', kindSub: 'FluidMusic guessed from the tags and the folder it\'s in. Pick what it really is.' + (kp.ids.length > 1 ? ' Applies to all ' + kp.ids.length + ' files.' : ''),
    kindClose: () => app.setState({ kindPick: null }),
    kindOpts: FM_KINDS.map((o) => ({ ...o, on: o.k === cur ? 'true' : 'false', ring: o.k === cur ? 'var(--accent)' : 'var(--line2)', dot: o.k === cur ? 'var(--accent)' : 'transparent',
      pick: () => { const m = { ...(app.state.kinds || {}) }; kp.ids.forEach((id) => { m[id] = o.k; }); app.setState({ kinds: m, kindPick: null }); app.say(o.k === cur ? 'Still a ' + o.t.toLowerCase() : 'Now a ' + o.t.toLowerCase() + '. You\'ll find it in ' + o.to + '.'); } })) };
}

/* Search for music: every connected service and installed source plugin that can search.
   Mockup results per source; the real app asks each one in its sandbox and shows who answered. */
const FM_TYPES = { 'x:drift': 'Album', 'p:bcp1': 'Album', 'x:tidal': 'EP', 'x:moss': 'Single' };
const FM_SRC_RESULTS = {
  jamendo: ['x:ferry', 'x:lantern', 'x:static'], bandcamp: ['x:sundial', 'x:drift', 'x:tidal'], archive: ['x:tape', { id: 'p:iav1', t: 'Harbor Lights, live at the pier', ar: 'Harbor Lights', g: 'Concert film', img: B.a_harbor, free: true, type: 'Video', mins: 48 }, { id: 'p:iep1', t: 'Episode 12: Harbor Sessions', ar: 'Open Liner', g: 'Podcast', img: B.p_liner, free: true, type: 'Episode', mins: 41 }], fma: ['x:moss'],
  jam: ['x:ferry', 'x:lantern', 'x:static'], ia: ['x:tape'], fmaf: ['x:moss'],
  scf: [{ id: 'p:scf1', t: 'Harbor Nights (free download)', ar: 'Lumen Fields', g: 'Electronic', img: B.x_static, free: true }],
  aud: [{ id: 'p:aud1', t: 'Low Orbit Lullaby', ar: 'Night Relay', g: 'Ambient', img: B.x_tape, free: true }],
  ccm: [{ id: 'p:ccm1', t: 'Static Bloom (Harbor remix)', ar: 'mixwell', g: 'Remix', img: B.x_drift, free: true }],
  bcp: [{ id: 'p:bcp1', t: 'Glass Orchard (deluxe)', ar: 'Mira Okafor', g: 'Art pop', img: B.glass, free: false, owned: true }],
};

class DesktopApp extends DCLogic {
  constructor(p) {
    super(p);
    this.db = fmTracks();
    (window.__fmApps = window.__fmApps || []).push(this); if (window.__fmLibSize) this.state && (this.state.libSize = window.__fmLibSize);
    const svcOn = {}; ['server','jamendo','bandcamp','radio','spotify'].forEach((k) => { svcOn[k] = true; });
    this.state = {
      route: 'home', arg: null, hist: [], fwdStack: [], q: '', libSize: window.__fmLibSize || 'many', hChip: 'All', lFilter: 'all', lSort: 'Recents', lView: 'List', lq: '', lSortOpen: false, stab: 'playback', sTab: 'all', alFilter: 'all', sort: 'artist', rGenre: 'All',
      queue: ALBUMS[0].ids.slice(), qi: 0, t: 108, playing: false, shuffle: false, repeat: 0, vol: 0.7, radio: null,
      likes: { __seed: { 'salt-0': true, 'salt-2': true, 'paper-0': true, 'neon-2': true, 'quiet-2': true, 'juniper-3': true, 'brandt-1': true } },
      profile: '', people: [], setup: { mode: 'first', step: 'name', name: '', bg: 'var(--accent)', pin: '' }, preview: false, qPre: null, tDisc: true, discLevel: 'Balanced', discFree: false, favSt: { kexp: true, kcsm: true },
      panel: null, infoId: null, itab: 'details', draft: null, mb: null, infoAl: null, adraft: null, amb: null,
      tags: {}, albumTags: {}, covers: {}, tcovers: {}, picker: null,
      menu: null, avatar: false, toast: null, toastAt: 0,
      dl: { 'paper-0': { s: 'done', p: 100 }, 'paper-1': { s: 'done', p: 100 }, 'neon-2': { s: 'done', p: 100 } },
      tAuto: true, tWifi: true, tMetered: false, dlQ: 'Original', streamQ: 'Original',
      tGapless: true, tCross: false, tNorm: true, tMbAuto: true, tWrite: true, tLyrics: true, tVideos: true,
      pin1: '', tPin: false, tDecoy: false, tDecoyStart: false, decoyAl: { juniper: true, quiet: true }, tTor: false, tKill: true,
      tBio: false, bioOpens: 'Full library', decoyPin: '', dpDraft: '', decoyPick: false, dq: '', dTab: 'Albums', dOnly: false, decoyPl: { focus: true },
      conn: 'direct', vpnSel: 'mullvad', vpnF: {}, vpnUp: 'off', tBridges: false, bridges: '', proxy: { host: '', port: '1080', user: '', pass: '' },
      tPrivate: false, tOffline: false, tRouteLookups: false, verify: 'idle',
      netLog: [{ to: 'fluid.home.lan', what: 'Synced likes and play history', at: '9:41 AM', via: 'Direct' }, { to: 'musicbrainz.org', what: 'Looked up tags for 1 song', at: '9:12 AM', via: 'Direct' }, { to: 'kexp.streamguys1.com', what: 'Played KEXP 90.3', at: '8:30 AM', via: 'Direct' }],
      theme: 'fluid', themeCustom: {}, visual: 'Waves', visAl: {}, visTr: {}, tVisBeat: true, tCalm: false, npFull: false,
      servers: SEED_SERVERS.map((x) => ({ ...x })), srvForm: null, srvEdit: null, srvAll: false, srvQ: '', srvFilt: 'All',
      pstore: {}, whoPick: false, lockFor: null, appear: 'Dark', pinDraft: '', palette: false, pq: '', sysPick: null, tCrash: false,
      watch: [{ p: '~/Music', n: '4,212 songs' }, { p: '/Volumes/Archive/Lossless', n: '8,268 songs' }],
      bk: { enc: true, media: false, dests: [{ id: 'b1', type: 'local', n: 'External drive', where: '/Volumes/Backup/FluidMusic Backups', mode: 'interval', every: 1, unit: 'days', at: '03:00', day: 'Sunday', cron: '0 3 * * *', skip: true, wifi: false, chg: false, keep: 'gfs', keepN: 10, gfs: [7, 4, 6], last: 'today 3:00 AM', ok: true, next: 'tomorrow 3:00 AM' },
        { id: 'b2', type: 'b2', n: 'Backblaze B2', where: 'https://s3.us-west-004.backblazeb2.com/fluid-backups', mode: 'interval', every: 1, unit: 'weeks', at: '04:00', day: 'Sunday', cron: '0 4 * * 0', skip: true, wifi: true, chg: false, keep: 'last', keepN: 8, gfs: [7, 4, 6], last: 'Sunday 4:00 AM', ok: true, next: 'Sunday 4:00 AM' }],
        hist: [{ at: 'Today 3:00 AM', dest: 'External drive', size: '37 MB', ok: true, note: 'Encrypted · zstd' }, { at: 'Yesterday 3:00 AM', dest: 'External drive', size: '—', ok: true, note: 'Nothing changed, skipped' }, { at: 'Sunday 4:00 AM', dest: 'Backblaze B2', size: '36 MB', ok: true, note: 'Encrypted · zstd' }, { at: 'Sunday 4:00 AM', dest: 'Backblaze B2', size: '—', ok: false, note: 'Network timed out, retried 2 minutes later' }] },
      bkEdit: null, bkAdd: false, bkType: null, bkForm: {}, bkTest: 'idle', bkRestore: null,
      updAutoOn: true, updBeta: false, updDlg: null, updSt: 'idle', updLast: 'today, 9:02 AM', updAuto: 'Every day', updMode: 'Tell me when one is ready', updChan: 'Stable', ver: '0.9.0',
      devs: [{ id: 'd1', n: 'This MacBook', k: 'macOS · FluidMusic 0.9.0', s: 'Now', me: true }, { id: 'd2', n: 'iPhone', k: 'iOS · 0.9.0', s: '12 minutes ago' }, { id: 'd3', n: 'Living room TV', k: 'Android TV · 0.9.0', s: 'Yesterday' }, { id: 'd4', n: 'Firefox on the work laptop', k: 'Web app', s: 'Nov 30' }],
      syncEvery: 'Every 15 minutes', tSyncOpen: false, tSyncWifi: true, redund: 'Keep a full copy on every server',
      metaSrc: META_SOURCES.map((m) => ({ ...m, on: m.id !== 'discogs' })), msForm: null, conflict: 'Use the highest source in the list',
      libRoot: '~/Music/FluidMusic', layout: 'standard', filt: {}, filtOpen: false,
      subs: PODCASTS.map((p) => p.id), rss: '', speed: 1, rq: '', podPos: { 'pod:signal:1': 1220 },
      tSyncLikes: true, tSyncHist: true, tSyncTags: true, syncing: false, synced: '2 minutes ago', upd: 'idle',
      svcOn, svcAdded: ['server','jamendo','bandcamp','radio','spotify'], addSvc: false, svcForm: null,
      wish: {}, saved: {}, stUrl: '', myStations: [],
      locked: false, mode: 'real', pin: '', pinErr: false, rewind: false, video: false
    };
  }
  componentDidMount() { this.timer = setInterval(() => this.tick(), 1000);
    this.onKey = (e) => { const v = document.querySelector('.view.on'); if (v && v.dataset.view !== (this.props.dev === 'tablet' ? 'tablet' : 'desktop')) return; const s = this.state; const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (!s.locked) { this.setState({ palette: !s.palette, pq: '' }); setTimeout(() => { const i = document.querySelector('[data-pal]'); if (i) i.focus(); }, 30); } return; }
      if (mod && e.key.toLowerCase() === 'l') { e.preventDefault(); this.lockOrPick(); return; }
      if (e.key === 'Escape' && s.palette) { this.setState({ palette: false }); return; }
      const tag = (e.target && e.target.tagName) || ''; if (e.key === ' ' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag) && !s.locked) { e.preventDefault(); this.setState({ playing: !s.playing }); } };
    window.addEventListener('keydown', this.onKey); }
  componentWillUnmount() { window.removeEventListener('keydown', this.onKey); clearInterval(this.timer); clearTimeout(this.to1); clearTimeout(this.to2); clearTimeout(this.to3); }

  can() { return !this.state.tOffline && (!this.state.tWifi || !this.state.tMetered); }
  fkey() { const s = this.state; return s.route === 'album' ? 'album:' + s.arg : s.route === 'playlist' ? 'pl:' + s.arg : s.route === 'songs' ? 'songs' : s.route === 'podcast' ? 'pod:' + s.arg : null; }
  home(mode) { this.setState({ mode: mode || this.state.mode, locked: false, route: 'home', hist: [], panel: null, npFull: false }); }
    connLabel() { const s = this.state; if (s.conn === 'tor') return 'Tor'; if (s.conn === 'vpn') { const v = VPN_PRESETS.find((x) => x.id === s.vpnSel) || {}; return v.manual === 'wg' ? 'WireGuard' : v.manual === 'ovpn' ? 'OpenVPN' : v.n || 'VPN'; } if (s.conn === 'proxy') return 'SOCKS5 proxy'; return 'Direct'; }
  log(to, what) { const at = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); const via = this.state.tRouteLookups && /musicbrainz|acoustid|discogs|wikipedia|lrclib|coverart/.test(to) ? 'Your server' : this.connLabel(); this.setState({ netLog: [{ to, what, at, via }].concat(this.state.netLog).slice(0, 40) }); }
  playStation(id) { const s = this.state; if (s.netMode === 'radio' || s.netMode === 'server') { this.say(s.netMode === 'server' ? 'Can\'t reach Home server, so radio can\'t start' : 'That station isn\'t answering right now. Try another, or try again in a minute.'); return; } if (s.tOffline) { this.say('Offline mode is on. Radio needs the internet.'); return; } const st = STATIONS.concat(RADIO_DIR, s.myStations).find((x) => x.id === id); this.setState({ radio: id, playing: true, menu: null }); if (st && st.real) this.log(ST_HOST[id] || 'radio stream', 'Played ' + st.t); else if (st && st.mine) this.log(st.city, 'Played a station you added'); }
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
    const seg = (opts, cur, set) => opts.map(([k, t]) => ({ t, on: cur === k ? 'true' : 'false', bg: cur === k ? 'var(--accent)' : 'transparent', color: cur === k ? '#FFFFFF' : 'var(--ink2)', pick: () => set(k) }));
    // visual
    const visStyle = c.station ? (s.tCalm ? 'Off' : s.visual) : this.visFor(c.curId);
    const bpm = c.station ? 104 : Number(c.ct.bpm) || 100;
    const vis = fmVisual(visStyle, s.tVisBeat ? bpm : 96, s.playing, 40);
    const visPrev = fmVisual(s.tCalm ? 'Off' : s.visual, 110, true, 28);
    const scope = s.visScope || 'all';
    const setVis = (v) => { if (scope === 'song' && !c.station) this.setState({ visTr: { ...s.visTr, [c.curId]: v } }); else if (scope === 'album' && c.ct.al) this.setState({ visAl: { ...s.visAl, [c.ct.al]: v } }); else this.setState({ visual: v }); };
    const visOptsFull = VISUALS.map((v) => ({ t: v, on: visStyle === v ? 'true' : 'false', bg: visStyle === v ? 'var(--ink)' : 'color-mix(in srgb, var(--ink) 10%, transparent)', color: visStyle === v ? 'var(--bg)' : 'var(--ink)', pick: () => setVis(v) }));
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
    const dShown = dItems.filter((x) => x.m && (!s.dOnly || x.on)).map((x) => ({ ...x, check: x.on ? 'true' : 'false', box: x.on ? 'var(--accent)' : 'transparent', boxBd: x.on ? 'var(--accent)' : '#5A5A60', tick: x.on ? 'block' : 'none' }));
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
    const servers = s.servers.map((x, i) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), mainTag: x.main ? 'Main' : 'Backup', tagBg: x.main ? 'var(--accent)' : 'var(--line2)', dot: s.tOffline ? 'var(--muted)' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961', stText: s.tOffline ? 'Offline mode' : x.st === 'ok' ? 'Connected' + (s.conn !== 'direct' ? ' through ' + this.connLabel() : '') : x.st === 'test' ? 'Checking' : 'Not reachable', notMain: !x.main, editing: s.srvEdit === x.id,
      makeMain: () => { this.setState({ servers: this.state.servers.map((y) => ({ ...y, main: y.id === x.id })) }); this.say(x.n + ' is now your main server'); },
      edit: () => this.setState({ srvEdit: s.srvEdit === x.id ? null : x.id }),
      onN: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, n: e.target.value } : y) }), onUrl: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, url: e.target.value, st: 'test' } : y) }),
      done: () => { this.setState({ srvEdit: null }); this.to4 = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: /^https?:\/\/.+\..+/.test(y.url) ? 'ok' : 'bad' } : y) }), 900); },
      remove: () => { if (s.servers.length === 1) { this.say('Add another server before removing your only one'); return; } const rest = s.servers.filter((y) => y.id !== x.id); if (x.main) rest[0] = { ...rest[0], main: true }; this.setState({ servers: rest, srvEdit: null }); this.say(x.n + ' removed' + (x.main ? '. ' + rest[0].n + ' is now your main server.' : '')); } }));
    const sf = s.srvForm;
    // metadata sources
    const msList = s.metaSrc.map((m, i) => ({ ...m, rank: String(i + 1), on: m.on, aria: m.on ? 'true' : 'false', tbg: m.on ? 'var(--accent)' : 'var(--line2)', left: m.on ? '21px' : '3px', isCustom: !!m.custom, sub: m.custom ? m.k + ' · ' + m.url : m.k, upOff: i === 0, downOff: i === s.metaSrc.length - 1,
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
    const treeRows = tree.map((x) => ({ t: x.t, pad: (x.d * 18) + 'px', color: x.dir ? 'var(--ink)' : 'var(--muted)', weight: x.dir ? '600' : '400', icon: x.dir ? 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' : 'M6 3h8l4 4v14H6zM14 3v4h4' }));
    // podcasts
    const shows = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, n: p.eps.length + ' episodes', open: () => this.go('podcast', p.id), play: () => this.playList(p.ids, 0) }));
    const latest = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).map((id) => { const t = this.db.T[id]; const on = !c.station && c.curId === id; const st = this.dlState(id);
      return { t: t.title, show: t.pod.t, img: t.pod.img, date: t.date, len: fmT(t.dur), left: s.podPos[id] ? fmT(t.dur - s.podPos[id]) + ' left' : '', color: on ? 'var(--accent-ink)' : 'var(--ink)', play: () => { this.playList([id].concat(PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).filter((x) => x !== id)), 0); if (s.podPos[id]) this.setState({ t: s.podPos[id] }); },
        dlText: st === 'done' ? 'Downloaded' : ['dl', 'queued'].includes(st) ? 'Downloading' : st === 'wait' ? 'Waiting for Wi-Fi' : 'Download', dlColor: st === 'done' ? '#30D158' : 'var(--ink)', dl: () => { if (st === 'server') this.queueDl([id]); else this.removeDl([id]); }, open: () => this.go('podcast', t.pod.id) }; });
    const allShows = PODCASTS.filter((p) => !s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, follow: () => { this.setState({ subs: this.state.subs.concat([p.id]) }); this.say('Following ' + p.t); } }));
    // player extras
    const isPod = !c.station && !!(this.db.T[c.curId] || {}).pod;
    const ns = (x) => ({ ok: x, no: !x });
    return {
      lookText: c.lookText, themeVars: fmThemeVars(s.theme, s.themeCustom), vis, visPrev, visOptsFull, lyrLine, lyrNext, hasLyrLine: !!lyrLine, noLyrLine: !lyrLine,
      visScopes: seg([['all', 'Everywhere'], ['album', 'This album'], ['song', 'This song']], scope, (k) => this.setState({ visScope: k })),
      npFullOn: s.npFull, openFull: () => this.setState({ npFull: true }), closeFull: () => this.setState({ npFull: false }), npAlbumLine: c.np.album || '', visOff: vis.off, visOnFull: !vis.off,
      visDefault: VISUALS.map((v) => ({ t: v, on: s.visual === v ? 'true' : 'false', bg: s.visual === v ? 'var(--accent)' : 'var(--ctl)', color: s.visual === v ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ visual: v }) })),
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
      dq: s.dq, onDq: (e) => this.setState({ dq: e.target.value }), dTabs: ['Albums', 'Artists', 'Playlists'].map((t) => ({ t, on: s.dTab === t ? 'true' : 'false', bg: s.dTab === t ? 'var(--ink)' : 'transparent', color: s.dTab === t ? 'var(--bg)' : 'var(--ink2)', pick: () => this.setState({ dTab: t }) })),
      dShown, dNone: dShown.length === 0, dOnlyOn: s.dOnly ? 'true' : 'false', dOnlyBg: s.dOnly ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'var(--ctl)', dOnlyColor: s.dOnly ? 'var(--accent-ink)' : 'var(--ink)', toggleDOnly: () => this.setState({ dOnly: !s.dOnly }),
      dSelAll: () => setAllShown(true), dClear: () => setAllShown(false), dCount: dAlN + ' of ' + ALBUMS.length + ' albums · ' + dPlN + (dPlN === 1 ? ' playlist' : ' playlists'), dResult: dShown.length + (dShown.length === 1 ? ' result' : ' results'),
      tryDecoyStart: () => { this.home('decoy'); this.say('This is how FluidMusic opens now. Lock it and type your main PIN to see everything.'); },
      tBio: this.tg('tBio', 'Unlock with Touch ID or Windows Hello'), bioOn: s.tBio, bioSel: sel(['Full library', 'Decoy mode'], s.bioOpens), onBioOpens: (e) => this.setState({ bioOpens: e.target.value }), decoyOn: s.tDecoy,
      tPrivate: this.tg('tPrivate', 'Private session'), tOffline: this.tg('tOffline', 'Offline mode'), tRouteLookups: this.tg('tRouteLookups', 'Route lookups through my server'), privateOn: s.tPrivate,
      netLog: s.netLog.map((x) => ({ ...x })), noLog: !s.netLog.length, clearLog: () => this.setState({ netLog: [] }),
      exportData: () => this.say('Saved fluidmusic-export.zip: likes, playlists, history and settings as open JSON and M3U files'),
      wipeHistory: () => this.say('Play history and Rewind data deleted on this computer and on your servers'),
      // lock
      pinBoxes: [0, 1, 2, 3].map((i) => ({ dot: i < s.pin.length ? 'block' : 'none', bd: s.pinErr ? '#FF6961' : i === s.pin.length ? '#FFFFFF' : 'color-mix(in srgb, var(--ink) 22%, transparent)', bg: i < s.pin.length ? 'color-mix(in srgb, var(--ink) 14%, transparent)' : 'color-mix(in srgb, var(--ink) 6%, transparent)' })),
      keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => ({ k, press: () => this.pinKey(k) })), key0: () => this.pinKey('0'), keyDel: () => this.setState({ pin: s.pin.slice(0, -1), pinErr: false }),
      bioLabel: 'Touch ID', noBio: !s.tBio, lockTitle: decoy ? 'FluidMusic' : 'FluidMusic is locked',
      // connection
      connOpts: seg([['direct', 'Direct'], ['tor', 'Tor'], ['vpn', 'VPN'], ['proxy', 'SOCKS5 proxy']], s.conn, (k) => { this.setState({ conn: k, vpnUp: 'off' }); if (k === 'tor') this.say('Connecting through Tor'); }), connDesc,
      cTor: s.conn === 'tor', cVpn: s.conn === 'vpn', cProxy: s.conn === 'proxy', cAny: s.conn !== 'direct', tBridges: this.tg('tBridges', 'Use bridges'), bridgesOn: s.tBridges, bridges: s.bridges, onBridges: (e) => this.setState({ bridges: e.target.value }),
      torStatus: torUp ? 'Connected to the Tor network · server reached at its onion address' : 'Not connected', torDot: torUp ? '#30D158' : 'var(--muted)',
      vpnPresets: VPN_PRESETS.map((v) => ({ n: v.n, k: v.k, on: s.vpnSel === v.id ? 'true' : 'false', bd: s.vpnSel === v.id ? 'var(--accent)' : 'var(--line)', bg: s.vpnSel === v.id ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'var(--card)', i: v.manual ? (v.manual === 'wg' ? 'WG' : 'OV') : v.n[0], pick: () => this.setState({ vpnSel: v.id, vpnUp: 'off' }) })),
      vpnName: vp.n, vpnFields, vpnManual: !!vp.manual, vpnIsWg: vp.manual === 'wg', vpnIsOvpn: vp.manual === 'ovpn', hasLocs: !!locs, locOpts: (locs || []).map((o) => ({ o, sel: o === vpnLoc })),
      onLoc: (e) => this.setState({ vpnF: { ...s.vpnF, [vp.id]: { ...F, loc: e.target.value } } }),
      importConf: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; f.text().then((txt) => { const m = {}; const map = { privatekey: 'priv', address: 'addr', dns: 'dns', publickey: 'pub', presharedkey: 'psk', endpoint: 'end', allowedips: 'ips', persistentkeepalive: 'ka', remote: 'host' }; txt.split(/\r?\n/).forEach((line) => { const mm = line.match(/^\s*([A-Za-z]+)\s*[= ]\s*(.+?)\s*$/); if (mm && map[mm[1].toLowerCase()]) { if (mm[1].toLowerCase() === 'remote') { const [h, pt, pr] = mm[2].split(/\s+/); m.host = h; if (pt) m.port = pt; if (pr) m.proto = pr.toUpperCase(); } else m[map[mm[1].toLowerCase()]] = mm[2]; } }); const n = Object.keys(m).length; this.setState({ vpnF: { ...this.state.vpnF, [vp.id]: { ...(this.state.vpnF[vp.id] || {}), ...m } } }); this.say(n ? 'Imported ' + n + ' settings from ' + f.name : 'No settings found in ' + f.name); }); e.target.value = ''; },
      vpnBtn: s.vpnUp === 'on' ? 'Disconnect' : s.vpnUp === 'busy' ? 'Connecting' : 'Connect', vpnBtnBg: s.vpnUp === 'on' ? 'var(--ctl)' : 'var(--accent)',
      vpnStatus: s.vpnUp === 'on' ? 'Connected · ' + vp.n + (locs ? ' · ' + vpnLoc : '') + ' · only FluidMusic uses it' : s.vpnUp === 'busy' ? 'Connecting' : ready ? 'Ready to connect' : 'Fill in the details above', vpnDot: s.vpnUp === 'on' ? '#30D158' : s.vpnUp === 'busy' ? '#FF9F0A' : 'var(--muted)',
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
      verifyText: { idle: 'Verify this build', busy: 'Checking', done: 'Matches the published source' }[s.verify], verifyColor: s.verify === 'done' ? '#30D158' : 'var(--ink)',
      verify: () => { this.setState({ verify: 'busy' }); this.log('github.com', 'Downloaded the build checksum'); this.to6 = setTimeout(() => this.setState({ verify: 'done' }), 1400); }
    };
  }


    snapK(keys) { const o = {}; keys.forEach((k) => { o[k] = this.state[k]; }); return o; }
  people() { return this.state.people || []; }
  pbg(n) { const p = this.people().find((x) => x.n === n); return p ? this.avBg(p.bg, p.img) : '#3A3A44'; }
  avBg(bg, img) { return img ? 'url(' + img + ') center / cover no-repeat, ' + bg : bg; }
  pi(n) { const p = this.people().find((x) => x.n === n); return p && p.img ? '' : (n || '?')[0]; }
  suPhoto(e) { const f = e && e.target && e.target.files && e.target.files[0]; if (!f) return; if (!/^image\//.test(f.type)) { this.say('Pick an image file'); return; }
    const r = new FileReader(); r.onload = () => { const im = new Image(); im.onload = () => { this.setState({ crop: { src: r.result, iw: im.width, ih: im.height, z: 1, x: 0, y: 0 } }); }; im.onerror = () => this.say('That image could not be opened'); im.src = r.result; }; r.readAsDataURL(f); if (e.target) e.target.value = ''; }
  cropDemo() { const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 800; const g = cv.getContext('2d'); const gr = g.createLinearGradient(0, 0, 1200, 800); gr.addColorStop(0, '#FF9F0A'); gr.addColorStop(.5, '#FF375F'); gr.addColorStop(1, '#5D5BE5'); g.fillStyle = gr; g.fillRect(0, 0, 1200, 800); g.fillStyle = 'color-mix(in srgb, var(--ink) 85%, transparent)'; g.beginPath(); g.arc(700, 360, 170, 0, 7); g.fill(); g.fillStyle = '#1C1C1E'; g.beginPath(); g.arc(640, 330, 22, 0, 7); g.arc(760, 330, 22, 0, 7); g.fill(); g.lineWidth = 14; g.strokeStyle = '#1C1C1E'; g.beginPath(); g.arc(700, 400, 70, 0.2, Math.PI - 0.2); g.stroke(); this.setState({ crop: { src: cv.toDataURL('image/jpeg', .9), iw: 1200, ih: 800, z: 1, x: 0, y: 0 } }); }
  pdef(n) { return { sec: { lockKind: 'PIN', pin1: '', tPin: false, tDecoy: false, decoyPin: '', tDecoyStart: false, decoyAl: { juniper: true, quiet: true }, decoyPl: { focus: true }, tBio: false, bioOpens: 'Full library' }, real: { ...FM_SET_DEFAULT }, decoy: null }; }
  suStart(mode) { const s = this.state; const n = this.people().length; this.setState({ setup: mode === 'edit' ? { mode, step: 'name', name: s.profile, bg: (this.people().find((x) => x.n === s.profile) || {}).bg || FM_COLORS[0], img: (this.people().find((x) => x.n === s.profile) || {}).img || '', pin: '', orig: s.profile } : { mode, step: 'name', name: '', bg: FM_COLORS[n % FM_COLORS.length], pin: '' }, whoPick: false, avatar: false, menu: null }); }
  suNext() { const s = this.state; const u = s.setup; if (!u) return; const name = (u.name || '').trim();
    if (u.step === 'name') { if (!name) { this.say('Type a name first'); return; } if (this.people().some((p) => p.n.toLowerCase() === name.toLowerCase() && p.n !== u.orig)) { this.say('Someone on this device already uses that name'); return; }
      if (u.mode === 'edit') { this.renameP(u.orig, name, u.bg, u.img || ''); this.setState({ setup: null }); this.say('Profile saved'); return; }
      this.setState({ setup: { ...u, name, step: 'pin' } }); return; }
    if (u.step === 'music') { this.suFinish(u.pin || ''); return; }
    if (u.pin && this.pshort(u.pin, u.kind)) { this.say(this.pshort(u.pin, u.kind)); return; }
    if (u.mode === 'first') { this.setState({ setup: { ...u, step: 'music' }, mfPerm: 'ask', mf: [] }); return; } this.suFinish(u.pin || ''); }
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
    const item = (id, n, sub, ic, x) => { all[id] = n; const on = out === id; return { id, n, sub, ic, on: on ? 'true' : 'false', color: on ? 'var(--accent-ink)' : 'var(--ink)', subColor: on ? 'var(--accent-ink)' : 'var(--muted)', check: on, op: x && x.off ? '.45' : '1', pick: () => { if (x && x.off) { this.say(n + ' is offline. Open FluidMusic on it first.'); return; } this.setState({ outDev: id, outOpen: false }); this.say(id === 'this' ? 'Playing on ' + selfName.toLowerCase() : x && x.fm ? 'Now playing on ' + n + '. This ' + (dev === 'TV' ? 'TV' : dev) + ' is the remote.' : 'Playing on ' + n); } }; };
    const groups = [{ h: 'This device', items: [item('this', selfName, dev === 'TV' ? 'TV speakers or whatever is plugged in' : dev === 'computer' ? 'Speakers or headphones plugged in here' : 'Speaker or headphones plugged in here', IC[dev] || IC.computer)] },
      { h: 'Bluetooth', items: paired.map((k) => item(k, BT[k].n, BT[k].sub, BT[k].ic)) },
      { h: 'Speakers on your Wi-Fi', items: NET.map((d) => item(d.id, d.n, d.sub, d.ic)) },
      { h: 'FluidMusic on your server', items: FMD.map((d) => item(d.id, d.n, d.off ? 'Offline · last seen Nov 30' : 'Plays straight from your server', d.ic, { fm: true, off: d.off })) }];
    const isBt = out.startsWith('bt'); const remote = out !== 'this'; const name = all[out] || selfName; const scanning = !!s.btScan;
    return { outGroups: groups, outOn: !!s.outOpen, openOut: () => this.setState({ outOpen: !this.state.outOpen }), closeOut: () => this.setState({ outOpen: false, btScan: false }), outName: name, outRemote: remote, outLocal: !remote,
      outBar: 'Playing on ' + name, outIc: (groups.flatMap((g) => g.items).find((i) => i.id === out) || {}).ic || IC.computer, outBtn: remote ? 'var(--accent-ink)' : 'var(--ink2)', outBtnBg: remote ? 'color-mix(in srgb, var(--accent) 28%, transparent)' : 'transparent',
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
    const chip = (t, on, go) => ({ t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--ctl)', color: on ? '#FFFFFF' : 'var(--ink)', go });
    // profiles
    const who = this.people().map((p) => { const sec = this.pget(p.n).sec; return { n: p.n, i: this.pi(p.n), bg: this.pbg(p.n), cur: s.profile === p.n && !s.locked, sub: s.profile === p.n && !s.locked ? 'Using now' : sec.tPin ? (sec.lockKind === 'Password' ? 'Password' : 'PIN') : 'No lock', pick: () => this.pickWho(p.n) }; });
    const meP = { n: s.profile, bg: this.pbg(s.profile) }; const lockN = s.lockFor || s.profile || ''; const lockP = { n: lockN, bg: this.pbg(lockN) }; const lockSec = this.pget(lockN).sec;
    // servers full screen
    const q = (s.srvQ || '').toLowerCase(); const sf = s.srvFilt || 'All';
    const allSrv = s.servers.map((x) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), tag: x.main ? 'Main' : 'Backup', tagBg: x.main ? 'var(--accent)' : 'var(--line2)', dot: s.tOffline ? 'var(--muted)' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961',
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
        tSkip: { aria: d.skip ? 'true' : 'false', bg: d.skip ? '#30D158' : 'var(--line2)', left: d.skip ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('skip', !d.skip) },
        tWifiB: { aria: d.wifi ? 'true' : 'false', bg: d.wifi ? '#30D158' : 'var(--line2)', left: d.wifi ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('wifi', !d.wifi) },
        tChg: { aria: d.chg ? 'true' : 'false', bg: d.chg ? '#30D158' : 'var(--line2)', left: d.chg ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('chg', !d.chg) },
        now: () => { upd('last', 'just now'); upd('ok', true); this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Uploaded an encrypted backup (38 MB)'); this.setState({ bk: { ...this.state.bk, hist: [{ at: 'Just now', dest: d.n, size: '38 MB', ok: true, note: 'Encrypted · zstd' }].concat(this.state.bk.hist) } }); this.say('Backed up to ' + d.n); },
        test: () => { this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Tested a backup destination'); this.say(d.n + ': connected, can write, ' + (d.type === 'local' ? '412 GB free' : 'bucket found')); },
        remove: () => { this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.filter((y) => y.id !== d.id) }, bkEdit: null }); this.say(d.n + ' removed. Backups already there stay where they are.'); } }; });
    const T0 = BK_TYPES.find((t) => t.id === s.bkType) || null; const bf = s.bkForm || {};
    const bkGroups = ['On this device', 'S3 storage', 'Cloud drives', 'Your own server'].map((g) => ({ g, items: BK_TYPES.filter((t) => t.g === g && (!t.apple || dev !== 'tv')).map((t) => ({ n: t.n, on: s.bkType === t.id ? 'true' : 'false', bd: s.bkType === t.id ? 'var(--accent)' : 'var(--line)', pick: () => this.setState({ bkType: t.id, bkForm: { n: t.n }, bkTest: 'idle' }) })) }));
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
    const pq = (s.pq || '').toLowerCase(); const cmdRows = cmds.filter(([t]) => !pq || t.toLowerCase().includes(pq)).map(([t, f], i) => ({ t, bg: i === 0 ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'transparent', run: () => { this.setState({ palette: false, pq: '' }); f(); } }));
    const scope = (k) => k === 'me' ? 'Only for ' + s.profile + (decoy ? ' (decoy mode)' : '') + ' on this ' + dev : k === 'dev' ? 'For everyone on this ' + dev : 'For everyone, on every device. Syncs to your servers.';
    return {
      themeVars: fmVars(s.theme, s.themeCustom, s.appear), appearOpts: chip, appear: s.appear,
      appearSeg: ['Dark', 'Light', 'Match system'].map((t) => ({ t, on: s.appear === t ? 'true' : 'false', bg: s.appear === t ? 'var(--accent)' : 'transparent', color: s.appear === t ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ appear: t }) })), lightNote: s.appear !== 'Dark' ? 'In light mode, a theme sets the accent color.' : '',
      // profiles
      whoOn: !!s.whoPick && !s.setup, whoList: who, openWho: () => this.setState({ whoPick: true, avatar: false }), closeWho: () => this.setState({ whoPick: false }), whoCanClose: !s.locked && !!s.profile, addProfile: () => this.suStart('add'), editProfile: () => this.suStart('edit'),
      ...(() => { const u = s.setup || {}; const first = u.mode === 'first'; return { suOn: !!s.setup, suName: u.name || '', onSuName: (e) => this.setState({ setup: { ...this.state.setup, name: e.target.value.slice(0, 20) } }),
        suColors: FM_COLORS.map((c) => ({ c, on: u.bg === c ? 'true' : 'false', ring: u.bg === c ? '3px solid #FFFFFF' : 'none', label: 'Color ' + c, pick: () => this.setState({ setup: { ...this.state.setup, bg: c } }) })),
        suStepName: u.step === 'name', suStepPin: u.step === 'pin', suPin: u.pin || '', onSuPin: (e) => this.setState({ setup: { ...this.state.setup, pin: this.pclean(e.target.value, this.state.setup.kind) } }),
        suKinds: ['PIN', 'Password'].map((t) => { const on = (u.kind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ setup: { ...this.state.setup, kind: t, pin: '' } }) }; }),
        suIsPw: u.kind === 'Password', suIsPinKind: u.kind !== 'Password', suPinMode: u.kind === 'Password' ? 'text' : 'numeric', suPinMax: String(this.pmax(u.kind)), suPinPh: u.kind === 'Password' ? 'At least 8 characters' : 'PIN', suPinWidth: u.kind === 'Password' ? '280px' : '200px', suPwCount: (u.pin || '').length + ' / ' + this.pmax(u.kind), suPwShort: u.kind === 'Password' && (u.pin || '').length > 0 && (u.pin || '').length < 8, suPwColor: u.kind !== 'Password' ? 'var(--muted)' : (u.pin || '').length >= 8 ? '#30D158' : 'var(--muted)', suPwHint: u.kind !== 'Password' ? '' : (u.pin || '').length >= 8 ? 'Long enough' : 'At least 8 characters', suCountW: u.kind === 'Password' ? '280px' : '200px',
        suTitle: u.step === 'music' ? 'Where\'s your music?' : first ? 'Welcome to FluidMusic' : u.mode === 'add' ? 'Add a profile' : 'Edit profile', suSub: u.step === 'pin' ? 'A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers and symbols. You can change it later in Settings.' : first ? 'What should we call you? Each person who uses this ' + dev + ' gets their own profile, with their own likes, settings and PIN.' : u.mode === 'add' ? 'Who else listens on this ' + dev + '?' : 'Change the name or color.',
        suPinTitle: 'Add a PIN or password?', suInitial: u.img ? '' : ((u.name || '').trim()[0] || '?').toUpperCase(), suBg: this.avBg(u.bg || 'var(--accent)', u.img), onSuPhoto: (e) => this.suPhoto(e), suHasPhoto: !!u.img, suPhotoText: u.img ? 'Change photo' : 'Add a photo', suNoPhoto: () => this.setState({ setup: { ...this.state.setup, img: '' } }),
        suPics: ALBUMS.slice(0, 6).map((a) => ({ bg: 'url(' + a.img + ') center / cover no-repeat', label: 'Use the ' + a.t + ' cover', on: u.img === a.img ? 'true' : 'false', ring: u.img === a.img ? '3px solid #FFFFFF' : 'none', pick: () => this.setState({ setup: { ...this.state.setup, img: a.img } }) })),
        suNextText: u.step === 'music' ? 'Finish' : u.step === 'pin' ? (u.pin ? (first ? 'Continue' : 'Finish') : 'Skip for now') : u.mode === 'edit' ? 'Save' : 'Continue', suNext: () => this.suNext(),
        suCanBack: u.step === 'pin' || u.step === 'music' || !first, suBackText: u.step === 'pin' || u.step === 'music' ? 'Back' : 'Cancel', suBack: () => u.step === 'music' ? this.setState({ setup: { ...u, step: 'pin' } }) : u.step === 'pin' ? this.setState({ setup: { ...u, step: 'name', pin: '' } }) : this.setState({ setup: null, whoPick: u.mode === 'add' && !s.profile }),
        suIsEdit: u.mode === 'edit', suRemove: () => this.removeP(u.orig), suRemoveText: 'Remove ' + (u.orig || '') + ' from this ' + dev, suNameKey: (e) => { if (e.key === 'Enter') this.suNext(); } }; })(),
      previewOn: !!s.preview, previewDecoy: () => this.previewDecoy(), exitPreview: () => this.exitPreview(), canPreview: !decoy,
      ...this.shufVals(s), ...this.outVals(s), ...this.plugVals(s), ...this.mfVals(s), ...this.cropVals(s, this.dev() === 'phone' ? 300 : 320), suStepMusic: (s.setup || {}).step === 'music', mixes: this.mixList(c.visIds || []).map((m) => ({ ...m, play: () => this.playAny(m.ids), open: () => this.playAny(m.ids) })), newFinds: this.newToYou().map((x) => ({ ...x, play: () => this.playAny([x.id]) })), hasMixes: !decoy && this.mixList(c.visIds || []).length > 0, hasFinds: !decoy && this.discOn() && this.newToYou().length > 0,
      tDisc: this.tg ? this.tg('tDisc', 'Suggest new music') : null, tDiscFree: this.tg ? this.tg('discFree', 'Only free and Creative Commons songs') : null, discLevelOpts: sel(['Familiar', 'Balanced', 'Adventurous'], s.discLevel || 'Balanced'), onDiscLevel: (e) => this.setState({ discLevel: e.target.value }),
      discSeg: ['Familiar', 'Balanced', 'Adventurous'].map((t) => ({ t, on: (s.discLevel || 'Balanced') === t ? 'true' : 'false', bg: (s.discLevel || 'Balanced') === t ? 'var(--accent)' : 'transparent', color: (s.discLevel || 'Balanced') === t ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ discLevel: t }) })),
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
      lockKinds: ['PIN', 'Password'].map((t) => { const on = (s.lockKind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setKind(t) }; }),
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
      bkEnc: { aria: B0.enc ? 'true' : 'false', bg: B0.enc ? '#30D158' : 'var(--line2)', left: B0.enc ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => { this.setState({ bk: { ...B0, enc: !B0.enc } }); this.say(B0.enc ? 'Backups will not be encrypted. Anyone who gets the file can read it.' : 'Backups are encrypted again'); } },
      bkMedia: { aria: B0.media ? 'true' : 'false', bg: B0.media ? '#30D158' : 'var(--line2)', left: B0.media ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => this.setState({ bk: { ...B0, media: !B0.media } }) },
      bkEncText: B0.enc ? 'On · XChaCha20-Poly1305 · key kept in this ' + dev + '’s secure storage' : 'Off · backups can be read by anyone who has the file', bkEncColor: B0.enc ? 'var(--muted)' : '#FF9F0A',
      bkStatus: dests.length ? 'Last backup ' + (B0.dests[0].last || 'never') + ' · next ' + (B0.dests[0].next || 'soon') : 'No backups yet', bkNoteDev: dev !== 'computer' ? 'On iPhone and iPad, iOS picks the exact moment a background backup runs, so it can be a little late. Android runs it on time.' : 'FluidMusic quits when you close its window. If a backup was due while it was closed, it runs as soon as you open the app.',
      bkAddOn: !!s.bkAdd, openBkAdd: () => this.setState({ bkAdd: true, bkType: null, bkForm: {}, bkTest: 'idle' }), closeBkAdd: () => this.setState({ bkAdd: false }), bkGroups, bkTypeOn: !!T0, bkTypeName: T0 ? T0.n : '', bkFields, bkOauth: !!(T0 && T0.oauth), bkSignedIn: !!bf.signed,
      bkSign: () => { this.setState({ bkForm: { ...bf, signed: true } }); this.say('Signed in. FluidMusic can only see its own folder.'); }, bkName: bf.n || '', onBkName: (e) => this.setState({ bkForm: { ...this.state.bkForm, n: e.target.value } }),
      bkTestText: { idle: 'Test connection', busy: 'Testing', ok: 'Connected · can write', bad: 'Could not connect' }[s.bkTest || 'idle'], bkTestColor: s.bkTest === 'ok' ? '#30D158' : s.bkTest === 'bad' ? '#FF6961' : 'var(--ink)',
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
      updChan: ['Stable', 'Beta'].map((t) => ({ t, on: s.updChan === t ? 'true' : 'false', bg: s.updChan === t ? 'var(--accent)' : 'transparent', color: s.updChan === t ? '#FFFFFF' : 'var(--ink)', pick: () => { this.setState({ updChan: t }); if (t === 'Beta') this.say('Beta builds come from GitHub pre-releases. They can have bugs.'); } })),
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
      sysPickOn: !!s.sysPick, sysPickTitle: dev !== 'computer' ? 'Choose a location' : 'Choose a folder', sysPickDirs: [dev === 'tablet' ? 'On My iPad' : 'On My iPhone', 'iCloud Drive', 'Downloads', 'USB drive · SANDISK', 'Nextcloud'].map((n) => ({ n, go: () => { const t = this.state.sysPick; this.setState({ sysPick: null }); this.dirDone(t, n); } })), openSysPick: (t) => this.setState({ sysPick: t }), closeSysPick: () => this.setState({ sysPick: null }), rootH: '100%', rootMinH: '0', syncOpenNote: dev === 'tablet' ? 'The tablet pauses FluidMusic when you leave it, so it only syncs while the app is open. Your servers keep copying to each other on their own.' : "FluidMusic quits when you close its window, so this computer only syncs while it's open. Your servers keep copying to each other on their own."
    };
  }
  scopeVals(s) { if (!s.stab) return {}; const k = { playback: 'me', appearance: 'me', downloads: 'me', services: 'me', privacy: 'me', library: 'dev', connection: 'dev', about: 'dev', metadata: 'all', sync: 'all', backups: 'all' }[s.stab] || 'me'; const meP = { bg: this.pbg(s.profile) };
    const dev = this.dev(); return { scopeText: k === 'me' ? 'These settings are only for ' + s.profile + (s.mode === 'decoy' ? ' in this mode' : '') + ' on this ' + dev + '.' : k === 'dev' ? 'These settings are for everyone who uses this ' + dev + '.' : 'These settings are shared by everyone on every device, because they keep your data safe.', scopeBg: k === 'me' ? meP.bg : k === 'dev' ? '#3A3A44' : '#30D158', scopeIc: k === 'me' ? (s.profile || '?')[0] : k === 'dev' ? '•' : '✓' }; }
  checkUpd2() { this.setState({ updSt: 'checking' }); this.log('api.github.com', 'Checked for updates (no personal data sent)'); this.to11 = setTimeout(() => this.setState({ updSt: this.state.ver === '0.10.0' ? 'none' : 'avail', updLast: 'just now', updDlg: this.state.ver === '0.10.0' ? null : 'avail' }), 900); }
  copyDiag() { const s = this.state; const txt = 'FluidMusic ' + s.ver + ' · ' + this.dev() + '\nServers: ' + s.servers.length + ' (' + s.servers.filter((x) => x.st === 'ok').length + ' online)\nConnection: ' + this.connLabel() + '\nSync: ' + s.syncEvery + '\nBackups: ' + s.bk.dests.length + ' destinations\nNo names, addresses, keys or library contents are included.';
    try { navigator.clipboard.writeText(txt); } catch (e) {} this.say('Diagnostics copied. Names, addresses and keys are left out.'); }
  plugSt() { return this.state.plugs || {}; }
  plugGet(p) { const o = this.plugSt()[p.id] || {}; return { inst: o.inst !== undefined ? o.inst : p.inst, on: o.on !== undefined ? o.on : p.on, crash: o.crash !== undefined ? o.crash : (p.crash || 0), open: !!o.open }; }
  plugSet(id, patch) { const st = this.plugSt(); this.setState({ plugs: { ...st, [id]: { ...(st[id] || {}), ...patch } } }); }
  plugVals(s) {
    const TOG = (on) => ({ aria: on ? 'true' : 'false', tbg: on ? 'var(--accent)' : 'var(--line2)', left: on ? '21px' : '3px', pleft: on ? '22px' : '2px' });
    const row = (p) => { const g = this.plugGet(p); const dead = g.crash >= 3; const live = g.on && !dead;
      return { ...p, ...TOG(live), i: p.side ? '?' : p.n[0], revText: p.rev ? 'Reviewed' : 'Not reviewed', revColor: p.rev ? '#30D158' : '#FFB340', revBd: p.rev ? 'rgba(48,209,88,.4)' : 'rgba(255,179,64,.45)',
        st: dead ? 'Stopped after crashing 3 times. Music kept playing.' : live ? 'Running in its sandbox' : 'Off', stColor: dead ? '#FF6961' : live ? '#30D158' : 'var(--muted)', dead, notDead: !dead,
        errText: dead ? 'Last error: ' + (p.err || 'stopped responding') : '', open: g.open, chev: g.open ? 'rotate(180deg)' : 'none', isImport: p.id === 'links' && live,
        toggleOpen: () => this.plugSet(p.id, { open: !g.open }),
        flip: () => { if (dead) { this.plugSet(p.id, { crash: 0, on: true }); this.say(p.n + ' is running again. If it crashes 3 more times it turns off.'); return; } this.plugSet(p.id, { on: !g.on }); this.say(p.n + (g.on ? ' turned off' : ' turned on')); },
        retry: () => { this.plugSet(p.id, { crash: 0, on: true }); this.say(p.n + ' is running again. If it crashes 3 more times it turns off.'); },
        remove: () => { this.plugSet(p.id, { inst: false, on: false, open: false }); this.say(p.n + ' removed. Its settings and sign-in were deleted.'); },
        install: () => this.setState({ plugAsk: p.id, plugCat: false, plugWarn: false }) }; };
    const all = PLUG_ALL.map(row); const inst = all.filter((p) => this.plugGet(p).inst); const KO = { Import: 0, Source: 1, Store: 2 }; const cat = all.filter((p) => !this.plugGet(p).inst && !p.side).sort((a, b) => (KO[a.kind] ?? 3) - (KO[b.kind] ?? 3));
    const ask = s.plugAsk ? all.find((p) => p.id === s.plugAsk) : null;
    const st = s.impStage || 'idle'; const url = s.impUrl || '';
    const srcOf = (u) => /youtu/i.test(u) ? 'YouTube' : /spotify/i.test(u) ? 'Spotify' : /deezer/i.test(u) ? 'Deezer' : /apple/i.test(u) ? 'Apple Music' : /soundcloud/i.test(u) ? 'SoundCloud' : 'that page';
    const libRows = ALBUMS.slice(0, 3).flatMap((a) => a.tr.slice(0, 2).map((t) => ({ t, a: a.ar, w: 'In your library', c: '#30D158' })));
    const freeRows = IMPORT_FREE.map((x) => ({ ...x, c: 'var(--accent-ink)' })); const missRows = IMPORT_MISS.map((x) => ({ ...x, w: 'Not found · goes to Wishlist', c: 'var(--muted)' }));
    const dlFree = s.impFree !== false;
    return {
      plugRows: inst, plugCatRows: cat, plugCatEmpty: cat.length === 0, plugCount: inst.length + ' installed',
      plugCatOn: !!s.plugCat, openPlugCat: () => this.setState({ plugCat: true }), closePlugCat: () => this.setState({ plugCat: false }),
      plugWarnOn: !!s.plugWarn, openPlugWarn: () => this.setState({ plugWarn: true, plugCat: false }), closePlugWarn: () => this.setState({ plugWarn: false }),
      plugPickFile: () => this.setState({ plugWarn: false, plugAsk: 'side' }),
      plugAskOn: !!ask, plugAsk: ask || { n: '', perms: [], by: '', k: '' }, plugAskSide: !!(ask && ask.side), plugAskRev: !!(ask && ask.rev),
      closePlugAsk: () => this.setState({ plugAsk: null }),
      plugAllow: () => { if (!ask) return; this.plugSet(ask.id, { inst: true, on: true, crash: 0 }); this.setState({ plugAsk: null }); this.say(ask.n + ' installed and running in its sandbox'); },
      impOn: !!s.impOpen, openImport: () => this.setState({ impOpen: true, impStage: 'idle', impUrl: '' }), closeImport: () => this.setState({ impOpen: false }),
      impUrl: url, onImpUrl: (e) => this.setState({ impUrl: e.target.value }),
      impIdle: st === 'idle', impLoading: st === 'loading', impDone: st === 'done',
      impLook: () => { if (!url.trim()) { this.say('Paste a playlist link first'); return; } this.setState({ impStage: 'loading' }); setTimeout(() => this.setState({ impStage: 'done' }), 900); },
      impDemo: () => this.setState({ impUrl: 'https://www.youtube.com/playlist?list=PL-example-road-trip' }),
      impSrc: srcOf(url), impName: 'Sunday road trip', impSum: libRows.length + ' in your library · ' + freeRows.length + ' free to download · ' + missRows.length + ' not found',
      impRows: libRows.concat(freeRows, missRows), impFreeOn: dlFree, impFree: { ...TOG(dlFree), bg: dlFree ? 'var(--accent)' : 'var(--line2)', label: 'Download the free songs', flip: () => this.setState({ impFree: !dlFree }) },
      impAgain: () => this.setState({ impStage: 'idle', impUrl: '' }),
      impMake: () => { this.setState({ impOpen: false, impStage: 'idle', impUrl: '' }); this.say('Made "Sunday road trip" with ' + libRows.length + ' songs.' + (dlFree ? ' ' + freeRows.length + ' free songs are downloading.' : '') + ' ' + missRows.length + ' went to your Wishlist.'); }
    };
  }
  cropGeom(c, V) { const base = V / Math.min(c.iw, c.ih); const w = c.iw * base * c.z, h = c.ih * base * c.z; const mx = (w - V) / 2, my = (h - V) / 2; const x = Math.max(-mx, Math.min(mx, c.x)), y = Math.max(-my, Math.min(my, c.y)); return { w, h, x, y, bx: (V - w) / 2 + x, by: (V - h) / 2 + y }; }
  cropVals(s, V) { const c = s.crop; if (!c) return { cropOn: false, crop: { bg: '', bsize: '', bpos: '', zoom: '1', zoomText: '', pv: '' }, cropTry: () => this.cropDemo() };
    const g = this.cropGeom(c, V); const ptr = this._cp || (this._cp = {});
    const setZ = (z) => { z = Math.max(1, Math.min(4, z)); this.setState({ crop: { ...this.state.crop, z } }); };
    return { cropOn: true, crop: { bg: 'url(' + c.src + ')', bsize: g.w + 'px ' + g.h + 'px', bpos: g.bx + 'px ' + g.by + 'px', zoom: String(c.z), zoomText: Math.round(c.z * 100) + '%', pv: 'url(' + c.src + ') ' + (g.bx / V * 100 * 0 + (g.bx * 64 / V)) + 'px ' + (g.by * 64 / V) + 'px / ' + (g.w * 64 / V) + 'px ' + (g.h * 64 / V) + 'px no-repeat' },
      cropDown: (e) => { ptr[e.pointerId] = { x: e.clientX, y: e.clientY }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {} },
      cropMove: (e) => { const p = ptr[e.pointerId]; if (!p) return; const ids = Object.keys(ptr); const cc = this.state.crop; if (!cc) return;
        if (ids.length >= 2) { const [a, b] = ids.map((k) => ptr[k]); const d0 = Math.hypot(a.x - b.x, a.y - b.y); p.x = e.clientX; p.y = e.clientY; const d1 = Math.hypot(a.x - b.x, a.y - b.y); if (d0 > 0) setZ(cc.z * d1 / d0); return; }
        const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; const gg = this.cropGeom(cc, V); this.setState({ crop: { ...cc, x: gg.x + dx, y: gg.y + dy } }); },
      cropUp: (e) => { delete ptr[e.pointerId]; },
      cropWheel: (e) => { e.preventDefault && e.preventDefault(); setZ(this.state.crop.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); },
      onCropZoom: (e) => setZ(parseFloat(e.target.value)), cropIn: () => setZ(c.z + 0.25), cropOut: () => setZ(c.z - 0.25),
      cropReset: () => this.setState({ crop: { ...c, z: 1, x: 0, y: 0 } }), cropCancel: () => { this._cp = {}; this.setState({ crop: null }); },
      cropSave: () => { const cc = this.state.crop; const im = new Image(); im.onload = () => { const S = 256, gg = this.cropGeom(cc, V), k = S / V; const cv = document.createElement('canvas'); cv.width = S; cv.height = S; cv.getContext('2d').drawImage(im, gg.bx * k, gg.by * k, gg.w * k, gg.h * k); this._cp = {}; this.setState({ crop: null, setup: { ...this.state.setup, img: cv.toDataURL('image/jpeg', 0.88) } }); this.say('Photo set'); }; im.src = cc.src; },
      cropTry: () => this.cropDemo() };
  }
  mfVals(s) { const ph = this.dev() === 'phone'; const perm = s.mfPerm || 'ok';
    const DEF = ph ? [{ p: 'Music', st: 'songs', n: 1284 }, { p: 'Download', st: 'empty' }, { p: 'SD card/Music', st: 'noaccess' }] : [{ p: '~/Music', st: 'songs', n: 4212 }, { p: '~/Downloads', st: 'empty' }, { p: '/Volumes/Archive/Lossless', st: 'noaccess' }];
    const list = s.mf && s.mf.length ? s.mf : (perm === 'ok' && !s.mf ? DEF : (s.mf || []));
    const ST = { songs: ['#30D158', 'M9 18V5l11-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'], empty: ['var(--muted)', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'], reading: ['#64D2FF', 'M12 3a9 9 0 1 0 9 9'], noaccess: ['#FF9F0A', 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4'] };
    const label = (f) => f.st === 'songs' ? f.n.toLocaleString('en-US') + ' songs' : f.st === 'empty' ? 'No music yet' : f.st === 'reading' ? 'Reading… ' + (f.n || 0).toLocaleString('en-US') + ' songs so far' : 'No access';
    const upd = (p, patch) => this.setState({ mf: (this.state.mf && this.state.mf.length ? this.state.mf : list).map((x) => x.p === p ? { ...x, ...patch } : x) });
    const read = (p, total) => { upd(p, { st: 'reading', n: 0 }); let n = 0; const t = setInterval(() => { n = Math.min(total, n + Math.ceil(total / 6)); if (n >= total) { clearInterval(t); upd(p, { st: total ? 'songs' : 'empty', n: total }); } else upd(p, { st: 'reading', n }); }, 220); };
    const rows = list.map((f) => ({ p: f.p, label: label(f), color: ST[f.st][0], icon: ST[f.st][1], spin: f.st === 'reading' ? 'dSpin 1s linear infinite' : 'none', noAccess: f.st === 'noaccess', canRescan: f.st === 'songs' || f.st === 'empty',
      fix: () => { this.say(ph ? 'Allowed access to ' + f.p : 'Access granted to ' + f.p); read(f.p, ph ? 316 : 8268); }, rescan: () => read(f.p, f.n || 0), remove: () => this.setState({ mf: list.filter((x) => x.p !== f.p) }) }));
    const total = list.reduce((a, f) => a + (f.st === 'songs' || f.st === 'reading' ? (f.n || 0) : 0), 0);
    return { mfAsk: perm === 'ask', mfOk: perm === 'ok', mfRows: rows, mfNone: perm === 'ok' && rows.length === 0, mfTotal: total ? total.toLocaleString('en-US') + ' songs found' : 'No songs yet',
      mfAllow: () => { this.setState({ mfPerm: 'ok', mf: DEF.map((f) => ({ ...f, st: f.st === 'songs' ? 'reading' : f.st, n: 0 })) }); setTimeout(() => read(DEF[0].p, DEF[0].n), 50); },
      mfAdd: () => { const p = ph ? 'USB drive/Music' : '/Volumes/USB/Music'; if (list.some((x) => x.p === p)) { this.say('That folder is already in your library'); return; } this.setState({ mf: list.concat([{ p, st: 'reading', n: 0 }]) }); setTimeout(() => read(p, ph ? 512 : 1930), 50); this.say('Added ' + p); },
      mfServer: () => this.say('You can connect a server any time in Settings, Servers and sync'),
      mfPermTitle: ph ? 'Let FluidMusic see your music' : 'Choose where your music is', mfPermText: ph ? 'FluidMusic needs permission to read music on this phone. It only reads your music folders and never changes your files.' : 'FluidMusic reads your Music folder and any others you add. It never moves or changes your files.', mfAllowText: ph ? 'Allow access' : 'Use my Music folder' };
  }

  alb(id) {
    const s = this.state; const b = ALBUMS.find((a) => a.id === id); const o = s.albumTags[id] || {};
    return { ...b, t: o.t ?? b.t, ar: o.ar ?? b.ar, y: o.y ?? b.y, g: o.g ?? b.g, label: o.label ?? b.label, cat: o.cat ?? b.cat, type: o.type ?? b.type, img: s.covers[id] || b.img, coverSrc: s.covers[id] ? 'Cover changed by you' : 'Embedded in the files · 1400 × 1400 JPEG' };
  }
  trk(id) {
    const s = this.state; const b = this.db.T[id]; if (!b) return null;
    if (b.ext) return { ...b, album: SVC_NAME[b.ext.svc], albumArtist: b.artist, img: b.ext.img, year: '', genre: b.ext.g };
    if (b.pod) return { ...b, album: b.pod.t, albumArtist: b.pod.t, img: b.pod.img, year: '2026', genre: 'Podcast', bpm: '100' };
    const a = this.alb(b.al); const o = s.tags[id] || {};
    return { ...b, a, title: o.title ?? b.title, artist: o.artist ?? a.ar, album: a.t, albumArtist: a.ar, year: o.year ?? String(a.y), genre: o.genre ?? a.g, composer: o.composer ?? b.composer, trackNo: o.trackNo ?? ((b.i + 1) + '/' + a.tr.length), disc: o.disc ?? '1/1', bpm: o.bpm ?? String(b.bpm), comment: o.comment ?? '', img: s.tcovers[id] || a.img };
  }
  visAlbums() { const s = this.state; return s.mode === 'decoy' ? ALBUMS.filter((a) => s.decoyAl[a.id]) : ALBUMS; }
  visIds() { return this.visAlbums().flatMap((a) => a.ids); }
  dlState(id) {
    const s = this.state; const b = this.db.T[id]; if (!b) return 'none'; if (b.ext) return s.saved[id] ? 'done' : 'ext';
    if (b.pod) { const d = s.dl[id]; if (!d) return 'server'; if (d.s === 'done') return 'done'; if (!this.can()) return 'wait'; return d.s; }
    if (ALBUMS.find((a) => a.id === b.al).where === 'local') return 'local';
    const d = s.dl[id]; if (!d) return 'server'; if (d.s === 'done') return 'done'; if (!this.can()) return 'wait'; return d.s;
  }
  liked() { return this.state.likes[this.state.profile] || {}; }
  unlock(v) { this.tryPin(v); }
  unlockOld(v) { const s = this.state; if (v === '1234') this.setState({ locked: false, mode: 'real', pin: '', pinErr: false, route: 'home', hist: [] });
    else if (v === s.decoyPin && s.tDecoy) this.setState({ locked: false, mode: 'decoy', pin: '', pinErr: false, route: 'home', hist: [], panel: null, npFull: false });
    else this.setState({ pin: '', pinErr: true }); }
  pinKey(d) { const s = this.state; if (s.pin.length >= 12) return; this.setState({ pin: s.pin + d, pinErr: false }); }
  cur() { return this.state.queue[this.state.qi]; }
  say(msg) { this.setState({ toast: msg, toastAt: Date.now() }); }
  tick() {
    const s = this.state; const up = {}; let dl = s.dl; let ch = false;
    if (s.playing && !s.radio) {
      const id = this.cur(); const d = this.db.T[id] ? this.db.T[id].dur : 200;
      const step = this.db.T[id] && this.db.T[id].pod ? s.speed : 1;
      if (s.t + step >= d) { this.advance(1, true); }
      else up.t = s.t + step;
      const b = this.db.T[id];
      if (b && !b.ext && s.tAuto && !s.tOffline && this.dlState(id) === 'server') { dl = { ...dl, [id]: { s: 'queued', p: 0, auto: true } }; ch = true; }
    }
    if (this.can()) {
      const keys = Object.keys(dl); const k = keys.find((x) => dl[x].s === 'dl') || keys.find((x) => dl[x].s === 'queued');
      if (k) { const e = { ...dl[k] }; const mb = this.db.T[k].sizeMB; e.p = Math.min(100, e.p + Math.max(8, Math.round(250 / Math.max(mb, 1)))); e.s = e.p >= 100 ? 'done' : 'dl'; dl = { ...dl, [k]: e }; ch = true; }
    }
    if (ch) up.dl = dl;
    if (s.toast && Date.now() - s.toastAt > 3200) up.toast = null;
    if (Object.keys(up).length) this.setState(up);
  }
  advance(dir, auto) {
    const s = this.state;
    if (s.radio) return;
    if (auto && s.repeat === 2) { this.setState({ t: 0 }); return; }
    let qi = s.qi + dir;
    if (dir < 0 && s.t > 3) { this.setState({ t: 0 }); return; }
    if (s.shuffle && dir > 0 && s.queue.length > 1) { qi = (s.qi + 1 + (fmH(String(s.t) + s.qi) % (s.queue.length - 1))) % s.queue.length; }
    if (qi >= s.queue.length) { if (s.repeat === 1) qi = 0; else { const pool = this.visIds(); this.setState({ queue: s.queue.concat(pool.slice(0, 6)), qi, t: 0 }); return; } }
    if (qi < 0) qi = 0;
    this.setState({ qi, t: 0 });
  }
  playList(ids, i, shuffle) { if (!ids.length) return; if (this.state.tOffline) { const ok = ids.filter((id) => ['done', 'local'].includes(this.dlState(id))); if (!ok.length) { this.say('Offline mode is on. Only downloaded songs play.'); return; } if (!ok.includes(ids[i || 0])) { this.say('Skipping songs that are not downloaded'); ids = ok; i = 0; } } this.setState({ queue: ids.slice(), qi: i || 0, t: 0, playing: true, radio: null, menu: null, shuffle: shuffle ? true : this.state.shuffle }); }
  go(route, arg) {
    const s = this.state; if (s.route === route && s.arg === arg) return;
    this.setState({ filtOpen: false, route, arg, hist: s.hist.concat([{ route: s.route, arg: s.arg }]).slice(-30), fwdStack: [], menu: null, avatar: false });
  }
  openInfo(id, tab) { this.setState({ panel: 'info', infoId: id, itab: tab || 'details', draft: null, mb: null, menu: null }); }
  openAlbumInfo(id) { this.setState({ panel: 'album', infoAl: id, adraft: null, amb: null, menu: null }); }
  queueDl(ids) { const s = this.state; const dl = { ...s.dl }; ids.forEach((id) => { if (this.dlState(id) === 'server') dl[id] = { s: 'queued', p: 0 }; }); this.setState({ dl }); }
  removeDl(ids) { const dl = { ...this.state.dl }; ids.forEach((id) => { delete dl[id]; }); this.setState({ dl }); }
  like(id) { const s = this.state; const m = { ...this.liked() }; if (m[id]) delete m[id]; else m[id] = true; this.setState({ likes: { ...s.likes, [s.profile]: m } }); }
  tg(key, label) { const on = !!this.state[key]; return { on, aria: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--line2)', left: on ? '21px' : '3px', label, flip: () => { this.setState({ [key]: !on }); if (this.onFlip) this.onFlip(key, !on); } }; }
  onFlip(key, on) { this.pinGuard(key, on);  if (key === 'tOffline') this.say(on ? 'Offline mode: nothing leaves this computer' : 'Back online'); if (key === 'tPrivate') this.say(on ? 'Private session: nothing you play is saved to history or Rewind' : 'Private session ended'); if (key === 'tDecoy' && !on) this.setState({ tDecoyStart: false }); }
  chip(list, curVal, onPick) { return list.map((t) => { const on = t === curVal; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--ink)' : 'var(--ctl)', color: on ? 'var(--bg)' : 'var(--ink)', pick: () => onPick(t) }; }); }
  playlists() {
    const liked = Object.keys(this.liked()).filter((id) => this.visIds().includes(id));
    const all = [
      { id: 'liked', t: 'Liked songs', img: B.liked, ids: liked },
      { id: 'late', t: 'Late night drives', img: B.late, ids: ['neon-0','salt-1','neon-4','paper-3','neon-5','salt-4','glass-0'] },
      { id: 'focus', t: 'Focus · no lyrics', img: B.focus, ids: ['quiet-0','quiet-2','brandt-1','quiet-4','brandt-3'] },
      { id: 'repeat', t: 'On repeat', img: B.repeat, ids: ['salt-0','paper-0','neon-2','juniper-0','salt-2'] }
    ];
    if (this.state.mode === 'decoy') return all.filter((p) => p.id === 'focus' || p.id === 'liked').map((p) => ({ ...p, ids: p.ids.filter((id) => this.visIds().includes(id)) }));
    return all;
  }

  row(id, i, ctx, list) {
    const s = this.state; const t = this.trk(id); if (!t) return null;
    const isCur = !s.radio && this.cur() === id; const st = this.dlState(id); const lk = !!this.liked()[id];
    const key = ctx + ':' + id; const d = s.dl[id]; const p = d ? d.p : 0;
    const canDl = !t.ext && (t.pod || (t.a && t.a.where !== 'local'));
    return {
      key, num: ctx === 'album' ? t.i + 1 : i + 1, date: t.date || '', isPod: !!t.pod, podLeft: t.pod ? (s.podPos[id] ? fmT(t.dur - s.podPos[id]) + ' left' : fmT(t.dur)) : '', title: t.title, artist: t.artist, album: t.album, img: t.img, fmt: t.fmt, dur: fmT(t.dur), video: !!t.video,
      isCur, notCur: !isCur, titleColor: isCur ? 'var(--accent-ink)' : 'var(--ink)', bg: s.menu === key ? 'color-mix(in srgb, var(--ink) 8%, transparent)' : 'transparent',
      isDone: st === 'done', isLocal: st === 'local', isServer: st === 'server', isDl: st === 'dl', isWait: st === 'wait', isQueued: st === 'queued',
      stTitle: { done: 'Downloaded', local: 'On this computer', server: 'On your server', dl: 'Downloading ' + p + '%', wait: 'Waiting for Wi-Fi', queued: 'Queued', ext: '' }[st] || '',
      dash: (p / 100 * 56.5).toFixed(1) + ' 56.5',
      heartColor: lk ? '#FF6482' : 'var(--muted)', heartFill: lk ? 'currentColor' : 'none', likeLabel: lk ? 'Remove from liked songs' : 'Like',
      like: () => this.like(id), play: () => this.playList(list, i),
      openAlbum: () => { if (t.pod) this.go('podcast', t.pod.id); else if (t.a) this.go('album', t.al); this.setState({ menu: null }); }, openArtist: () => { this.go('artist', t.artist); this.setState({ menu: null }); },
      more: () => this.setState({ menu: s.menu === key ? null : key }), menuOpen: s.menu === key,
      mNext: () => { const q = s.queue.slice(); q.splice(s.qi + 1, 0, id); this.setState({ queue: q, menu: null }); this.say('Playing next: ' + t.title); },
      mQueue: () => { this.setState({ queue: s.queue.concat([id]), menu: null }); this.say('Added to queue'); },
      mRadio: () => { this.setState({ menu: null }); this.playList(this.songMix(id), 0); this.say('Mix from “' + t.title + '”' + (this.discOn() ? ', with songs you don’t have yet' : '')); },
      canDl, dlLabel: st === 'done' ? 'Remove download' : (st === 'dl' || st === 'queued' || st === 'wait') ? 'Stop download' : 'Download',
      mDl: () => { if (st === 'server') this.queueDl([id]); else if (st === 'done') this.removeDl([id]); else this.stopDl([id]); this.setState({ menu: null }); },
      mInfo: () => this.openInfo(id), mCover: () => this.setState({ picker: { kind: 'track', id }, menu: null }),
      kindT: FM_KINDS.find((o) => o.k === fmKindOf(this, id)).t, mKind: () => this.setState({ menu: null, kindPick: { ids: [id], t: t.title } })
    };
  }

  // Home and Your Library. `libSize` is the mockup's preview switch: the real
  // app picks the layout from the number of songs (0, 1, 2 to 11, 12 or more).
  homeLibVals(vis, pls) {
    const s = this.state; const decoy = s.mode === 'decoy'; const size = s.libSize || 'many';
    const hist0 = (s.histMode || 'some') === 'some';
    const SONGS = { many: this.visIds(), few: ['salt-0', 'salt-1', 'paper-0', 'juniper-0', 'neon-2'], one: ['salt-0'], none: [] }[size].filter((id) => fmKindOf(this, id) === 'song');
    const albs = vis.filter((a) => a.ids.some((id) => SONGS.includes(id)));
    const T = (id) => this.trk(id);
    const fmD = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    const album = (a) => { const e = this.alb(a.id); const ids = a.ids.filter((id) => SONGS.includes(id)); return { key: 'album:' + a.id, kind: 'album', t: e.t, sub: 'Album · ' + e.ar, cr: e.ar, img: e.img, round: '10px', added: new Date(a.added).getTime(), played: hist0 ? (fmH(a.id + 'p') % 9) : 0, open: () => this.go('album', a.id), play: () => this.playList(ids, 0) }; };
    const plsHere = size === 'many' ? pls : size !== 'none' ? pls.filter((p) => p.id === 'liked') : [];
    const playlist = (p, n) => ({ key: 'pl:' + p.id, kind: p.id === 'liked' ? 'liked' : 'playlist', t: p.t, sub: 'Playlist · ' + ((n) => n + (n === 1 ? ' song' : ' songs'))(p.ids.filter((id) => SONGS.includes(id)).length), cr: '', img: p.img, round: '10px', added: p.id === 'liked' ? 9e15 : 8e15 + n, played: !hist0 ? 0 : p.id === 'late' ? 10 : p.id === 'repeat' ? 9.5 : 0, open: () => this.go('playlist', p.id), play: () => this.playList(p.ids, 0) });
    const arNames = [...new Set(albs.map((a) => a.ar))];
    const artist = (n) => { const ids = albs.filter((a) => a.ar === n).flatMap((a) => a.ids).filter((id) => SONGS.includes(id)); return { key: 'ar:' + n, kind: 'artist', t: n, sub: 'Artist', cr: n, img: (ARTISTS[n] || {}).img || albs.find((a) => a.ar === n).img, round: '50%', added: 0, played: hist0 ? (fmH(n) % 7) : 0, n: ids.length, open: () => this.go('artist', n), play: () => this.playList(ids, 0) }; };
    const fmc = fmHomeCtx(this, SONGS, size); const fm = fmShelves(this, SONGS, fmc, { album: (id) => this.go('album', id) });
    const unitItem = (u) => ({ ...u, cr: u.ar });
    const items = plsHere.map(playlist).concat(fm.units.map(unitItem), arNames.map(artist));
    const chip = (t, on, pick) => ({ t, on: on ? 'true' : 'false', bg: on ? 'var(--ink)' : 'var(--ctl)', color: on ? 'var(--bg)' : 'var(--ink)', pick });
    const songRow = (id, i) => { const t = T(id); return { n: i + 1, title: t.title, artist: t.artist, album: t.album, img: t.img, dur: fmD(t.dur), play: () => this.playList(SONGS, i) }; };
    const cur = this.trk(this.cur());
    const tileOf = (x) => ({ ...x, color: cur && !s.radio && (x.kind === 'album' && cur.al === x.key.slice(6)) ? 'var(--accent-ink)' : 'var(--ink)' });
    const tiles = items.filter((x) => x.kind !== 'artist').sort((a, b) => (b.kind === 'liked') - (a.kind === 'liked') || b.played - a.played || b.added - a.added).slice(0, 8).map(tileOf);
    const hc = s.hChip; const music = hc === 'All' || hc === 'Music';
    const hasMusic = SONGS.length > 1;
    // Your Library
    const kinds = { Playlists: ['liked', 'playlist'], Albums: ['album'], Artists: ['artist'] };
    const chipsHere = ['Playlists', 'Albums', 'Artists'].filter((k) => items.some((x) => kinds[k].includes(x.kind))).concat(SONGS.length ? ['Songs'] : []);
    const lf = chipsHere.includes(s.lFilter) ? s.lFilter : 'all';
    const q = s.lq.trim().toLowerCase();
    const cmp = (a, b) => a.localeCompare(b);
    const order = { Recents: (a, b) => b.played - a.played || b.added - a.added, 'Recently added': (a, b) => b.added - a.added, Alphabetical: (a, b) => cmp(a.t, b.t), Creator: (a, b) => cmp(a.cr || '~', b.cr || '~') || cmp(a.t, b.t) }[s.lSort];
    let lItems = items.filter((x) => (lf === 'all' || (kinds[lf] || []).includes(x.kind)) && (!q || (x.t + ' ' + x.cr).toLowerCase().includes(q)));
    lItems = lItems.filter((x) => x.kind === 'liked').concat(lItems.filter((x) => x.kind !== 'liked').sort(order));
    const lSongs = lf === 'Songs' ? SONGS.filter((id) => !q || (T(id).title + ' ' + T(id).artist).toLowerCase().includes(q)).map(songRow) : [];
    const n = lf === 'Songs' ? lSongs.length : lItems.length;
    const mark = (on) => ({ on: on ? 'true' : 'false', mark: on ? '✓' : '', color: on ? 'var(--accent-ink)' : 'var(--ink)' });
    const curNow = String(this.cur ? this.cur() : '');
    const pbIdle = size === 'none' && !s.radio && !curNow.startsWith('x:');
    return {
      ...(() => { const c = fmHomeCtx(this, SONGS, size); return { amOn: !!s.amOn, amOpts: c.amOpts, amIntro: c.amIntro, amSrvRows: c.srvRows, amHasSrv: c.srvRows.length > 0, hSrvMore: c.srvMoreText, goServers: c.goServers, amSrvText: c.mainDown ? 'Your main server is down, but a backup took over · ' + c.srvCount : 'Your servers · ' + c.srvCount, amOpen: () => this.setState({ amOn: true, amView: null }), ...fmKindVals(this), ...c.amSearchVals, amClose: () => this.setState({ amOn: false, amView: null }) }; })(),
      pbIdle, pbBusy: !pbIdle,
      ...(() => { const sf = s.sideF || 'all'; const kindsOf = { Playlists: ['liked', 'playlist'], Albums: ['album'], Artists: ['artist'] };
        const avail = ['Playlists', 'Albums', 'Artists'].filter((k) => items.some((x) => kindsOf[k].includes(x.kind) && (x.kind !== 'liked' || SONGS.length)));
        const liked = items.filter((x) => x.kind === 'liked'); const rest = items.filter((x) => x.kind !== 'liked').sort((a, b) => b.played - a.played || b.added - a.added);
        const list = (SONGS.length ? liked : []).concat(rest).filter((x) => sf === 'all' || (kindsOf[sf] || []).includes(x.kind));
        return {
          sideLib: list.map((x) => ({ t: x.t, img: x.img, round: x.kind === 'artist' ? '50%' : '6px', open: x.open, pinned: x.kind === 'liked', bg: 'transparent', color: x.kind === 'liked' ? 'var(--ink)' : 'var(--ink)',
            sub: x.kind === 'liked' ? 'Playlist · ' + SONGS.filter((id) => (pls.find((p) => p.id === 'liked') || { ids: [] }).ids.includes(id)).length + ' songs' : x.kind === 'playlist' ? 'Playlist · ' + (s.profile || 'You') : x.kind === 'album' ? 'Album · ' + x.cr : x.kind === 'song' ? 'Song · ' + x.cr : 'Artist' })),
          sideChips: avail.map((t) => ({ t, on: sf === t ? 'true' : 'false', bg: sf === t ? 'var(--ink)' : 'var(--ctl)', color: sf === t ? 'var(--bg)' : 'var(--ink)', pick: () => this.setState({ sideF: sf === t ? 'all' : t }) })),
          sideHasChips: avail.length > 1, sideEmpty: SONGS.length === 0 && !decoy, goLibrary: () => this.go('library', null),
          hMadeFor: 'Made for ' + (s.profile || 'you') }; })(),
      sizeChips: [['none', '0 songs'], ['one', '1 song'], ['few', '5 songs'], ['many', 'Full library']].map(([k, t]) => ({ t, on: size === k ? 'true' : 'false', bg: size === k ? 'var(--accent)' : 'transparent', color: size === k ? '#FFFFFF' : 'var(--ink2)', pick: () => this.setState({ libSize: k, lFilter: 'all' }) })),
      hNone: size === 'none', hOne: false, hHasTiles: SONGS.length > 0, hMusic: music, hFewMusic: false, hManyMusic: SONGS.length > 0 && music, hSmall: size !== 'none',
      // Round 6: one layout for every library size; each shelf shows up once it has a card.
      ...(() => { const c = fmHomeCtx(this, SONGS, size); return {
        hShowRewind: size === 'many' && c.hist && !decoy, hHasJump: c.hist && size !== 'none' && fmShelves(this, SONGS, c, { album: () => {} }).units.length >= 2, hHasRecent: fmShelves(this, SONGS, c, { album: () => {} }).units.length >= 2, hArtistsTitle: c.hist && SONGS.length > 1 ? 'Your top artists' : 'Your artists',
        hMixes2: c.mixes, hHasMixes2: c.mixes.length > 0, hFinds: c.finds, hHasFinds: c.finds.length > 0, hRadioOk: c.radio && SONGS.length > 0, hHasFree2: c.disc, hPopOk: c.radio, hRadioErr: c.radioErr, radioRetry: c.radioRetry, rdState: c.radioState, rdBlocked: (s.route === 'radio') && c.radioState !== 'ok', rRadioOk: s.route === 'radio' && c.radioState === 'ok', rdT: c.radioMsg[0], rdText: c.radioMsg[1], rdBtn: c.radioMsg[2], rdAct: () => { if (c.radioState === 'off') { this.go('settings', null); this.setState({ stab: 'services' }); } else if (c.radioState === 'offline') { window.__fmSetNet('online'); } else c.radioRetry(); }, hNet: !!c.netText, hNetText: c.netText, hSrvRows: c.srvRows, hHasSrvRows: c.srvRows.length > 0, hSrvMore: c.srvMoreText, goServers: c.goServers, hNetBg: c.mainDown ? 'color-mix(in srgb, var(--accent) 14%, var(--card))' : 'color-mix(in srgb, #FF9F0A 16%, var(--card))', hNetLine: c.mainDown ? 'color-mix(in srgb, var(--accent) 40%, transparent)' : 'color-mix(in srgb, #FF9F0A 45%, transparent)', hNetBtn: c.netBtn, hNetAct: c.netAct,
        hNoSvc: c.noSvcNote, hNoSvcLib: c.noSvcNote && SONGS.length > 0, hNoSvcText: SONGS.length ? 'Connect a music service or radio in Settings to get mixes with new music, suggestions and stations.' : 'Connect free music services or radio in Settings to play something while you add your own music.', goServices: c.goServices,
        hNoHist: !c.hist && SONGS.length > 0,
        hMixSub: (c.hist ? 'Mixes from what you play' : 'Mixes from your music') + (c.disc ? ', with a few songs you don\'t have yet' : '') }; })(),
      hMixes: decoy ? [] : this.mixList(SONGS).slice(0, size === 'one' ? 1 : size === 'few' ? 2 : 9).map((m) => ({ ...m, play: () => this.playAny(m.ids), open: () => this.playAny(m.ids) })),
      hHasMixes: !decoy && SONGS.length > 0 && this.mixList(SONGS).length > 0,
      hFree: EXT.filter((x) => x.free).map((x) => ({ t: x.t, sub: x.ar + ' · ' + x.g, img: x.img, round: '10px', open: () => this.playAny([x.id]), play: () => this.playAny([x.id]) })),
      hHasFree: !decoy && this.discOn(),
      hGenres: [['Pop', '#E8115B', 'x_sundial'], ['Electronic', '#7A5CFF', 'x_drift'], ['Folk', '#B06239', 'x_lantern'], ['Jazz', '#1E3264', 'x_ferry'], ['Hip hop', '#BA5D07', 'x_static'], ['Rock', '#E91429', 'x_tidal'], ['Ambient', '#148A08', 'x_tape'], ['Classical', '#8D67AB', 'x_moss']]
        .map(([t, bg, im]) => ({ t, bg, img: 'images/' + im + '.jpg', play: () => { const ids = EXT.filter((x) => x.free).map((x) => x.id); this.playAny(ids); this.say('Playing free ' + t + ' songs'); } })),
      hPopRadio: STATIONS.filter((r) => r.id !== 'lib').map((r) => ({ t: r.t, sub: r.s, img: r.img, round: '10px', open: () => this.playStation(r.id), play: () => this.playStation(r.id) })), hRadio: hasMusic && !decoy && (hc === 'All' || hc === 'Radio'),
      hChips: ['All', 'Music'].concat(decoy || !['radio', 'all'].includes(s.svcMode || 'all') || s.tOffline || ['offline', 'server', 'radio', 'nonet', 'nonet-away'].includes(s.netMode) ? [] : ['Radio']).map((t) => chip(t, hc === t, () => this.setState({ hChip: t }))),
      shuffleAll: () => this.playList(SONGS.slice().sort((a, b) => fmH(a + 's') - fmH(b + 's')), 0), shuffleText: 'Shuffle all ' + (size === 'many' ? '12,480 songs' : SONGS.length === 1 ? '1 song' : SONGS.length + ' songs'),
      tiles, tileCols: tiles.length === 1 ? 1 : tiles.length <= 4 ? 2 : 4,
      one: SONGS.length === 1 ? { title: T(SONGS[0]).title, sub: T(SONGS[0]).artist + ' · ' + T(SONGS[0]).album, img: T(SONGS[0]).img, play: () => this.playList(SONGS, 0) } : {},
      fewSongs: size === 'few' ? SONGS.map(songRow) : [], fewAlbums: size === 'few' ? albs.map(album) : [], fewArtists: size === 'few' ? arNames.map(artist) : [],
      jumpBack: items.filter((x) => x.played > 0 && x.kind !== 'artist').sort((a, b) => b.played - a.played),
      recentItems: fm.units.map(unitItem).sort((a, b) => b.added - a.added),
      hNewRel: fm.newRel, hHasNewRel: fm.newRel.length > 0, hNewRelTitle: fm.newRelTitle, hNewRelSub: fm.newRelSub,
      hTopMusic: fm.topMusic, hHasTopMusic: fm.topMusic.length > 0, hYourSongs: fm.yourSongs, hHasYourSongs: fm.yourSongs.length > 0, hYourSongsTitle: fm.yourSongsTitle, hYourSongsSub: fm.yourSongsSub,
      hDropsTitle: fm.dropsTitle, hDropsSub: fm.dropsSub, goLibSongs: () => { this.go('library', null); this.setState({ lFilter: 'Songs' }); },
      topArtists: arNames.map(artist).sort((a, b) => b.played - a.played).map((x) => ({ ...x, sub: 'Artist · ' + x.n + (x.n === 1 ? ' song' : ' songs') })),
      stationItems: STATIONS.filter((r) => r.id !== 'lib').slice(0, 8).map((r) => ({ t: r.t, sub: r.s, img: r.img, round: '10px', open: () => this.playStation(r.id), play: () => this.playStation(r.id) })),
      songCountText: SONGS.length === 1 ? '1 song' : (size === 'many' ? '12,480' : SONGS.length) + ' songs', addMoreSub: size === 'none' ? '' : 'Home fills up with shelves as your library grows',
      addBg: size === 'none' ? 'var(--accent)' : 'var(--ctl)', addColor: size === 'none' ? '#FFFFFF' : 'var(--ink)',
      addFolder: () => { this.setState({ libSize: size === 'none' ? 'one' : size === 'one' ? 'few' : 'many' }); this.say('Folder added. New songs show up on their own.'); },
      addSongs: () => { this.setState({ libSize: size === 'none' ? 'one' : size === 'one' ? 'few' : 'many' }); this.say('Songs copied into ~/Music, filed by artist and album'); },
      goLibAlbums: () => { this.go('library', null); this.setState({ lFilter: 'Albums' }); }, goLibArtists: () => { this.go('library', null); this.setState({ lFilter: 'Artists' }); },
      newPl: () => this.say('New playlist made'),
      lHasChips: chipsHere.length > 1, lFiltered: lf !== 'all', lClear: () => this.setState({ lFilter: 'all' }),
      lChips: chipsHere.filter((k) => lf === 'all' || k === lf).map((k) => chip(k, lf === k, () => this.setState({ lFilter: lf === k ? 'all' : k }))),
      lq: s.lq, onLq: (e) => this.setState({ lq: e.target.value }), lCount: n === 1 ? '1 ' + (lf === 'Songs' ? 'song' : 'item') : n + (lf === 'Songs' ? ' songs' : ' items'),
      lSortOpen: s.lSortOpen, lSortToggle: () => this.setState({ lSortOpen: !s.lSortOpen }), lSortText: s.lSort,
      lSorts: ['Recents', 'Recently added', 'Alphabetical', 'Creator'].map((t) => ({ t, ...mark(s.lSort === t), pick: () => this.setState({ lSort: t, lSortOpen: false }) })),
      lViews: ['List', 'Compact', 'Grid'].map((t) => ({ t, ...mark(s.lView === t), pick: () => this.setState({ lView: t, lSortOpen: false }) })),
      lItems, lSongs, lSongsOn: lf === 'Songs' && lSongs.length > 0, lList: lf !== 'Songs' && s.lView !== 'Grid' && lItems.length > 0, lGrid: lf !== 'Songs' && s.lView === 'Grid' && lItems.length > 0,
      lShowArt: s.lView !== 'Compact', lPad: s.lView === 'Compact' ? '6px 56px 6px 8px' : '6px 56px 6px 8px', lDir: s.lView === 'Compact' ? 'row' : 'column', lGap: s.lView === 'Compact' ? '10px' : '0',
      lEmpty: n === 0, lEmptyText: q ? 'Nothing in Your Library matches “' + s.lq.trim() + '”.' : 'No music yet. Add a folder on Home and your albums, artists and playlists show up here.',
    };
  }

  renderVals() {
    const s = this.state; const R = s.route; const decoy = s.mode === 'decoy';
    const vis = this.visAlbums(); const visIds = this.visIds();
    const pls = this.playlists();
    const curId = this.cur(); const ct = this.trk(curId) || this.trk('salt-0');
    const station = s.radio ? (STATIONS.concat(RADIO_DIR, s.myStations).find((x) => x.id === s.radio)) : null;
    const navDefs = [
      ['home','Home','M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
      ['search','Search','M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4'],
      ['radio','Radio','M4 10h16v10H4zM8 10l9-6M8 15h.01M14 15h3'],
      ['podcasts','Podcasts','M12 3a3.5 3.5 0 0 1 3.5 3.5V11a3.5 3.5 0 0 1-7 0V6.5A3.5 3.5 0 0 1 12 3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21'],
      ['library','Your Library','M4 4v16M9 4v16M14 5l5 15'],
      ['downloads','Downloads','M12 3v12M7 10l5 5 5-5M4 20h16'],
      ['settings','Settings','M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4']
    ];
    const dlActive = Object.keys(s.dl).filter((k) => s.dl[k].s !== 'done').length;
    const nav = navDefs.map(([k, label, d]) => { const on = R === k || (k === 'library' && ['albums', 'album', 'songs', 'artist', 'playlist'].includes(R)) || (k === 'podcasts' && R === 'podcast'); return { cls: k === 'library' ? 'fm-nav-lib' : '', label, d, go: () => this.go(k, null), bg: on ? 'color-mix(in srgb, var(--ink) 10%, transparent)' : 'transparent', color: on ? 'var(--ink)' : 'var(--ink2)', cur: on ? 'page' : 'false', badge: k === 'downloads' && dlActive ? String(dlActive) : '' }; });
    const sidePl = pls.filter((p) => (s.libSize || 'many') === 'many' || p.id === 'liked').map((p) => ({ t: p.t, img: p.img, go: () => this.go('playlist', p.id), bg: R === 'playlist' && s.arg === p.id ? 'color-mix(in srgb, var(--ink) 10%, transparent)' : 'transparent' }));

    // rows for current route
    let rows = []; let list = []; let ctx = R; let showAlbumCol = true; let showArt = true;
    let al = null, pl = null, art = null;
    if (R === 'album') { const a = this.alb(s.arg); list = a.ids; showAlbumCol = false;
      const done = a.ids.filter((id) => ['done','local'].includes(this.dlState(id))).length; const busy = a.ids.some((id) => ['dl','queued','wait'].includes(this.dlState(id)));
      const total = a.ids.reduce((n, id) => n + this.db.T[id].dur, 0);
      al = { ...a, meta: a.y + ' · ' + a.g + ' · ' + a.ids.length + (a.ids.length === 1 ? ' song, ' : ' songs, ') + Math.round(total / 60) + ' min', whereText: a.where === 'local' ? 'On this computer' : 'On Home server', play: () => this.playList(a.ids, 0), shuffle: () => this.playList(a.ids, fmH(a.id) % a.ids.length, true),
        artistGo: () => this.go('artist', a.ar), info: () => this.openAlbumInfo(a.id),
        dlText: a.where === 'local' ? 'On this computer' : done === a.ids.length ? 'Downloaded' : busy ? (this.can() ? 'Stop downloading · ' + done + ' of ' + a.ids.length : 'Waiting for Wi-Fi · Stop') : 'Download', dlColor: done === a.ids.length ? '#30D158' : 'var(--ink)',
        dlIcon: done === a.ids.length || a.where === 'local' ? 'M5 12.5l4.5 4.5L19 7' : 'M12 4v11M7 10l5 5 5-5M5 20h14',
        dl: () => { if (a.where === 'local') return; if (busy) { this.stopDl(a.ids); return; } if (done === a.ids.length) { this.removeDl(a.ids); this.say('Removed download'); } else { this.queueDl(a.ids); this.say(this.can() ? 'Downloading ' + a.t : 'Will download on Wi-Fi'); } } };
    }
    if (R === 'playlist') { const p = pls.find((x) => x.id === s.arg) || pls[0]; list = p.ids; const tot = list.reduce((n, id) => n + this.db.T[id].dur, 0);
      pl = { ...p, meta: list.length + ' songs, ' + Math.round(tot / 60) + ' min', play: () => this.playList(list, 0), shuffle: () => this.playList(list, 0, true) }; }
    let pod = null;
    if (R === 'podcast') { const P0 = PODCASTS.find((x) => x.id === s.arg) || PODCASTS[0]; list = P0.ids.slice(); showAlbumCol = false; const sub = s.subs.includes(P0.id);
      pod = { ...P0, meta: P0.by + ' · ' + P0.eps.length + ' episodes · updated ' + P0.eps[0][2], play: () => this.playList(P0.ids, 0), subText: sub ? 'Following' : 'Follow', subBg: sub ? 'var(--ctl)' : 'var(--accent)',
        sub: () => { this.setState({ subs: sub ? s.subs.filter((x) => x !== P0.id) : s.subs.concat([P0.id]) }); this.say(sub ? 'Unfollowed ' + P0.t : 'Following ' + P0.t + '. New episodes download on Wi-Fi.'); },
        dlAll: () => { this.queueDl(P0.ids); this.say(this.can() ? 'Downloading ' + P0.eps.length + ' episodes' : 'Will download on Wi-Fi'); }, refresh: () => { this.log('Podcast feed: ' + P0.t, 'Checked for new episodes'); this.say('No new episodes'); } }; }
    let songCount = '';
    if (R === 'songs') { list = visIds.slice(); const key = { Title: 'title', Artist: 'artist', Album: 'album', Plays: 'plays' }[s.sort === 'artist' ? 'Artist' : s.sort] || 'artist';
      list.sort((x, y) => { const a = this.trk(x), b = this.trk(y); if (key === 'plays') return b.plays - a.plays; return String(a[key]).localeCompare(String(b[key])) || a.i - b.i; }); songCount = list.length + ' songs'; }
    if (R === 'artist') { const n = s.arg; const A = ARTISTS[n] || { img: B.libradio, from: 'Unknown', since: '', kind: 'Artist', members: '', genres: '', bio: 'No artist info yet.', mbid: 'Not matched', links: '' };
      const ids = visIds.filter((id) => this.trk(id).artist === n); list = ids.slice().sort((x, y) => this.db.T[y].plays - this.db.T[x].plays).slice(0, 8);
      const als = vis.filter((a) => this.alb(a.id).ar === n).map((a) => { const e = this.alb(a.id); return { t: e.t, img: e.img, sub: e.type + ' · ' + e.y, open: () => this.go('album', a.id) }; });
      const mins = Math.round(ids.reduce((m, id) => m + this.db.T[id].plays * this.db.T[id].dur, 0) / 60);
      art = { ...A, n, kind: A.kind, meta: A.from + ' · ' + A.since, albums: als, stats: ids.length + ' songs in your library · ' + mins.toLocaleString('en-US') + ' minutes played', updated: 'Nov 30, 2026',
        play: () => this.playList(list, 0), radio: () => { this.playList(list.concat(visIds.filter((x) => !list.includes(x)).slice(0, 10)), 0); this.say(n + ' radio'); } };
    }
    const fk = this.fkey(); const preF = list.slice(); const F = (fk && s.filt[fk]) || {};
    let filtN = 0; ['g', 'f', 'tempo', 'dec'].forEach((k) => { if (F[k] && !/^Any/.test(F[k])) filtN++; }); ['liked', 'off', 'unplayed'].forEach((k) => { if (F[k]) filtN++; });
    if (fk) list = this.applyF(list);
    const fGenres = ['Any genre'].concat([...new Set(preF.map((id) => (this.trk(id) || {}).genre).filter(Boolean))]);
    const fDecs = ['Any year'].concat([...new Set(preF.map((id) => { const y = String((this.trk(id) || {}).year || ''); return y ? y.slice(0, 3) + '0s' : ''; }).filter(Boolean))]);
    const fChip = (k, label) => ({ t: label, on: F[k] ? 'true' : 'false', bg: F[k] ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'var(--ctl)', color: F[k] ? 'var(--accent-ink)' : 'var(--ink)', bd: F[k] ? 'var(--accent)' : 'var(--line2)', pick: () => this.setF(k, !F[k]) });
    const fSel = (k, opts) => opts.map((o) => ({ o, sel: (F[k] || opts[0]) === o }));
    const filt = { n: filtN ? String(filtN) : '', has: filtN > 0, label: filtN ? 'Filters · ' + filtN : 'Filter', open: s.filtOpen, toggle: () => this.setState({ filtOpen: !s.filtOpen }),
      genres: fSel('g', fGenres), decs: fSel('dec', fDecs), fmts: fSel('f', ['Any format', 'Lossless', 'Lossy', 'Music videos']), tempos: fSel('tempo', ['Any tempo', 'Slow (under 90 BPM)', 'Medium (90 to 120)', 'Fast (over 120 BPM)']),
      onG: (e) => this.setF('g', e.target.value), onDec: (e) => this.setF('dec', e.target.value), onFmt: (e) => this.setF('f', e.target.value), onTempo: (e) => this.setF('tempo', e.target.value),
      chips: [fChip('liked', 'Liked'), fChip('off', 'Available offline'), fChip('unplayed', 'Rarely played')], clear: () => { const nf = { ...s.filt }; delete nf[fk]; this.setState({ filt: nf }); },
      count: 'Showing ' + list.length + ' of ' + preF.length, where: R === 'album' ? 'Saved for this album' : R === 'playlist' ? 'Saved for this playlist' : R === 'podcast' ? 'Saved for this show' : 'Saved for Songs',
      btnBg: filtN ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'var(--ctl)', btnColor: filtN ? 'var(--accent-ink)' : 'var(--ink)' };
    const filtEmpty = !!fk && preF.length > 0 && list.length === 0;
    if (R === 'downloads') { list = Object.keys(s.dl).filter((id) => visIds.includes(id) || this.db.T[id].ext); list.sort((x, y) => (s.dl[x].s === 'done') - (s.dl[y].s === 'done')); }

    // search
    const q = s.q.trim().toLowerCase(); let sArtists = [], sAlbums = [], sStations = [], sExt = [];
    if (R === 'search' && q) {
      const m = (x) => String(x).toLowerCase().includes(q);
      const songIds = visIds.filter((id) => { const t = this.trk(id); return m(t.title) || m(t.artist) || m(t.album) || m(t.genre); });
      const arts = [...new Set(vis.map((a) => this.alb(a.id).ar))].filter((n) => m(n) || m((ARTISTS[n] || {}).genres || ''));
      sArtists = arts.map((n) => ({ n, img: (ARTISTS[n] || {}).img || B.libradio, go: () => this.go('artist', n) }));
      sAlbums = vis.filter((a) => { const e = this.alb(a.id); return m(e.t) || m(e.ar) || m(e.g); }).map((a) => { const e = this.alb(a.id); return { t: e.t, ar: e.ar, img: e.img, open: () => this.go('album', a.id) }; });
      sStations = decoy ? [] : STATIONS.concat(RADIO_DIR, s.myStations).filter((r) => m(r.t) || m(r.g) || m(r.city)).map((r) => ({ ...r, play: () => this.playStation(r.id) }));
      sExt = EXT.filter((x) => s.svcOn[x.svc] && s.svcAdded.includes(x.svc) && (m(x.t) || m(x.ar) || m(x.g))).map((x) => {
        const playing = s.radio === null && curId === x.id; const sv = s.saved[x.id]; const w = s.wish[x.id];
        return { t: x.t, ar: x.ar, g: x.g, img: x.img, svc: SVC_NAME[x.svc], lic: x.free ? x.lic : x.price, color: playing ? 'var(--accent-ink)' : 'var(--ink)',
          playText: x.free ? 'Play' : 'Preview', play: () => { this.playList([x.id], 0); if (!x.free) this.say('Playing a 30-second preview from Bandcamp'); },
          actText: x.free ? (sv ? 'In your library' : 'Save to library') : (w ? 'On wishlist' : 'Buy ' + x.price), actBg: (x.free ? sv : w) ? 'var(--ctl)' : 'var(--accent)', actColor: (x.free ? sv : w) ? '#30D158' : '#FFFFFF',
          act: () => { if (x.free) { this.setState({ saved: { ...s.saved, [x.id]: true } }); this.say('Saved ' + x.t + ' to your library (' + x.lic + ')'); } else { this.setState({ wish: { ...s.wish, [x.id]: true } }); this.say('Opening Bandcamp in your browser to buy. Added to your wishlist.'); } } };
      });
      if (s.sTab === 'all' || s.sTab === 'Songs') list = songIds; else list = [];
      if (s.sTab !== 'all') { if (s.sTab !== 'Artists') sArtists = []; if (s.sTab !== 'Albums') sAlbums = []; if (s.sTab !== 'Radio') sStations = []; if (s.sTab !== 'Services') sExt = []; }
      if (s.sTab === 'all') list = list.slice(0, 6);
    }
    rows = list.map((id, i) => this.row(id, i, ctx, list)).filter(Boolean);
    const showRows = (['album','playlist','songs','artist','downloads','podcast'].includes(R) || (R === 'search' && q)) && rows.length > 0;

    // queue
    const upNext = s.radio ? [] : s.queue.slice(s.qi + 1, s.qi + 21).map((id, k) => { const t = this.trk(id); return { title: t.title, artist: t.artist, img: t.img, jump: () => this.setState({ qi: s.qi + 1 + k, t: 0, playing: true }), remove: () => { const qq = s.queue.slice(); qq.splice(s.qi + 1 + k, 1); this.setState({ queue: qq }); } }; });

    // now playing
    const stCur = station ? 'radio' : this.dlState(curId); const dcur = s.dl[curId];
    const npStatus = station ? 'Live · ' + station.kbps : { local: ct.fmt, done: ct.fmt, dl: 'Saving ' + (dcur ? dcur.p : 0) + '%', queued: 'Saving soon', wait: 'Waiting for Wi-Fi', server: ct.fmt, ext: SVC_NAME[ct.ext ? ct.ext.svc : ''] || 'Streaming' }[stCur];
    const npWhere = station ? 'Live radio' : { local: 'On this computer', done: 'Downloaded', dl: 'Downloading from your server', queued: 'Queued to download', wait: 'Will download on Wi-Fi', server: 'Streaming from your server', ext: 'Streaming from ' + (ct.ext ? SVC_NAME[ct.ext.svc] : 'a service') }[stCur];
    const npIcon = station ? 'M4 10h16v10H4zM8 10l9-6' : { local: 'M3 5h18v12H3zM8 21h8', done: 'M5 12.5l4.5 4.5L19 7', dl: 'M12 4v11M7 10l5 5 5-5', queued: 'M12 4v11M7 10l5 5 5-5', wait: 'M12 7v5l3 2', server: 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.3 4.3 0 0 0 7 18z', ext: 'M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.3 4.3 0 0 0 7 18z' }[stCur];
    const lk = !!this.liked()[curId];
    const np = station ? { title: station.t, artist: station.np, img: station.img, open: () => this.go('radio', null), artistGo: () => this.go('radio', null), canLike: false, status: npStatus, stColor: '#FF6961', stTitle: station.s, isVideo: false, where: npWhere, icon: npIcon, album: station.city }
      : { title: ct.title, artist: ct.artist, img: ct.img, open: () => { if (ct.a) this.go('album', ct.al); }, artistGo: () => this.go('artist', ct.artist), canLike: true, like: () => this.like(curId), heartColor: lk ? '#FF6482' : 'var(--muted)', heartFill: lk ? 'currentColor' : 'none', likeLabel: lk ? 'Remove from liked songs' : 'Like',
        status: npStatus, stColor: stCur === 'wait' ? '#FF9F0A' : stCur === 'dl' ? 'var(--accent-ink)' : 'var(--ink2)', stTitle: npStatus + ' · ' + npWhere, isVideo: !!ct.video, where: npWhere, icon: npIcon, album: ct.album };
    const dur = station ? 0 : ct.dur;

    // info panel
    let inf = {}, fields = [], fileRows = [], histRows = [], lyr = [], dirty = false;
    if (s.panel === 'info' && s.infoId) {
      const t = this.trk(s.infoId); const base = { title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, trackNo: t.trackNo || '', disc: t.disc || '', year: t.year || '', genre: t.genre || '', composer: t.composer || '', bpm: t.bpm || '', comment: t.comment || '' };
      const dr = s.draft || base; dirty = !!s.draft && Object.keys(base).some((k) => String(dr[k]) !== String(base[k]));
      inf = { title: t.title, artist: t.artist, img: t.img, fmt: t.fmt, size: t.ext ? t.ext.lic || t.ext.price : t.sizeMB + ' MB', cover: () => this.setState({ picker: { kind: 'track', id: s.infoId } }) };
      fields = [['title','Title'],['artist','Artist'],['album','Album'],['albumArtist','Album artist'],['trackNo','Track'],['disc','Disc'],['year','Year'],['genre','Genre'],['composer','Composer'],['bpm','BPM'],['comment','Comment']].map(([k, label]) => ({ label, val: dr[k], border: s.draft && String(dr[k]) !== String(base[k]) ? 'var(--accent-ink)' : 'var(--line2)', change: (e) => this.setState({ draft: { ...(this.state.draft || base), [k]: e.target.value } }) }));
      const a = t.a; const loc = a && a.where === 'local';
      const ist = this.dlState(s.infoId); const path = t.ext ? 'Streamed from ' + SVC_NAME[t.ext.svc] : fmLayoutPath(loc || ist === 'done' ? s.libRoot : '/srv/FluidMusic', s.layout, t);
      fileRows = (t.pod ? [{ k: 'Show', v: t.pod.t }, { k: 'Published', v: t.date + ', 2026' }, { k: 'Format', v: 'MP3 · 128 kbps' }, { k: 'Length', v: fmT(t.dur) }, { k: 'Size', v: t.sizeMB + ' MB' }, { k: 'Location', v: path, font: 'ui-monospace, Menlo, monospace' }, { k: 'Feed', v: 'RSS · checked hourly' }] : t.ext ? [{ k: 'Source', v: SVC_NAME[t.ext.svc] }, { k: 'License', v: t.ext.lic || 'Paid' }, { k: 'Format', v: t.fmt }, { k: 'Length', v: fmT(t.dur) }] : [
        { k: 'Format', v: t.fmt }, { k: 'Codec', v: t.codec }, { k: 'Bitrate', v: (t.video ? 4200 : a.br) + ' kbps' }, { k: 'BPM', v: String(t.bpm) }, { k: 'Sample rate', v: a.sr }, { k: 'Bit depth', v: a.bd }, { k: 'Channels', v: 'Stereo' },
        { k: 'Length', v: fmT(t.dur) }, { k: 'Size', v: t.sizeMB + ' MB' }, { k: 'Location', v: path, font: 'ui-monospace, Menlo, monospace' }, { k: 'Stored', v: loc ? 'On this computer, in your FluidMusic folder' : { done: 'Home server, downloaded here', dl: 'Home server, downloading', queued: 'Home server, queued', wait: 'Home server, waiting for Wi-Fi', server: 'Home server' }[this.dlState(s.infoId)] },
        { k: 'ReplayGain', v: t.rg + ' (track)' }, { k: 'Cover', v: s.tcovers[s.infoId] ? 'Changed by you' : 'Embedded · 1400 × 1400' }, { k: 'Added', v: a.added }, { k: 'ISRC', v: t.isrc, font: 'ui-monospace, Menlo, monospace' },
        { k: 'MusicBrainz', v: t.mbid, font: 'ui-monospace, Menlo, monospace' }, { k: 'AcoustID', v: t.acoustid, font: 'ui-monospace, Menlo, monospace' }]).map((r) => ({ font: 'inherit', ...r }));
      histRows = [{ k: 'Plays', v: String(t.plays) }, { k: 'Skips', v: String(t.skips || 0) }, { k: 'Last played', v: t.lastPlayed || 'Never' }, { k: 'Key', v: t.key || '' }, { k: 'In playlists', v: pls.filter((p) => p.ids.includes(s.infoId)).map((p) => p.t).join(', ') || 'None' }, { k: 'Liked', v: this.liked()[s.infoId] ? 'Yes' : 'No' }];
      const L = LYRICS[s.infoId]; const at = curId === s.infoId && !s.radio ? s.t : -1;
      lyr = (L || []).map(([ts, line], k) => { const nextTs = L[k + 1] ? L[k + 1][0] : 1e9; const on = at >= ts && at < nextTs; return { t: line, color: on ? '#FFFFFF' : at > ts ? 'var(--muted)' : 'var(--ink2)', seek: () => { if (curId === s.infoId) this.setState({ t: ts }); } }; });
    }
    let afields = [], ai = {}, adirty = false;
    if (s.panel === 'album' && s.infoAl) {
      const a = this.alb(s.infoAl); const base = { t: a.t, ar: a.ar, y: String(a.y), g: a.g, label: a.label, cat: a.cat, type: a.type }; const dr = s.adraft || base;
      adirty = !!s.adraft && Object.keys(base).some((k) => String(dr[k]) !== String(base[k]));
      afields = [['t','Album title'],['ar','Album artist'],['y','Year'],['g','Genre'],['type','Release type'],['label','Label'],['cat','Catalog number']].map(([k, label]) => ({ label, val: dr[k], border: s.adraft && String(dr[k]) !== String(base[k]) ? 'var(--accent-ink)' : 'var(--line2)', change: (e) => this.setState({ adraft: { ...(this.state.adraft || base), [k]: e.target.value } }) }));
      const tot = a.ids.reduce((n, id) => n + this.db.T[id].dur, 0); const size = a.ids.reduce((n, id) => n + this.db.T[id].sizeMB, 0);
      ai = { img: a.img, coverSrc: a.coverSrc, cover: () => this.setState({ picker: { kind: 'album', id: a.id } }), rows: [
        { k: 'Songs', v: a.ids.length + ' · ' + fmT(tot) }, { k: 'Format', v: a.fmt + ' · ' + a.codec }, { k: 'Total size', v: (size / 1024 > 1 ? (size / 1024).toFixed(2) + ' GB' : Math.round(size) + ' MB') },
        { k: 'Stored', v: a.where === 'local' ? 'On this computer' : 'Home server' }, { k: 'Added', v: a.added }, { k: 'Release ID', v: fmUuid(fmH(a.id + 'rel')), font: 'ui-monospace, Menlo, monospace' }].map((r) => ({ font: 'inherit', ...r })) };
    }
    const mbs = s.mb; const ambs = s.amb; const srcOn = s.metaSrc.filter((m) => m.on && m.id !== 'lrclib' && m.id !== 'caa'); const lookText = srcOn.length ? 'Look up in ' + (srcOn.length > 2 ? srcOn.length + ' sources' : srcOn.map((m) => m.n).join(' and ')) : 'Turn on a source in Settings';

    // picker
    let pk = {};
    if (s.picker) {
      const kind = s.picker.kind; const id = s.picker.id;
      const a = kind === 'album' ? this.alb(id) : (this.trk(id).a || null);
      const curImg = kind === 'album' ? a.img : this.trk(id).img;
      const base = a ? ALBUMS.find((x) => x.id === a.id) : null;
      const opts = []; if (base) { opts.push({ img: base.img, t: 'Original' }); base.alt.forEach((im, k) => opts.push({ img: im, t: 'Cover Art Archive ' + (k + 1) })); }
      if (kind === 'track' && a) opts.push({ img: a.img, t: 'Same as album' });
      const seen = {}; const uniq = opts.filter((o) => { if (seen[o.img + o.t]) return false; seen[o.img + o.t] = 1; return true; });
      pk = { title: kind === 'album' ? 'Cover for ' + a.t : 'Cover for ' + this.trk(id).title, opts: uniq.map((o) => ({ ...o, on: o.img === curImg ? 'true' : 'false', ring: o.img === curImg ? '3px solid #9C9AFF' : 'none',
        pick: () => { if (kind === 'album') this.setState({ covers: { ...s.covers, [id]: o.img === base.img ? undefined : o.img }, picker: null }); else this.setState({ tcovers: { ...s.tcovers, [id]: o.img }, picker: null }); this.say('Cover updated'); } })) };
    }

    // services
    const svcColors = { server: 'var(--accent)', jamendo: '#C2385A', bandcamp: '#1F7A8C', radio: '#A1612B', spotify: '#2E7D4F', archive: '#5A5A66', fma: '#7A3FA0', subsonic: '#3B6EA8', apple: '#B23A48', ytm: '#B3261E', tidal: '#3A3A44', deezer: '#6B3FA0', podcasts: '#8A4FBF', listenbrainz: '#C25B1F', discogs: '#444450' };
    const svcs = s.svcAdded.map((id) => { const v = SERVICES_ALL.find((x) => x.id === id); const on = !!s.svcOn[id]; return { n: v.n, k: v.k, caps: v.caps, i: v.n[0], bg: svcColors[id], removable: !v.fixed, aria: on ? 'true' : 'false', tbg: on ? 'var(--accent)' : 'var(--line2)', left: on ? '21px' : '3px',
      flip: () => this.setState({ svcOn: { ...s.svcOn, [id]: !on } }), remove: () => { this.setState({ svcAdded: s.svcAdded.filter((x) => x !== id) }); this.say(v.n + ' removed'); } }; });
    const svcAvail = SERVICES_ALL.filter((v) => !s.svcAdded.includes(v.id)).map((v) => ({ n: v.n, k: v.k, capText: v.caps.join(', '), i: v.n[0], bg: svcColors[v.id], form: s.svcForm === v.id, addText: v.needsUrl ? (s.svcForm === v.id ? 'Cancel' : 'Set up') : 'Add',
      add: () => { if (v.needsUrl) { this.setState({ svcForm: s.svcForm === v.id ? null : v.id }); return; } this.setState({ svcAdded: s.svcAdded.concat([v.id]), svcOn: { ...s.svcOn, [v.id]: true } }); this.say(v.n + ' added'); },
      connect: () => { this.setState({ svcAdded: s.svcAdded.concat([v.id]), svcOn: { ...s.svcOn, [v.id]: true }, svcForm: null }); this.say('Connected. Its library shows up in search.'); } }));

    // radio
    const allSt = STATIONS.concat(s.myStations);
    const rg = ['All','Favorites','Indie','Eclectic','Chill','Jazz','Classical','Freeform','News','Added by you'];
    const rq = s.rq.trim().toLowerCase(); const rPool = rq ? allSt.concat(RADIO_DIR) : allSt;
    const stations = rPool.filter((r) => r.id !== 'lib').filter((r) => !rq || (r.t + ' ' + r.g + ' ' + r.city).toLowerCase().includes(rq)).filter((r) => rq || s.rGenre === 'All' || (s.rGenre === 'Favorites' ? s.favSt[r.id] : s.rGenre === 'Added by you' ? r.mine : r.g === s.rGenre)).map((r) => { const f = !!s.favSt[r.id]; const on = s.radio === r.id;
      return { ...r, live: on && s.playing ? 'PLAYING' : 'LIVE', liveBg: on && s.playing ? 'var(--accent)' : '#D70015', play: () => this.playStation(r.id), fav: () => this.setState({ favSt: { ...s.favSt, [r.id]: !f } }), favColor: f ? '#FF6482' : '#FFFFFF', favFill: f ? 'currentColor' : 'none', favLabel: f ? 'Remove from favorites' : 'Add to favorites' }; });

    // downloads
    const doneIds = Object.keys(s.dl).filter((k) => s.dl[k].s === 'done'); const usedMB = doneIds.reduce((n, id) => n + this.db.T[id].sizeMB, 0) + 18100;
    const busyN = Object.keys(s.dl).filter((k) => s.dl[k].s !== 'done').length;
    const canNow = this.can();
    const netTitle = s.tOffline ? 'Offline mode' : !canNow ? 'Downloads paused' : busyN ? 'Downloading over Wi-Fi' : 'Connected to Home-5G (Wi-Fi)';
    const netText = s.tOffline ? 'Offline mode is on, so nothing downloads. Turn it off in Privacy.' : !canNow ? busyN + (busyN === 1 ? ' song is' : ' songs are') + ' waiting. This connection has a data limit, so downloads start again on an unlimited Wi-Fi or Ethernet connection.' : s.tAuto ? 'Songs you play from your server are saved here automatically.' : 'Automatic downloads are off. Use Download on an album or song.';

    const greetH = new Date().getHours(); const greeting = greetH < 12 ? 'Good morning' : greetH < 18 ? 'Good afternoon' : 'Good evening';
    const quickSrc = decoy ? [] : [pls[0], pls[1]];
    const quick = quickSrc.map((p) => ({ t: p.t, img: p.img, open: () => this.go('playlist', p.id), play: () => this.playList(p.ids, 0) }))
      .concat(vis.slice(0, decoy ? 4 : 3).map((a) => { const e = this.alb(a.id); return { t: e.t, img: e.img, open: () => this.go('album', a.id), play: () => this.playList(a.ids, 0) }; }))
      .concat(decoy ? [pls[0]].map((p) => ({ t: p.t, img: p.img, open: () => this.go('playlist', p.id), play: () => this.playList(p.ids, 0) })) : [{ t: 'Radio · KEXP 90.3', img: B.s_kexp, open: () => this.go('radio', null), play: () => this.playStation('kexp') }]).slice(0, 6);
    const albCard = (a) => { const e = this.alb(a.id); const dn = a.ids.every((id) => ['done','local'].includes(this.dlState(id)));
      return { t: e.t, ar: e.ar, y: e.y, img: e.img, where: a.where === 'local' ? 'On this computer' : dn ? 'Downloaded' : 'Home server', open: () => this.go('album', a.id), play: () => this.playList(a.ids, 0), artistGo: () => this.go('artist', e.ar) }; };
    const recent = vis.slice().sort((x, y) => new Date(y.added) - new Date(x.added)).slice(0, 6).map(albCard);
    let allAlbums = vis.map(albCard); if (s.alFilter === 'This computer') allAlbums = allAlbums.filter((a) => a.where === 'On this computer'); if (s.alFilter === 'Downloaded') allAlbums = allAlbums.filter((a) => a.where === 'Downloaded');

    const genres = [['Indie pop', '#2F6DA8', B.salt], ['Art pop', '#B14A6B', B.paper], ['Synthwave', '#3B2A8C', B.neon], ['Post-rock', '#2E4752', B.quiet], ['Folk', '#4D6B35', B.juniper], ['Jazz', '#6B4A2E', B.brandt], ['Lo-fi', '#6C3D74', B.r_lofi], ['Classical', '#4A3F2E', B.r_classic]]
      .map(([t, bg, img]) => ({ t, bg, img, pick: () => this.setState({ q: t, sTab: 'all' }) }));

    const pinOk = s.pin.length === 4;
    const anyMenu = !!s.menu || s.avatar;
    const eq = s.playing && !s.radio;
    const decoyList = ALBUMS.map((a) => { const on = !!s.decoyAl[a.id]; return { t: a.t, ar: a.ar, img: this.alb(a.id).img, on, flip: () => this.setState({ decoyAl: { ...s.decoyAl, [a.id]: !on } }) }; });
    const resultsN = rows.length + sArtists.length + sAlbums.length + sStations.length + sExt.length;
    const extSources = [...new Set(EXT.filter((x) => s.svcOn[x.svc] && s.svcAdded.includes(x.svc)).map((x) => SVC_NAME[x.svc]))].join(', ');

    return {
      ...this.homeLibVals(vis, pls), nav, sidePl, srvDot: s.tOffline ? 'var(--muted)' : s.netMode === 'nonet-away' ? '#FF453A' : s.netMode === 'nonet' ? '#FF9F0A' : s.netMode === 'server' ? '#FF453A' : s.netMode === 'main' ? '#FF9F0A' : s.conn !== 'direct' ? '#BF5AF2' : '#30D158', srvText: s.tOffline ? 'Offline mode' : s.netMode === 'nonet-away' ? 'No internet · reconnects on its own' : (s.servers.find((x) => x.main) || {}).n + (s.netMode === 'nonet' ? ' · on this Wi-Fi, no internet' : '') + (s.netMode === 'server' ? ' · not reachable' : s.netMode === 'main' ? ' · down, using ' + ((s.servers.find((x) => !x.main && x.st === 'ok') || {}).n || 'a backup') : s.conn !== 'direct' ? ' · via ' + this.connLabel() : ' · connected'),
      goSync: () => { this.go('settings', null); this.setState({ stab: 'sync' }); },
      back: () => { if (!s.hist.length) return; const h = s.hist[s.hist.length - 1]; this.setState({ route: h.route, arg: h.arg, hist: s.hist.slice(0, -1), fwdStack: s.fwdStack.concat([{ route: s.route, arg: s.arg }]), menu: null }); },
      fwd: () => { if (!s.fwdStack.length) return; const h = s.fwdStack[s.fwdStack.length - 1]; this.setState({ route: h.route, arg: h.arg, fwdStack: s.fwdStack.slice(0, -1), hist: s.hist.concat([{ route: s.route, arg: s.arg }]) }); },
      noBack: !s.hist.length, noFwd: !s.fwdStack.length, backColor: s.hist.length ? 'var(--ink)' : '#4A4A50', fwdColor: s.fwdStack.length ? 'var(--ink)' : '#4A4A50',
      q: s.q, hasQ: !!q, noQ: !q, onQ: (e) => { const v = e.target.value; if (this.state.route !== 'search') this.go('search', null); this.setState({ q: v }); }, focusQ: () => { if (this.state.route !== 'search') this.go('search', null); }, clearQ: () => this.setState({ q: '' }),
      showActivity: busyN > 0, activityText: !canNow ? busyN + ' waiting for Wi-Fi' : 'Downloading ' + busyN, goDownloads: () => this.go('downloads', null),
      avatarOpen: s.avatar, toggleAvatar: () => this.setState({ avatar: !s.avatar }), initial: this.pi(s.profile), avatarBg: this.pbg(s.profile),
      profiles: this.people().map((p) => ({ n: p.n, i: this.pi(p.n), bg: this.pbg(p.n), mark: s.profile === p.n ? 'Current' : '', pick: () => { this.setState({ avatar: false }); if (p.n !== s.profile) this.pickWho(p.n); } })),
      goSettings: () => { this.go('settings', null); }, lockNow: () => this.lockOrPick(),
      rHome: R === 'home', rLibrary: R === 'library', rPodcasts: R === 'podcasts', rPodcast: R === 'podcast' && !!pod, rAlbums: R === 'albums', rAlbum: R === 'album' && !!al, rPlaylist: R === 'playlist' && !!pl, rSongs: R === 'songs', rArtist: R === 'artist' && !!art, rSearch: R === 'search', rRadio: R === 'radio', rDownloads: R === 'downloads', rSettings: R === 'settings',
      greeting, quick, showRewind: !decoy, openRewind: () => this.setState({ rewind: true }), recent, goAlbums: () => this.go('albums', null), goRadio: () => this.go('radio', null),
      homeStations: decoy ? STATIONS.slice(1, 3).map((r) => ({ ...r, play: () => this.playStation(r.id) })) : STATIONS.slice(1, 5).map((r) => ({ ...r, play: () => this.playStation(r.id) })),
      alFilters: this.chip(['All', 'This computer', 'Downloaded'], s.alFilter === 'all' ? 'All' : s.alFilter, (t) => this.setState({ alFilter: t === 'All' ? 'all' : t })), allAlbums, noAlbums: !allAlbums.length,
      al: al || {}, alCover: () => al && this.setState({ picker: { kind: 'album', id: al.id } }), pl: pl || {}, art: art || {}, songCount,
      sorts: this.chip(['Artist', 'Title', 'Album', 'Plays'], s.sort === 'artist' ? 'Artist' : s.sort, (t) => this.setState({ sort: t === 'Artist' ? 'artist' : t })),
      genres, sTabs: this.chip(['All', 'Songs', 'Artists', 'Albums', 'Radio', 'Services'], s.sTab === 'all' ? 'All' : s.sTab, (t) => this.setState({ sTab: t === 'All' ? 'all' : t })),
      noResults: !!q && resultsN === 0, sArtists, sArtistsShow: sArtists.length > 0, sAlbums, sAlbumsShow: sAlbums.length > 0, sStations, sStationsShow: sStations.length > 0, sExt, sExtShow: sExt.length > 0, sSongsShow: rows.length > 0, extSources: extSources ? 'Searched ' + extSources : '',
      goServices: () => { this.go('settings', null); this.setState({ stab: 'services' }); },
      libRadio: () => { const pool = visIds.slice().sort((x, y) => fmH(x + 'r') - fmH(y + 'r')); this.playList(pool, 0); this.say('Library radio'); },
      stUrl: s.stUrl, onStUrl: (e) => this.setState({ stUrl: e.target.value }),
      addStation: () => { const u = s.stUrl.trim(); if (!/^https?:\/\/.+\..+/.test(u)) { this.say('Paste a full stream link that starts with https://'); return; } const host = u.replace(/^https?:\/\//, '').split('/')[0]; const id = 'my' + s.myStations.length; this.setState({ myStations: s.myStations.concat([{ id, t: host, s: 'Added by you', img: B.r_talk, g: 'Added', city: host, kbps: 'Auto', np: host, mine: true }]), stUrl: '', rGenre: 'Added by you' }); this.say('Station added'); },
      rGenres: this.chip(rg, s.rGenre, (t) => this.setState({ rGenre: t })), stations,
      netDot: !canNow ? '#FF9F0A' : '#30D158', netTitle, netText, storePct: Math.min(100, usedMB / 1024 / 120 * 100).toFixed(1) + '%', storeText: (usedMB / 1024).toFixed(1) + ' GB used of the 120 GB you set aside for downloads', noDownloads: R === 'downloads' && rows.length === 0,
      showRows, rows, cols: showAlbumCol ? '44px minmax(0, 5fr) minmax(0, 3fr) 96px 28px 36px 48px 36px' : '44px minmax(0, 8fr) 96px 28px 36px 48px 36px', rowH: showArt ? '58px' : '48px', showAlbumCol, showArt,
      eqAnim: eq ? 'dEq .9s ease-in-out infinite' : 'none', eqAnim2: eq ? 'dEq .9s ease-in-out .3s infinite' : 'none',
      stabs: [['playback','Playback','M7 4v16l13-8z'],['appearance','Appearance','M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1-.8-1.4-.8-2.3 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z'],['downloads','Downloads','M12 4v11M7 10l5 5 5-5M5 20h14'],['library','Library and folders','M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],['metadata','Metadata sources','M4 6h16M4 12h10M4 18h7M17 15l2 2 3-4'],['services','Services','M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13v7M13 16.5h7'],['plugins','Plugins','M9 3v4M15 3v4M7 7h10v5a5 5 0 0 1-10 0zM12 17v4'],['privacy','Privacy and security','M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'],['connection','Tor, VPN and proxy','M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18'],['sync','Servers and sync','M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01'],['backups','Backups','M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5'],['about','About and updates','M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5']].map(([k, t, d]) => ({ t, d, on: s.stab === k ? 'true' : 'false', bg: s.stab === k ? 'color-mix(in srgb, var(--accent) 20%, transparent)' : 'transparent', color: s.stab === k ? 'var(--ink)' : 'var(--ink2)', ic: s.stab === k ? 'var(--accent-ink)' : 'var(--muted)', pick: () => this.setState({ stab: k }) })),
      sPlayback: s.stab === 'playback', sAppearance: s.stab === 'appearance', sMetadata: s.stab === 'metadata', sConnection: s.stab === 'connection', sDownloads: s.stab === 'downloads', sLibrary: s.stab === 'library', sServices: s.stab === 'services', sPlugins: s.stab === 'plugins', sPrivacy: s.stab === 'privacy', sSync: s.stab === 'sync', sAbout: s.stab === 'about',
      tGapless: this.tg('tGapless', 'Gapless playback'), tCross: this.tg('tCross', 'Crossfade'), tNorm: this.tg('tNorm', 'Even out volume'), tAuto: this.tg('tAuto', 'Download songs as you stream them'), tWifi: this.tg('tWifi', 'Only on Wi-Fi or Ethernet'), tMetered: this.tg('tMetered', 'This connection has a data limit'),
      tMbAuto: this.tg('tMbAuto', 'Find missing tags and covers'), tWrite: this.tg('tWrite', 'Save fixes into the files'), tLyrics: this.tg('tLyrics', 'Find synced lyrics'), tVideos: this.tg('tVideos', 'Match music videos'),
      tPin: this.tg('tPin', 'App PIN'), tDecoy: this.tg('tDecoy', 'Decoy mode'), tDecoyStart: this.tg('tDecoyStart', 'Always open in decoy mode'), tTor: this.tg('tTor', 'Connect through Tor'), tKill: this.tg('tKill', 'Block connections'),
      tSyncLikes: this.tg('tSyncLikes', 'Sync likes'), tSyncHist: this.tg('tSyncHist', 'Sync history'), tSyncTags: this.tg('tSyncTags', 'Sync tag edits'),
      qStream: ['Original', 'High', 'Data saver'].map((t) => ({ t, on: s.streamQ === t ? 'true' : 'false', bg: s.streamQ === t ? 'var(--accent)' : 'transparent', pick: () => this.setState({ streamQ: t }) })),
      qDl: ['Original', 'High', 'Space saver'].map((t) => ({ t, on: s.dlQ === t ? 'true' : 'false', bg: s.dlQ === t ? 'var(--accent)' : 'transparent', pick: () => this.setState({ dlQ: t }) })),
      clearDl: () => { this.setState({ dl: {} }); this.say('All downloads removed. Your server still has everything.'); },
      folders: [{ p: '~/Music', n: '4,212 songs' }, { p: '/Volumes/Archive/Lossless', n: '8,268 songs' }].map((f) => ({ ...f, rescan: () => this.say('Rescanning ' + f.p) })), addFolder: () => this.say('Choose a folder to watch'),
      svcs, svcAvail, svcAllAdded: svcAvail.length === 0, openAddSvc: () => this.setState({ addSvc: true }), closeAddSvc: () => this.setState({ addSvc: false, svcForm: null }), addSvcOn: s.addSvc,
      realMode: !decoy, decoyList,
      srvDetail: (s.conn !== 'direct' ? 'Connected through ' + this.connLabel() : 'Wi-Fi') + ' · last synced ' + s.synced, syncText: s.syncing ? 'Syncing' : 'Sync now', syncAnim: s.syncing ? 'dSpin 1s linear infinite' : 'none',
      syncNow: () => { if (s.tOffline) { this.say('Offline mode is on'); return; } this.setState({ syncing: true }); s.servers.forEach((x) => this.log(x.url.replace(/^https?:\/\//, ''), 'Synced likes, playlists and history (encrypted)')); this.to1 = setTimeout(() => { this.setState({ syncing: false, synced: 'just now' }); this.say('Everything is up to date'); }, 1600); },
      devices: [{ n: 'This computer', s: 'Now' }, { n: 'iPhone', s: '12 minutes ago' }, { n: 'Living room TV', s: 'Yesterday' }],
      updText: { idle: 'Check for updates', busy: 'Checking', done: 'Up to date' }[s.upd], checkUpd: () => { this.setState({ upd: 'busy' }); this.log('api.github.com', 'Checked for a new release'); this.to2 = setTimeout(() => this.setState({ upd: 'done' }), 1400); },
      pQueue: s.panel === 'queue' || (s.panel == null && s.shapeW === 'xlarge' && s.shapeH === 'regular' && !s.qShut), pInfo: s.panel === 'info', pAlbum: s.panel === 'album', closePanel: () => this.setState({ panel: null }),
      np, upNext, queueEmpty: upNext.length === 0, clearQueue: () => this.setState({ queue: [curId], qi: 0 }),
      inf, fields, fileRows, histRows, lyr, noLyrics: s.panel === 'info' && lyr.length === 0, lyrSrc: lyr.length ? 'Synced lyrics from LRCLIB' : '', findLyrics: () => this.say('No synced lyrics found on LRCLIB for this song'),
      itabs: [['details','Details'],['file','File'],['lyrics','Lyrics'],['history','History']].map(([k, t]) => ({ t, on: s.itab === k ? 'true' : 'false', bg: s.itab === k ? '#3A3A40' : 'transparent', pick: () => this.setState({ itab: k }) })),
      iDetails: s.itab === 'details', iFile: s.itab === 'file', iLyrics: s.itab === 'lyrics', iHistory: s.itab === 'history', dirty,
      mbIdle: !mbs, mbLoading: mbs === 'loading', mbFound: !!mbs && mbs !== 'loading',
      mbLookup: () => { const t = this.trk(s.infoId); this.setState({ mb: 'loading' }); this.logLookups('tags for ' + t.title); this.to3 = setTimeout(() => this.setState({ mb: { list: fmCands('track', t, this.state.metaSrc) } }), 1300); },
      mbList: mbs && mbs.list ? mbs.list.map((c) => ({ ...c, apply: () => { const t = this.trk(s.infoId); const base = { title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, trackNo: t.trackNo, disc: t.disc, year: t.year, genre: t.genre, composer: t.composer, bpm: t.bpm, comment: t.comment }; const d2 = { ...c.data }; Object.keys(d2).forEach((k) => { d2[k] = String(d2[k]); }); this.setState({ draft: { ...(s.draft || base), ...d2 }, mb: null }); this.say('Filled in from ' + c.src + '. Check it, then Save.'); } })) : [], mbNone: !!(mbs && mbs.list && !mbs.list.length),
      mbDismiss: () => this.setState({ mb: null }),
      saveTags: () => { this.setState({ tags: { ...s.tags, [s.infoId]: { ...(s.tags[s.infoId] || {}), ...s.draft } }, draft: null }); const t = this.trk(s.infoId); this.say(t.a && t.a.where === 'local' ? 'Saved into the file' : 'Saved. Your server will write it into the file.'); },
      revertTags: () => this.setState({ draft: null }),
      afields, ai, adirty, ambIdle: !ambs, ambLoading: ambs === 'loading', ambFound: !!ambs && ambs !== 'loading',
      ambLookup: () => { const a = this.alb(s.infoAl); this.setState({ amb: 'loading' }); this.logLookups('album ' + a.t); this.to3 = setTimeout(() => this.setState({ amb: { list: fmCands('album', a, this.state.metaSrc) } }), 1300); },
      ambList: ambs && ambs.list ? ambs.list.map((c) => ({ ...c, apply: () => { const a = this.alb(s.infoAl); const base = { t: a.t, ar: a.ar, y: String(a.y), g: a.g, label: a.label, cat: a.cat, type: a.type }; this.setState({ adraft: { ...(s.adraft || base), ...c.data }, amb: null }); this.say('Filled in from ' + c.src + '. Check it, then Save.'); } })) : [], ambNone: !!(ambs && ambs.list && !ambs.list.length),
      ambDismiss: () => this.setState({ amb: null }),
      saveAlbum: () => { this.setState({ albumTags: { ...s.albumTags, [s.infoAl]: { ...(s.albumTags[s.infoAl] || {}), ...s.adraft } }, adraft: null }); this.say('Album info saved for all ' + this.alb(s.infoAl).ids.length + ' songs'); },
      revertAlbum: () => this.setState({ adraft: null }),
      pickerOn: !!s.picker, pk, closePicker: () => this.setState({ picker: null }),
      pickFile: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; const url = URL.createObjectURL(f); const pkk = s.picker; if (pkk.kind === 'album') this.setState({ covers: { ...s.covers, [pkk.id]: url }, picker: null }); else this.setState({ tcovers: { ...s.tcovers, [pkk.id]: url }, picker: null }); this.say('Cover updated'); },
      playing: s.playing, paused: !s.playing, playLabel: s.playing ? 'Pause' : 'Play', togglePlay: () => this.setState({ playing: !s.playing }),
      next: () => this.advance(1), prev: () => this.advance(-1),
      shuffleOn: s.shuffle ? 'true' : 'false', toggleShuffle: () => this.cycShuffle(), shuffleLabel: s.shuffle === 'disc' ? 'Discovery shuffle' : s.shuffle ? 'Shuffle on' : 'Shuffle off', shuffleColor: s.shuffle ? '#FFFFFF' : 'var(--ink2)', shuffleBg: s.shuffle === 'disc' ? 'linear-gradient(135deg, rgba(94,92,230,.55), rgba(48,209,88,.45))' : s.shuffle ? 'color-mix(in srgb, var(--accent) 32%, transparent)' : 'transparent', shuffleDot: s.shuffle ? 'block' : 'none',
      toggleRepeat: () => this.setState({ repeat: (s.repeat + 1) % 3 }), repeatOn: s.repeat ? 'true' : 'false', repeatColor: s.repeat ? '#FFFFFF' : 'var(--ink2)', repeatBg: s.repeat ? 'color-mix(in srgb, var(--accent) 32%, transparent)' : 'transparent', repeatDot: s.repeat ? 'block' : 'none', repeatOne: s.repeat === 2 ? '1' : '', repeatLabel: ['Repeat off', 'Repeat all', 'Repeat one'][s.repeat],
      elapsed: station ? 'LIVE' : fmT(s.t), total: station ? '' : fmT(dur), pct: station ? '100%' : (s.t / dur * 100).toFixed(2) + '%', barColor: station ? '#FF6961' : 'var(--ink)', seekCursor: station ? 'default' : 'pointer',
      seek: (e) => { if (station) return; const r = e.currentTarget.getBoundingClientRect(); const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); this.setState({ t: Math.floor(f * dur) }); },
      volPct: Math.round(s.vol * 100) + '%', setVol: (e) => { const r = e.currentTarget.getBoundingClientRect(); this.setState({ vol: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) }); },
      lyrOn: s.panel === 'info' && s.itab === 'lyrics' ? 'true' : 'false', lyrColor: s.panel === 'info' && s.itab === 'lyrics' ? '#FFFFFF' : 'var(--ink2)', lyrBg: s.panel === 'info' && s.itab === 'lyrics' ? 'color-mix(in srgb, var(--accent) 32%, transparent)' : 'transparent', lyrDot: s.panel === 'info' && s.itab === 'lyrics' ? 'block' : 'none', openLyrics: () => { if (station) return; if (s.panel === 'info' && s.itab === 'lyrics') this.setState({ panel: null }); else this.openInfo(curId, 'lyrics'); },
      infoOn: s.panel === 'info' && s.itab !== 'lyrics' ? 'true' : 'false', infoColor: s.panel === 'info' && s.itab !== 'lyrics' ? '#FFFFFF' : 'var(--ink2)', infoBg: s.panel === 'info' && s.itab !== 'lyrics' ? 'color-mix(in srgb, var(--accent) 32%, transparent)' : 'transparent', infoDot: s.panel === 'info' && s.itab !== 'lyrics' ? 'block' : 'none', openCurInfo: () => { if (station) return; if (s.panel === 'info' && s.infoId === curId && s.itab !== 'lyrics') this.setState({ panel: null }); else this.openInfo(curId); },
      queueOn: s.panel === 'queue' || (s.panel == null && s.shapeW === 'xlarge' && s.shapeH === 'regular' && !s.qShut) ? 'true' : 'false', queueColor: s.panel === 'queue' ? '#FFFFFF' : 'var(--ink2)', queueBg: s.panel === 'queue' ? 'color-mix(in srgb, var(--accent) 32%, transparent)' : 'transparent', queueDot: s.panel === 'queue' ? 'block' : 'none', toggleQueue: () => this.setState(s.panel == null && s.shapeW === 'xlarge' && s.shapeH === 'regular' && !s.qShut ? { qShut: true } : { panel: s.panel === 'queue' ? null : 'queue', qShut: s.panel === 'queue' }),
      anyMenu, closeMenus: () => this.setState({ menu: null, avatar: false }),
      toastOn: !!s.toast, toast: s.toast,
      videoOn: s.video, openVideo: () => this.setState({ video: true, playing: true }), closeVideo: () => this.setState({ video: false }),
      rewindOn: s.rewind, closeRewind: () => this.setState({ rewind: false }),
      lockedOn: s.locked, pin: s.pin, devName: this.dev(), pinBd: s.pinErr ? '#FF6961' : 'color-mix(in srgb, var(--ink) 22%, transparent)',
      pinMsg: s.pinErr ? 'Wrong PIN. Try again.' : 'Type your PIN or use the keypad', pinMsgColor: s.pinErr ? '#FF6961' : 'var(--ink2)', pinShake: s.pinErr ? 'dShake .4s ease' : 'none',
      lockNp: s.playing ? 'Still playing: ' + np.title : '',
      bioUnlock: () => this.bioTry(),
      ...this.extra(s, { curId, ct, station, decoy, np, dur, list, R, pod, filt, filtEmpty, lookText }), ...this.extra2(s, { visIds }), stop: (e) => e.stopPropagation(),
      sBackups: s.stab === 'backups', tCrash: this.tg('tCrash', 'Send crash reports'), ...this.scopeVals(s)
    };
  }
}
FM.define('DesktopApp', 'tpl-DesktopApp', DesktopApp);

class PhoneApp extends DCLogic {
  constructor(p) {
    super(p);
    this.db = fmTracks();
    (window.__fmApps = window.__fmApps || []).push(this); if (window.__fmLibSize) this.state && (this.state.libSize = window.__fmLibSize);
    const svcOn = {}; ['server','jamendo','bandcamp','radio','spotify'].forEach((k) => { svcOn[k] = true; });
    this.state = {
      tab: 'home', stack: [], q: '', libTab: 'All', libSize: window.__fmLibSize || 'many', lSort: 'Recents', rGenre: 'All',
      queue: ALBUMS[0].ids.slice(), qi: 0, t: 108, playing: false, shuffle: false, repeat: 0, radio: null, outDev: 'this',
      likes: { __seed: { 'salt-0': true, 'salt-2': true, 'paper-0': true, 'neon-2': true, 'quiet-2': true, 'juniper-3': true, 'brandt-1': true } },
      profile: '', people: [], setup: { mode: 'first', step: 'name', name: '', bg: 'var(--accent)', pin: '' }, preview: false, qPre: null, tDisc: true, discLevel: 'Balanced', discFree: false, favSt: { kexp: true, kcsm: true },
      np: false, lyrics: false, sheet: null, act: null, infoId: null, itab: 'details', draft: null, mb: null, infoAl: null, adraft: null, amb: null,
      tags: {}, albumTags: {}, covers: {}, tcovers: {}, picker: null, toast: null, toastAt: 0,
      dl: { 'paper-0': { s: 'done', p: 100 }, 'paper-1': { s: 'done', p: 100 }, 'neon-2': { s: 'done', p: 100 } },
      tAuto: true, tWifi: true, dlQ: 'Original', tGapless: true, tNorm: true, tCell: false,
      pin1: '', tPin: false, tDecoy: false, tDecoyStart: false, decoyAl: { juniper: true, quiet: true }, tTor: false,
      svcOn, svcAdded: ['server','jamendo','bandcamp','radio','spotify'], wish: {}, saved: {}, synced: '12 minutes ago', syncing: false,
      locked: false, mode: 'real', pin: '', pinErr: false, rewind: false,
      tBio: false, bioOpens: 'Full library', decoyPin: '', dpDraft: '', decoyPick: false, dq: '', dTab: 'Albums', dOnly: false, decoyPl: { focus: true },
      conn: 'direct', vpnSel: 'mullvad', vpnF: {}, vpnUp: 'off', tBridges: false, bridges: '', proxy: { host: '', port: '1080', user: '', pass: '' }, tKill: true,
      tPrivate: false, tOffline: false, tRouteLookups: false, verify: 'idle', upd: 'idle', tMbAuto: true, tWrite: true, tLyrics: true, tVideos: true,
      netLog: [{ to: 'fluid.home.lan', what: 'Synced likes and play history', at: '9:41 AM', via: 'Direct' }, { to: 'kexp.streamguys1.com', what: 'Played KEXP 90.3', at: '8:30 AM', via: 'Direct' }],
      theme: 'fluid', themeCustom: {}, visual: 'Waves', visAl: {}, visTr: {}, tVisBeat: true, tCalm: false, npVis: false, visScope: 'all',
      servers: SEED_SERVERS.map((x) => ({ ...x })), srvForm: null, srvEdit: null, srvAll: false, srvQ: '', srvFilt: 'All',
      pstore: {}, whoPick: false, lockFor: null, appear: 'Dark', pinDraft: '', palette: false, pq: '', sysPick: null, tCrash: false, watch: [],
      bk: { enc: true, media: false, dests: [{ id: 'b1', type: 'icloud', n: 'iCloud Drive', where: 'iCloud Drive/FluidMusic Backups', mode: 'interval', every: 1, unit: 'days', at: '03:00', day: 'Sunday', cron: '0 3 * * *', skip: true, wifi: true, chg: true, keep: 'gfs', keepN: 10, gfs: [7, 4, 6], last: 'today 3:04 AM', ok: true, next: 'tomorrow about 3:00 AM' },
        { id: 'b2', type: 'webdav', n: 'Nextcloud at home', where: 'https://cloud.home.lan/remote.php/dav/files/dan/FluidMusic', mode: 'interval', every: 1, unit: 'weeks', at: '04:00', day: 'Sunday', cron: '0 4 * * 0', skip: true, wifi: true, chg: false, keep: 'last', keepN: 8, gfs: [7, 4, 6], last: 'Sunday 4:12 AM', ok: true, next: 'Sunday about 4:00 AM' }],
        hist: [{ at: 'Today 3:04 AM', dest: 'iCloud Drive', size: '21 MB', ok: true, note: 'Encrypted · zstd' }, { at: 'Yesterday 3:11 AM', dest: 'iCloud Drive', size: '—', ok: true, note: 'Nothing changed, skipped' }, { at: 'Sunday 4:12 AM', dest: 'Nextcloud at home', size: '21 MB', ok: true, note: 'Encrypted · zstd' }, { at: 'Sunday 4:00 AM', dest: 'Nextcloud at home', size: '—', ok: false, note: 'Not on Wi-Fi, waited 12 minutes' }] },
      bkEdit: null, bkAdd: false, bkType: null, bkForm: {}, bkTest: 'idle', bkRestore: null,
      updAutoOn: true, updBeta: false, updDlg: null, updSt: 'idle', updLast: 'today, 9:02 AM', updAuto: 'Every day', updMode: 'Tell me when one is ready', updChan: 'Stable', ver: '0.9.0',
      devs: [{ id: 'd2', n: 'This iPhone', k: 'iOS · 0.9.0', s: 'Now', me: true }, { id: 'd1', n: 'MacBook', k: 'macOS · 0.9.0', s: '12 minutes ago' }, { id: 'd3', n: 'Living room TV', k: 'Android TV · 0.9.0', s: 'Yesterday' }, { id: 'd4', n: 'Firefox on the work laptop', k: 'Web app', s: 'Nov 30' }],
      syncEvery: 'Every 15 minutes', tSyncOpen: true, tSyncWifi: true, redund: 'Keep a full copy on every server',
      metaSrc: META_SOURCES.map((m) => ({ ...m, on: m.id !== 'discogs' })), msForm: null, conflict: 'Use the highest source in the list',
      libRoot: 'Music/FluidMusic', layout: 'standard', filt: {}, subs: PODCASTS.map((p) => p.id), rss: '', speed: 1, rq: '', podPos: { 'pod:signal:1': 1220 }, myStations: []
    };
  }
  componentDidMount() { this.timer = setInterval(() => this.tick(), 1000); }
  componentWillUnmount() { clearInterval(this.timer); clearTimeout(this.to1); clearTimeout(this.to3); clearTimeout(this.to4); }
  can() { return !this.state.tOffline; }
  go(route, arg) { this.push(route, arg); }
  home(mode) { this.setState({ mode: mode || this.state.mode, locked: false, tab: 'home', stack: [], np: false, sheet: null }); }
  top() { const s = this.state; return s.stack.length ? s.stack[s.stack.length - 1] : { route: s.tab, arg: null }; }
  fkey() { const t = this.top(); return t.route === 'album' ? 'album:' + t.arg : t.route === 'playlist' ? 'pl:' + t.arg : t.route === 'podcast' ? 'pod:' + t.arg : (t.route === 'library' && this.state.libTab === 'Songs') ? 'songs' : null; }
  unlock(v) { this.tryPin(v); }
  unlockOld(v) { const s = this.state; if (v === '1234') this.setState({ locked: false, mode: 'real', pin: '', pinErr: false, tab: 'home', stack: [] });
    else if (v === s.decoyPin && s.tDecoy) this.setState({ locked: false, mode: 'decoy', pin: '', pinErr: false, tab: 'home', stack: [], np: false, sheet: null });
    else this.setState({ pin: '', pinErr: true }); }
  pinKey(d) { const s = this.state; if (s.pin.length >= 12) return; this.setState({ pin: s.pin + d, pinErr: false }); }
    connLabel() { const s = this.state; if (s.conn === 'tor') return 'Tor'; if (s.conn === 'vpn') { const v = VPN_PRESETS.find((x) => x.id === s.vpnSel) || {}; return v.manual === 'wg' ? 'WireGuard' : v.manual === 'ovpn' ? 'OpenVPN' : v.n || 'VPN'; } if (s.conn === 'proxy') return 'SOCKS5 proxy'; return 'Direct'; }
  log(to, what) { const at = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); const via = this.state.tRouteLookups && /musicbrainz|acoustid|discogs|wikipedia|lrclib|coverart/.test(to) ? 'Your server' : this.connLabel(); this.setState({ netLog: [{ to, what, at, via }].concat(this.state.netLog).slice(0, 40) }); }
  playStation(id) { const s = this.state; if (s.netMode === 'radio' || s.netMode === 'server') { this.say(s.netMode === 'server' ? 'Can\'t reach Home server, so radio can\'t start' : 'That station isn\'t answering right now. Try another, or try again in a minute.'); return; } if (s.tOffline) { this.say('Offline mode is on. Radio needs the internet.'); return; } const st = STATIONS.concat(RADIO_DIR, s.myStations).find((x) => x.id === id); this.setState({ radio: id, playing: true, menu: null }); if (st && st.real) this.log(ST_HOST[id] || 'radio stream', 'Played ' + st.t); else if (st && st.mine) this.log(st.city, 'Played a station you added'); }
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
    const seg = (opts, cur, set) => opts.map(([k, t]) => ({ t, on: cur === k ? 'true' : 'false', bg: cur === k ? 'var(--accent)' : 'transparent', color: cur === k ? '#FFFFFF' : 'var(--ink2)', pick: () => set(k) }));
    // visual
    const visStyle = c.station ? (s.tCalm ? 'Off' : s.visual) : this.visFor(c.curId);
    const bpm = c.station ? 104 : Number(c.ct.bpm) || 100;
    const vis = fmVisual(visStyle, s.tVisBeat ? bpm : 96, s.playing, 40);
    const visPrev = fmVisual(s.tCalm ? 'Off' : s.visual, 110, true, 28);
    const scope = s.visScope || 'all';
    const setVis = (v) => { if (scope === 'song' && !c.station) this.setState({ visTr: { ...s.visTr, [c.curId]: v } }); else if (scope === 'album' && c.ct.al) this.setState({ visAl: { ...s.visAl, [c.ct.al]: v } }); else this.setState({ visual: v }); };
    const visOptsFull = VISUALS.map((v) => ({ t: v, on: visStyle === v ? 'true' : 'false', bg: visStyle === v ? 'var(--ink)' : 'color-mix(in srgb, var(--ink) 10%, transparent)', color: visStyle === v ? 'var(--bg)' : 'var(--ink)', pick: () => setVis(v) }));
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
    const dShown = dItems.filter((x) => x.m && (!s.dOnly || x.on)).map((x) => ({ ...x, check: x.on ? 'true' : 'false', box: x.on ? 'var(--accent)' : 'transparent', boxBd: x.on ? 'var(--accent)' : '#5A5A60', tick: x.on ? 'block' : 'none' }));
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
    const servers = s.servers.map((x, i) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), mainTag: x.main ? 'Main' : 'Backup', tagBg: x.main ? 'var(--accent)' : 'var(--line2)', dot: s.tOffline ? 'var(--muted)' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961', stText: s.tOffline ? 'Offline mode' : x.st === 'ok' ? 'Connected' + (s.conn !== 'direct' ? ' through ' + this.connLabel() : '') : x.st === 'test' ? 'Checking' : 'Not reachable', notMain: !x.main, editing: s.srvEdit === x.id,
      makeMain: () => { this.setState({ servers: this.state.servers.map((y) => ({ ...y, main: y.id === x.id })) }); this.say(x.n + ' is now your main server'); },
      edit: () => this.setState({ srvEdit: s.srvEdit === x.id ? null : x.id }),
      onN: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, n: e.target.value } : y) }), onUrl: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, url: e.target.value, st: 'test' } : y) }),
      done: () => { this.setState({ srvEdit: null }); this.to4 = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: /^https?:\/\/.+\..+/.test(y.url) ? 'ok' : 'bad' } : y) }), 900); },
      remove: () => { if (s.servers.length === 1) { this.say('Add another server before removing your only one'); return; } const rest = s.servers.filter((y) => y.id !== x.id); if (x.main) rest[0] = { ...rest[0], main: true }; this.setState({ servers: rest, srvEdit: null }); this.say(x.n + ' removed' + (x.main ? '. ' + rest[0].n + ' is now your main server.' : '')); } }));
    const sf = s.srvForm;
    // metadata sources
    const msList = s.metaSrc.map((m, i) => ({ ...m, rank: String(i + 1), on: m.on, aria: m.on ? 'true' : 'false', tbg: m.on ? 'var(--accent)' : 'var(--line2)', left: m.on ? '21px' : '3px', isCustom: !!m.custom, sub: m.custom ? m.k + ' · ' + m.url : m.k, upOff: i === 0, downOff: i === s.metaSrc.length - 1,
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
    const treeRows = tree.map((x) => ({ t: x.t, pad: (x.d * 18) + 'px', color: x.dir ? 'var(--ink)' : 'var(--muted)', weight: x.dir ? '600' : '400', icon: x.dir ? 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' : 'M6 3h8l4 4v14H6zM14 3v4h4' }));
    // podcasts
    const shows = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, n: p.eps.length + ' episodes', open: () => this.go('podcast', p.id), play: () => this.playList(p.ids, 0) }));
    const latest = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).map((id) => { const t = this.db.T[id]; const on = !c.station && c.curId === id; const st = this.dlState(id);
      return { t: t.title, show: t.pod.t, img: t.pod.img, date: t.date, len: fmT(t.dur), left: s.podPos[id] ? fmT(t.dur - s.podPos[id]) + ' left' : '', color: on ? 'var(--accent-ink)' : 'var(--ink)', play: () => { this.playList([id].concat(PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).filter((x) => x !== id)), 0); if (s.podPos[id]) this.setState({ t: s.podPos[id] }); },
        dlText: st === 'done' ? 'Downloaded' : ['dl', 'queued'].includes(st) ? 'Downloading' : st === 'wait' ? 'Waiting for Wi-Fi' : 'Download', dlColor: st === 'done' ? '#30D158' : 'var(--ink)', dl: () => { if (st === 'server') this.queueDl([id]); else this.removeDl([id]); }, open: () => this.go('podcast', t.pod.id) }; });
    const allShows = PODCASTS.filter((p) => !s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, follow: () => { this.setState({ subs: this.state.subs.concat([p.id]) }); this.say('Following ' + p.t); } }));
    // player extras
    const isPod = !c.station && !!(this.db.T[c.curId] || {}).pod;
    const ns = (x) => ({ ok: x, no: !x });
    return {
      lookText: c.lookText, themeVars: fmThemeVars(s.theme, s.themeCustom), vis, visPrev, visOptsFull, lyrLine, lyrNext, hasLyrLine: !!lyrLine, noLyrLine: !lyrLine,
      visScopes: seg([['all', 'Everywhere'], ['album', 'This album'], ['song', 'This song']], scope, (k) => this.setState({ visScope: k })),
      npFullOn: s.npFull, openFull: () => this.setState({ npFull: true }), closeFull: () => this.setState({ npFull: false }), npAlbumLine: c.np.album || '', visOff: vis.off, visOnFull: !vis.off,
      visDefault: VISUALS.map((v) => ({ t: v, on: s.visual === v ? 'true' : 'false', bg: s.visual === v ? 'var(--accent)' : 'var(--ctl)', color: s.visual === v ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ visual: v }) })),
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
      dq: s.dq, onDq: (e) => this.setState({ dq: e.target.value }), dTabs: ['Albums', 'Artists', 'Playlists'].map((t) => ({ t, on: s.dTab === t ? 'true' : 'false', bg: s.dTab === t ? 'var(--ink)' : 'transparent', color: s.dTab === t ? 'var(--bg)' : 'var(--ink2)', pick: () => this.setState({ dTab: t }) })),
      dShown, dNone: dShown.length === 0, dOnlyOn: s.dOnly ? 'true' : 'false', dOnlyBg: s.dOnly ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'var(--ctl)', dOnlyColor: s.dOnly ? 'var(--accent-ink)' : 'var(--ink)', toggleDOnly: () => this.setState({ dOnly: !s.dOnly }),
      dSelAll: () => setAllShown(true), dClear: () => setAllShown(false), dCount: dAlN + ' of ' + ALBUMS.length + ' albums · ' + dPlN + (dPlN === 1 ? ' playlist' : ' playlists'), dResult: dShown.length + (dShown.length === 1 ? ' result' : ' results'),
      tryDecoyStart: () => { this.home('decoy'); this.say('This is how FluidMusic opens now. Lock it and type your main PIN to see everything.'); },
      tBio: this.tg('tBio', 'Unlock with Touch ID or Windows Hello'), bioOn: s.tBio, bioSel: sel(['Full library', 'Decoy mode'], s.bioOpens), onBioOpens: (e) => this.setState({ bioOpens: e.target.value }), decoyOn: s.tDecoy,
      tPrivate: this.tg('tPrivate', 'Private session'), tOffline: this.tg('tOffline', 'Offline mode'), tRouteLookups: this.tg('tRouteLookups', 'Route lookups through my server'), privateOn: s.tPrivate,
      netLog: s.netLog.map((x) => ({ ...x })), noLog: !s.netLog.length, clearLog: () => this.setState({ netLog: [] }),
      exportData: () => this.say('Saved fluidmusic-export.zip: likes, playlists, history and settings as open JSON and M3U files'),
      wipeHistory: () => this.say('Play history and Rewind data deleted on this computer and on your servers'),
      // lock
      pinBoxes: [0, 1, 2, 3].map((i) => ({ dot: i < s.pin.length ? 'block' : 'none', bd: s.pinErr ? '#FF6961' : i === s.pin.length ? '#FFFFFF' : 'color-mix(in srgb, var(--ink) 22%, transparent)', bg: i < s.pin.length ? 'color-mix(in srgb, var(--ink) 14%, transparent)' : 'color-mix(in srgb, var(--ink) 6%, transparent)' })),
      keys: ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => ({ k, press: () => this.pinKey(k) })), key0: () => this.pinKey('0'), keyDel: () => this.setState({ pin: s.pin.slice(0, -1), pinErr: false }),
      bioLabel: 'Touch ID', noBio: !s.tBio, lockTitle: decoy ? 'FluidMusic' : 'FluidMusic is locked',
      // connection
      connOpts: seg([['direct', 'Direct'], ['tor', 'Tor'], ['vpn', 'VPN'], ['proxy', 'SOCKS5 proxy']], s.conn, (k) => { this.setState({ conn: k, vpnUp: 'off' }); if (k === 'tor') this.say('Connecting through Tor'); }), connDesc,
      cTor: s.conn === 'tor', cVpn: s.conn === 'vpn', cProxy: s.conn === 'proxy', cAny: s.conn !== 'direct', tBridges: this.tg('tBridges', 'Use bridges'), bridgesOn: s.tBridges, bridges: s.bridges, onBridges: (e) => this.setState({ bridges: e.target.value }),
      torStatus: torUp ? 'Connected to the Tor network · server reached at its onion address' : 'Not connected', torDot: torUp ? '#30D158' : 'var(--muted)',
      vpnPresets: VPN_PRESETS.map((v) => ({ n: v.n, k: v.k, on: s.vpnSel === v.id ? 'true' : 'false', bd: s.vpnSel === v.id ? 'var(--accent)' : 'var(--line)', bg: s.vpnSel === v.id ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'var(--card)', i: v.manual ? (v.manual === 'wg' ? 'WG' : 'OV') : v.n[0], pick: () => this.setState({ vpnSel: v.id, vpnUp: 'off' }) })),
      vpnName: vp.n, vpnFields, vpnManual: !!vp.manual, vpnIsWg: vp.manual === 'wg', vpnIsOvpn: vp.manual === 'ovpn', hasLocs: !!locs, locOpts: (locs || []).map((o) => ({ o, sel: o === vpnLoc })),
      onLoc: (e) => this.setState({ vpnF: { ...s.vpnF, [vp.id]: { ...F, loc: e.target.value } } }),
      importConf: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; f.text().then((txt) => { const m = {}; const map = { privatekey: 'priv', address: 'addr', dns: 'dns', publickey: 'pub', presharedkey: 'psk', endpoint: 'end', allowedips: 'ips', persistentkeepalive: 'ka', remote: 'host' }; txt.split(/\r?\n/).forEach((line) => { const mm = line.match(/^\s*([A-Za-z]+)\s*[= ]\s*(.+?)\s*$/); if (mm && map[mm[1].toLowerCase()]) { if (mm[1].toLowerCase() === 'remote') { const [h, pt, pr] = mm[2].split(/\s+/); m.host = h; if (pt) m.port = pt; if (pr) m.proto = pr.toUpperCase(); } else m[map[mm[1].toLowerCase()]] = mm[2]; } }); const n = Object.keys(m).length; this.setState({ vpnF: { ...this.state.vpnF, [vp.id]: { ...(this.state.vpnF[vp.id] || {}), ...m } } }); this.say(n ? 'Imported ' + n + ' settings from ' + f.name : 'No settings found in ' + f.name); }); e.target.value = ''; },
      vpnBtn: s.vpnUp === 'on' ? 'Disconnect' : s.vpnUp === 'busy' ? 'Connecting' : 'Connect', vpnBtnBg: s.vpnUp === 'on' ? 'var(--ctl)' : 'var(--accent)',
      vpnStatus: s.vpnUp === 'on' ? 'Connected · ' + vp.n + (locs ? ' · ' + vpnLoc : '') + ' · only FluidMusic uses it' : s.vpnUp === 'busy' ? 'Connecting' : ready ? 'Ready to connect' : 'Fill in the details above', vpnDot: s.vpnUp === 'on' ? '#30D158' : s.vpnUp === 'busy' ? '#FF9F0A' : 'var(--muted)',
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
      verifyText: { idle: 'Verify this build', busy: 'Checking', done: 'Matches the published source' }[s.verify], verifyColor: s.verify === 'done' ? '#30D158' : 'var(--ink)',
      verify: () => { this.setState({ verify: 'busy' }); this.log('github.com', 'Downloaded the build checksum'); this.to6 = setTimeout(() => this.setState({ verify: 'done' }), 1400); }
    };
  }


    snapK(keys) { const o = {}; keys.forEach((k) => { o[k] = this.state[k]; }); return o; }
  people() { return this.state.people || []; }
  pbg(n) { const p = this.people().find((x) => x.n === n); return p ? this.avBg(p.bg, p.img) : '#3A3A44'; }
  avBg(bg, img) { return img ? 'url(' + img + ') center / cover no-repeat, ' + bg : bg; }
  pi(n) { const p = this.people().find((x) => x.n === n); return p && p.img ? '' : (n || '?')[0]; }
  suPhoto(e) { const f = e && e.target && e.target.files && e.target.files[0]; if (!f) return; if (!/^image\//.test(f.type)) { this.say('Pick an image file'); return; }
    const r = new FileReader(); r.onload = () => { const im = new Image(); im.onload = () => { this.setState({ crop: { src: r.result, iw: im.width, ih: im.height, z: 1, x: 0, y: 0 } }); }; im.onerror = () => this.say('That image could not be opened'); im.src = r.result; }; r.readAsDataURL(f); if (e.target) e.target.value = ''; }
  cropDemo() { const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 800; const g = cv.getContext('2d'); const gr = g.createLinearGradient(0, 0, 1200, 800); gr.addColorStop(0, '#FF9F0A'); gr.addColorStop(.5, '#FF375F'); gr.addColorStop(1, '#5D5BE5'); g.fillStyle = gr; g.fillRect(0, 0, 1200, 800); g.fillStyle = 'color-mix(in srgb, var(--ink) 85%, transparent)'; g.beginPath(); g.arc(700, 360, 170, 0, 7); g.fill(); g.fillStyle = '#1C1C1E'; g.beginPath(); g.arc(640, 330, 22, 0, 7); g.arc(760, 330, 22, 0, 7); g.fill(); g.lineWidth = 14; g.strokeStyle = '#1C1C1E'; g.beginPath(); g.arc(700, 400, 70, 0.2, Math.PI - 0.2); g.stroke(); this.setState({ crop: { src: cv.toDataURL('image/jpeg', .9), iw: 1200, ih: 800, z: 1, x: 0, y: 0 } }); }
  pdef(n) { return { sec: { lockKind: 'PIN', pin1: '', tPin: false, tDecoy: false, decoyPin: '', tDecoyStart: false, decoyAl: { juniper: true, quiet: true }, decoyPl: { focus: true }, tBio: false, bioOpens: 'Full library' }, real: { ...FM_SET_DEFAULT }, decoy: null }; }
  suStart(mode) { const s = this.state; const n = this.people().length; this.setState({ setup: mode === 'edit' ? { mode, step: 'name', name: s.profile, bg: (this.people().find((x) => x.n === s.profile) || {}).bg || FM_COLORS[0], img: (this.people().find((x) => x.n === s.profile) || {}).img || '', pin: '', orig: s.profile } : { mode, step: 'name', name: '', bg: FM_COLORS[n % FM_COLORS.length], pin: '' }, whoPick: false, avatar: false, menu: null }); }
  suNext() { const s = this.state; const u = s.setup; if (!u) return; const name = (u.name || '').trim();
    if (u.step === 'name') { if (!name) { this.say('Type a name first'); return; } if (this.people().some((p) => p.n.toLowerCase() === name.toLowerCase() && p.n !== u.orig)) { this.say('Someone on this device already uses that name'); return; }
      if (u.mode === 'edit') { this.renameP(u.orig, name, u.bg, u.img || ''); this.setState({ setup: null }); this.say('Profile saved'); return; }
      this.setState({ setup: { ...u, name, step: 'pin' } }); return; }
    if (u.step === 'music') { this.suFinish(u.pin || ''); return; }
    if (u.pin && this.pshort(u.pin, u.kind)) { this.say(this.pshort(u.pin, u.kind)); return; }
    if (u.mode === 'first') { this.setState({ setup: { ...u, step: 'music' }, mfPerm: 'ask', mf: [] }); return; } this.suFinish(u.pin || ''); }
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
    const item = (id, n, sub, ic, x) => { all[id] = n; const on = out === id; return { id, n, sub, ic, on: on ? 'true' : 'false', color: on ? 'var(--accent-ink)' : 'var(--ink)', subColor: on ? 'var(--accent-ink)' : 'var(--muted)', check: on, op: x && x.off ? '.45' : '1', pick: () => { if (x && x.off) { this.say(n + ' is offline. Open FluidMusic on it first.'); return; } this.setState({ outDev: id, outOpen: false }); this.say(id === 'this' ? 'Playing on ' + selfName.toLowerCase() : x && x.fm ? 'Now playing on ' + n + '. This ' + (dev === 'TV' ? 'TV' : dev) + ' is the remote.' : 'Playing on ' + n); } }; };
    const groups = [{ h: 'This device', items: [item('this', selfName, dev === 'TV' ? 'TV speakers or whatever is plugged in' : dev === 'computer' ? 'Speakers or headphones plugged in here' : 'Speaker or headphones plugged in here', IC[dev] || IC.computer)] },
      { h: 'Bluetooth', items: paired.map((k) => item(k, BT[k].n, BT[k].sub, BT[k].ic)) },
      { h: 'Speakers on your Wi-Fi', items: NET.map((d) => item(d.id, d.n, d.sub, d.ic)) },
      { h: 'FluidMusic on your server', items: FMD.map((d) => item(d.id, d.n, d.off ? 'Offline · last seen Nov 30' : 'Plays straight from your server', d.ic, { fm: true, off: d.off })) }];
    const isBt = out.startsWith('bt'); const remote = out !== 'this'; const name = all[out] || selfName; const scanning = !!s.btScan;
    return { outGroups: groups, outOn: !!s.outOpen, openOut: () => this.setState({ outOpen: !this.state.outOpen }), closeOut: () => this.setState({ outOpen: false, btScan: false }), outName: name, outRemote: remote, outLocal: !remote,
      outBar: 'Playing on ' + name, outIc: (groups.flatMap((g) => g.items).find((i) => i.id === out) || {}).ic || IC.computer, outBtn: remote ? 'var(--accent-ink)' : 'var(--ink2)', outBtnBg: remote ? 'color-mix(in srgb, var(--accent) 28%, transparent)' : 'transparent',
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
    const chip = (t, on, go) => ({ t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--ctl)', color: on ? '#FFFFFF' : 'var(--ink)', go });
    // profiles
    const who = this.people().map((p) => { const sec = this.pget(p.n).sec; return { n: p.n, i: this.pi(p.n), bg: this.pbg(p.n), cur: s.profile === p.n && !s.locked, sub: s.profile === p.n && !s.locked ? 'Using now' : sec.tPin ? (sec.lockKind === 'Password' ? 'Password' : 'PIN') : 'No lock', pick: () => this.pickWho(p.n) }; });
    const meP = { n: s.profile, bg: this.pbg(s.profile) }; const lockN = s.lockFor || s.profile || ''; const lockP = { n: lockN, bg: this.pbg(lockN) }; const lockSec = this.pget(lockN).sec;
    // servers full screen
    const q = (s.srvQ || '').toLowerCase(); const sf = s.srvFilt || 'All';
    const allSrv = s.servers.map((x) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), tag: x.main ? 'Main' : 'Backup', tagBg: x.main ? 'var(--accent)' : 'var(--line2)', dot: s.tOffline ? 'var(--muted)' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961',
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
        tSkip: { aria: d.skip ? 'true' : 'false', bg: d.skip ? '#30D158' : 'var(--line2)', left: d.skip ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('skip', !d.skip) },
        tWifiB: { aria: d.wifi ? 'true' : 'false', bg: d.wifi ? '#30D158' : 'var(--line2)', left: d.wifi ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('wifi', !d.wifi) },
        tChg: { aria: d.chg ? 'true' : 'false', bg: d.chg ? '#30D158' : 'var(--line2)', left: d.chg ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('chg', !d.chg) },
        now: () => { upd('last', 'just now'); upd('ok', true); this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Uploaded an encrypted backup (38 MB)'); this.setState({ bk: { ...this.state.bk, hist: [{ at: 'Just now', dest: d.n, size: '38 MB', ok: true, note: 'Encrypted · zstd' }].concat(this.state.bk.hist) } }); this.say('Backed up to ' + d.n); },
        test: () => { this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Tested a backup destination'); this.say(d.n + ': connected, can write, ' + (d.type === 'local' ? '412 GB free' : 'bucket found')); },
        remove: () => { this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.filter((y) => y.id !== d.id) }, bkEdit: null }); this.say(d.n + ' removed. Backups already there stay where they are.'); } }; });
    const T0 = BK_TYPES.find((t) => t.id === s.bkType) || null; const bf = s.bkForm || {};
    const bkGroups = ['On this device', 'S3 storage', 'Cloud drives', 'Your own server'].map((g) => ({ g, items: BK_TYPES.filter((t) => t.g === g && (!t.apple || dev !== 'tv')).map((t) => ({ n: t.n, on: s.bkType === t.id ? 'true' : 'false', bd: s.bkType === t.id ? 'var(--accent)' : 'var(--line)', pick: () => this.setState({ bkType: t.id, bkForm: { n: t.n }, bkTest: 'idle' }) })) }));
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
    const pq = (s.pq || '').toLowerCase(); const cmdRows = cmds.filter(([t]) => !pq || t.toLowerCase().includes(pq)).map(([t, f], i) => ({ t, bg: i === 0 ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'transparent', run: () => { this.setState({ palette: false, pq: '' }); f(); } }));
    const scope = (k) => k === 'me' ? 'Only for ' + s.profile + (decoy ? ' (decoy mode)' : '') + ' on this ' + dev : k === 'dev' ? 'For everyone on this ' + dev : 'For everyone, on every device. Syncs to your servers.';
    return {
      themeVars: fmVars(s.theme, s.themeCustom, s.appear), appearOpts: chip, appear: s.appear,
      appearSeg: ['Dark', 'Light', 'Match system'].map((t) => ({ t, on: s.appear === t ? 'true' : 'false', bg: s.appear === t ? 'var(--accent)' : 'transparent', color: s.appear === t ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ appear: t }) })), lightNote: s.appear !== 'Dark' ? 'In light mode, a theme sets the accent color.' : '',
      // profiles
      whoOn: !!s.whoPick && !s.setup, whoList: who, openWho: () => this.setState({ whoPick: true, avatar: false }), closeWho: () => this.setState({ whoPick: false }), whoCanClose: !s.locked && !!s.profile, addProfile: () => this.suStart('add'), editProfile: () => this.suStart('edit'),
      ...(() => { const u = s.setup || {}; const first = u.mode === 'first'; return { suOn: !!s.setup, suName: u.name || '', onSuName: (e) => this.setState({ setup: { ...this.state.setup, name: e.target.value.slice(0, 20) } }),
        suColors: FM_COLORS.map((c) => ({ c, on: u.bg === c ? 'true' : 'false', ring: u.bg === c ? '3px solid #FFFFFF' : 'none', label: 'Color ' + c, pick: () => this.setState({ setup: { ...this.state.setup, bg: c } }) })),
        suStepName: u.step === 'name', suStepPin: u.step === 'pin', suPin: u.pin || '', onSuPin: (e) => this.setState({ setup: { ...this.state.setup, pin: this.pclean(e.target.value, this.state.setup.kind) } }),
        suKinds: ['PIN', 'Password'].map((t) => { const on = (u.kind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ setup: { ...this.state.setup, kind: t, pin: '' } }) }; }),
        suIsPw: u.kind === 'Password', suIsPinKind: u.kind !== 'Password', suPinMode: u.kind === 'Password' ? 'text' : 'numeric', suPinMax: String(this.pmax(u.kind)), suPinPh: u.kind === 'Password' ? 'At least 8 characters' : 'PIN', suPinWidth: u.kind === 'Password' ? '280px' : '200px', suPwCount: (u.pin || '').length + ' / ' + this.pmax(u.kind), suPwShort: u.kind === 'Password' && (u.pin || '').length > 0 && (u.pin || '').length < 8, suPwColor: u.kind !== 'Password' ? 'var(--muted)' : (u.pin || '').length >= 8 ? '#30D158' : 'var(--muted)', suPwHint: u.kind !== 'Password' ? '' : (u.pin || '').length >= 8 ? 'Long enough' : 'At least 8 characters', suCountW: u.kind === 'Password' ? '280px' : '200px',
        suTitle: u.step === 'music' ? 'Where\'s your music?' : first ? 'Welcome to FluidMusic' : u.mode === 'add' ? 'Add a profile' : 'Edit profile', suSub: u.step === 'pin' ? 'A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers and symbols. You can change it later in Settings.' : first ? 'What should we call you? Each person who uses this ' + dev + ' gets their own profile, with their own likes, settings and PIN.' : u.mode === 'add' ? 'Who else listens on this ' + dev + '?' : 'Change the name or color.',
        suPinTitle: 'Add a PIN or password?', suInitial: u.img ? '' : ((u.name || '').trim()[0] || '?').toUpperCase(), suBg: this.avBg(u.bg || 'var(--accent)', u.img), onSuPhoto: (e) => this.suPhoto(e), suHasPhoto: !!u.img, suPhotoText: u.img ? 'Change photo' : 'Add a photo', suNoPhoto: () => this.setState({ setup: { ...this.state.setup, img: '' } }),
        suPics: ALBUMS.slice(0, 6).map((a) => ({ bg: 'url(' + a.img + ') center / cover no-repeat', label: 'Use the ' + a.t + ' cover', on: u.img === a.img ? 'true' : 'false', ring: u.img === a.img ? '3px solid #FFFFFF' : 'none', pick: () => this.setState({ setup: { ...this.state.setup, img: a.img } }) })),
        suNextText: u.step === 'music' ? 'Finish' : u.step === 'pin' ? (u.pin ? (first ? 'Continue' : 'Finish') : 'Skip for now') : u.mode === 'edit' ? 'Save' : 'Continue', suNext: () => this.suNext(),
        suCanBack: u.step === 'pin' || u.step === 'music' || !first, suBackText: u.step === 'pin' || u.step === 'music' ? 'Back' : 'Cancel', suBack: () => u.step === 'music' ? this.setState({ setup: { ...u, step: 'pin' } }) : u.step === 'pin' ? this.setState({ setup: { ...u, step: 'name', pin: '' } }) : this.setState({ setup: null, whoPick: u.mode === 'add' && !s.profile }),
        suIsEdit: u.mode === 'edit', suRemove: () => this.removeP(u.orig), suRemoveText: 'Remove ' + (u.orig || '') + ' from this ' + dev, suNameKey: (e) => { if (e.key === 'Enter') this.suNext(); } }; })(),
      previewOn: !!s.preview, previewDecoy: () => this.previewDecoy(), exitPreview: () => this.exitPreview(), canPreview: !decoy,
      ...this.shufVals(s), ...this.outVals(s), ...this.plugVals(s), ...this.mfVals(s), ...this.cropVals(s, this.dev() === 'phone' ? 300 : 320), suStepMusic: (s.setup || {}).step === 'music', mixes: this.mixList(c.visIds || []).map((m) => ({ ...m, play: () => this.playAny(m.ids), open: () => this.playAny(m.ids) })), newFinds: this.newToYou().map((x) => ({ ...x, play: () => this.playAny([x.id]) })), hasMixes: !decoy && this.mixList(c.visIds || []).length > 0, hasFinds: !decoy && this.discOn() && this.newToYou().length > 0,
      tDisc: this.tg ? this.tg('tDisc', 'Suggest new music') : null, tDiscFree: this.tg ? this.tg('discFree', 'Only free and Creative Commons songs') : null, discLevelOpts: sel(['Familiar', 'Balanced', 'Adventurous'], s.discLevel || 'Balanced'), onDiscLevel: (e) => this.setState({ discLevel: e.target.value }),
      discSeg: ['Familiar', 'Balanced', 'Adventurous'].map((t) => ({ t, on: (s.discLevel || 'Balanced') === t ? 'true' : 'false', bg: (s.discLevel || 'Balanced') === t ? 'var(--accent)' : 'transparent', color: (s.discLevel || 'Balanced') === t ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ discLevel: t }) })),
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
      lockKinds: ['PIN', 'Password'].map((t) => { const on = (s.lockKind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setKind(t) }; }),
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
      bkEnc: { aria: B0.enc ? 'true' : 'false', bg: B0.enc ? '#30D158' : 'var(--line2)', left: B0.enc ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => { this.setState({ bk: { ...B0, enc: !B0.enc } }); this.say(B0.enc ? 'Backups will not be encrypted. Anyone who gets the file can read it.' : 'Backups are encrypted again'); } },
      bkMedia: { aria: B0.media ? 'true' : 'false', bg: B0.media ? '#30D158' : 'var(--line2)', left: B0.media ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => this.setState({ bk: { ...B0, media: !B0.media } }) },
      bkEncText: B0.enc ? 'On · XChaCha20-Poly1305 · key kept in this ' + dev + '’s secure storage' : 'Off · backups can be read by anyone who has the file', bkEncColor: B0.enc ? 'var(--muted)' : '#FF9F0A',
      bkStatus: dests.length ? 'Last backup ' + (B0.dests[0].last || 'never') + ' · next ' + (B0.dests[0].next || 'soon') : 'No backups yet', bkNoteDev: dev !== 'computer' ? 'On iPhone and iPad, iOS picks the exact moment a background backup runs, so it can be a little late. Android runs it on time.' : 'FluidMusic quits when you close its window. If a backup was due while it was closed, it runs as soon as you open the app.',
      bkAddOn: !!s.bkAdd, openBkAdd: () => this.setState({ bkAdd: true, bkType: null, bkForm: {}, bkTest: 'idle' }), closeBkAdd: () => this.setState({ bkAdd: false }), bkGroups, bkTypeOn: !!T0, bkTypeName: T0 ? T0.n : '', bkFields, bkOauth: !!(T0 && T0.oauth), bkSignedIn: !!bf.signed,
      bkSign: () => { this.setState({ bkForm: { ...bf, signed: true } }); this.say('Signed in. FluidMusic can only see its own folder.'); }, bkName: bf.n || '', onBkName: (e) => this.setState({ bkForm: { ...this.state.bkForm, n: e.target.value } }),
      bkTestText: { idle: 'Test connection', busy: 'Testing', ok: 'Connected · can write', bad: 'Could not connect' }[s.bkTest || 'idle'], bkTestColor: s.bkTest === 'ok' ? '#30D158' : s.bkTest === 'bad' ? '#FF6961' : 'var(--ink)',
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
      updChan: ['Stable', 'Beta'].map((t) => ({ t, on: s.updChan === t ? 'true' : 'false', bg: s.updChan === t ? 'var(--accent)' : 'transparent', color: s.updChan === t ? '#FFFFFF' : 'var(--ink)', pick: () => { this.setState({ updChan: t }); if (t === 'Beta') this.say('Beta builds come from GitHub pre-releases. They can have bugs.'); } })),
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
  checkUpd2() { this.setState({ updSt: 'checking' }); this.log('api.github.com', 'Checked for updates (no personal data sent)'); this.to11 = setTimeout(() => this.setState({ updSt: this.state.ver === '0.10.0' ? 'none' : 'avail', updLast: 'just now', updDlg: this.state.ver === '0.10.0' ? null : 'avail' }), 900); }
  copyDiag() { const s = this.state; const txt = 'FluidMusic ' + s.ver + ' · ' + this.dev() + '\nServers: ' + s.servers.length + ' (' + s.servers.filter((x) => x.st === 'ok').length + ' online)\nConnection: ' + this.connLabel() + '\nSync: ' + s.syncEvery + '\nBackups: ' + s.bk.dests.length + ' destinations\nNo names, addresses, keys or library contents are included.';
    try { navigator.clipboard.writeText(txt); } catch (e) {} this.say('Diagnostics copied. Names, addresses and keys are left out.'); }
  plugSt() { return this.state.plugs || {}; }
  plugGet(p) { const o = this.plugSt()[p.id] || {}; return { inst: o.inst !== undefined ? o.inst : p.inst, on: o.on !== undefined ? o.on : p.on, crash: o.crash !== undefined ? o.crash : (p.crash || 0), open: !!o.open }; }
  plugSet(id, patch) { const st = this.plugSt(); this.setState({ plugs: { ...st, [id]: { ...(st[id] || {}), ...patch } } }); }
  plugVals(s) {
    const TOG = (on) => ({ aria: on ? 'true' : 'false', tbg: on ? 'var(--accent)' : 'var(--line2)', left: on ? '21px' : '3px', pleft: on ? '22px' : '2px' });
    const row = (p) => { const g = this.plugGet(p); const dead = g.crash >= 3; const live = g.on && !dead;
      return { ...p, ...TOG(live), i: p.side ? '?' : p.n[0], revText: p.rev ? 'Reviewed' : 'Not reviewed', revColor: p.rev ? '#30D158' : '#FFB340', revBd: p.rev ? 'rgba(48,209,88,.4)' : 'rgba(255,179,64,.45)',
        st: dead ? 'Stopped after crashing 3 times. Music kept playing.' : live ? 'Running in its sandbox' : 'Off', stColor: dead ? '#FF6961' : live ? '#30D158' : 'var(--muted)', dead, notDead: !dead,
        errText: dead ? 'Last error: ' + (p.err || 'stopped responding') : '', open: g.open, chev: g.open ? 'rotate(180deg)' : 'none', isImport: p.id === 'links' && live,
        toggleOpen: () => this.plugSet(p.id, { open: !g.open }),
        flip: () => { if (dead) { this.plugSet(p.id, { crash: 0, on: true }); this.say(p.n + ' is running again. If it crashes 3 more times it turns off.'); return; } this.plugSet(p.id, { on: !g.on }); this.say(p.n + (g.on ? ' turned off' : ' turned on')); },
        retry: () => { this.plugSet(p.id, { crash: 0, on: true }); this.say(p.n + ' is running again. If it crashes 3 more times it turns off.'); },
        remove: () => { this.plugSet(p.id, { inst: false, on: false, open: false }); this.say(p.n + ' removed. Its settings and sign-in were deleted.'); },
        install: () => this.setState({ plugAsk: p.id, plugCat: false, plugWarn: false }) }; };
    const all = PLUG_ALL.map(row); const inst = all.filter((p) => this.plugGet(p).inst); const KO = { Import: 0, Source: 1, Store: 2 }; const cat = all.filter((p) => !this.plugGet(p).inst && !p.side).sort((a, b) => (KO[a.kind] ?? 3) - (KO[b.kind] ?? 3));
    const ask = s.plugAsk ? all.find((p) => p.id === s.plugAsk) : null;
    const st = s.impStage || 'idle'; const url = s.impUrl || '';
    const srcOf = (u) => /youtu/i.test(u) ? 'YouTube' : /spotify/i.test(u) ? 'Spotify' : /deezer/i.test(u) ? 'Deezer' : /apple/i.test(u) ? 'Apple Music' : /soundcloud/i.test(u) ? 'SoundCloud' : 'that page';
    const libRows = ALBUMS.slice(0, 3).flatMap((a) => a.tr.slice(0, 2).map((t) => ({ t, a: a.ar, w: 'In your library', c: '#30D158' })));
    const freeRows = IMPORT_FREE.map((x) => ({ ...x, c: 'var(--accent-ink)' })); const missRows = IMPORT_MISS.map((x) => ({ ...x, w: 'Not found · goes to Wishlist', c: 'var(--muted)' }));
    const dlFree = s.impFree !== false;
    return {
      plugRows: inst, plugCatRows: cat, plugCatEmpty: cat.length === 0, plugCount: inst.length + ' installed',
      plugCatOn: !!s.plugCat, openPlugCat: () => this.setState({ plugCat: true }), closePlugCat: () => this.setState({ plugCat: false }),
      plugWarnOn: !!s.plugWarn, openPlugWarn: () => this.setState({ plugWarn: true, plugCat: false }), closePlugWarn: () => this.setState({ plugWarn: false }),
      plugPickFile: () => this.setState({ plugWarn: false, plugAsk: 'side' }),
      plugAskOn: !!ask, plugAsk: ask || { n: '', perms: [], by: '', k: '' }, plugAskSide: !!(ask && ask.side), plugAskRev: !!(ask && ask.rev),
      closePlugAsk: () => this.setState({ plugAsk: null }),
      plugAllow: () => { if (!ask) return; this.plugSet(ask.id, { inst: true, on: true, crash: 0 }); this.setState({ plugAsk: null }); this.say(ask.n + ' installed and running in its sandbox'); },
      impOn: !!s.impOpen, openImport: () => this.setState({ impOpen: true, impStage: 'idle', impUrl: '' }), closeImport: () => this.setState({ impOpen: false }),
      impUrl: url, onImpUrl: (e) => this.setState({ impUrl: e.target.value }),
      impIdle: st === 'idle', impLoading: st === 'loading', impDone: st === 'done',
      impLook: () => { if (!url.trim()) { this.say('Paste a playlist link first'); return; } this.setState({ impStage: 'loading' }); setTimeout(() => this.setState({ impStage: 'done' }), 900); },
      impDemo: () => this.setState({ impUrl: 'https://www.youtube.com/playlist?list=PL-example-road-trip' }),
      impSrc: srcOf(url), impName: 'Sunday road trip', impSum: libRows.length + ' in your library · ' + freeRows.length + ' free to download · ' + missRows.length + ' not found',
      impRows: libRows.concat(freeRows, missRows), impFreeOn: dlFree, impFree: { ...TOG(dlFree), bg: dlFree ? 'var(--accent)' : 'var(--line2)', label: 'Download the free songs', flip: () => this.setState({ impFree: !dlFree }) },
      impAgain: () => this.setState({ impStage: 'idle', impUrl: '' }),
      impMake: () => { this.setState({ impOpen: false, impStage: 'idle', impUrl: '' }); this.say('Made "Sunday road trip" with ' + libRows.length + ' songs.' + (dlFree ? ' ' + freeRows.length + ' free songs are downloading.' : '') + ' ' + missRows.length + ' went to your Wishlist.'); }
    };
  }
  cropGeom(c, V) { const base = V / Math.min(c.iw, c.ih); const w = c.iw * base * c.z, h = c.ih * base * c.z; const mx = (w - V) / 2, my = (h - V) / 2; const x = Math.max(-mx, Math.min(mx, c.x)), y = Math.max(-my, Math.min(my, c.y)); return { w, h, x, y, bx: (V - w) / 2 + x, by: (V - h) / 2 + y }; }
  cropVals(s, V) { const c = s.crop; if (!c) return { cropOn: false, crop: { bg: '', bsize: '', bpos: '', zoom: '1', zoomText: '', pv: '' }, cropTry: () => this.cropDemo() };
    const g = this.cropGeom(c, V); const ptr = this._cp || (this._cp = {});
    const setZ = (z) => { z = Math.max(1, Math.min(4, z)); this.setState({ crop: { ...this.state.crop, z } }); };
    return { cropOn: true, crop: { bg: 'url(' + c.src + ')', bsize: g.w + 'px ' + g.h + 'px', bpos: g.bx + 'px ' + g.by + 'px', zoom: String(c.z), zoomText: Math.round(c.z * 100) + '%', pv: 'url(' + c.src + ') ' + (g.bx / V * 100 * 0 + (g.bx * 64 / V)) + 'px ' + (g.by * 64 / V) + 'px / ' + (g.w * 64 / V) + 'px ' + (g.h * 64 / V) + 'px no-repeat' },
      cropDown: (e) => { ptr[e.pointerId] = { x: e.clientX, y: e.clientY }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {} },
      cropMove: (e) => { const p = ptr[e.pointerId]; if (!p) return; const ids = Object.keys(ptr); const cc = this.state.crop; if (!cc) return;
        if (ids.length >= 2) { const [a, b] = ids.map((k) => ptr[k]); const d0 = Math.hypot(a.x - b.x, a.y - b.y); p.x = e.clientX; p.y = e.clientY; const d1 = Math.hypot(a.x - b.x, a.y - b.y); if (d0 > 0) setZ(cc.z * d1 / d0); return; }
        const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; const gg = this.cropGeom(cc, V); this.setState({ crop: { ...cc, x: gg.x + dx, y: gg.y + dy } }); },
      cropUp: (e) => { delete ptr[e.pointerId]; },
      cropWheel: (e) => { e.preventDefault && e.preventDefault(); setZ(this.state.crop.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); },
      onCropZoom: (e) => setZ(parseFloat(e.target.value)), cropIn: () => setZ(c.z + 0.25), cropOut: () => setZ(c.z - 0.25),
      cropReset: () => this.setState({ crop: { ...c, z: 1, x: 0, y: 0 } }), cropCancel: () => { this._cp = {}; this.setState({ crop: null }); },
      cropSave: () => { const cc = this.state.crop; const im = new Image(); im.onload = () => { const S = 256, gg = this.cropGeom(cc, V), k = S / V; const cv = document.createElement('canvas'); cv.width = S; cv.height = S; cv.getContext('2d').drawImage(im, gg.bx * k, gg.by * k, gg.w * k, gg.h * k); this._cp = {}; this.setState({ crop: null, setup: { ...this.state.setup, img: cv.toDataURL('image/jpeg', 0.88) } }); this.say('Photo set'); }; im.src = cc.src; },
      cropTry: () => this.cropDemo() };
  }
  mfVals(s) { const ph = this.dev() === 'phone'; const perm = s.mfPerm || 'ok';
    const DEF = ph ? [{ p: 'Music', st: 'songs', n: 1284 }, { p: 'Download', st: 'empty' }, { p: 'SD card/Music', st: 'noaccess' }] : [{ p: '~/Music', st: 'songs', n: 4212 }, { p: '~/Downloads', st: 'empty' }, { p: '/Volumes/Archive/Lossless', st: 'noaccess' }];
    const list = s.mf && s.mf.length ? s.mf : (perm === 'ok' && !s.mf ? DEF : (s.mf || []));
    const ST = { songs: ['#30D158', 'M9 18V5l11-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'], empty: ['var(--muted)', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'], reading: ['#64D2FF', 'M12 3a9 9 0 1 0 9 9'], noaccess: ['#FF9F0A', 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4'] };
    const label = (f) => f.st === 'songs' ? f.n.toLocaleString('en-US') + ' songs' : f.st === 'empty' ? 'No music yet' : f.st === 'reading' ? 'Reading… ' + (f.n || 0).toLocaleString('en-US') + ' songs so far' : 'No access';
    const upd = (p, patch) => this.setState({ mf: (this.state.mf && this.state.mf.length ? this.state.mf : list).map((x) => x.p === p ? { ...x, ...patch } : x) });
    const read = (p, total) => { upd(p, { st: 'reading', n: 0 }); let n = 0; const t = setInterval(() => { n = Math.min(total, n + Math.ceil(total / 6)); if (n >= total) { clearInterval(t); upd(p, { st: total ? 'songs' : 'empty', n: total }); } else upd(p, { st: 'reading', n }); }, 220); };
    const rows = list.map((f) => ({ p: f.p, label: label(f), color: ST[f.st][0], icon: ST[f.st][1], spin: f.st === 'reading' ? 'pSpin 1s linear infinite' : 'none', noAccess: f.st === 'noaccess', canRescan: f.st === 'songs' || f.st === 'empty',
      fix: () => { this.say(ph ? 'Allowed access to ' + f.p : 'Access granted to ' + f.p); read(f.p, ph ? 316 : 8268); }, rescan: () => read(f.p, f.n || 0), remove: () => this.setState({ mf: list.filter((x) => x.p !== f.p) }) }));
    const total = list.reduce((a, f) => a + (f.st === 'songs' || f.st === 'reading' ? (f.n || 0) : 0), 0);
    return { mfAsk: perm === 'ask', mfOk: perm === 'ok', mfRows: rows, mfNone: perm === 'ok' && rows.length === 0, mfTotal: total ? total.toLocaleString('en-US') + ' songs found' : 'No songs yet',
      mfAllow: () => { this.setState({ mfPerm: 'ok', mf: DEF.map((f) => ({ ...f, st: f.st === 'songs' ? 'reading' : f.st, n: 0 })) }); setTimeout(() => read(DEF[0].p, DEF[0].n), 50); },
      mfAdd: () => { const p = ph ? 'USB drive/Music' : '/Volumes/USB/Music'; if (list.some((x) => x.p === p)) { this.say('That folder is already in your library'); return; } this.setState({ mf: list.concat([{ p, st: 'reading', n: 0 }]) }); setTimeout(() => read(p, ph ? 512 : 1930), 50); this.say('Added ' + p); },
      mfServer: () => this.say('You can connect a server any time in Settings, Servers and sync'),
      mfPermTitle: ph ? 'Let FluidMusic see your music' : 'Choose where your music is', mfPermText: ph ? 'FluidMusic needs permission to read music on this phone. It only reads your music folders and never changes your files.' : 'FluidMusic reads your Music folder and any others you add. It never moves or changes your files.', mfAllowText: ph ? 'Allow access' : 'Use my Music folder' };
  }

  alb(id) { const s = this.state; const b = ALBUMS.find((a) => a.id === id); const o = s.albumTags[id] || {}; return { ...b, t: o.t ?? b.t, ar: o.ar ?? b.ar, y: o.y ?? b.y, g: o.g ?? b.g, label: o.label ?? b.label, cat: o.cat ?? b.cat, type: o.type ?? b.type, img: s.covers[id] || b.img }; }
  trk(id) {
    const s = this.state; const b = this.db.T[id]; if (!b) return null;
    if (b.ext) return { ...b, album: SVC_NAME[b.ext.svc], albumArtist: b.artist, img: b.ext.img, year: '', genre: b.ext.g };
    if (b.pod) return { ...b, album: b.pod.t, albumArtist: b.pod.t, img: b.pod.img, year: '2026', genre: 'Podcast', bpm: '100' };
    const a = this.alb(b.al); const o = s.tags[id] || {};
    return { ...b, a, title: o.title ?? b.title, artist: o.artist ?? a.ar, album: a.t, albumArtist: a.ar, year: o.year ?? String(a.y), genre: o.genre ?? a.g, composer: o.composer ?? b.composer, trackNo: o.trackNo ?? ((b.i + 1) + '/' + a.tr.length), disc: o.disc ?? '1/1', bpm: o.bpm ?? String(b.bpm), comment: o.comment ?? '', img: s.tcovers[id] || a.img };
  }
  visAlbums() { const s = this.state; return s.mode === 'decoy' ? ALBUMS.filter((a) => s.decoyAl[a.id]) : ALBUMS; }
  visIds() { return this.visAlbums().flatMap((a) => a.ids); }
  dlState(id) {
    const s = this.state; const b = this.db.T[id]; if (!b) return 'none'; if (b.ext) return s.saved[id] ? 'done' : 'ext';
    const d = s.dl[id]; if (!d) return 'server'; if (d.s === 'done') return 'done'; if (!this.can()) return 'wait'; return d.s;
  }
  liked() { return this.state.likes[this.state.profile] || {}; }
  cur() { return this.state.queue[this.state.qi]; }
  say(msg) { this.setState({ toast: msg, toastAt: Date.now() }); }
  tick() {
    const s = this.state; const up = {}; let dl = s.dl; let ch = false;
    if (s.playing && !s.radio) {
      const id = this.cur(); const d = this.db.T[id] ? this.db.T[id].dur : 200;
      const step = this.db.T[id] && this.db.T[id].pod ? s.speed : 1;
      if (s.t + step >= d) this.advance(1, true); else up.t = s.t + step;
      const b = this.db.T[id]; if (b && !b.ext && s.tAuto && !s.tOffline && this.dlState(id) === 'server') { dl = { ...dl, [id]: { s: 'queued', p: 0, auto: true } }; ch = true; }
    }
    const keys = Object.keys(dl); const k = keys.find((x) => dl[x].s === 'dl') || keys.find((x) => dl[x].s === 'queued');
    if (k && this.can()) { const e = { ...dl[k] }; e.p = Math.min(100, e.p + Math.max(8, Math.round(250 / Math.max(this.db.T[k].sizeMB, 1)))); e.s = e.p >= 100 ? 'done' : 'dl'; dl = { ...dl, [k]: e }; ch = true; }
    if (ch) up.dl = dl;
    if (s.toast && Date.now() - s.toastAt > 2800) up.toast = null;
    if (Object.keys(up).length) this.setState(up);
  }
  advance(dir, auto) {
    const s = this.state; if (s.radio) return;
    if (auto && s.repeat === 2) { this.setState({ t: 0 }); return; }
    if (dir < 0 && s.t > 3) { this.setState({ t: 0 }); return; }
    let qi = s.qi + dir;
    if (s.shuffle && dir > 0 && s.queue.length > 1) qi = (s.qi + 1 + (fmH(String(s.t) + s.qi) % (s.queue.length - 1))) % s.queue.length;
    if (qi >= s.queue.length) { if (s.repeat === 1) qi = 0; else { this.setState({ queue: s.queue.concat(this.visIds().slice(0, 6)), qi, t: 0 }); return; } }
    this.setState({ qi: Math.max(0, qi), t: 0 });
  }
  playList(ids, i, shuffle) { if (!ids.length) return; if (this.state.tOffline) { const ok = ids.filter((id) => ['done', 'local'].includes(this.dlState(id))); if (!ok.length) { this.say('Offline mode is on. Only downloaded songs play.'); return; } if (!ok.includes(ids[i || 0])) { ids = ok; i = 0; } } this.setState({ queue: ids.slice(), qi: i || 0, t: 0, playing: true, radio: null, sheet: null, shuffle: shuffle ? true : this.state.shuffle }); }
  push(route, arg) { const s = this.state; this.setState({ stack: s.stack.concat([{ route, arg }]), sheet: null, np: false }); }
  queueDl(ids) { const dl = { ...this.state.dl }; ids.forEach((id) => { if (this.dlState(id) === 'server') dl[id] = { s: 'queued', p: 0 }; }); this.setState({ dl }); }
  removeDl(ids) { const dl = { ...this.state.dl }; ids.forEach((id) => { delete dl[id]; }); this.setState({ dl }); }
  like(id) { const s = this.state; const m = { ...this.liked() }; if (m[id]) delete m[id]; else m[id] = true; this.setState({ likes: { ...s.likes, [s.profile]: m } }); }
  tg(key, label) { const on = !!this.state[key]; return { on, aria: on ? 'true' : 'false', bg: on ? '#30D158' : 'var(--line2)', left: on ? '22px' : '2px', label, flip: () => { this.setState({ [key]: !on }); this.onFlip(key, !on); } }; }
  onFlip(key, on) { this.pinGuard(key, on);  if (key === 'tOffline') this.say(on ? 'Offline mode: nothing leaves this phone' : 'Back online'); if (key === 'tPrivate') this.say(on ? 'Private session is on' : 'Private session ended'); if (key === 'tDecoy' && !on) this.setState({ tDecoyStart: false }); }
  chip(list, curVal, onPick) { return list.map((t) => { const on = t === curVal; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--ink)' : 'var(--ctl)', color: on ? 'var(--bg)' : 'var(--ink)', pick: () => onPick(t) }; }); }
  playlists() {
    const vis = this.visIds(); const liked = Object.keys(this.liked()).filter((id) => vis.includes(id));
    const all = [
      { id: 'liked', t: 'Liked songs', img: B.liked, ids: liked },
      { id: 'late', t: 'Late night drives', img: B.late, ids: ['neon-0','salt-1','neon-4','paper-3','neon-5','salt-4','glass-0'] },
      { id: 'focus', t: 'Focus · no lyrics', img: B.focus, ids: ['quiet-0','quiet-2','brandt-1','quiet-4','brandt-3'] },
      { id: 'repeat', t: 'On repeat', img: B.repeat, ids: ['salt-0','paper-0','neon-2','juniper-0','salt-2'] }
    ];
    if (this.state.mode === 'decoy') return all.filter((p) => p.id === 'focus' || p.id === 'liked').map((p) => ({ ...p, ids: p.ids.filter((id) => vis.includes(id)) }));
    return all;
  }
  row(id, i, ctx, list) {
    const s = this.state; const t = this.trk(id); if (!t) return null;
    const isCur = !s.radio && this.cur() === id; const st = this.dlState(id); const d = s.dl[id];
    return { num: ctx === 'album' ? t.i + 1 : i + 1, title: t.title, img: t.img, titleColor: isCur ? 'var(--accent-ink)' : 'var(--ink)',
      sub: (st === 'dl' ? 'Downloading ' + (d ? d.p : 0) + '% · ' : st === 'queued' ? 'Queued · ' : st === 'wait' ? 'Waiting · ' : '') + (t.pod ? t.date + ' · ' + (s.podPos[id] ? fmT(t.dur - s.podPos[id]) + ' left' : fmT(t.dur)) : ctx === 'album' ? t.artist : t.artist + ' · ' + t.album),
      dlMark: st === 'done', markColor: '#30D158', stTitle: st === 'done' ? 'Downloaded' : '',
      canLike: !t.pod, likeLabel: this.liked()[id] ? 'Remove ' + t.title + ' from liked songs' : 'Like ' + t.title, heartColor: this.liked()[id] ? '#FF6482' : 'var(--ink2)', heartFill: this.liked()[id] ? 'currentColor' : 'none', like: () => { const on = !this.liked()[id]; this.like(id); this.say(on ? 'Added to Liked songs' : 'Removed from Liked songs'); },
      play: () => this.playList(list, i), more: () => this.setState({ sheet: 'act', act: id }) };
  }
  // Home and Library sizes, like the desktop mockup (see homeLibVals there).
  phoneHomeLib(vis, pls) {
    const s = this.state; const size = s.libSize || 'many';
    const SONGS = { many: this.visIds(), few: ['salt-0', 'salt-1', 'paper-0', 'juniper-0', 'neon-2'], one: ['salt-0'], none: [] }[size].filter((id) => fmKindOf(this, id) === 'song');
    const T = (id) => this.trk(id); const fmD = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    const albs = vis.filter((a) => a.ids.some((id) => SONGS.includes(id)));
    const album = (a) => { const e = this.alb(a.id); return { t: e.t, cr: e.ar, sub: 'Album · ' + e.ar, img: e.img, round: '8px', added: new Date(a.added).getTime(), played: fmH(a.id + 'p') % 9, open: () => this.push('album', a.id) }; };
    const pl = (p, n) => ({ t: p.t, cr: '', sub: 'Playlist · ' + p.ids.length + ' songs', img: p.img, round: '8px', liked: p.id === 'liked', added: 8e15 + n, played: p.id === 'late' ? 10 : 0, open: () => this.push('playlist', p.id) });
    const art = (n) => ({ t: n, cr: n, sub: 'Artist', img: (ARTISTS[n] || {}).img || B.libradio, round: '50%', added: 0, played: fmH(n) % 7, open: () => this.push('artist', n) });
    const cmp = (a, b) => a.localeCompare(b);
    const sorts = ['Recents', 'Recently added', 'Alphabetical', 'Creator'];
    const order = { Recents: (a, b) => b.played - a.played || b.added - a.added, 'Recently added': (a, b) => b.added - a.added, Alphabetical: (a, b) => cmp(a.t, b.t), Creator: (a, b) => cmp(a.cr || '~', b.cr || '~') || cmp(a.t, b.t) }[s.lSort];
    const mixed = pls.map(pl).concat(vis.map(album), [...new Set(vis.map((a) => this.alb(a.id).ar))].map(art));
    const fmc = fmHomeCtx(this, SONGS, size); const fm = fmShelves(this, SONGS, fmc, { album: (id) => this.push('album', id) });
    const curNow = String(this.cur ? this.cur() : '');
    const pbIdle = size === 'none' && !s.radio && !curNow.startsWith('x:');
    return {
      ...(() => { const c = fmHomeCtx(this, SONGS, size); return { amOn: !!s.amOn, amOpts: c.amOpts, amIntro: c.amIntro, amSrvRows: c.srvRows, amHasSrv: c.srvRows.length > 0, hSrvMore: c.srvMoreText, goServers: c.goServers, amSrvText: c.mainDown ? 'Your main server is down, but a backup took over · ' + c.srvCount : 'Your servers · ' + c.srvCount, amOpen: () => this.setState({ amOn: true, amView: null }), ...fmKindVals(this), ...c.amSearchVals, amClose: () => this.setState({ amOn: false, amView: null }) }; })(),
      pbIdle, pbBusy: !pbIdle, hMadeFor: 'Made for ' + (s.profile || 'you'),
      pChips: ['All', 'Music'].concat(s.mode !== 'decoy' && ['radio', 'all'].includes(s.svcMode || 'all') && !s.tOffline && !['offline', 'server', 'radio', 'nonet', 'nonet-away'].includes(s.netMode) ? ['Radio'] : []).concat(['Podcasts']).map((t) => { const on = (s.pChip || 'All') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--ctl)', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ pChip: on ? 'All' : t }) }; }),
      sizeChips: [['none', '0 songs'], ['one', '1 song'], ['few', '5 songs'], ['many', 'Full library']].map(([k, t]) => ({ t, on: size === k ? 'true' : 'false', bg: size === k ? 'var(--accent)' : 'transparent', color: size === k ? '#FFFFFF' : 'var(--ink2)', pick: () => this.setState({ libSize: k }) })),
      pNone: size === 'none', pOneOld: false, pFewOld: false, pMany: size !== 'none', pSmall: size !== 'none',
      // Round 6: the same layout for every size; shelves fill in as the library grows.
      pQuick: (SONGS.length > 0 && s.mode !== 'decoy' ? [pls.find((p) => p.id === 'liked')].filter(Boolean).map((p) => ({ t: p.t, img: p.img, open: () => this.push('playlist', p.id) })) : []).concat(size === 'many' ? (pls.filter((p) => p.id !== 'liked').slice(0, 3)).map((p) => ({ t: p.t, img: p.img, open: () => this.push('playlist', p.id) })).concat(fm.units.slice(0, 3)) : fm.units.slice(0, 4)).slice(0, 8),
      ...(() => { const c = fmHomeCtx(this, SONGS, size); return {
        pShowRewind: size === 'many' && c.hist && s.mode !== 'decoy', pHasMixes: c.mixes.length > 0, pMixes: c.mixes,
        pFinds: c.finds, pHasFinds: c.finds.length > 0, pRadioOk: c.radio && SONGS.length > 0, hHasFree: c.disc, hPopOk: c.radio, hRadioErr: c.radioErr, radioRetry: c.radioRetry, rdState: c.radioState, rdBlocked: ((s.stack.length ? s.stack[s.stack.length - 1].route : s.tab) === 'radio') && c.radioState !== 'ok', rRadioOk: (s.stack.length ? s.stack[s.stack.length - 1].route : s.tab) === 'radio' && c.radioState === 'ok', rdT: c.radioMsg[0], rdText: c.radioMsg[1], rdBtn: c.radioMsg[2], rdAct: () => { if (c.radioState === 'off') { this.setState({ tab: 'settings', stack: [] }); } else if (c.radioState === 'offline') { window.__fmSetNet('online'); } else c.radioRetry(); }, hNet: !!c.netText, hNetText: c.netText, hSrvRows: c.srvRows, hHasSrvRows: c.srvRows.length > 0, hSrvMore: c.srvMoreText, goServers: c.goServers, hNetBg: c.mainDown ? 'color-mix(in srgb, var(--accent) 14%, var(--card))' : 'color-mix(in srgb, #FF9F0A 16%, var(--card))', hNetLine: c.mainDown ? 'color-mix(in srgb, var(--accent) 40%, transparent)' : 'color-mix(in srgb, #FF9F0A 45%, transparent)', hNetBtn: c.netBtn, hNetAct: c.netAct,
        hNoSvc: c.noSvcNote, hNoSvcLib: c.noSvcNote && SONGS.length > 0, goServices: () => { this.setState({ tab: 'settings', stack: [] }); this.say('Settings › Services'); },
        hNoSvcText: SONGS.length ? 'Connect a music service or radio in Settings for mixes with new music, suggestions and stations.' : 'Connect free music services or radio in Settings to play something while you add your own music.' }; })(),
      pHasRecent: fm.units.length >= 2,
      pRecent: fm.units.slice().sort((x, y) => y.added - x.added).map((x) => ({ ...x, ar: x.kind === 'song' ? 'Song · ' + x.ar : x.ar })),
      hNewRel: fm.newRel, hHasNewRel: fm.newRel.length > 0, hNewRelTitle: fm.newRelTitle, hNewRelSub: fm.newRelSub,
      hTopMusic: fm.topMusic, hHasTopMusic: fm.topMusic.length > 0, hYourSongs: fm.yourSongs, hHasYourSongs: fm.yourSongs.length > 0, hYourSongsTitle: fm.yourSongsTitle, hYourSongsSub: fm.yourSongsSub,
      hDropsTitle: fm.dropsTitle, hDropsSub: fm.dropsSub,
      pArtists: [...new Set(albs.map((a) => this.alb(a.id).ar))].map(art).map((x) => { const n = SONGS.filter((id) => T(id).artist === x.t).length; return { ...x, sub: 'Artist · ' + n + (n === 1 ? ' song' : ' songs') }; }),
      hFree: EXT.filter((x) => x.free).map((x) => ({ t: x.t, sub: x.ar + ' · ' + x.g, img: x.img, round: '10px', open: () => this.playAny([x.id]) })),
      hGenres: [['Pop', '#E8115B', 'x_sundial'], ['Electronic', '#7A5CFF', 'x_drift'], ['Folk', '#B06239', 'x_lantern'], ['Jazz', '#1E3264', 'x_ferry'], ['Hip hop', '#BA5D07', 'x_static'], ['Rock', '#E91429', 'x_tidal'], ['Ambient', '#148A08', 'x_tape'], ['Classical', '#8D67AB', 'x_moss']]
        .map(([t, bg, im]) => ({ t, bg, img: 'images/' + im + '.jpg', play: () => { this.playAny(EXT.filter((x) => x.free).map((x) => x.id)); this.say('Playing free ' + t + ' songs'); } })),
      hPopRadio: STATIONS.filter((r) => r.id !== 'lib').map((r) => ({ t: r.t, sub: r.s, img: r.img, round: '12px', open: () => this.playStation(r.id) })),
      one: SONGS.length === 1 ? { title: T(SONGS[0]).title, sub: T(SONGS[0]).artist + ' · ' + T(SONGS[0]).album, img: T(SONGS[0]).img, play: () => this.playList(SONGS, 0) } : {},
      tiles: size === 'few' ? [pls[0]].map((p) => ({ t: p.t, img: p.img, open: () => this.push('playlist', p.id) })).concat(albs.slice(0, 3).map(album)) : [],
      fewSongs: size === 'few' ? SONGS.map((id, i) => ({ title: T(id).title, artist: T(id).artist, img: T(id).img, dur: fmD(T(id).dur), play: () => this.playList(SONGS, i) })) : [],
      fewAlbums: size === 'few' ? albs.map(album) : [], songCountText: SONGS.length + ' songs',
      addFolder: () => { this.setState({ libSize: size === 'none' ? 'one' : size === 'one' ? 'few' : 'many' }); this.say('Folder added'); },
      addSongs: () => { this.setState({ libSize: size === 'none' ? 'one' : size === 'one' ? 'few' : 'many' }); this.say('Songs copied into your music folder'); },
      lAll: s.libTab === 'All', lMixed: mixed.filter((x) => x.liked).concat(mixed.filter((x) => !x.liked).sort(order)),
      lSortText: s.lSort, lSortNext: () => this.setState({ lSort: sorts[(sorts.indexOf(s.lSort) + 1) % sorts.length] }),
    };
  }

  renderVals() {
    const s = this.state; const decoy = s.mode === 'decoy'; const vis = this.visAlbums(); const visIds = this.visIds(); const pls = this.playlists();
    const top = s.stack.length ? s.stack[s.stack.length - 1] : { route: s.tab, arg: null }; const R = top.route;
    const curId = this.cur(); const ct = this.trk(curId) || this.trk('salt-0');
    const station = s.radio ? STATIONS.concat(RADIO_DIR, s.myStations).find((x) => x.id === s.radio) : null;
    let list = []; let ctx = R; let showArt = true; let showNum = false; let al = null, pl = null, art = null; let emptyText = '';
    if (R === 'album') { const a = this.alb(top.arg); list = a.ids;
      const done = a.ids.filter((id) => this.dlState(id) === 'done').length; const busy = a.ids.some((id) => ['dl','queued'].includes(this.dlState(id))); const tot = a.ids.reduce((n, id) => n + this.db.T[id].dur, 0);
      al = { ...a, meta: a.type + ' · ' + a.y, meta2: a.ids.length + ' songs · ' + Math.round(tot / 60) + ' min · ' + a.fmt, arImg: (ARTISTS[a.ar] || {}).img || a.img, dlDone: done === a.ids.length, dlBusy: busy, dlRing: done === a.ids.length ? '#30D158' : busy ? 'var(--accent-ink)' : 'var(--ink2)', dlLabel: done === a.ids.length ? 'Remove download' : busy ? 'Stop downloading' : 'Download', dlIcon: busy ? 'M9 9h6v6H9z' : done === a.ids.length ? 'M8 12.5l3 3 5-6' : 'M12 7.5v8M8.5 12l3.5 3.5 3.5-3.5', dlNote: busy ? (this.can() ? 'Downloading ' + done + ' of ' + a.ids.length : 'Waiting for Wi-Fi · ' + done + ' of ' + a.ids.length) : '', more: () => this.setState({ sheet: 'album', infoAl: a.id, adraft: null, amb: null }), playing: !s.radio && a.ids.includes(curId) && s.playing, playIcon: !s.radio && a.ids.includes(curId) && s.playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4v16l13-8z', toggle: () => { if (!s.radio && a.ids.includes(curId)) this.setState({ playing: !s.playing }); else this.playList(a.ids, 0); }, play: () => this.playList(a.ids, 0), shuffle: () => this.playList(a.ids, fmH(a.id) % a.ids.length, true), artistGo: () => this.push('artist', a.ar), info: () => this.setState({ sheet: 'album', infoAl: a.id, adraft: null, amb: null }),
        dlText: done === a.ids.length ? 'Downloaded' : busy ? 'Downloading' : 'Download', dlColor: done === a.ids.length ? '#30D158' : 'var(--ink)',
        dl: () => { if (busy) { this.stopDl(a.ids); return; } if (done === a.ids.length) { this.removeDl(a.ids); this.say('Removed from this phone'); } else { this.queueDl(a.ids); this.say('Downloading ' + a.t); } } }; }
    if (R === 'playlist') { const p = pls.find((x) => x.id === top.arg) || pls[0]; list = p.ids; pl = { ...p, meta: 'Playlist · ' + list.length + ' songs', toggle: () => this.playList(list, 0), play: () => this.playList(list, 0), shuffle: () => this.playList(list, 0, true) }; emptyText = 'No songs yet.'; }
    if (R === 'artist') { const n = top.arg; const A = ARTISTS[n] || { img: B.libradio, from: '', since: '', bio: 'No artist info yet.', members: '', genres: '' }; const ids = visIds.filter((id) => this.trk(id).artist === n); list = ids.slice().sort((x, y) => this.db.T[y].plays - this.db.T[x].plays).slice(0, 8);
      art = { ...A, n, meta: A.from + ' · ' + A.since, stats: ids.length + ' songs in your library', play: () => this.playList(list, 0), radio: () => { this.playList(list.concat(visIds.filter((x) => !list.includes(x)).slice(0, 10)), 0); this.say(n + ' radio'); } }; }
    let pod = null;
    if (R === 'podcast') { const P0 = PODCASTS.find((x) => x.id === top.arg) || PODCASTS[0]; list = P0.ids.slice(); const sub = s.subs.includes(P0.id);
      pod = { ...P0, meta: P0.by + ' · ' + P0.eps.length + ' episodes', play: () => this.playList(P0.ids, 0), subText: sub ? 'Following' : 'Follow', subBg: sub ? 'var(--ctl)' : 'var(--accent)',
        sub: () => { this.setState({ subs: sub ? s.subs.filter((x) => x !== P0.id) : s.subs.concat([P0.id]) }); this.say(sub ? 'Unfollowed' : 'Following ' + P0.t); },
        dlAll: () => { this.queueDl(P0.ids); this.say('Downloading ' + P0.eps.length + ' episodes'); } }; }
    if (R === 'library' && s.libTab === 'Songs') list = visIds.slice().sort((x, y) => this.trk(x).title.localeCompare(this.trk(y).title));
    if (R === 'library' && s.libTab === 'Downloads') { list = Object.keys(s.dl).filter((id) => visIds.includes(id)); emptyText = 'Nothing downloaded yet. Songs you play from your server are saved here.'; }
    const q = s.q.trim().toLowerCase(); let sArtists = [], sAlbums = [], sStations = [], sExt = [];
    if (R === 'search' && q) { const m = (x) => String(x).toLowerCase().includes(q);
      list = visIds.filter((id) => { const t = this.trk(id); return m(t.title) || m(t.artist) || m(t.album) || m(t.genre); }).slice(0, 8);
      sArtists = [...new Set(vis.map((a) => this.alb(a.id).ar))].filter((n) => m(n)).map((n) => ({ n, img: (ARTISTS[n] || {}).img || B.libradio, go: () => this.push('artist', n) }));
      sAlbums = vis.filter((a) => { const e = this.alb(a.id); return m(e.t) || m(e.ar); }).map((a) => { const e = this.alb(a.id); return { t: e.t, ar: e.ar, img: e.img, open: () => this.push('album', a.id) }; });
      sStations = decoy ? [] : STATIONS.concat(RADIO_DIR).filter((r) => r.id !== 'lib' && (m(r.t) || m(r.g) || m(r.city))).map((r) => ({ ...r, play: () => this.playStation(r.id) }));
      sExt = EXT.filter((x) => s.svcOn[x.svc] && s.svcAdded.includes(x.svc) && (m(x.t) || m(x.ar) || m(x.g))).map((x) => { const sv = s.saved[x.id]; const w = s.wish[x.id]; const done = x.free ? sv : w;
        return { t: x.t, ar: x.ar, img: x.img, svc: SVC_NAME[x.svc], color: curId === x.id && !s.radio ? 'var(--accent-ink)' : 'var(--ink)', play: () => { this.playList([x.id], 0); if (!x.free) this.say('30-second preview from Bandcamp'); },
          actText: x.free ? (sv ? 'Saved' : 'Save') : (w ? 'Wishlist' : 'Buy ' + x.price), actBg: done ? 'var(--ctl)' : 'var(--accent)', actColor: done ? '#30D158' : '#FFFFFF',
          act: () => { if (x.free) { this.setState({ saved: { ...s.saved, [x.id]: true } }); this.say('Saved to your library'); } else { this.setState({ wish: { ...s.wish, [x.id]: true } }); this.say('Opening Bandcamp to buy'); } } }; }); }
    const fk = this.fkey(); const preF = list.slice(); const F = (fk && s.filt[fk]) || {};
    let filtN = 0; ['g', 'f', 'tempo', 'dec'].forEach((k) => { if (F[k] && !/^Any/.test(F[k])) filtN++; }); ['liked', 'off', 'unplayed'].forEach((k) => { if (F[k]) filtN++; });
    if (fk) list = this.applyF(list);
    const fGenres = ['Any genre'].concat([...new Set(preF.map((id) => (this.trk(id) || {}).genre).filter(Boolean))]);
    const fDecs = ['Any year'].concat([...new Set(preF.map((id) => { const y = String((this.trk(id) || {}).year || ''); return y ? y.slice(0, 3) + '0s' : ''; }).filter(Boolean))]);
    const fChip = (k, label) => ({ t: label, on: F[k] ? 'true' : 'false', bg: F[k] ? 'color-mix(in srgb, var(--accent) 25%, transparent)' : 'var(--ctl)', color: F[k] ? 'var(--accent-ink)' : 'var(--ink)', bd: F[k] ? 'var(--accent)' : 'var(--line2)', pick: () => this.setF(k, !F[k]) });
    const fSel = (k, opts) => opts.map((o) => ({ o, sel: (F[k] || opts[0]) === o }));
    const filt = { n: filtN ? String(filtN) : '', has: filtN > 0, label: filtN ? 'Filters · ' + filtN : 'Filter', open: () => this.setState({ sheet: 'filter' }),
      genres: fSel('g', fGenres), decs: fSel('dec', fDecs), fmts: fSel('f', ['Any format', 'Lossless', 'Lossy', 'Music videos']), tempos: fSel('tempo', ['Any tempo', 'Slow (under 90 BPM)', 'Medium (90 to 120)', 'Fast (over 120 BPM)']),
      onG: (e) => this.setF('g', e.target.value), onDec: (e) => this.setF('dec', e.target.value), onFmt: (e) => this.setF('f', e.target.value), onTempo: (e) => this.setF('tempo', e.target.value),
      chips: [fChip('liked', 'Liked'), fChip('off', 'Downloaded'), fChip('unplayed', 'Rarely played')], clear: () => { const nf = { ...s.filt }; delete nf[fk]; this.setState({ filt: nf }); },
      count: list.length + ' of ' + preF.length + ' songs', btnBg: filtN ? 'color-mix(in srgb, var(--accent) 25%, transparent)' : 'var(--ctl)', btnColor: filtN ? 'var(--accent-ink)' : 'var(--ink)' };
    const filtEmpty = !!fk && preF.length > 0 && list.length === 0;
    const rows = list.map((id, i) => this.row(id, i, ctx, list)).filter(Boolean);
    const showRows = rows.length > 0 && (['album','playlist','artist','search','podcast'].includes(R) || (R === 'library' && ['Songs','Downloads'].includes(s.libTab)));
    const emptyRows = !rows.length && !!emptyText && (R === 'playlist' || (R === 'library' && s.libTab === 'Downloads'));

    const tabDefs = [['home','Home','M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],['search','Search','M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4'],['library','Library','M4 4v16M9 4v16M14 5l5 15'],['radio','Radio','M4 10h16v10H4zM8 10l9-6M8 15h.01M14 15h3'],['podcasts','Podcasts','M12 3a3.5 3.5 0 0 1 3.5 3.5V11a3.5 3.5 0 0 1-7 0V6.5A3.5 3.5 0 0 1 12 3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21']];
    const tabs = tabDefs.map(([k, label, d]) => ({ label, d, cur: s.tab === k ? 'page' : 'false', color: s.tab === k ? '#FFFFFF' : 'var(--muted)', pill: s.tab === k ? 'color-mix(in srgb, var(--accent) 38%, transparent)' : 'transparent', sw: s.tab === k ? '2.4' : '1.8', weight: s.tab === k ? '700' : '500', go: () => this.setState({ tab: k, stack: [], np: false, sheet: null }) }));

    const stCur = station ? 'radio' : this.dlState(curId); const dcur = s.dl[curId];
    const OV = this.outVals(s);
    const status = station ? 'LIVE · ' + station.kbps : { wait: 'Waiting for Wi-Fi to save', done: 'Downloaded · plays offline', dl: 'Saving to this phone ' + (dcur ? dcur.p : 0) + '%', queued: 'Saving to this phone soon', server: 'Streaming from Home server', ext: 'Streaming from ' + (ct.ext ? SVC_NAME[ct.ext.svc] : '') }[stCur] || '';
    const lk = !!this.liked()[curId];
    const np = station ? { title: station.t, artist: station.np, img: station.img, mini: 'Live · ' + station.np, subColor: '#FF6961', canLike: false, status, stColor: '#FF6961', fmt: station.kbps, artistGo: () => {}, more: () => {} }
      : { title: ct.title, artist: ct.artist, img: ct.img, mini: OV.outRemote ? OV.outBar : ct.artist, subColor: OV.outRemote ? 'var(--accent-ink)' : 'var(--muted)', canLike: true, like: () => this.like(curId), heartColor: lk ? '#FF6482' : 'color-mix(in srgb, var(--ink) 80%, transparent)', heartFill: lk ? 'currentColor' : 'none', likeLabel: lk ? 'Remove from liked songs' : 'Like',
        status, stColor: stCur === 'dl' ? 'var(--accent-ink)' : 'color-mix(in srgb, var(--ink) 75%, transparent)', fmt: ct.fmt, artistGo: () => this.push('artist', ct.artist), more: () => this.setState({ sheet: 'act', act: curId }) };
    const dur = station ? 0 : ct.dur;

    let actV = { items: [] };
    if (s.sheet === 'act' && s.act) { const id = s.act; const t = this.trk(id); const st = this.dlState(id); const lkd = !!this.liked()[id];
      const items = [['Play next', () => { const qq = s.queue.slice(); qq.splice(s.qi + 1, 0, id); this.setState({ queue: qq, sheet: null }); this.say('Playing next'); }], ['Add to queue', () => { this.setState({ queue: s.queue.concat([id]), sheet: null }); this.say('Added to queue'); }], [lkd ? 'Remove from liked songs' : 'Like', () => { this.like(id); this.setState({ sheet: null }); }]];
      if (!t.ext) items.push([st === 'server' ? 'Download' : st === 'done' ? 'Remove download' : 'Stop download', () => { if (st === 'server') this.queueDl([id]); else if (st === 'done') this.removeDl([id]); else this.stopDl([id]); this.setState({ sheet: null }); }]);
      items.push(['Start a mix from this song', () => { this.setState({ sheet: null }); this.playList(this.songMix(id), 0); this.say('Mix from “' + t.title + '”'); }]);
      items.push(['What is this? · ' + FM_KINDS.find((o) => o.k === fmKindOf(this, id)).t, () => this.setState({ sheet: null, kindPick: { ids: [id], t: t.title } })]);
      items.push(['Song info and tags', () => this.setState({ sheet: 'info', infoId: id, itab: 'details', draft: null, mb: null })], ['Change cover', () => this.setState({ sheet: 'cover', picker: { kind: 'track', id } })], ['Go to artist', () => this.push('artist', t.artist)]);
      if (t.a) items.push(['Go to album', () => this.push('album', t.al)]);
      actV = { title: t.title, artist: t.artist, img: t.img, items: items.map(([tt, go]) => ({ t: tt, go, color: 'var(--ink)' })) }; }

    let inf = {}, fields = [], fileRows = [], histRows = [], dirty = false;
    if (s.sheet === 'info' && s.infoId) { const t = this.trk(s.infoId);
      const base = { title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, trackNo: t.trackNo || '', year: t.year || '', genre: t.genre || '', composer: t.composer || '', bpm: t.bpm || '' }; const dr = s.draft || base;
      dirty = !!s.draft && Object.keys(base).some((k) => String(dr[k]) !== String(base[k]));
      inf = { title: t.title, artist: t.artist, img: t.img, fmt: t.fmt, size: t.ext ? (t.ext.lic || t.ext.price) : t.sizeMB + ' MB', cover: () => this.setState({ sheet: 'cover', picker: { kind: 'track', id: s.infoId } }) };
      fields = [['title','Title'],['artist','Artist'],['album','Album'],['albumArtist','Album artist'],['trackNo','Track'],['year','Year'],['genre','Genre'],['composer','Composer'],['bpm','BPM']].map(([k, label]) => ({ label, val: dr[k], color: s.draft && String(dr[k]) !== String(base[k]) ? 'var(--accent-ink)' : 'var(--ink2)', change: (e) => this.setState({ draft: { ...(this.state.draft || base), [k]: e.target.value } }) }));
      const a = t.a; const mono = 'ui-monospace, Menlo, monospace';
      fileRows = (t.ext ? [{ k: 'Source', v: SVC_NAME[t.ext.svc] }, { k: 'License', v: t.ext.lic || 'Paid' }, { k: 'Length', v: fmT(t.dur) }] : [
        { k: 'Format', v: t.fmt }, { k: 'Codec', v: t.codec }, { k: 'Bitrate', v: (t.video ? 4200 : a.br) + ' kbps' }, { k: 'Sample rate', v: a.sr }, { k: 'Bit depth', v: a.bd }, { k: 'Length', v: fmT(t.dur) }, { k: 'Size', v: t.sizeMB + ' MB' },
        { k: 'On this phone', v: { done: 'Yes, downloaded', dl: 'Downloading', queued: 'Queued', server: 'No, streams from server' }[this.dlState(s.infoId)] }, { k: 'ReplayGain', v: t.rg }, { k: 'Added', v: a.added },
        { k: 'Path', v: '/srv/music/' + t.albumArtist + '/' + t.album + '/' + String(t.i + 1).padStart(2, '0') + ' ' + t.title + '.' + t.fx, font: mono, size: '12px' }, { k: 'ISRC', v: t.isrc, font: mono, size: '12px' }, { k: 'MusicBrainz', v: t.mbid, font: mono, size: '12px' }, { k: 'AcoustID', v: t.acoustid, font: mono, size: '12px' }]).map((r) => ({ font: 'inherit', size: '14px', ...r }));
      histRows = [{ k: 'Plays', v: String(t.plays) }, { k: 'Skips', v: String(t.skips || 0) }, { k: 'Last played', v: t.lastPlayed || 'Never' }, { k: 'Key', v: t.key || '' }, { k: 'In playlists', v: pls.filter((p) => p.ids.includes(s.infoId)).map((p) => p.t).join(', ') || 'None' }]; }
    let afields = [], ai = {}, adirty = false;
    if (s.sheet === 'album' && s.infoAl) { const a = this.alb(s.infoAl); const base = { t: a.t, ar: a.ar, y: String(a.y), g: a.g, type: a.type, label: a.label, cat: a.cat }; const dr = s.adraft || base;
      adirty = !!s.adraft && Object.keys(base).some((k) => String(dr[k]) !== String(base[k]));
      afields = [['t','Title'],['ar','Album artist'],['y','Year'],['g','Genre'],['type','Release type'],['label','Label'],['cat','Catalog no.']].map(([k, label]) => ({ label, val: dr[k], color: s.adraft && String(dr[k]) !== String(base[k]) ? 'var(--accent-ink)' : 'var(--ink2)', change: (e) => this.setState({ adraft: { ...(this.state.adraft || base), [k]: e.target.value } }) }));
      ai = { img: a.img, sub: a.ids.length + ' songs · ' + a.fmt + ' · added ' + a.added, cover: () => this.setState({ sheet: 'cover', picker: { kind: 'album', id: a.id } }) }; }
    let pk = {};
    if (s.picker && s.sheet === 'cover') { const kind = s.picker.kind; const id = s.picker.id; const a = kind === 'album' ? this.alb(id) : this.trk(id).a; const curImg = kind === 'album' ? a.img : this.trk(id).img;
      const base = a ? ALBUMS.find((x) => x.id === a.id) : null; const opts = [];
      if (base) { opts.push({ img: base.img, t: 'Original' }); base.alt.forEach((im, k) => opts.push({ img: im, t: 'Cover Art Archive ' + (k + 1) })); }
      pk = { title: kind === 'album' ? 'Album cover' : 'Song cover', opts: opts.map((o) => ({ ...o, on: o.img === curImg ? 'true' : 'false', ring: o.img === curImg ? '3px solid #9C9AFF' : 'none',
        pick: () => { if (kind === 'album') this.setState({ covers: { ...s.covers, [id]: o.img === base.img ? undefined : o.img }, sheet: null, picker: null }); else this.setState({ tcovers: { ...s.tcovers, [id]: o.img }, sheet: null, picker: null }); this.say('Cover updated'); } })) }; }

    const L = LYRICS[curId]; const lyr = (station || !L) ? [] : L.map(([ts, line], k) => { const nx = L[k + 1] ? L[k + 1][0] : 1e9; const on = s.t >= ts && s.t < nx; return { t: line, color: on ? '#FFFFFF' : s.t > ts ? 'color-mix(in srgb, var(--ink) 35%, transparent)' : 'color-mix(in srgb, var(--ink) 55%, transparent)', seek: () => this.setState({ t: ts }) }; });
    const upNext = s.radio ? [] : s.queue.slice(s.qi + 1, s.qi + 16).map((id, k) => { const t = this.trk(id); return { title: t.title, artist: t.artist, img: t.img, jump: () => this.setState({ qi: s.qi + 1 + k, t: 0, playing: true, sheet: null }), remove: () => { const qq = s.queue.slice(); qq.splice(s.qi + 1 + k, 1); this.setState({ queue: qq }); } }; });

    const svcColors = { server: 'var(--accent)', jamendo: '#C2385A', bandcamp: '#1F7A8C', radio: '#A1612B', spotify: '#2E7D4F', archive: '#5A5A66', fma: '#7A3FA0', subsonic: '#3B6EA8', apple: '#B23A48', ytm: '#B3261E', tidal: '#3A3A44', deezer: '#6B3FA0', podcasts: '#8A4FBF', listenbrainz: '#C25B1F', discogs: '#444450' };
    const svcs = s.svcAdded.map((id) => { const v = SERVICES_ALL.find((x) => x.id === id); const on = !!s.svcOn[id]; return { n: v.n, capText: v.caps.join(', '), i: v.n[0], bg: svcColors[id], aria: on ? 'true' : 'false', tbg: on ? '#30D158' : 'var(--line2)', left: on ? '22px' : '2px', flip: () => this.setState({ svcOn: { ...s.svcOn, [id]: !on } }) }; });
    const svcAvail = SERVICES_ALL.filter((v) => !s.svcAdded.includes(v.id) && !v.needsUrl).map((v) => ({ n: v.n, capText: v.caps.join(', '), i: v.n[0], bg: svcColors[v.id], add: () => { this.setState({ svcAdded: s.svcAdded.concat([v.id]), svcOn: { ...s.svcOn, [v.id]: true }, sheet: null }); this.say(v.n + ' added'); } }));

    const gh = new Date().getHours(); const greeting = gh < 12 ? 'Good morning' : gh < 18 ? 'Good afternoon' : 'Good evening';
    const quick = (decoy ? [pls[0], pls[1]] : [pls[0], pls[1], pls[3]]).map((p) => ({ t: p.t, img: p.img, open: () => this.push('playlist', p.id) }))
      .concat(vis.slice(0, decoy ? 2 : 3).map((a) => { const e = this.alb(a.id); return { t: e.t, img: e.img, open: () => this.push('album', a.id) }; })).slice(0, 6);
    const albCard = (a) => { const e = this.alb(a.id); return { t: e.t, ar: e.ar, img: e.img, open: () => this.push('album', a.id) }; };
    const recent = vis.slice().sort((x, y) => new Date(y.added) - new Date(x.added)).map(albCard);
    const rqq = s.rq.trim().toLowerCase(); const stations = (rqq ? STATIONS.concat(RADIO_DIR) : STATIONS).filter((r) => r.id !== 'lib').filter((r) => rqq ? (r.t + ' ' + r.g + ' ' + r.city).toLowerCase().includes(rqq) : s.rGenre === 'All' || (s.rGenre === 'Favorites' ? s.favSt[r.id] : r.g === s.rGenre)).map((r) => { const f = !!s.favSt[r.id]; return { ...r, color: s.radio === r.id ? 'var(--accent-ink)' : 'var(--ink)', play: () => this.playStation(r.id), fav: () => this.setState({ favSt: { ...s.favSt, [r.id]: !f } }), favColor: f ? '#FF6482' : 'var(--muted)', favFill: f ? 'currentColor' : 'none', favLabel: f ? 'Remove from favorites' : 'Add to favorites' }; });
    const genres = [['Indie pop', '#2F6DA8', B.salt], ['Art pop', '#B14A6B', B.paper], ['Synthwave', '#3B2A8C', B.neon], ['Post-rock', '#2E4752', B.quiet], ['Folk', '#4D6B35', B.juniper], ['Jazz', '#6B4A2E', B.brandt], ['Lo-fi', '#6C3D74', B.r_lofi], ['Classical', '#4A3F2E', B.r_classic]].map(([t, bg, img]) => ({ t, bg, img, pick: () => this.setState({ q: t }) }));
    const busyN = Object.keys(s.dl).filter((k) => s.dl[k].s !== 'done').length;
    const doneN = Object.keys(s.dl).filter((k) => s.dl[k].s === 'done').length;
    const usedMB = Object.keys(s.dl).filter((k) => s.dl[k].s === 'done').reduce((n, id) => n + this.db.T[id].sizeMB, 0) + 6200;

    const LET = { '2': 'ABC', '3': 'DEF', '4': 'GHI', '5': 'JKL', '6': 'MNO', '7': 'PQRS', '8': 'TUV', '9': 'WXYZ', '1': '', '0': '' };
    const keys = ['1','2','3','4','5','6','7','8','9'].map((d) => ({ d, l: LET[d], label: d, press: () => this.pinKey(d) }));
    const mbs = s.mb, ambs = s.amb; const srcOn = s.metaSrc.filter((m) => m.on && m.id !== 'lrclib' && m.id !== 'caa'); const lookText = srcOn.length ? 'Look up in ' + (srcOn.length > 2 ? srcOn.length + ' sources' : srcOn.map((m) => m.n).join(' and ')) : 'Turn on a source in Settings';
    const isPod = !station && !!(this.db.T[curId] || {}).pod;
    const SUB = { appearance: 'Appearance', playback: 'Playback', downloads: 'Downloads', library: 'Library and folders', metadata: 'Metadata sources', services: 'Services', plugins: 'Plugins', privacy: 'Privacy and security', connection: 'Tor, VPN and proxy', sync: 'Servers and sync', backups: 'Backups', about: 'About and updates' };
    const subPage = R === 'set' ? top.arg : '';
    const prevTop = s.stack.length > 1 ? s.stack[s.stack.length - 2] : null;
    const backLabel = prevTop ? (prevTop.route === 'settings' ? 'Settings' : 'Back') : ({ home: 'Home', search: 'Search', library: 'Library', radio: 'Radio', podcasts: 'Podcasts' })[s.tab];
    return {
      ...this.phoneHomeLib(vis, pls), ...this.extra(s, { curId, ct, station, decoy, np, dur, list, R, pod, filt, filtEmpty, lookText }), ...this.extra2(s, { visIds }), scopeText: '', scopeBg: '', scopeIc: '', ...this.scopeVals({ ...s, stab: subPage }), scopeOn: !!subPage,
      tCrash: this.tg('tCrash', 'Send crash reports'), bkBackTypes: () => this.setState({ bkType: null }), lightNoteOn: s.appear !== 'Dark', modeTag: decoy ? '' : '',
      rPodcasts: R === 'podcasts', rPodcast: R === 'podcast' && !!pod, rSet: R === 'set', setTitle: SUB[subPage] || '',
      sgAppearance: subPage === 'appearance', sgPlayback: subPage === 'playback', sgDownloads: subPage === 'downloads', sgLibrary: subPage === 'library', sgMetadata: subPage === 'metadata', sgServices: subPage === 'services', sgPlugins: subPage === 'plugins', sgPrivacy: subPage === 'privacy', sgConnection: subPage === 'connection', sgSync: subPage === 'sync', sgAbout: subPage === 'about', sgBackups: subPage === 'backups',
      setGroups: [[['appearance', 'Appearance', 'var(--accent)', 'M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.6 0-1-.8-1.4-.8-2.3 0-.9.7-1.6 1.6-1.6H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z'], ['playback', 'Playback', '#FF2D55', 'M7 4v16l13-8z'], ['downloads', 'Downloads', '#30B0C7', 'M12 4v11M7 10l5 5 5-5M5 20h14']],
        [['library', 'Library and folders', '#FF9F0A', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'], ['metadata', 'Metadata sources', '#34C759', 'M4 6h16M4 12h10M4 18h7M17 15l2 2 3-4'], ['services', 'Services', '#AF52DE', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13v7M13 16.5h7'], ['plugins', 'Plugins', '#FF9F0A', 'M9 3v4M15 3v4M7 7h10v5a5 5 0 0 1-10 0zM12 17v4']],
        [['privacy', 'Privacy and security', '#0A84FF', 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z'], ['connection', 'Tor, VPN and proxy', '#7D7AFF', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18'], ['sync', 'Servers and sync', 'var(--muted)', 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01'], ['backups', 'Backups', '#30D158', 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5']], [['about', 'About and updates', '#636366', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5']]]
        .map((g) => ({ items: g.map(([k, t, bg, d], i) => ({ t, bg, d, bd: i < g.length - 1 ? '1px solid #2C2C31' : '0', val: k === 'connection' ? this.connLabel() : k === 'appearance' ? (THEMES.find((x) => x.id === s.theme) || {}).n : k === 'sync' ? s.servers.length + ' servers' : k === 'backups' ? s.bk.dests.length + ' places' : k === 'plugins' ? this.plugVals(s).plugCount : k === 'about' && s.updSt === 'avail' ? 'Update ready' : k === 'privacy' ? (s.tPrivate ? 'Private session' : s.tOffline ? 'Offline' : '') : '', go: () => this.push('set', k) })) })),
      npVisOn: s.npVis, npCover: !s.npVis, toggleNpVis: () => this.setState({ npVis: !s.npVis, lyrics: false }), npVisColor: s.npVis ? '#FFFFFF' : 'color-mix(in srgb, var(--ink) 60%, transparent)', npVisBg: s.npVis ? 'color-mix(in srgb, var(--ink) 18%, transparent)' : 'transparent', npVisPressed: s.npVis ? 'true' : 'false',
      isPod, notPod: !isPod, filtOn: !!fk, filt, filtEmpty, shFilter: s.sheet === 'filter',
      mbList: mbs && mbs.list ? mbs.list.map((c) => ({ ...c, apply: () => { const t = this.trk(s.infoId); const base = { title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, trackNo: t.trackNo || '', year: t.year || '', genre: t.genre || '', composer: t.composer || '', bpm: t.bpm || '' }; const d2 = {}; Object.keys(c.data).forEach((k) => { if (k in base) d2[k] = String(c.data[k]); }); this.setState({ draft: { ...(s.draft || base), ...d2 }, mb: null }); this.say('Filled in from ' + c.src); } })) : [], mbNone: !!(mbs && mbs.list && !mbs.list.length),
      ambList: ambs && ambs.list ? ambs.list.map((c) => ({ ...c, apply: () => { const a = this.alb(s.infoAl); const base = { t: a.t, ar: a.ar, y: String(a.y), g: a.g, type: a.type, label: a.label, cat: a.cat }; this.setState({ adraft: { ...(s.adraft || base), ...c.data }, amb: null }); this.say('Filled in from ' + c.src); } })) : [], ambNone: !!(ambs && ambs.list && !ambs.list.length),
      bioIcon: s.tBio, noBioKey: !s.tBio, bioUnlock: () => this.bioTry(), key0: () => this.pinKey('0'), keyDel: () => this.setState({ pin: s.pin.slice(0, -1), pinErr: false }),
      tKill: this.tg('tKill', 'Block if the connection drops'), tLyrics: this.tg('tLyrics', 'Find synced lyrics'), tMbAuto: this.tg('tMbAuto', 'Fill in missing tags'),
      updText: { idle: 'Check for updates', busy: 'Checking', done: 'Up to date' }[s.upd], checkUpd: () => { this.setState({ upd: 'busy' }); this.log('api.github.com', 'Checked for a new release'); this.to5 = setTimeout(() => this.setState({ upd: 'done' }), 1300); },
      pushed: s.stack.length > 0, back: () => this.setState({ stack: s.stack.slice(0, -1) }), backLabel,
      rHome: R === 'home', rSearch: R === 'search', rLibrary: R === 'library', rRadio: R === 'radio', rAlbum: R === 'album' && !!al, rPlaylist: R === 'playlist' && !!pl, rArtist: R === 'artist' && !!art, rSettings: R === 'settings',
      greeting, goSettings: () => this.push('settings', null), avatarBg: this.pbg(s.profile), initial: this.pi(s.profile), profile: s.profile,
      quick, showRewind: !decoy, openRewind: () => this.setState({ rewind: true }), closeRewind: () => this.setState({ rewind: false }), rewindOn: s.rewind, recent,
      homeStations: STATIONS.slice(1, decoy ? 3 : 6).map((r) => ({ ...r, play: () => this.playStation(r.id) })),
      q: s.q, hasQ: !!q, noQ: !q, onQ: (e) => this.setState({ q: e.target.value }), clearQ: () => this.setState({ q: '' }), genres,
      sArtists, sArtistsShow: sArtists.length > 0, sAlbums, sAlbumsShow: sAlbums.length > 0, sStations, sStationsShow: sStations.length > 0, sExt, sExtShow: sExt.length > 0,
      noResults: R === 'search' && !!q && !rows.length && !sArtists.length && !sAlbums.length && !sStations.length && !sExt.length,
      libTabs: this.chip(['All', 'Playlists', 'Albums', 'Artists', 'Downloads'], s.libTab, (t) => this.setState({ libTab: t })),
      lPlaylists: s.libTab === 'Playlists', lAlbums: s.libTab === 'Albums', lArtists: s.libTab === 'Artists', lDownloads: s.libTab === 'Downloads',
      plList: pls.map((p) => ({ t: p.t, img: p.img, sub: 'Playlist · ' + p.ids.length + ' songs', open: () => this.push('playlist', p.id) })), albList: vis.map(albCard),
      artList: [...new Set(vis.map((a) => this.alb(a.id).ar))].sort().map((n) => ({ n, img: (ARTISTS[n] || {}).img || B.libradio, go: () => this.push('artist', n) })),
      netDot: busyN && s.tWifi ? '#30D158' : '#30D158', netTitle: busyN ? 'Downloading ' + busyN + (busyN === 1 ? ' song' : ' songs') + ' on Wi-Fi' : doneN + ' songs on this phone', netText: s.tAuto ? 'Songs you play from your server are saved here. ' + (s.tWifi ? 'Only on Wi-Fi.' : 'On Wi-Fi and cellular.') : 'Automatic downloads are off.',
      libRadio: () => { this.playList(visIds.slice().sort((x, y) => fmH(x + 'r') - fmH(y + 'r')), 0); this.say('Library radio'); },
      rGenres: this.chip(['All', 'Favorites', 'Indie', 'Eclectic', 'Chill', 'Jazz', 'Classical', 'Freeform', 'News'], s.rGenre, (t) => this.setState({ rGenre: t })), stations,
      al: al || {}, pl: pl || {}, art: art || {},
      showRows, rows, showArt, showNum, emptyRows, emptyText,
      srvState: s.tOffline ? 'offline mode' : s.conn !== 'direct' ? 'via ' + this.connLabel() : 'connected', setValue: '', switchProfile: () => { const n = s.profile === 'Dan' ? 'Maya' : 'Dan'; this.setState({ profile: n }); this.say('Switched to ' + n); },
      tAuto: this.tg('tAuto', 'Download as you stream'), tWifi: this.tg('tWifi', 'Only on Wi-Fi'), tGapless: this.tg('tGapless', 'Gapless'), tNorm: this.tg('tNorm', 'Even out volume'), tCell: this.tg('tCell', 'Original quality on cellular'),
      tPin: this.tg('tPin', 'App PIN'), tDecoy: this.tg('tDecoy', 'Decoy mode'), tDecoyStart: this.tg('tDecoyStart', 'Always open in decoy mode'), tTor: this.tg('tTor', 'Tor'), tBio: this.tg('tBio', 'Unlock with Face ID'), tMetered: this.tg('tCell', 'Stream original quality on cellular'),
      qDl: ['Original', 'High', 'Small'].map((t) => ({ t, on: s.dlQ === t ? 'true' : 'false', bg: s.dlQ === t ? 'var(--accent)' : 'transparent', pick: () => this.setState({ dlQ: t }) })),
      storeText: (usedMB / 1024).toFixed(1) + ' GB of music on this phone',
      svcs, svcAvail, openAddSvc: () => this.setState({ sheet: 'addsvc' }),
      realMode: !decoy, decoyNames: ALBUMS.filter((a) => s.decoyAl[a.id]).map((a) => a.t).join(', '),
      lockNow: () => this.lockOrPick(),
      synced: s.synced, syncText: s.syncing ? 'Syncing' : 'Sync now', syncNow: () => { this.setState({ syncing: true }); this.to1 = setTimeout(() => { this.setState({ syncing: false, synced: 'just now' }); this.say('Everything is up to date'); }, 1400); },
      np, openNp: () => this.setState({ np: true }), closeNp: () => this.setState({ np: false }), npOn: s.np,
      showArtBig: !s.lyrics && !s.npVis, showLyr: s.lyrics, showVis: s.npVis && !s.lyrics, artScale: s.playing ? 'scale(1)' : 'scale(.86)', lyr, noLyrics: s.lyrics && !lyr.length,
      lyrOn: s.lyrics ? 'true' : 'false', lyrColor: s.lyrics ? '#FFFFFF' : 'color-mix(in srgb, var(--ink) 60%, transparent)', lyrBg: s.lyrics ? 'color-mix(in srgb, var(--ink) 18%, transparent)' : 'transparent', toggleLyr: () => this.setState({ lyrics: !s.lyrics, npVis: false }),
      outColor: OV.outRemote ? 'var(--accent-ink)' : 'color-mix(in srgb, var(--ink) 75%, transparent)', cycleOut: () => this.setState({ outOpen: true }),
      openCurInfo: () => { if (!station) this.setState({ sheet: 'info', infoId: curId, itab: 'details', draft: null, mb: null }); }, openQueue: () => this.setState({ sheet: 'queue' }),
      sheetOn: !!s.sheet, closeSheet: () => this.setState({ sheet: null, picker: null }), sheetTitle: { act: 'Song actions', queue: 'Queue', info: 'Song info', album: 'Album info', cover: 'Change cover', addsvc: 'Add a service', filter: 'Filter' }[s.sheet] || '',
      shAct: s.sheet === 'act', act: actV, shQueue: s.sheet === 'queue', upNext, queueEmpty: !upNext.length,
      shInfo: s.sheet === 'info', inf, fields, fileRows, histRows, dirty,
      itabs: [['details','Details'],['file','File'],['history','History']].map(([k, t]) => ({ t, on: s.itab === k ? 'true' : 'false', bg: s.itab === k ? '#4A4A50' : 'transparent', pick: () => this.setState({ itab: k }) })),
      iDetails: s.itab === 'details', iFile: s.itab === 'file', iHistory: s.itab === 'history',
      mbIdle: !mbs, mbLoading: mbs === 'loading', mbFound: !!mbs && mbs !== 'loading',
      mbLookup: () => { const t = this.trk(s.infoId); this.setState({ mb: 'loading' }); this.logLookups('tags for ' + t.title); this.to3 = setTimeout(() => this.setState({ mb: { list: fmCands('track', t, this.state.metaSrc) } }), 1200); },
      mbApply: () => { const t = this.trk(s.infoId); const base = { title: t.title, artist: t.artist, album: t.album, albumArtist: t.albumArtist, trackNo: t.trackNo || '', year: t.year || '', genre: t.genre || '', composer: t.composer || '', bpm: t.bpm || '' }; this.setState({ draft: { ...(s.draft || base), ...s.mb.data }, mb: null }); },
      mbDismiss: () => this.setState({ mb: null }),
      saveTags: () => { this.setState({ tags: { ...s.tags, [s.infoId]: { ...(s.tags[s.infoId] || {}), ...s.draft } }, draft: null }); this.say('Saved. Your server writes it into the file.'); }, revertTags: () => this.setState({ draft: null }),
      shAlbum: s.sheet === 'album', afields, ai, adirty, ambIdle: !ambs, ambLoading: ambs === 'loading', ambFound: !!ambs && ambs !== 'loading',
      ambLookup: () => { const a = this.alb(s.infoAl); this.setState({ amb: 'loading' }); this.logLookups('album ' + a.t); this.to3 = setTimeout(() => this.setState({ amb: { list: fmCands('album', a, this.state.metaSrc) } }), 1200); },
      ambApply: () => { const a = this.alb(s.infoAl); const base = { t: a.t, ar: a.ar, y: String(a.y), g: a.g, type: a.type, label: a.label, cat: a.cat }; this.setState({ adraft: { ...(s.adraft || base), ...s.amb.data }, amb: null }); }, ambDismiss: () => this.setState({ amb: null }),
      saveAlbum: () => { this.setState({ albumTags: { ...s.albumTags, [s.infoAl]: { ...(s.albumTags[s.infoAl] || {}), ...s.adraft } }, adraft: null }); this.say('Album info saved'); }, revertAlbum: () => this.setState({ adraft: null }),
      shCover: s.sheet === 'cover', pk,
      pickFile: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; const url = URL.createObjectURL(f); const p = s.picker; if (p.kind === 'album') this.setState({ covers: { ...s.covers, [p.id]: url }, sheet: null, picker: null }); else this.setState({ tcovers: { ...s.tcovers, [p.id]: url }, sheet: null, picker: null }); this.say('Cover updated'); },
      shAddSvc: s.sheet === 'addsvc',
      tabs, playing: s.playing, paused: !s.playing, playLabel: s.playing ? 'Pause' : 'Play', togglePlay: () => this.setState({ playing: !s.playing }), next: () => this.advance(1), prev: () => this.advance(-1),
      shuffleOn: s.shuffle ? 'true' : 'false', toggleShuffle: () => this.cycShuffle(), shuffleColor: s.shuffle ? '#FFFFFF' : 'color-mix(in srgb, var(--ink) 55%, transparent)', shuffleBg: s.shuffle === 'disc' ? 'linear-gradient(135deg, rgba(94,92,230,.75), rgba(48,209,88,.6))' : s.shuffle ? 'color-mix(in srgb, var(--ink) 18%, transparent)' : 'transparent', shuffleLabel: s.shuffle === 'disc' ? 'Discovery shuffle' : s.shuffle ? 'Shuffle on' : 'Shuffle off',
      toggleRepeat: () => this.setState({ repeat: (s.repeat + 1) % 3 }), repeatColor: s.repeat ? '#FFFFFF' : 'color-mix(in srgb, var(--ink) 55%, transparent)', repeatBg: s.repeat ? 'color-mix(in srgb, var(--ink) 18%, transparent)' : 'transparent', repeatOn: s.repeat ? 'true' : 'false', repeatOne: s.repeat === 2 ? '1' : '', repeatLabel: ['Repeat off', 'Repeat all', 'Repeat one'][s.repeat],
      elapsed: station ? 'LIVE' : fmT(s.t), remain: station ? '' : '-' + fmT(dur - s.t), pct: station ? '100%' : (s.t / dur * 100).toFixed(2) + '%', barColor: station ? '#FF6961' : '#FFFFFF',
      seek: (e) => { if (station) return; const r = e.currentTarget.getBoundingClientRect(); this.setState({ t: Math.floor(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur) }); },
      toastOn: !!s.toast, toast: s.toast,
      lockedOn: s.locked && s.tPin, keys, pinHint: '',
      pinMsg: s.pinErr ? 'Wrong PIN' : 'Enter PIN', pinMsgColor: s.pinErr ? '#FF6961' : '#FFFFFF', pinShake: s.pinErr ? 'pShake .4s ease' : 'none'
    };
  }
}
FM.define('PhoneApp', 'tpl-PhoneApp', PhoneApp);

class TVApp extends DCLogic {
  constructor(p) {
    super(p); this.db = fmTracks();
    this.state = { who: false, stage: 'pick', profile: '', people: [], setup: { mode: 'first', step: 'name', name: '', bg: 'var(--accent)', pin: '' }, preview: false, qPre: null, tDisc: true, discLevel: 'Balanced', discFree: false, kbSym: false, ce: null, shuffle: false, lockKind: 'PIN', tPin: false, pstore: {}, lockFor: null, appear: 'Dark', ov: null, srvFilt: 'All', bkEd: null, bkRs: null, tCrash: false,
      bk: { enc: true, media: false, dests: [{ id: 'b1', type: 'local', n: 'USB drive', where: '/storage/1A2B-3C4D/FluidMusic Backups', mode: 'interval', every: 1, unit: 'days', at: '03:00', day: 'Sunday', cron: '0 3 * * *', skip: true, wifi: false, chg: false, keep: 'gfs', keepN: 10, gfs: [7, 4, 6], last: 'today 3:00 AM', ok: true, next: 'tomorrow 3:00 AM' }, { id: 'b2', type: 'webdav', n: 'Nextcloud at home', where: 'https://cloud.home.lan/remote.php/dav/files/dan/FluidMusic', mode: 'interval', every: 1, unit: 'weeks', at: '04:00', day: 'Sunday', cron: '0 4 * * 0', skip: true, wifi: false, chg: false, keep: 'last', keepN: 8, gfs: [7, 4, 6], last: 'Sunday 4:00 AM', ok: true, next: 'Sunday 4:00 AM' }],
        hist: [{ at: 'Today 3:00 AM', dest: 'USB drive', size: '24 MB', ok: true, note: 'Encrypted · zstd' }, { at: 'Yesterday 3:00 AM', dest: 'USB drive', size: '—', ok: true, note: 'Nothing changed, skipped' }, { at: 'Sunday 4:00 AM', dest: 'Nextcloud at home', size: '24 MB', ok: true, note: 'Encrypted · zstd' }] },
      updAutoOn: true, updBeta: false, updDlg: null, updSt: 'idle', updLast: 'today, 9:02 AM', updAuto: 'Every day', updMode: 'Tell me when one is ready', updChan: 'Stable', ver: '0.9.0',
      devs: [{ id: 'd3', n: 'This TV', k: 'Android TV · 0.9.0', s: 'Now', me: true }, { id: 'd1', n: 'MacBook', k: 'macOS · 0.9.0', s: '12 minutes ago' }, { id: 'd2', n: 'iPhone', k: 'iOS · 0.9.0', s: '1 hour ago' }, { id: 'd4', n: 'Firefox on the work laptop', k: 'Web app', s: 'Nov 30' }], pin: '', pinErr: false, setKey: null, mode: 'real', route: 'home', arg: null, hist: [], libTab: 'Albums', q: '',
      queue: ALBUMS[0].ids.slice(), qi: 0, t: 0, playing: false, radio: null, np: false, lyrics: false, liked: { 'salt-0': true },
      toast: '', toastAt: 0, menu: null,
      pin1: '', decoyPin: '', tDecoy: false, tDecoyStart: false, tBio: false, decoyAl: { juniper: true, quiet: true }, dpOn: false, dq: '', dTab: 'All',
      tPrivate: false, tOffline: false, tRouteLookups: false, tKill: true, tBridges: false, conn: 'direct', vpnSel: 'mullvad', vpnF: {}, vpnUp: 'off',
      netLog: [{ to: 'fluid.home.lan', what: 'Synced likes and play history', at: '9:41 AM', via: 'Direct' }, { to: 'kexp.streamguys1.com', what: 'Played KEXP 90.3', at: '8:30 AM', via: 'Direct' }],
      theme: 'fluid', themeCustom: {}, visual: 'Waves', visAl: {}, visTr: {}, tVisBeat: true, tCalm: false, tSaver: true,
      servers: SEED_SERVERS.map((x) => ({ ...x })),
      syncEvery: 'Every 15 minutes', tSyncOpen: false, tSyncWifi: true, redund: 'Keep a full copy on every server',
      metaSrc: META_SOURCES.map((m) => ({ ...m, on: m.id !== 'discogs' })), conflict: 'Use the highest source in the list',
      libRoot: '/storage/emulated/0/Music/FluidMusic', layout: 'standard', audioOut: 'Auto', quality: 'Original', crossfade: 'Off', tGapless: true, tNorm: true,
      albumTags: {}, tags: {}, covers: {}, filt: {}, libG: 'All genres', libDec: 'Any year', libSort: 'Recently added', rGenre: 'All',
      subs: ['signal', 'liner'], podPos: { 'pod:signal:0': 1260 }, speed: 1, myStations: [], favSt: ['kexp', 'paradise', 'kcsm'],
      setCat: 'lock', ed: null, ty: null, kbCaps: true };
  }
  componentDidMount() { this.timer = setInterval(() => { const s = this.state; if (!s.playing || s.radio) return; const id = s.queue[s.qi]; const d = this.db.T[id].dur; const step = this.db.T[id].pod ? s.speed : 1;
    if (s.t + step >= d) this.setState({ qi: (s.qi + 1) % s.queue.length, t: 0 }); else this.setState({ t: s.t + step, podPos: this.db.T[id].pod ? { ...s.podPos, [id]: s.t + step } : s.podPos }); }, 1000); }
  componentWillUnmount() { clearInterval(this.timer); clearTimeout(this.to); clearTimeout(this.tt); }
  say(msg) { clearTimeout(this.tt); this.setState({ toast: msg, toastAt: Date.now() }); this.tt = setTimeout(() => this.setState({ toast: '' }), 3200); }
  fkey() { const s = this.state; return s.route === 'album' ? 'album:' + s.arg : s.route === 'podcast' ? 'pod:' + s.arg : null; }
  home(mode) { this.setState({ mode: mode || this.state.mode, who: false, stage: 'pick', lockFor: null, pin: '', route: 'home', np: false, ov: null }); }
  liked() { return this.state.liked; }
  dlState() { return 'done'; }
  can() { return !this.state.tOffline; }
    connLabel() { const s = this.state; if (s.conn === 'tor') return 'Tor'; if (s.conn === 'vpn') { const v = VPN_PRESETS.find((x) => x.id === s.vpnSel) || {}; return v.manual === 'wg' ? 'WireGuard' : v.manual === 'ovpn' ? 'OpenVPN' : v.n || 'VPN'; } if (s.conn === 'proxy') return 'SOCKS5 proxy'; return 'Direct'; }
  log(to, what) { const at = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); const via = this.state.tRouteLookups && /musicbrainz|acoustid|discogs|wikipedia|lrclib|coverart/.test(to) ? 'Your server' : this.connLabel(); this.setState({ netLog: [{ to, what, at, via }].concat(this.state.netLog).slice(0, 40) }); }
  playStation(id) { const s = this.state; if (s.netMode === 'radio' || s.netMode === 'server') { this.say(s.netMode === 'server' ? 'Can\'t reach Home server, so radio can\'t start' : 'That station isn\'t answering right now. Try another, or try again in a minute.'); return; } if (s.tOffline) { this.say('Offline mode is on. Radio needs the internet.'); return; } const st = STATIONS.concat(RADIO_DIR, s.myStations).find((x) => x.id === id); this.setState({ radio: id, playing: true, menu: null }); if (st && st.real) this.log(ST_HOST[id] || 'radio stream', 'Played ' + st.t); else if (st && st.mine) this.log(st.city, 'Played a station you added'); }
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
    const seg = (opts, cur, set) => opts.map(([k, t]) => ({ t, on: cur === k ? 'true' : 'false', bg: cur === k ? 'var(--accent)' : 'transparent', color: cur === k ? '#FFFFFF' : 'var(--ink2)', pick: () => set(k) }));
    // visual
    const visStyle = c.station ? (s.tCalm ? 'Off' : s.visual) : this.visFor(c.curId);
    const bpm = c.station ? 104 : Number(c.ct.bpm) || 100;
    const vis = fmVisual(visStyle, s.tVisBeat ? bpm : 96, s.playing, 40);
    const visPrev = fmVisual(s.tCalm ? 'Off' : s.visual, 110, true, 28);
    const scope = s.visScope || 'all';
    const setVis = (v) => { if (scope === 'song' && !c.station) this.setState({ visTr: { ...s.visTr, [c.curId]: v } }); else if (scope === 'album' && c.ct.al) this.setState({ visAl: { ...s.visAl, [c.ct.al]: v } }); else this.setState({ visual: v }); };
    const visOptsFull = VISUALS.map((v) => ({ t: v, on: visStyle === v ? 'true' : 'false', bg: visStyle === v ? 'var(--ink)' : 'rgba(255,255,255,.1)', color: visStyle === v ? 'var(--bg)' : 'var(--ink)', pick: () => setVis(v) }));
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
    const dShown = dItems.filter((x) => x.m && (!s.dOnly || x.on)).map((x) => ({ ...x, check: x.on ? 'true' : 'false', box: x.on ? 'var(--accent)' : 'transparent', boxBd: x.on ? 'var(--accent)' : '#5A5A60', tick: x.on ? 'block' : 'none' }));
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
    const servers = s.servers.map((x, i) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), mainTag: x.main ? 'Main' : 'Backup', tagBg: x.main ? 'var(--accent)' : 'var(--line2)', dot: s.tOffline ? 'var(--muted)' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961', stText: s.tOffline ? 'Offline mode' : x.st === 'ok' ? 'Connected' + (s.conn !== 'direct' ? ' through ' + this.connLabel() : '') : x.st === 'test' ? 'Checking' : 'Not reachable', notMain: !x.main, editing: s.srvEdit === x.id,
      makeMain: () => { this.setState({ servers: this.state.servers.map((y) => ({ ...y, main: y.id === x.id })) }); this.say(x.n + ' is now your main server'); },
      edit: () => this.setState({ srvEdit: s.srvEdit === x.id ? null : x.id }),
      onN: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, n: e.target.value } : y) }), onUrl: (e) => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, url: e.target.value, st: 'test' } : y) }),
      done: () => { this.setState({ srvEdit: null }); this.to4 = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: /^https?:\/\/.+\..+/.test(y.url) ? 'ok' : 'bad' } : y) }), 900); },
      remove: () => { if (s.servers.length === 1) { this.say('Add another server before removing your only one'); return; } const rest = s.servers.filter((y) => y.id !== x.id); if (x.main) rest[0] = { ...rest[0], main: true }; this.setState({ servers: rest, srvEdit: null }); this.say(x.n + ' removed' + (x.main ? '. ' + rest[0].n + ' is now your main server.' : '')); } }));
    const sf = s.srvForm;
    // metadata sources
    const msList = s.metaSrc.map((m, i) => ({ ...m, rank: String(i + 1), on: m.on, aria: m.on ? 'true' : 'false', tbg: m.on ? 'var(--accent)' : 'var(--line2)', left: m.on ? '21px' : '3px', isCustom: !!m.custom, sub: m.custom ? m.k + ' · ' + m.url : m.k, upOff: i === 0, downOff: i === s.metaSrc.length - 1,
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
    const treeRows = tree.map((x) => ({ t: x.t, pad: (x.d * 18) + 'px', color: x.dir ? 'var(--ink)' : 'var(--muted)', weight: x.dir ? '600' : '400', icon: x.dir ? 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' : 'M6 3h8l4 4v14H6zM14 3v4h4' }));
    // podcasts
    const shows = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, n: p.eps.length + ' episodes', open: () => this.go('podcast', p.id), play: () => this.playList(p.ids, 0) }));
    const latest = PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).map((id) => { const t = this.db.T[id]; const on = !c.station && c.curId === id; const st = this.dlState(id);
      return { t: t.title, show: t.pod.t, img: t.pod.img, date: t.date, len: fmT(t.dur), left: s.podPos[id] ? fmT(t.dur - s.podPos[id]) + ' left' : '', color: on ? 'var(--accent-ink)' : 'var(--ink)', play: () => { this.playList([id].concat(PODCASTS.filter((p) => s.subs.includes(p.id)).map((p) => p.ids[0]).filter((x) => x !== id)), 0); if (s.podPos[id]) this.setState({ t: s.podPos[id] }); },
        dlText: st === 'done' ? 'Downloaded' : ['dl', 'queued'].includes(st) ? 'Downloading' : st === 'wait' ? 'Waiting for Wi-Fi' : 'Download', dlColor: st === 'done' ? '#30D158' : 'var(--ink)', dl: () => { if (st === 'server') this.queueDl([id]); else this.removeDl([id]); }, open: () => this.go('podcast', t.pod.id) }; });
    const allShows = PODCASTS.filter((p) => !s.subs.includes(p.id)).map((p) => ({ t: p.t, by: p.by, img: p.img, follow: () => { this.setState({ subs: this.state.subs.concat([p.id]) }); this.say('Following ' + p.t); } }));
    // player extras
    const isPod = !c.station && !!(this.db.T[c.curId] || {}).pod;
    const ns = (x) => ({ ok: x, no: !x });
    return {
      lookText: c.lookText, themeVars: fmThemeVars(s.theme, s.themeCustom), vis, visPrev, visOptsFull, lyrLine, lyrNext, hasLyrLine: !!lyrLine, noLyrLine: !lyrLine,
      visScopes: seg([['all', 'Everywhere'], ['album', 'This album'], ['song', 'This song']], scope, (k) => this.setState({ visScope: k })),
      npFullOn: s.npFull, openFull: () => this.setState({ npFull: true }), closeFull: () => this.setState({ npFull: false }), npAlbumLine: c.np.album || '', visOff: vis.off, visOnFull: !vis.off,
      visDefault: VISUALS.map((v) => ({ t: v, on: s.visual === v ? 'true' : 'false', bg: s.visual === v ? 'var(--accent)' : 'var(--ctl)', color: s.visual === v ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ visual: v }) })),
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
      dq: s.dq, onDq: (e) => this.setState({ dq: e.target.value }), dTabs: ['Albums', 'Artists', 'Playlists'].map((t) => ({ t, on: s.dTab === t ? 'true' : 'false', bg: s.dTab === t ? 'var(--ink)' : 'transparent', color: s.dTab === t ? 'var(--bg)' : 'var(--ink2)', pick: () => this.setState({ dTab: t }) })),
      dShown, dNone: dShown.length === 0, dOnlyOn: s.dOnly ? 'true' : 'false', dOnlyBg: s.dOnly ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'var(--ctl)', dOnlyColor: s.dOnly ? 'var(--accent-ink)' : 'var(--ink)', toggleDOnly: () => this.setState({ dOnly: !s.dOnly }),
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
      torStatus: torUp ? 'Connected to the Tor network · server reached at its onion address' : 'Not connected', torDot: torUp ? '#30D158' : 'var(--muted)',
      vpnPresets: VPN_PRESETS.map((v) => ({ n: v.n, k: v.k, on: s.vpnSel === v.id ? 'true' : 'false', bd: s.vpnSel === v.id ? 'var(--accent)' : 'var(--line)', bg: s.vpnSel === v.id ? 'color-mix(in srgb, var(--accent) 14%, transparent)' : 'var(--card)', i: v.manual ? (v.manual === 'wg' ? 'WG' : 'OV') : v.n[0], pick: () => this.setState({ vpnSel: v.id, vpnUp: 'off' }) })),
      vpnName: vp.n, vpnFields, vpnManual: !!vp.manual, vpnIsWg: vp.manual === 'wg', vpnIsOvpn: vp.manual === 'ovpn', hasLocs: !!locs, locOpts: (locs || []).map((o) => ({ o, sel: o === vpnLoc })),
      onLoc: (e) => this.setState({ vpnF: { ...s.vpnF, [vp.id]: { ...F, loc: e.target.value } } }),
      importConf: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; f.text().then((txt) => { const m = {}; const map = { privatekey: 'priv', address: 'addr', dns: 'dns', publickey: 'pub', presharedkey: 'psk', endpoint: 'end', allowedips: 'ips', persistentkeepalive: 'ka', remote: 'host' }; txt.split(/\r?\n/).forEach((line) => { const mm = line.match(/^\s*([A-Za-z]+)\s*[= ]\s*(.+?)\s*$/); if (mm && map[mm[1].toLowerCase()]) { if (mm[1].toLowerCase() === 'remote') { const [h, pt, pr] = mm[2].split(/\s+/); m.host = h; if (pt) m.port = pt; if (pr) m.proto = pr.toUpperCase(); } else m[map[mm[1].toLowerCase()]] = mm[2]; } }); const n = Object.keys(m).length; this.setState({ vpnF: { ...this.state.vpnF, [vp.id]: { ...(this.state.vpnF[vp.id] || {}), ...m } } }); this.say(n ? 'Imported ' + n + ' settings from ' + f.name : 'No settings found in ' + f.name); }); e.target.value = ''; },
      vpnBtn: s.vpnUp === 'on' ? 'Disconnect' : s.vpnUp === 'busy' ? 'Connecting' : 'Connect', vpnBtnBg: s.vpnUp === 'on' ? 'var(--ctl)' : 'var(--accent)',
      vpnStatus: s.vpnUp === 'on' ? 'Connected · ' + vp.n + (locs ? ' · ' + vpnLoc : '') + ' · only FluidMusic uses it' : s.vpnUp === 'busy' ? 'Connecting' : ready ? 'Ready to connect' : 'Fill in the details above', vpnDot: s.vpnUp === 'on' ? '#30D158' : s.vpnUp === 'busy' ? '#FF9F0A' : 'var(--muted)',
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
      verifyText: { idle: 'Verify this build', busy: 'Checking', done: 'Matches the published source' }[s.verify], verifyColor: s.verify === 'done' ? '#30D158' : 'var(--ink)',
      verify: () => { this.setState({ verify: 'busy' }); this.log('github.com', 'Downloaded the build checksum'); this.to6 = setTimeout(() => this.setState({ verify: 'done' }), 1400); }
    };
  }


    snapK(keys) { const o = {}; keys.forEach((k) => { o[k] = this.state[k]; }); return o; }
  people() { return this.state.people || []; }
  pbg(n) { const p = this.people().find((x) => x.n === n); return p ? this.avBg(p.bg, p.img) : '#3A3A44'; }
  avBg(bg, img) { return img ? 'url(' + img + ') center / cover no-repeat, ' + bg : bg; }
  pi(n) { const p = this.people().find((x) => x.n === n); return p && p.img ? '' : (n || '?')[0]; }
  suPhoto(e) { const f = e && e.target && e.target.files && e.target.files[0]; if (!f) return; if (!/^image\//.test(f.type)) { this.say('Pick an image file'); return; }
    const r = new FileReader(); r.onload = () => { const im = new Image(); im.onload = () => { this.setState({ crop: { src: r.result, iw: im.width, ih: im.height, z: 1, x: 0, y: 0 } }); }; im.onerror = () => this.say('That image could not be opened'); im.src = r.result; }; r.readAsDataURL(f); if (e.target) e.target.value = ''; }
  cropDemo() { const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 800; const g = cv.getContext('2d'); const gr = g.createLinearGradient(0, 0, 1200, 800); gr.addColorStop(0, '#FF9F0A'); gr.addColorStop(.5, '#FF375F'); gr.addColorStop(1, '#5D5BE5'); g.fillStyle = gr; g.fillRect(0, 0, 1200, 800); g.fillStyle = 'rgba(255,255,255,.85)'; g.beginPath(); g.arc(700, 360, 170, 0, 7); g.fill(); g.fillStyle = '#1C1C1E'; g.beginPath(); g.arc(640, 330, 22, 0, 7); g.arc(760, 330, 22, 0, 7); g.fill(); g.lineWidth = 14; g.strokeStyle = '#1C1C1E'; g.beginPath(); g.arc(700, 400, 70, 0.2, Math.PI - 0.2); g.stroke(); this.setState({ crop: { src: cv.toDataURL('image/jpeg', .9), iw: 1200, ih: 800, z: 1, x: 0, y: 0 } }); }
  pdef(n) { return { sec: { lockKind: 'PIN', pin1: '', tPin: false, tDecoy: false, decoyPin: '', tDecoyStart: false, decoyAl: { juniper: true, quiet: true }, decoyPl: { focus: true }, tBio: false, bioOpens: 'Full library' }, real: { ...FM_SET_DEFAULT }, decoy: null }; }
  suStart(mode) { const s = this.state; const n = this.people().length; this.setState({ setup: mode === 'edit' ? { mode, step: 'name', name: s.profile, bg: (this.people().find((x) => x.n === s.profile) || {}).bg || FM_COLORS[0], img: (this.people().find((x) => x.n === s.profile) || {}).img || '', pin: '', orig: s.profile } : { mode, step: 'name', name: '', bg: FM_COLORS[n % FM_COLORS.length], pin: '' }, whoPick: false, avatar: false, menu: null }); }
  suNext() { const s = this.state; const u = s.setup; if (!u) return; const name = (u.name || '').trim();
    if (u.step === 'name') { if (!name) { this.say('Type a name first'); return; } if (this.people().some((p) => p.n.toLowerCase() === name.toLowerCase() && p.n !== u.orig)) { this.say('Someone on this device already uses that name'); return; }
      if (u.mode === 'edit') { this.renameP(u.orig, name, u.bg, u.img || ''); this.setState({ setup: null }); this.say('Profile saved'); return; }
      this.setState({ setup: { ...u, name, step: 'pin' } }); return; }
    if (u.step === 'music') { this.suFinish(u.pin || ''); return; }
    if (u.pin && this.pshort(u.pin, u.kind)) { this.say(this.pshort(u.pin, u.kind)); return; }
    if (u.mode === 'first') { this.setState({ setup: { ...u, step: 'music' }, mfPerm: 'ask', mf: [] }); return; } this.suFinish(u.pin || ''); }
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
    const item = (id, n, sub, ic, x) => { all[id] = n; const on = out === id; return { id, n, sub, ic, on: on ? 'true' : 'false', color: on ? 'var(--accent-ink)' : 'var(--ink)', subColor: on ? 'var(--accent-ink)' : 'var(--muted)', check: on, op: x && x.off ? '.45' : '1', pick: () => { if (x && x.off) { this.say(n + ' is offline. Open FluidMusic on it first.'); return; } this.setState({ outDev: id, outOpen: false }); this.say(id === 'this' ? 'Playing on ' + selfName.toLowerCase() : x && x.fm ? 'Now playing on ' + n + '. This ' + (dev === 'TV' ? 'TV' : dev) + ' is the remote.' : 'Playing on ' + n); } }; };
    const groups = [{ h: 'This device', items: [item('this', selfName, dev === 'TV' ? 'TV speakers or whatever is plugged in' : dev === 'computer' ? 'Speakers or headphones plugged in here' : 'Speaker or headphones plugged in here', IC[dev] || IC.computer)] },
      { h: 'Bluetooth', items: paired.map((k) => item(k, BT[k].n, BT[k].sub, BT[k].ic)) },
      { h: 'Speakers on your Wi-Fi', items: NET.map((d) => item(d.id, d.n, d.sub, d.ic)) },
      { h: 'FluidMusic on your server', items: FMD.map((d) => item(d.id, d.n, d.off ? 'Offline · last seen Nov 30' : 'Plays straight from your server', d.ic, { fm: true, off: d.off })) }];
    const isBt = out.startsWith('bt'); const remote = out !== 'this'; const name = all[out] || selfName; const scanning = !!s.btScan;
    return { outGroups: groups, outOn: !!s.outOpen, openOut: () => this.setState({ outOpen: !this.state.outOpen }), closeOut: () => this.setState({ outOpen: false, btScan: false }), outName: name, outRemote: remote, outLocal: !remote,
      outBar: 'Playing on ' + name, outIc: (groups.flatMap((g) => g.items).find((i) => i.id === out) || {}).ic || IC.computer, outBtn: remote ? 'var(--accent-ink)' : 'var(--ink2)', outBtnBg: remote ? 'color-mix(in srgb, var(--accent) 28%, transparent)' : 'transparent',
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
    const chip = (t, on, go) => ({ t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'var(--ctl)', color: on ? '#FFFFFF' : 'var(--ink)', go });
    // profiles
    const who = this.people().map((p) => { const sec = this.pget(p.n).sec; return { n: p.n, i: this.pi(p.n), bg: this.pbg(p.n), cur: s.profile === p.n && !s.locked, sub: s.profile === p.n && !s.locked ? 'Using now' : sec.tPin ? (sec.lockKind === 'Password' ? 'Password' : 'PIN') : 'No lock', pick: () => this.pickWho(p.n) }; });
    const meP = { n: s.profile, bg: this.pbg(s.profile) }; const lockN = s.lockFor || s.profile || ''; const lockP = { n: lockN, bg: this.pbg(lockN) }; const lockSec = this.pget(lockN).sec;
    // servers full screen
    const q = (s.srvQ || '').toLowerCase(); const sf = s.srvFilt || 'All';
    const allSrv = s.servers.map((x) => ({ ...x, host: x.url.replace(/^https?:\/\//, ''), tag: x.main ? 'Main' : 'Backup', tagBg: x.main ? 'var(--accent)' : 'var(--line2)', dot: s.tOffline ? 'var(--muted)' : x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961',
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
        tSkip: { aria: d.skip ? 'true' : 'false', bg: d.skip ? '#30D158' : 'var(--line2)', left: d.skip ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('skip', !d.skip) },
        tWifiB: { aria: d.wifi ? 'true' : 'false', bg: d.wifi ? '#30D158' : 'var(--line2)', left: d.wifi ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('wifi', !d.wifi) },
        tChg: { aria: d.chg ? 'true' : 'false', bg: d.chg ? '#30D158' : 'var(--line2)', left: d.chg ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => upd('chg', !d.chg) },
        now: () => { upd('last', 'just now'); upd('ok', true); this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Uploaded an encrypted backup (38 MB)'); this.setState({ bk: { ...this.state.bk, hist: [{ at: 'Just now', dest: d.n, size: '38 MB', ok: true, note: 'Encrypted · zstd' }].concat(this.state.bk.hist) } }); this.say('Backed up to ' + d.n); },
        test: () => { this.log(d.where.replace(/^[a-z0-9]+:\/\//, '').split('/')[0] || 'this ' + dev, 'Tested a backup destination'); this.say(d.n + ': connected, can write, ' + (d.type === 'local' ? '412 GB free' : 'bucket found')); },
        remove: () => { this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.filter((y) => y.id !== d.id) }, bkEdit: null }); this.say(d.n + ' removed. Backups already there stay where they are.'); } }; });
    const T0 = BK_TYPES.find((t) => t.id === s.bkType) || null; const bf = s.bkForm || {};
    const bkGroups = ['On this device', 'S3 storage', 'Cloud drives', 'Your own server'].map((g) => ({ g, items: BK_TYPES.filter((t) => t.g === g && (!t.apple || dev !== 'tv')).map((t) => ({ n: t.n, on: s.bkType === t.id ? 'true' : 'false', bd: s.bkType === t.id ? 'var(--accent)' : 'var(--line)', pick: () => this.setState({ bkType: t.id, bkForm: { n: t.n }, bkTest: 'idle' }) })) }));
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
    const pq = (s.pq || '').toLowerCase(); const cmdRows = cmds.filter(([t]) => !pq || t.toLowerCase().includes(pq)).map(([t, f], i) => ({ t, bg: i === 0 ? 'color-mix(in srgb, var(--accent) 22%, transparent)' : 'transparent', run: () => { this.setState({ palette: false, pq: '' }); f(); } }));
    const scope = (k) => k === 'me' ? 'Only for ' + s.profile + (decoy ? ' (decoy mode)' : '') + ' on this ' + dev : k === 'dev' ? 'For everyone on this ' + dev : 'For everyone, on every device. Syncs to your servers.';
    return {
      themeVars: fmVars(s.theme, s.themeCustom, s.appear), appearOpts: chip, appear: s.appear,
      appearSeg: ['Dark', 'Light', 'Match system'].map((t) => ({ t, on: s.appear === t ? 'true' : 'false', bg: s.appear === t ? 'var(--accent)' : 'transparent', color: s.appear === t ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ appear: t }) })), lightNote: s.appear !== 'Dark' ? 'In light mode, a theme sets the accent color.' : '',
      // profiles
      whoOn: !!s.whoPick && !s.setup, whoList: who, openWho: () => this.setState({ whoPick: true, avatar: false }), closeWho: () => this.setState({ whoPick: false }), whoCanClose: !s.locked && !!s.profile, addProfile: () => this.suStart('add'), editProfile: () => this.suStart('edit'),
      ...(() => { const u = s.setup || {}; const first = u.mode === 'first'; return { suOn: !!s.setup, suName: u.name || '', onSuName: (e) => this.setState({ setup: { ...this.state.setup, name: e.target.value.slice(0, 20) } }),
        suColors: FM_COLORS.map((c) => ({ c, on: u.bg === c ? 'true' : 'false', ring: u.bg === c ? '3px solid #FFFFFF' : 'none', label: 'Color ' + c, pick: () => this.setState({ setup: { ...this.state.setup, bg: c } }) })),
        suStepName: u.step === 'name', suStepPin: u.step === 'pin', suPin: u.pin || '', onSuPin: (e) => this.setState({ setup: { ...this.state.setup, pin: this.pclean(e.target.value, this.state.setup.kind) } }),
        suKinds: ['PIN', 'Password'].map((t) => { const on = (u.kind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ setup: { ...this.state.setup, kind: t, pin: '' } }) }; }),
        suIsPw: u.kind === 'Password', suIsPinKind: u.kind !== 'Password', suPinMode: u.kind === 'Password' ? 'text' : 'numeric', suPinMax: String(this.pmax(u.kind)), suPinPh: u.kind === 'Password' ? 'At least 8 characters' : 'PIN', suPinWidth: u.kind === 'Password' ? '280px' : '200px', suPwCount: (u.pin || '').length + ' / ' + this.pmax(u.kind), suPwShort: u.kind === 'Password' && (u.pin || '').length > 0 && (u.pin || '').length < 8, suPwColor: u.kind !== 'Password' ? 'var(--muted)' : (u.pin || '').length >= 8 ? '#30D158' : 'var(--muted)', suPwHint: u.kind !== 'Password' ? '' : (u.pin || '').length >= 8 ? 'Long enough' : 'At least 8 characters', suCountW: u.kind === 'Password' ? '280px' : '200px',
        suTitle: u.step === 'music' ? 'Where\'s your music?' : first ? 'Welcome to FluidMusic' : u.mode === 'add' ? 'Add a profile' : 'Edit profile', suSub: u.step === 'pin' ? 'A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers and symbols. You can change it later in Settings.' : first ? 'What should we call you? Each person who uses this ' + dev + ' gets their own profile, with their own likes, settings and PIN.' : u.mode === 'add' ? 'Who else listens on this ' + dev + '?' : 'Change the name or color.',
        suPinTitle: 'Add a PIN or password?', suInitial: u.img ? '' : ((u.name || '').trim()[0] || '?').toUpperCase(), suBg: this.avBg(u.bg || 'var(--accent)', u.img), onSuPhoto: (e) => this.suPhoto(e), suHasPhoto: !!u.img, suPhotoText: u.img ? 'Change photo' : 'Add a photo', suNoPhoto: () => this.setState({ setup: { ...this.state.setup, img: '' } }),
        suPics: ALBUMS.slice(0, 6).map((a) => ({ bg: 'url(' + a.img + ') center / cover no-repeat', label: 'Use the ' + a.t + ' cover', on: u.img === a.img ? 'true' : 'false', ring: u.img === a.img ? '3px solid #FFFFFF' : 'none', pick: () => this.setState({ setup: { ...this.state.setup, img: a.img } }) })),
        suNextText: u.step === 'music' ? 'Finish' : u.step === 'pin' ? (u.pin ? (first ? 'Continue' : 'Finish') : 'Skip for now') : u.mode === 'edit' ? 'Save' : 'Continue', suNext: () => this.suNext(),
        suCanBack: u.step === 'pin' || u.step === 'music' || !first, suBackText: u.step === 'pin' || u.step === 'music' ? 'Back' : 'Cancel', suBack: () => u.step === 'music' ? this.setState({ setup: { ...u, step: 'pin' } }) : u.step === 'pin' ? this.setState({ setup: { ...u, step: 'name', pin: '' } }) : this.setState({ setup: null, whoPick: u.mode === 'add' && !s.profile }),
        suIsEdit: u.mode === 'edit', suRemove: () => this.removeP(u.orig), suRemoveText: 'Remove ' + (u.orig || '') + ' from this ' + dev, suNameKey: (e) => { if (e.key === 'Enter') this.suNext(); } }; })(),
      previewOn: !!s.preview, previewDecoy: () => this.previewDecoy(), exitPreview: () => this.exitPreview(), canPreview: !decoy,
      ...this.shufVals(s), ...this.outVals(s), ...this.plugVals(s), ...this.mfVals(s), ...this.cropVals(s, this.dev() === 'phone' ? 300 : 320), suStepMusic: (s.setup || {}).step === 'music', mixes: this.mixList(c.visIds || []).map((m) => ({ ...m, play: () => this.playAny(m.ids), open: () => this.playAny(m.ids) })), newFinds: this.newToYou().map((x) => ({ ...x, play: () => this.playAny([x.id]) })), hasMixes: !decoy && this.mixList(c.visIds || []).length > 0, hasFinds: !decoy && this.discOn() && this.newToYou().length > 0,
      tDisc: this.tg ? this.tg('tDisc', 'Suggest new music') : null, tDiscFree: this.tg ? this.tg('discFree', 'Only free and Creative Commons songs') : null, discLevelOpts: sel(['Familiar', 'Balanced', 'Adventurous'], s.discLevel || 'Balanced'), onDiscLevel: (e) => this.setState({ discLevel: e.target.value }),
      discSeg: ['Familiar', 'Balanced', 'Adventurous'].map((t) => ({ t, on: (s.discLevel || 'Balanced') === t ? 'true' : 'false', bg: (s.discLevel || 'Balanced') === t ? 'var(--accent)' : 'transparent', color: (s.discLevel || 'Balanced') === t ? '#FFFFFF' : 'var(--ink)', pick: () => this.setState({ discLevel: t }) })),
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
      lockKinds: ['PIN', 'Password'].map((t) => { const on = (s.lockKind || 'PIN') === t; return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: on ? '#FFFFFF' : 'var(--ink)', pick: () => this.setKind(t) }; }),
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
      bkEnc: { aria: B0.enc ? 'true' : 'false', bg: B0.enc ? '#30D158' : 'var(--line2)', left: B0.enc ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => { this.setState({ bk: { ...B0, enc: !B0.enc } }); this.say(B0.enc ? 'Backups will not be encrypted. Anyone who gets the file can read it.' : 'Backups are encrypted again'); } },
      bkMedia: { aria: B0.media ? 'true' : 'false', bg: B0.media ? '#30D158' : 'var(--line2)', left: B0.media ? (dev === 'phone' ? '22px' : '21px') : (dev === 'phone' ? '2px' : '3px'), flip: () => this.setState({ bk: { ...B0, media: !B0.media } }) },
      bkEncText: B0.enc ? 'On · XChaCha20-Poly1305 · key kept in this ' + dev + '’s secure storage' : 'Off · backups can be read by anyone who has the file', bkEncColor: B0.enc ? 'var(--muted)' : '#FF9F0A',
      bkStatus: dests.length ? 'Last backup ' + (B0.dests[0].last || 'never') + ' · next ' + (B0.dests[0].next || 'soon') : 'No backups yet', bkNoteDev: dev !== 'computer' ? 'On iPhone and iPad, iOS picks the exact moment a background backup runs, so it can be a little late. Android runs it on time.' : 'FluidMusic quits when you close its window. If a backup was due while it was closed, it runs as soon as you open the app.',
      bkAddOn: !!s.bkAdd, openBkAdd: () => this.setState({ bkAdd: true, bkType: null, bkForm: {}, bkTest: 'idle' }), closeBkAdd: () => this.setState({ bkAdd: false }), bkGroups, bkTypeOn: !!T0, bkTypeName: T0 ? T0.n : '', bkFields, bkOauth: !!(T0 && T0.oauth), bkSignedIn: !!bf.signed,
      bkSign: () => { this.setState({ bkForm: { ...bf, signed: true } }); this.say('Signed in. FluidMusic can only see its own folder.'); }, bkName: bf.n || '', onBkName: (e) => this.setState({ bkForm: { ...this.state.bkForm, n: e.target.value } }),
      bkTestText: { idle: 'Test connection', busy: 'Testing', ok: 'Connected · can write', bad: 'Could not connect' }[s.bkTest || 'idle'], bkTestColor: s.bkTest === 'ok' ? '#30D158' : s.bkTest === 'bad' ? '#FF6961' : 'var(--ink)',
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
      updChan: ['Stable', 'Beta'].map((t) => ({ t, on: s.updChan === t ? 'true' : 'false', bg: s.updChan === t ? 'var(--accent)' : 'transparent', color: s.updChan === t ? '#FFFFFF' : 'var(--ink)', pick: () => { this.setState({ updChan: t }); if (t === 'Beta') this.say('Beta builds come from GitHub pre-releases. They can have bugs.'); } })),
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
  checkUpd2() { this.setState({ updSt: 'checking' }); this.log('api.github.com', 'Checked for updates (no personal data sent)'); this.to11 = setTimeout(() => this.setState({ updSt: this.state.ver === '0.10.0' ? 'none' : 'avail', updLast: 'just now', updDlg: this.state.ver === '0.10.0' ? null : 'avail' }), 900); }
  copyDiag() { const s = this.state; const txt = 'FluidMusic ' + s.ver + ' · ' + this.dev() + '\nServers: ' + s.servers.length + ' (' + s.servers.filter((x) => x.st === 'ok').length + ' online)\nConnection: ' + this.connLabel() + '\nSync: ' + s.syncEvery + '\nBackups: ' + s.bk.dests.length + ' destinations\nNo names, addresses, keys or library contents are included.';
    try { navigator.clipboard.writeText(txt); } catch (e) {} this.say('Diagnostics copied. Names, addresses and keys are left out.'); }
  plugSt() { return this.state.plugs || {}; }
  plugGet(p) { const o = this.plugSt()[p.id] || {}; return { inst: o.inst !== undefined ? o.inst : p.inst, on: o.on !== undefined ? o.on : p.on, crash: o.crash !== undefined ? o.crash : (p.crash || 0), open: !!o.open }; }
  plugSet(id, patch) { const st = this.plugSt(); this.setState({ plugs: { ...st, [id]: { ...(st[id] || {}), ...patch } } }); }
  plugVals(s) {
    const TOG = (on) => ({ aria: on ? 'true' : 'false', tbg: on ? 'var(--accent)' : 'var(--line2)', left: on ? '21px' : '3px', pleft: on ? '22px' : '2px' });
    const row = (p) => { const g = this.plugGet(p); const dead = g.crash >= 3; const live = g.on && !dead;
      return { ...p, ...TOG(live), i: p.side ? '?' : p.n[0], revText: p.rev ? 'Reviewed' : 'Not reviewed', revColor: p.rev ? '#30D158' : '#FFB340', revBd: p.rev ? 'rgba(48,209,88,.4)' : 'rgba(255,179,64,.45)',
        st: dead ? 'Stopped after crashing 3 times. Music kept playing.' : live ? 'Running in its sandbox' : 'Off', stColor: dead ? '#FF6961' : live ? '#30D158' : 'var(--muted)', dead, notDead: !dead,
        errText: dead ? 'Last error: ' + (p.err || 'stopped responding') : '', open: g.open, chev: g.open ? 'rotate(180deg)' : 'none', isImport: p.id === 'links' && live,
        toggleOpen: () => this.plugSet(p.id, { open: !g.open }),
        flip: () => { if (dead) { this.plugSet(p.id, { crash: 0, on: true }); this.say(p.n + ' is running again. If it crashes 3 more times it turns off.'); return; } this.plugSet(p.id, { on: !g.on }); this.say(p.n + (g.on ? ' turned off' : ' turned on')); },
        retry: () => { this.plugSet(p.id, { crash: 0, on: true }); this.say(p.n + ' is running again. If it crashes 3 more times it turns off.'); },
        remove: () => { this.plugSet(p.id, { inst: false, on: false, open: false }); this.say(p.n + ' removed. Its settings and sign-in were deleted.'); },
        install: () => this.setState({ plugAsk: p.id, plugCat: false, plugWarn: false }) }; };
    const all = PLUG_ALL.map(row); const inst = all.filter((p) => this.plugGet(p).inst); const KO = { Import: 0, Source: 1, Store: 2 }; const cat = all.filter((p) => !this.plugGet(p).inst && !p.side).sort((a, b) => (KO[a.kind] ?? 3) - (KO[b.kind] ?? 3));
    const ask = s.plugAsk ? all.find((p) => p.id === s.plugAsk) : null;
    const st = s.impStage || 'idle'; const url = s.impUrl || '';
    const srcOf = (u) => /youtu/i.test(u) ? 'YouTube' : /spotify/i.test(u) ? 'Spotify' : /deezer/i.test(u) ? 'Deezer' : /apple/i.test(u) ? 'Apple Music' : /soundcloud/i.test(u) ? 'SoundCloud' : 'that page';
    const libRows = ALBUMS.slice(0, 3).flatMap((a) => a.tr.slice(0, 2).map((t) => ({ t, a: a.ar, w: 'In your library', c: '#30D158' })));
    const freeRows = IMPORT_FREE.map((x) => ({ ...x, c: 'var(--accent-ink)' })); const missRows = IMPORT_MISS.map((x) => ({ ...x, w: 'Not found · goes to Wishlist', c: 'var(--muted)' }));
    const dlFree = s.impFree !== false;
    return {
      plugRows: inst, plugCatRows: cat, plugCatEmpty: cat.length === 0, plugCount: inst.length + ' installed',
      plugCatOn: !!s.plugCat, openPlugCat: () => this.setState({ plugCat: true }), closePlugCat: () => this.setState({ plugCat: false }),
      plugWarnOn: !!s.plugWarn, openPlugWarn: () => this.setState({ plugWarn: true, plugCat: false }), closePlugWarn: () => this.setState({ plugWarn: false }),
      plugPickFile: () => this.setState({ plugWarn: false, plugAsk: 'side' }),
      plugAskOn: !!ask, plugAsk: ask || { n: '', perms: [], by: '', k: '' }, plugAskSide: !!(ask && ask.side), plugAskRev: !!(ask && ask.rev),
      closePlugAsk: () => this.setState({ plugAsk: null }),
      plugAllow: () => { if (!ask) return; this.plugSet(ask.id, { inst: true, on: true, crash: 0 }); this.setState({ plugAsk: null }); this.say(ask.n + ' installed and running in its sandbox'); },
      impOn: !!s.impOpen, openImport: () => this.setState({ impOpen: true, impStage: 'idle', impUrl: '' }), closeImport: () => this.setState({ impOpen: false }),
      impUrl: url, onImpUrl: (e) => this.setState({ impUrl: e.target.value }),
      impIdle: st === 'idle', impLoading: st === 'loading', impDone: st === 'done',
      impLook: () => { if (!url.trim()) { this.say('Paste a playlist link first'); return; } this.setState({ impStage: 'loading' }); setTimeout(() => this.setState({ impStage: 'done' }), 900); },
      impDemo: () => this.setState({ impUrl: 'https://www.youtube.com/playlist?list=PL-example-road-trip' }),
      impSrc: srcOf(url), impName: 'Sunday road trip', impSum: libRows.length + ' in your library · ' + freeRows.length + ' free to download · ' + missRows.length + ' not found',
      impRows: libRows.concat(freeRows, missRows), impFreeOn: dlFree, impFree: { ...TOG(dlFree), bg: dlFree ? 'var(--accent)' : 'var(--line2)', label: 'Download the free songs', flip: () => this.setState({ impFree: !dlFree }) },
      impAgain: () => this.setState({ impStage: 'idle', impUrl: '' }),
      impMake: () => { this.setState({ impOpen: false, impStage: 'idle', impUrl: '' }); this.say('Made "Sunday road trip" with ' + libRows.length + ' songs.' + (dlFree ? ' ' + freeRows.length + ' free songs are downloading.' : '') + ' ' + missRows.length + ' went to your Wishlist.'); }
    };
  }
  cropGeom(c, V) { const base = V / Math.min(c.iw, c.ih); const w = c.iw * base * c.z, h = c.ih * base * c.z; const mx = (w - V) / 2, my = (h - V) / 2; const x = Math.max(-mx, Math.min(mx, c.x)), y = Math.max(-my, Math.min(my, c.y)); return { w, h, x, y, bx: (V - w) / 2 + x, by: (V - h) / 2 + y }; }
  cropVals(s, V) { const c = s.crop; if (!c) return { cropOn: false, crop: { bg: '', bsize: '', bpos: '', zoom: '1', zoomText: '', pv: '' }, cropTry: () => this.cropDemo() };
    const g = this.cropGeom(c, V); const ptr = this._cp || (this._cp = {});
    const setZ = (z) => { z = Math.max(1, Math.min(4, z)); this.setState({ crop: { ...this.state.crop, z } }); };
    return { cropOn: true, crop: { bg: 'url(' + c.src + ')', bsize: g.w + 'px ' + g.h + 'px', bpos: g.bx + 'px ' + g.by + 'px', zoom: String(c.z), zoomText: Math.round(c.z * 100) + '%', pv: 'url(' + c.src + ') ' + (g.bx / V * 100 * 0 + (g.bx * 64 / V)) + 'px ' + (g.by * 64 / V) + 'px / ' + (g.w * 64 / V) + 'px ' + (g.h * 64 / V) + 'px no-repeat' },
      cropDown: (e) => { ptr[e.pointerId] = { x: e.clientX, y: e.clientY }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {} },
      cropMove: (e) => { const p = ptr[e.pointerId]; if (!p) return; const ids = Object.keys(ptr); const cc = this.state.crop; if (!cc) return;
        if (ids.length >= 2) { const [a, b] = ids.map((k) => ptr[k]); const d0 = Math.hypot(a.x - b.x, a.y - b.y); p.x = e.clientX; p.y = e.clientY; const d1 = Math.hypot(a.x - b.x, a.y - b.y); if (d0 > 0) setZ(cc.z * d1 / d0); return; }
        const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; const gg = this.cropGeom(cc, V); this.setState({ crop: { ...cc, x: gg.x + dx, y: gg.y + dy } }); },
      cropUp: (e) => { delete ptr[e.pointerId]; },
      cropWheel: (e) => { e.preventDefault && e.preventDefault(); setZ(this.state.crop.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); },
      onCropZoom: (e) => setZ(parseFloat(e.target.value)), cropIn: () => setZ(c.z + 0.25), cropOut: () => setZ(c.z - 0.25),
      cropReset: () => this.setState({ crop: { ...c, z: 1, x: 0, y: 0 } }), cropCancel: () => { this._cp = {}; this.setState({ crop: null }); },
      cropSave: () => { const cc = this.state.crop; const im = new Image(); im.onload = () => { const S = 256, gg = this.cropGeom(cc, V), k = S / V; const cv = document.createElement('canvas'); cv.width = S; cv.height = S; cv.getContext('2d').drawImage(im, gg.bx * k, gg.by * k, gg.w * k, gg.h * k); this._cp = {}; this.setState({ crop: null, setup: { ...this.state.setup, img: cv.toDataURL('image/jpeg', 0.88) } }); this.say('Photo set'); }; im.src = cc.src; },
      cropTry: () => this.cropDemo() };
  }
  mfVals(s) { const ph = this.dev() === 'phone'; const perm = s.mfPerm || 'ok';
    const DEF = ph ? [{ p: 'Music', st: 'songs', n: 1284 }, { p: 'Download', st: 'empty' }, { p: 'SD card/Music', st: 'noaccess' }] : [{ p: '~/Music', st: 'songs', n: 4212 }, { p: '~/Downloads', st: 'empty' }, { p: '/Volumes/Archive/Lossless', st: 'noaccess' }];
    const list = s.mf && s.mf.length ? s.mf : (perm === 'ok' && !s.mf ? DEF : (s.mf || []));
    const ST = { songs: ['#30D158', 'M9 18V5l11-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'], empty: ['var(--muted)', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'], reading: ['#64D2FF', 'M12 3a9 9 0 1 0 9 9'], noaccess: ['#FF9F0A', 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4'] };
    const label = (f) => f.st === 'songs' ? f.n.toLocaleString('en-US') + ' songs' : f.st === 'empty' ? 'No music yet' : f.st === 'reading' ? 'Reading… ' + (f.n || 0).toLocaleString('en-US') + ' songs so far' : 'No access';
    const upd = (p, patch) => this.setState({ mf: (this.state.mf && this.state.mf.length ? this.state.mf : list).map((x) => x.p === p ? { ...x, ...patch } : x) });
    const read = (p, total) => { upd(p, { st: 'reading', n: 0 }); let n = 0; const t = setInterval(() => { n = Math.min(total, n + Math.ceil(total / 6)); if (n >= total) { clearInterval(t); upd(p, { st: total ? 'songs' : 'empty', n: total }); } else upd(p, { st: 'reading', n }); }, 220); };
    const rows = list.map((f) => ({ p: f.p, label: label(f), color: ST[f.st][0], icon: ST[f.st][1], spin: f.st === 'reading' ? 'fmSpin 1s linear infinite' : 'none', noAccess: f.st === 'noaccess', canRescan: f.st === 'songs' || f.st === 'empty',
      fix: () => { this.say(ph ? 'Allowed access to ' + f.p : 'Access granted to ' + f.p); read(f.p, ph ? 316 : 8268); }, rescan: () => read(f.p, f.n || 0), remove: () => this.setState({ mf: list.filter((x) => x.p !== f.p) }) }));
    const total = list.reduce((a, f) => a + (f.st === 'songs' || f.st === 'reading' ? (f.n || 0) : 0), 0);
    return { mfAsk: perm === 'ask', mfOk: perm === 'ok', mfRows: rows, mfNone: perm === 'ok' && rows.length === 0, mfTotal: total ? total.toLocaleString('en-US') + ' songs found' : 'No songs yet',
      mfAllow: () => { this.setState({ mfPerm: 'ok', mf: DEF.map((f) => ({ ...f, st: f.st === 'songs' ? 'reading' : f.st, n: 0 })) }); setTimeout(() => read(DEF[0].p, DEF[0].n), 50); },
      mfAdd: () => { const p = ph ? 'USB drive/Music' : '/Volumes/USB/Music'; if (list.some((x) => x.p === p)) { this.say('That folder is already in your library'); return; } this.setState({ mf: list.concat([{ p, st: 'reading', n: 0 }]) }); setTimeout(() => read(p, ph ? 512 : 1930), 50); this.say('Added ' + p); },
      mfServer: () => this.say('You can connect a server any time in Settings, Servers and sync'),
      mfPermTitle: ph ? 'Let FluidMusic see your music' : 'Choose where your music is', mfPermText: ph ? 'FluidMusic needs permission to read music on this phone. It only reads your music folders and never changes your files.' : 'FluidMusic reads your Music folder and any others you add. It never moves or changes your files.', mfAllowText: ph ? 'Allow access' : 'Use my Music folder' };
  }

  dev() { return 'TV'; }
  tvPick(n) { const sec = this.pget(n).sec;
    if (sec.tPin && sec.pin1 && sec.tDecoy && sec.tDecoyStart && sec.decoyPin) { this.loadP(n, 'decoy'); return; }
    if (sec.tPin && sec.pin1) { this.setState({ stage: 'pin', lockFor: n, pin: '', pinErr: false }); return; }
    this.loadP(n, 'real'); this.log('fluid.home.lan', 'Signed in ' + n); }
  tvLock() { const s = this.state; if (s.tPin && s.pin1) this.setState({ who: true, stage: 'pin', lockFor: s.profile, pin: '', pinErr: false }); else this.setState({ who: true, stage: 'pick', pin: '' }); }
  alb(id) { const s = this.state; const b = ALBUMS.find((a) => a.id === id); const o = s.albumTags[id] || {};
    return { ...b, t: o.t ?? b.t, ar: o.ar ?? b.ar, y: o.y ?? b.y, g: o.g ?? b.g, label: o.label ?? b.label, cat: o.cat ?? b.cat, type: o.type ?? b.type, img: s.covers[id] || b.img }; }
  trk(id) { const s = this.state; const b = this.db.T[id]; if (!b) return null;
    if (b.ext) return { ...b, album: SVC_NAME[b.ext.svc], img: b.ext.img, year: '', genre: b.ext.g, sub: b.artist };
    if (b.pod) return { ...b, album: b.pod.t, img: b.pod.img, year: '2026', genre: 'Podcast', bpm: '100', sub: b.pod.t + ' · ' + b.date };
    const a = this.alb(b.al); const o = s.tags[id] || {};
    return { ...b, a, title: o.title ?? b.title, artist: a.ar, album: a.t, albumArtist: a.ar, year: o.year ?? String(a.y), genre: o.genre ?? a.g, composer: o.composer ?? b.composer, bpm: o.bpm ?? String(b.bpm), img: a.img, sub: a.ar + ' · ' + a.t }; }
  vis() { const s = this.state; return s.mode === 'decoy' ? ALBUMS.filter((a) => s.decoyAl[a.id]) : ALBUMS; }
  play(ids, i) { const id = ids[i || 0]; const pos = this.db.T[id] && this.db.T[id].pod ? (this.state.podPos[id] || 0) : 0; this.setState({ queue: ids.slice(), qi: i || 0, t: pos, playing: true, radio: null, np: true }); }
  go(route, arg) { this.setState({ route, arg, np: false }); }
  chip(t, on, go) { return { t, on: on ? 'true' : 'false', bg: on ? 'var(--accent)' : 'rgba(255,255,255,.12)', color: on ? '#FFFFFF' : 'var(--ink)', go }; }
  cyc(list, cur) { const i = list.indexOf(cur); return list[(i + 1) % list.length]; }
  unlockAs(mode) { this.setState({ who: false, mode, pin: '', pinErr: false, route: 'home', np: false }); if (mode === 'real') this.log('fluid.home.lan', 'Signed in ' + (this.state.profile || 'a profile')); }
  pinKind() { const s = this.state; if (s.setup && s.setup.step === 'pin') return s.setup.kind || 'PIN'; return s.stage === 'set' ? (s.lockKind || 'PIN') : this.kindOf(s.lockFor || s.profile); }
  pinGet() { const s = this.state; return s.setup && s.setup.step === 'pin' ? (s.setup.pin || '') : s.pin; }
  pinSet(v) { const s = this.state; v = this.pclean(v, this.pinKind()); if (s.setup && s.setup.step === 'pin') { this.setState({ setup: { ...s.setup, pin: v } }); return; } this.setState({ pin: v, pinErr: false }); }
  pinKey(d) { this.pinSet(this.pinGet() + d); }
  pinOk() { const s = this.state; if (s.setup && s.setup.step === 'pin') { this.suNext(); return; } const pin = s.pin; if (!pin) return;
    { const st = this.state; const w = this.kw(st.lockKind);
      if (st.stage === 'set' && this.pshort(pin, st.lockKind)) { this.say(this.pshort(pin, st.lockKind)); return; }
      if (st.stage === 'set') { const k = st.setKey; if (k === 'decoyPin' && pin === st.pin1) { this.setState({ pin: '', pinErr: true }); this.say('Pick a decoy ' + w + ' that differs from your main ' + w); return; } if (k === 'pin1' && st.tDecoy && pin === st.decoyPin) { this.setState({ pin: '', pinErr: true }); this.say('Your main ' + w + ' has to differ from the decoy ' + w); return; }
        this.setState({ [k]: pin, ...(k === 'pin1' ? { tPin: true } : { tDecoy: true }), who: false, pin: '', stage: 'pick', setKey: null }); this.say(k === 'decoyPin' ? 'Decoy ' + w + ' saved' : 'Your ' + w + ' is saved'); return; }
      this.tryPin(pin); } }
  openEd(kind, id) { const s = this.state; const o = kind === 'album' ? this.alb(id) : this.trk(id);
    const draft = kind === 'album' ? { t: o.t, ar: o.ar, y: String(o.y), g: o.g, label: o.label } : { title: o.title, composer: o.composer || '', genre: o.genre, bpm: String(o.bpm), year: String(o.year) };
    const vis = kind === 'album' ? (s.visAl[id] || 'Use default') : (s.visTr[id] || 'Use default');
    this.setState({ ed: { kind, id, tab: 'fields', draft, orig: { ...draft }, cover: kind === 'album' ? (s.covers[id] || null) : null, vis, origVis: vis } }); }
  saveEd() { const s = this.state; const e = s.ed; if (!e) return; const d = e.draft;
    if (e.kind === 'album') { const v = { ...s.visAl }; if (e.vis === 'Use default') delete v[e.id]; else v[e.id] = e.vis; const cv = { ...s.covers }; if (e.cover) cv[e.id] = e.cover; else delete cv[e.id];
      this.setState({ albumTags: { ...s.albumTags, [e.id]: { ...(s.albumTags[e.id] || {}), ...d, y: d.y } }, visAl: v, covers: cv, ed: null }); }
    else { const v = { ...s.visTr }; if (e.vis === 'Use default') delete v[e.id]; else v[e.id] = e.vis; this.setState({ tags: { ...s.tags, [e.id]: { ...(s.tags[e.id] || {}), ...d } }, visTr: v, ed: null }); }
    this.log('fluid.home.lan', 'Saved tags for ' + (e.kind === 'album' ? 'an album' : 'a song')); this.say('Saved. The files on your server have the new tags.'); }
  openType(spec) { this.setState({ ty: { ...spec, val: spec.val || '' }, kbCaps: !spec.mono && !(spec.val || '').length }); }
  finishType() { const s = this.state; const ty = s.ty; if (!ty) return; const v = ty.val.trim();
    if (ty.kind === 'field') { this.setState({ ed: { ...s.ed, draft: { ...s.ed.draft, [ty.key]: v } }, ty: null }); return; }
    if (ty.kind === 'msUrl') { if (!v) { this.setState({ ty: null }); return; } const n = s.metaSrc.filter((m) => m.custom).length + 1; this.setState({ metaSrc: s.metaSrc.concat([{ id: 'c' + Date.now(), n: 'Your source ' + n, k: v, url: v, custom: true, on: true }]), ty: null }); this.say('Added. It is checked after the sources above it.'); return; }
    if (ty.kind === 'srvUrl') { if (!/^https?:\/\/.+\..+|\.onion/.test(v)) { this.say('Type the full address, like https://music.example.org'); return; } const n = s.servers.length + 1; this.setState({ servers: s.servers.concat([{ id: 's' + Date.now(), n: 'Server ' + n, url: v, main: false, st: 'ok' }]), ty: null }); this.log(v.replace(/^https?:\/\//, ''), 'Checked a new server'); this.say('Server added as a backup'); return; }
    if (ty.kind === 'vpn') { this.setState({ vpnF: { ...s.vpnF, [ty.key]: v }, ty: null }); return; }
    if (ty.kind === 'hex') { const h = v.replace(/^#?/, '#').toUpperCase(); if (!/^#[0-9A-F]{6}$/.test(h)) { this.say('Type six characters, like 5E5CE6'); return; } this.setState({ themeCustom: { ...s.themeCustom, [ty.key]: h }, ty: null }); return; }
    if (ty.kind === 'root') { this.setState({ libRoot: v || s.libRoot, ty: null }); this.say('Library folder set. Files are moved there the next time you sync.'); return; }
    this.setState({ ty: null }); }
  renderVals() {
    const s = this.state; const vis = this.vis(); const visIds = vis.flatMap((a) => a.ids); const decoy = s.mode === 'decoy';
    const curId = s.queue[s.qi]; const ct = this.trk(curId); const isPodNow = !!ct.pod && !s.radio;
    const allSt = STATIONS.concat(RADIO_DIR, s.myStations); const station = s.radio ? allSt.find((x) => x.id === s.radio) : null;
    const navDefs = [['home','Home','M3 11 12 4l9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],['search','Search','M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4'],['library','Library','M4 4v16M9 4v16M14 5l5 15'],['podcasts','Podcasts','M12 3a4 4 0 0 0-4 4v4a4 4 0 0 0 8 0V7a4 4 0 0 0-4-4zM5 11a7 7 0 0 0 14 0M12 18v3'],['radio','Radio','M4 10h16v10H4zM8 10l9-6M8 15h.01M14 15h3'],['settings','Settings','M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4']];
    const nav = navDefs.map(([k, label, d]) => { const on = s.route === k || (k === 'library' && s.route === 'album') || (k === 'podcasts' && s.route === 'podcast'); return { label, d, cur: on ? 'page' : 'false', bg: on ? 'var(--accent)' : 'transparent', color: 'var(--ink)', lc: on ? 'var(--ink)' : 'var(--muted)', go: () => this.go(k, null) }; });
    const albItem = (a0) => { const a = this.alb(a0.id); return { t: a.t, s: a.ar, img: a.img, r: '18px', go: () => this.go('album', a.id) }; };
    const stLive = (r) => s.radio === r.id && s.playing;
    const stItem = (r) => ({ t: r.t, s: r.s, img: r.img, go: () => { this.playStation(r.id); this.setState({ np: true }); } });
    const pls = [{ t: 'Liked songs', img: B.liked, ids: Object.keys(s.liked) }, { t: 'Late night drives', img: B.late, ids: ['neon-0','salt-1','neon-4','paper-3','neon-5'] }, { t: 'Focus · no lyrics', img: B.focus, ids: ['quiet-0','quiet-2','brandt-1','quiet-4'] }, { t: 'On repeat', img: B.repeat, ids: ['salt-0','paper-0','neon-2','juniper-0'] }]
      .map((p) => ({ ...p, ids: p.ids.filter((x) => visIds.includes(x)) })).filter((p) => p.ids.length);
    const plItem = (p) => ({ t: p.t, s: p.ids.length + ' songs', img: p.img, r: '18px', go: () => this.play(p.ids, 0) });
    const podShows = decoy ? [] : PODCASTS;
    const mixItems = decoy ? [] : this.mixList(visIds).map((m) => ({ t: m.t, s: m.newText, img: m.img, r: '18px', go: () => this.play(m.ids, 0) }));
    const findItems = decoy ? [] : this.newToYou().map((x) => ({ t: x.t, s: x.ar + ' · ' + x.svcName + ' · ' + x.why, img: x.img, r: '18px', go: () => this.play([x.id], 0) }));
    const shelves = [
      { t: 'Made for you', items: mixItems }, { t: 'New to you', items: findItems },
      { t: 'Recently added', items: vis.slice().sort((x, y) => new Date(y.added) - new Date(x.added)).map(albItem) },
      { t: 'Your playlists', items: pls.map(plItem) },
      { t: 'Podcasts', items: podShows.filter((p) => s.subs.includes(p.id)).map((p) => ({ t: p.t, s: p.eps[0][0], img: p.img, go: () => this.go('podcast', p.id) })) },
      { t: 'Radio', items: STATIONS.filter((r) => r.id !== 'lib').slice(0, decoy ? 2 : 8).map(stItem) }
    ].filter((x) => x.items.length);
    const heroA = this.alb(vis[0].id);
    const hero = s.playing || s.t > 0 || s.radio ? { kicker: 'Continue listening', t: station ? station.t : ct.title, sub: station ? station.np : ct.sub, img: station ? station.img : ct.img, play: () => this.setState({ playing: true, np: true }), playText: 'Resume',
        open: () => { if (station) this.go('radio', null); else if (ct.pod) this.go('podcast', ct.pod.id); else this.go('album', ct.al); }, openText: station ? 'All radio' : ct.pod ? 'Go to show' : 'Go to album' }
      : { kicker: 'Recently added', t: heroA.t, sub: heroA.ar + ' · ' + heroA.y + ' · ' + heroA.fmt, img: heroA.img, play: () => this.play(heroA.ids, 0), playText: 'Play', open: () => this.go('album', heroA.id), openText: 'Open album' };
    // album + filters
    let al = {}, tracks = [], fChips = [], fCount = '';
    if (s.route === 'album') { const a = this.alb(s.arg); const tot = a.ids.reduce((n, id) => n + this.db.T[id].dur, 0); const F = s.filt['album:' + a.id] || {};
      const fmtO = ['Any format', 'Lossless', 'Music videos']; const tmpO = ['Any tempo', 'Slow (under 90 BPM)', 'Medium (90 to 120)', 'Fast (over 120 BPM)'];
      const ids = this.applyF(a.ids);
      fChips = [this.chip(F.f && F.f !== 'Any format' ? F.f : 'Format', F.f && F.f !== 'Any format', () => this.setF('f', this.cyc(fmtO, F.f || 'Any format'))),
        this.chip(F.tempo && F.tempo !== 'Any tempo' ? F.tempo : 'Tempo', F.tempo && F.tempo !== 'Any tempo', () => this.setF('tempo', this.cyc(tmpO, F.tempo || 'Any tempo'))),
        this.chip('Liked only', !!F.liked, () => this.setF('liked', !F.liked)),
        this.chip('Not played much', !!F.unplayed, () => this.setF('unplayed', !F.unplayed))];
      if (Object.values(F).some((v) => v && !/^Any /.test(v))) fChips.push(this.chip('Clear', false, () => this.setState({ filt: { ...s.filt, ['album:' + a.id]: {} } })));
      fCount = ids.length === a.ids.length ? a.ids.length + ' songs' : ids.length + ' of ' + a.ids.length + ' songs';
      al = { ...a, meta: a.y + ' · ' + a.g + ' · ' + a.label, meta2: a.ids.length + ' songs, ' + Math.round(tot / 60) + ' min · ' + a.fmt, playText: ids.length < a.ids.length ? 'Play filtered' : 'Play', play: () => ids.length && this.play(ids, 0), shuffle: () => ids.length && this.play(ids, fmH(a.id) % ids.length), editable: !decoy, edit: () => this.openEd('album', a.id) };
      tracks = ids.map((id, i) => { const t = this.trk(id); const cur = !s.radio && curId === id; const vs = s.visTr[id];
        return { title: t.title, sub: (t.composer ? t.composer + ' · ' : '') + t.bpm + ' BPM' + (vs ? ' · Visual: ' + vs : ''), img: t.img, fmt: t.video ? 'Video' : (s.liked[id] ? '♥' : ''), dur: fmT(t.dur), color: cur ? 'var(--accent-ink)' : 'var(--ink)', bg: cur ? 'rgba(255,255,255,.08)' : 'transparent', play: () => this.play(ids, i), canEdit: !decoy, info: () => this.openEd('song', id), infoLabel: 'Edit info for ' + t.title }; }); }
    // search
    const q = s.q.toLowerCase(); let results = [];
    if (q) { const m = (x) => String(x).toLowerCase().includes(q);
      const arts = [...new Set(vis.map((a) => this.alb(a.id).ar))].filter(m).map((n) => ({ t: n, s: 'Artist', img: (ARTISTS[n] || {}).img || B.libradio, radius: '50%', go: () => { const ids = visIds.filter((x) => this.trk(x).artist === n); this.play(ids, 0); } }));
      const albs = vis.map((a) => this.alb(a.id)).filter((a) => m(a.t) || m(a.ar) || m(a.g)).map((a) => ({ t: a.t, s: 'Album · ' + a.ar, img: a.img, radius: '12px', go: () => this.go('album', a.id) }));
      const songs = visIds.filter((x) => m(this.trk(x).title)).slice(0, 5).map((x) => { const t = this.trk(x); return { t: t.title, s: 'Song · ' + t.artist, img: t.img, radius: '12px', go: () => this.play([x].concat(visIds.filter((y) => y !== x).slice(0, 10)), 0) }; });
      const pods = podShows.filter((p) => m(p.t) || m(p.by) || p.eps.some((e) => m(e[0]))).map((p) => ({ t: p.t, s: 'Podcast · ' + p.by, img: p.img, radius: '12px', go: () => this.go('podcast', p.id) }));
      const sts = decoy ? [] : allSt.filter((r) => r.id !== 'lib' && (m(r.t) || m(r.g) || m(r.city))).map((r) => ({ t: r.t, s: 'Radio · ' + r.city, img: r.img, radius: '12px', go: () => { this.playStation(r.id); this.setState({ np: true }); } }));
      const ext = decoy ? [] : EXT.filter((x) => x.free && (m(x.t) || m(x.ar) || m(x.g))).map((x) => ({ t: x.t, s: x.ar + ' · ' + SVC_NAME[x.svc], img: x.img, radius: '12px', go: () => this.play([x.id], 0) }));
      results = arts.concat(albs, songs, pods, sts, ext).slice(0, 7); }
    const azKb = (get, set) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => ({ t: l, label: l, span: 'auto', fs: '26px', press: () => set((get() + l).slice(0, 24)) }))
      .concat([{ t: 'Space', label: 'Space', span: 'span 3', fs: '20px', press: () => set(get() + ' ') }, { t: 'Delete', label: 'Delete', span: 'span 2', fs: '20px', press: () => set(get().slice(0, -1)) }, { t: 'Clear', label: 'Clear', span: 'span 2', fs: '20px', press: () => set('') }]);
    const qw = (get, set, o) => { const sym = !!s.kbSym; const caps = !!s.kbCaps && !sym; const U = o.u, G = o.g; const W = (n) => Math.round(n * U + (Math.ceil(n) - 1) * G) + 'px';
      const key = (t, n, press, x) => ({ t, label: (x && x.label) || t, w: W(n), fs: (x && x.fs) || (t.length > 1 ? o.small : o.big), bg: (x && x.bg) || 'rgba(255,255,255,.1)', color: (x && x.color) || 'var(--ink)', press });
      const ch = (c) => key(c, 1, () => { set((get() + c).slice(0, o.max || 60)); if (this.state.kbCaps && /[A-Z]/.test(c)) this.setState({ kbCaps: false }); });
      const L = (str) => str.split('').map((c) => ch(caps ? c.toUpperCase() : c));
      const rows = sym ? [L('1234567890'), L('-/:;()$&@"'), L(".,?!'_#%+="), [key('ABC', 1.5, () => this.setState({ kbSym: false }))].concat(L('*[]{}<>~'), [key('Delete', 1.5, () => set(get().slice(0, -1)))])]
        : [L('1234567890'), L('qwertyuiop'), L('asdfghjkl'), [key('Shift', 1.5, () => this.setState({ kbCaps: !this.state.kbCaps }), { bg: caps ? 'var(--accent)' : 'rgba(255,255,255,.1)' })].concat(L('zxcvbnm'), [key('Delete', 1.5, () => set(get().slice(0, -1)))])];
      rows.push([key(sym ? 'ABC' : '&123', 1.5, () => this.setState({ kbSym: !this.state.kbSym })), key('Space', o.space || 4, () => set(get() + ' ')), ch(sym ? '.' : '@'), ch('.')].concat(o.end || []));
      return rows.map((keys) => ({ keys })); };
    const kbRows = qw(() => this.state.q, (v) => this.setState({ q: v }), { u: 51, g: 6, big: '22px', small: '17px', space: 3.5, max: 30, end: [{ t: 'Clear', label: 'Clear', w: '90px', fs: '17px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => this.setState({ q: '' }) }] });
    const kb = azKb(() => this.state.q, (v) => this.setState({ q: v }));
    // library
    const libTabs = ['Albums', 'Artists', 'Playlists'].map((t) => ({ t, on: s.libTab === t ? 'true' : 'false', bg: s.libTab === t ? 'var(--ink)' : 'rgba(255,255,255,.12)', color: s.libTab === t ? 'var(--bg)' : 'var(--ink)', pick: () => this.setState({ libTab: t }) }));
    const visA = vis.map((a) => this.alb(a.id));
    const gO = ['All genres'].concat([...new Set(visA.map((a) => a.g))]); const dO = ['Any year'].concat([...new Set(visA.map((a) => String(a.y).slice(0, 3) + '0s'))]); const sO = ['Recently added', 'A to Z', 'Artist', 'Year'];
    let libA = visA.filter((a) => (s.libG === 'All genres' || a.g === s.libG) && (s.libDec === 'Any year' || String(a.y).slice(0, 3) === s.libDec.slice(0, 3)));
    libA = libA.slice().sort((x, y) => s.libSort === 'A to Z' ? x.t.localeCompare(y.t) : s.libSort === 'Artist' ? x.ar.localeCompare(y.ar) : s.libSort === 'Year' ? y.y - x.y : new Date(y.added) - new Date(x.added));
    const libChips = s.libTab === 'Albums' ? [this.chip(s.libG === 'All genres' ? 'Genre' : s.libG, s.libG !== 'All genres', () => this.setState({ libG: this.cyc(gO, s.libG) })), this.chip(s.libDec === 'Any year' ? 'Decade' : s.libDec, s.libDec !== 'Any year', () => this.setState({ libDec: this.cyc(dO, s.libDec) })), this.chip('Sort: ' + s.libSort, false, () => this.setState({ libSort: this.cyc(sO, s.libSort) }))] : [];
    const libItems = s.libTab === 'Albums' ? libA.map((a) => ({ t: a.t, s: a.ar + ' · ' + a.y, img: a.img, r: '18px', go: () => this.go('album', a.id) })) : s.libTab === 'Playlists' ? pls.map(plItem)
      : [...new Set(visA.map((a) => a.ar))].map((n) => ({ t: n, s: 'Artist', img: (ARTISTS[n] || {}).img, r: '50%', go: () => this.play(visIds.filter((x) => this.trk(x).artist === n), 0) }));
    const libCount = s.libTab === 'Albums' ? (libA.length === visA.length ? visA.length + ' albums' : libA.length + ' of ' + visA.length + ' albums') : '';
    // podcasts
    const epLeft = (id) => { const t = this.db.T[id]; const p = s.podPos[id] || 0; return p > 0 ? Math.max(1, Math.round((t.dur - p) / 60)) + ' min left' : Math.round(t.dur / 60) + ' min'; };
    const latest = podShows.filter((p) => s.subs.includes(p.id)).map((p) => { const id = p.ids[0]; const t = this.db.T[id]; return { t: t.title, s: p.t + ' · ' + t.date, img: p.img, left: epLeft(id), play: () => this.play(p.ids, 0) }; });
    const shows = podShows.map((p) => { const f = s.subs.includes(p.id); return { t: p.t, s: f ? 'Following' : p.by, sc: f ? 'var(--accent-ink)' : 'var(--muted)', img: p.img, go: () => this.go('podcast', p.id) }; });
    let pod = {}, eps = [], pChips = [];
    if (s.route === 'podcast') { const p = PODCASTS.find((x) => x.id === s.arg); const f = s.subs.includes(p.id); const F = s.filt['pod:' + p.id] || {};
      pod = { ...p, play: () => this.play(p.ids, 0), fText: f ? 'Following' : 'Follow', fBg: f ? 'var(--accent)' : 'rgba(255,255,255,.16)', fColor: '#FFFFFF', follow: () => { this.setState({ subs: f ? s.subs.filter((x) => x !== p.id) : s.subs.concat([p.id]) }); this.say(f ? 'Unfollowed ' + p.t : 'Following ' + p.t + '. New episodes download on your server.'); } };
      const pf = F.pf || 'All episodes';
      pChips = ['All episodes', 'Unplayed', 'In progress'].map((t) => this.chip(t, pf === t, () => this.setF('pf', t)));
      eps = p.ids.map((id, i) => ({ id, i })).filter(({ id }) => { const pos = s.podPos[id] || 0; return pf === 'Unplayed' ? pos === 0 : pf === 'In progress' ? pos > 0 : true; }).map(({ id, i }) => { const t = this.db.T[id]; const pos = s.podPos[id] || 0; const cur = !s.radio && curId === id;
        return { t: t.title, s: t.date + ' · ' + Math.round(t.dur / 60) + ' min', left: epLeft(id), pct: (pos / t.dur * 100).toFixed(1) + '%', color: cur ? 'var(--accent-ink)' : 'var(--ink)', bg: cur ? 'rgba(255,255,255,.08)' : 'transparent', play: () => this.play(p.ids, i) }; }); }
    // radio
    const rG = ['All', 'Indie', 'Eclectic', 'Jazz', 'Classical', 'Chill', 'Freeform', 'News'];
    const stPool = allSt.filter((r) => r.id !== 'lib').filter((r) => !decoy || ['groove', 'paradise'].includes(r.id));
    const stations = stPool.filter((r) => s.rGenre === 'All' || r.g === s.rGenre).map((r) => { const on = stLive(r); return { t: r.t, s: r.s, img: r.img, live: on ? 'PLAYING' : 'LIVE', liveBg: on ? 'var(--accent)' : '#D70015', play: () => { this.playStation(r.id); this.setState({ np: true }); } }; });
    const presets = (decoy ? [] : s.favSt).map((id) => allSt.find((x) => x.id === id)).filter(Boolean).map((r) => { const on = stLive(r); return { t: r.t, img: r.img, live: on ? 'PLAYING' : r.g, lc: on ? 'var(--accent-ink)' : 'var(--muted)', play: () => { this.playStation(r.id); this.setState({ np: true }); } }; });
    const rGenres = rG.map((g) => this.chip(g, s.rGenre === g, () => this.setState({ rGenre: g })));
    // now playing
    const L = LYRICS[curId]; let lyr = [];
    if (L && !station) { let k = L.findIndex((x, j) => s.t >= x[0] && (!L[j + 1] || s.t < L[j + 1][0])); if (k < 0) k = 0; lyr = L.slice(k, k + 3).map((x, j) => ({ t: x[1], color: j === 0 ? '#FFFFFF' : 'rgba(255,255,255,.45)' })); }
    const lk = !!s.liked[curId]; const pIcon = s.playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4v16l13-8z';
    const np = station ? { title: station.t, sub: station.np, img: station.img, kicker: 'Live radio · ' + station.city + ' · via ' + this.connLabel(), fmt: station.kbps, icon: pIcon }
      : isPodNow ? { title: ct.title, sub: ct.sub, img: ct.img, kicker: 'Podcast · ' + s.speed + '× speed', fmt: 'MP3', icon: pIcon }
      : { title: ct.title, sub: ct.sub, img: ct.img, kicker: this.outVals(s).outRemote ? 'Now playing on ' + this.outVals(s).outName : 'Now playing', fmt: ct.fmt, icon: pIcon };
    const visStyle = station ? (s.tCalm ? 'Off' : s.visual) : this.visFor(curId);
    const npv = fmVisual(visStyle, s.tVisBeat ? (station ? 104 : Number(ct.bpm) || 100) : 96, s.playing && s.np, 48);
    const isFav = station && s.favSt.includes(station.id);
    const npBtns = [this.chip(s.shuffle === 'disc' ? 'Discovery shuffle' : s.shuffle ? 'Shuffle on' : 'Shuffle off', !!s.shuffle, () => this.cycShuffle()), this.chip('Mix from this song', false, () => { const id = s.queue[s.qi]; if (!s.radio && this.db.T[id]) { this.play(this.songMix(id), 0); this.say('Mix from this song' + (this.discOn() ? ', with songs you don’t have yet' : '')); } }), this.chip('Visual: ' + visStyle, visStyle !== 'Off', () => { const nv = this.cyc(VISUALS, visStyle); this.setState({ visual: nv, tCalm: false }); this.say(nv === 'Off' ? 'Visual off' : nv + ' visual everywhere. Set one per album or song with Edit info.'); })];
    { const OV = this.outVals(s); npBtns.push({ ...this.chip('Play on: ' + OV.outName, OV.outRemote, () => this.setState({ outOpen: true })), bg: OV.outRemote ? 'var(--accent)' : 'rgba(255,255,255,.12)', color: OV.outRemote ? '#FFFFFF' : 'var(--ink)' }); }
    if (!station && !isPodNow && L) npBtns.push(this.chip('Lyrics', s.lyrics, () => this.setState({ lyrics: !s.lyrics })));
    if (!station && !isPodNow) npBtns.push({ ...this.chip(lk ? 'Liked' : 'Like', lk, () => this.setState({ liked: { ...s.liked, [curId]: !lk } })), bg: lk ? '#FF375F' : 'rgba(255,255,255,.12)' });
    if (isPodNow) npBtns.push(this.chip('Speed ' + s.speed + '×', s.speed !== 1, () => this.setState({ speed: this.cyc([0.8, 1, 1.2, 1.5, 2], s.speed) })));
    if (station && !decoy) npBtns.push(this.chip(isFav ? 'In your presets' : 'Add to presets', isFav, () => { this.setState({ favSt: isFav ? s.favSt.filter((x) => x !== station.id) : s.favSt.concat([station.id]) }); this.say(isFav ? 'Removed from presets' : 'Added to your presets'); }));
    if (!station && !isPodNow && !ct.ext && !decoy) npBtns.push(this.chip('Edit info', false, () => this.openEd('song', curId)));
    npBtns.push(this.chip('Back', false, () => this.setState({ np: false })));
    // editor
    let ed = {}, edTabs = [], edRows = [], cands = [], coverOpts = [], edVis = [], lookNote = '', visNote = '', edv = fmVisual('Off', 100, false, 40), edDirty = '';
    if (s.ed) { const e = s.ed; const isA = e.kind === 'album'; const o = isA ? this.alb(e.id) : this.trk(e.id); const d = e.draft;
      const base = isA ? ALBUMS.find((x) => x.id === e.id) : ALBUMS.find((x) => x.id === o.al);
      ed = { kind: isA ? 'Album' : 'Song', name: isA ? d.t : d.title, title: e.tab === 'fields' ? 'Edit info' : e.tab === 'lookup' ? 'Look up online' : e.tab === 'cover' ? 'Choose a cover' : 'Visual', img: isA ? (e.cover || base.img) : o.img };
      const tabs = [['fields', 'Details'], ['lookup', 'Look up online']].concat(isA ? [['cover', 'Cover']] : []).concat([['visual', 'Visual']]);
      edTabs = tabs.map(([k, t]) => ({ t, cur: e.tab === k ? 'page' : 'false', bg: e.tab === k ? 'var(--accent)' : 'rgba(255,255,255,.08)', color: 'var(--ink)', go: () => { this.setState({ ed: { ...this.state.ed, tab: k } }); if (k === 'lookup') this.logLookups(isA ? 'an album' : 'a song'); } }));
      const F = isA ? [['t', 'Title'], ['ar', 'Album artist'], ['y', 'Year'], ['g', 'Genre'], ['label', 'Record label']] : [['title', 'Title'], ['composer', 'Composer'], ['genre', 'Genre'], ['bpm', 'BPM'], ['year', 'Year']];
      edRows = F.map(([k, label]) => { const ch = d[k] !== e.orig[k]; return { k: label, v: d[k] || 'Empty', color: d[k] ? (ch ? 'var(--accent-ink)' : 'var(--ink)') : 'var(--muted)', hint: ch ? 'Changed' : 'Edit', go: () => this.openType({ kind: 'field', key: k, label, val: d[k], mono: k === 'y' || k === 'year' || k === 'bpm' }) }; });
      const on = s.metaSrc.filter((m) => m.on);
      lookNote = on.length ? 'Results from ' + on.map((m) => m.n).join(', ') + (s.tRouteLookups ? ', asked through your server' : s.conn === 'direct' ? ', asked directly' : ', asked through ' + this.connLabel()) : '';
      const cBase = isA ? { ...o, t: d.t, ar: d.ar, y: d.y, g: d.g } : { ...o, title: d.title, genre: d.genre, year: d.year, bpm: d.bpm, composer: d.composer };
      cands = fmCands(isA ? 'album' : 'track', cBase, s.metaSrc).map((c) => ({ ...c, use: () => { const nd = { ...this.state.ed.draft }; Object.keys(c.data).forEach((k) => { if (k in nd) nd[k] = (k === 'g' || k === 'genre') ? [...new Set(String(c.data[k]).split(', '))].join(', ') : String(c.data[k]); }); this.setState({ ed: { ...this.state.ed, draft: nd, tab: 'fields' } }); this.say('Filled in from ' + c.src + '. Check it, then Save.'); } }));
      if (isA) { const cur = e.cover || base.img; coverOpts = [{ img: base.img, t: 'From the files', v: null }].concat(base.alt.map((im, k) => ({ img: im, t: 'Cover Art Archive ' + (k + 1), v: im }))).map((x) => ({ ...x, on: x.img === cur ? 'true' : 'false', ring: x.img === cur ? '4px solid #FFFFFF' : 'none', pick: () => this.setState({ ed: { ...this.state.ed, cover: x.v } }) })); }
      edVis = ['Use default'].concat(VISUALS).map((v) => this.chip(v === 'Use default' ? 'Default (' + s.visual + ')' : v, e.vis === v, () => this.setState({ ed: { ...this.state.ed, vis: v } })));
      visNote = isA ? 'Pick a visual for every song on this album. A song can still have its own.' : 'Pick a visual for this song only. It overrides the album and the app default.';
      edv = fmVisual(e.vis === 'Use default' ? s.visual : e.vis, Number(isA ? 110 : d.bpm) || 100, true, 40);
      const dirty = Object.keys(d).some((k) => d[k] !== e.orig[k]) || e.vis !== e.origVis || (isA && (e.cover || null) !== (s.covers[e.id] || null)); edDirty = dirty ? 'Unsaved changes' : '';
    }
    // typing keyboard
    let ty = {}, tyKeys = [];
    if (s.ty) { const T = s.ty; const set = (v) => this.setState({ ty: { ...this.state.ty, val: v } }); const g = () => this.state.ty.val;
      const secret = /key|password/i.test(T.label);
      ty = { label: T.label, show: secret ? '•'.repeat(T.val.length) : T.val, font: T.mono ? 'ui-monospace, Menlo, monospace' : 'inherit', hint: T.hint || 'Or type it on your phone: open FluidMusic and tap the TV icon.' };
      const letters = 'abcdefghijklmnopqrstuvwxyz'.split('').map((l) => s.kbCaps ? l.toUpperCase() : l);
      const keyOf = (c) => ({ t: c, label: c, span: 'auto', fs: '28px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => { set(g() + c); if (this.state.kbCaps && /[A-Z]/.test(c)) this.setState({ kbCaps: false }); } });
      tyKeys = '1234567890'.split('').map(keyOf).concat(letters.map(keyOf), ['.', '-', '_', '/', ':', '@', '&', "'"].map(keyOf))
        .concat([{ t: 'Shift', label: 'Shift', span: 'span 4', fs: '21px', bg: s.kbCaps ? 'var(--accent)' : 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => this.setState({ kbCaps: !this.state.kbCaps }) },
          { t: 'Space', label: 'Space', span: 'span 4', fs: '21px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => set(g() + ' ') },
          { t: 'Delete', label: 'Delete', span: 'span 2', fs: '21px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => set(g().slice(0, -1)) },
          { t: 'Cancel', label: 'Cancel', span: 'span 3', fs: '21px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => this.setState({ ty: null }) },
          { t: 'Done', label: 'Done', span: 'span 3', fs: '21px', bg: 'var(--ink)', color: 'var(--bg)', press: () => this.finishType() }]); }
    let tyRows = [];
    if (s.ty) { const g2 = () => this.state.ty.val; const set2 = (v) => this.setState({ ty: { ...this.state.ty, val: v } });
      tyRows = qw(g2, set2, { u: 82, g: 10, big: '28px', small: '20px', space: 4, max: 200, end: [{ t: 'Cancel', label: 'Cancel', w: '150px', fs: '20px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => this.setState({ ty: null }) }, { t: 'Done', label: 'Done', w: '150px', fs: '20px', bg: 'var(--ink)', color: 'var(--bg)', press: () => this.finishType() }] }); }
    const suU = s.setup || {}; const suKb = s.setup && s.setup.step === 'name' ? qw(() => (this.state.setup || {}).name || '', (v) => this.setState({ setup: { ...this.state.setup, name: v.slice(0, 20) } }), { u: 74, g: 8, big: '26px', small: '19px', space: 4, max: 20 }) : [];
    // color editor
    const ceK = s.ce && s.ce.k; const ceCols = fmThemeColors(s.theme, s.themeCustom); const ceHex = ceK ? ceCols[ceK].toUpperCase() : '#000000'; const [cH, cS, cL] = fmHex2Hsl(ceHex);
    const ceSet = (hx) => this.setState({ themeCustom: { ...this.state.themeCustom, [ceK]: hx } });
    const ceRow = (t, v, unit, max, idx, bar) => ({ t, v: v + unit, bar, pos: (v / max * 100).toFixed(1) + '%', btns: [-10, -1, 1, 10].map((d) => ({ t: (d > 0 ? '+' : '−') + Math.abs(d), label: t + (d > 0 ? ' up ' : ' down ') + Math.abs(d), go: () => { const a = [cH, cS, cL]; a[idx] = idx === 0 ? (a[idx] + d + 360) % 360 : Math.max(0, Math.min(100, a[idx] + d)); ceSet(fmHsl2Hex(a[0], a[1], a[2])); } })) });
    const ceRows = ceK ? [ceRow('Hue', cH, '°', 360, 0, 'linear-gradient(90deg, hsl(0,' + cS + '%,' + cL + '%), hsl(60,' + cS + '%,' + cL + '%), hsl(120,' + cS + '%,' + cL + '%), hsl(180,' + cS + '%,' + cL + '%), hsl(240,' + cS + '%,' + cL + '%), hsl(300,' + cS + '%,' + cL + '%), hsl(360,' + cS + '%,' + cL + '%))'),
      ceRow('Saturation', cS, '%', 100, 1, 'linear-gradient(90deg, hsl(' + cH + ',0%,' + cL + '%), hsl(' + cH + ',100%,' + cL + '%))'), ceRow('Lightness', cL, '%', 100, 2, 'linear-gradient(90deg, #000000, hsl(' + cH + ',' + cS + '%,50%), #FFFFFF)')] : [];
    const ceSw = ['var(--accent)', '#0A84FF', '#1FA88F', '#30B158', '#E0582B', '#D6336C', '#BF5AF2', '#C9A227', 'var(--bg)', 'var(--bg)', 'var(--card)', 'var(--ink)', 'var(--muted)'].map((c) => ({ c, label: 'Use ' + c, ring: ceHex === c ? '3px solid #FFFFFF' : 'none', go: () => ceSet(c) }));
    // decoy picker
    const dq = s.dq.toLowerCase(); const dAll = ALBUMS.map((a) => this.alb(a.id));
    const dShown = dAll.filter((a) => (!dq || (a.t + ' ' + a.ar + ' ' + a.g).toLowerCase().includes(dq)) && (s.dTab === 'All' || (s.dTab === 'Shown' ? s.decoyAl[a.id] : !s.decoyAl[a.id])));
    const dpItems = dShown.map((a) => { const on = !!s.decoyAl[a.id]; return { t: a.t, s: a.ar, img: a.img, aria: on ? 'true' : 'false', op: on ? '1' : '.45', cBg: on ? 'var(--accent)' : 'rgba(0,0,0,.4)', cOp: on ? '1' : '0', ring: on ? '3px solid #5E5CE6' : 'none', flip: () => this.setState({ decoyAl: { ...this.state.decoyAl, [a.id]: !on } }) }; });
    const nOn = Object.values(s.decoyAl).filter(Boolean).length;
    const dpChips = [['All', 'All albums'], ['Shown', 'Shown in decoy'], ['Hidden', 'Hidden']].map(([k, t]) => this.chip(t, s.dTab === k, () => this.setState({ dTab: k })));
    const dkb = azKb(() => this.state.dq, (v) => this.setState({ dq: v }));
    const dkbRows = qw(() => this.state.dq, (v) => this.setState({ dq: v }), { u: 47, g: 6, big: '21px', small: '16px', space: 3.5, max: 30, end: [{ t: 'Clear', label: 'Clear', w: '84px', fs: '16px', bg: 'rgba(255,255,255,.1)', color: 'var(--ink)', press: () => this.setState({ dq: '' }) }] });
    // settings
    const tgl = (key, t, d) => { const on = !!s[key]; return { isRow: true, t, d, isTog: true, role: 'switch', aria: on ? 'true' : 'false', tBg: on ? '#30D158' : 'rgba(255,255,255,.22)', tLeft: on ? '38px' : '4px', go: () => { this.setState({ [key]: !on }); this.onFlip(key, !on); } }; };
    const cy = (key, t, d, opts, lab) => ({ isRow: true, t, d, hasV: true, v: lab ? lab(s[key]) : s[key], vColor: 'var(--ink)', go: () => this.setState({ [key]: this.cyc(opts, s[key]) }) });
    const act = (t, d, v, go, x) => ({ isRow: true, t, d, hasV: !!v, v, vColor: 'var(--accent-ink)', go, ...(x || {}) });
    const hdr = (t) => ({ isHdr: true, t }); const note = (t) => ({ isNote: true, t });
    const cats = decoy ? [['lock', 'Profile and lock'], ['look', 'Appearance'], ['audio', 'Playback and audio'], ['about', 'About and updates'], ['remote', 'Phone remote']]
      : [['lock', 'Profile and lock'], ['look', 'Appearance'], ['audio', 'Playback and audio'], ['privacy', 'Privacy'], ['net', 'Tor, VPN and proxy'], ['sync', 'Servers and sync'], ['backups', 'Backups'], ['meta', 'Metadata sources'], ['lib', 'Library and folders'], ['about', 'About and updates'], ['remote', 'Phone remote']];
    const cat = cats.some((c) => c[0] === s.setCat) ? s.setCat : 'lock';
    const setCats = cats.map(([k, t]) => ({ t, cur: cat === k ? 'page' : 'false', bg: cat === k ? 'rgba(255,255,255,.12)' : 'transparent', color: cat === k ? 'var(--ink)' : 'var(--ink2)', bar: cat === k ? 'var(--accent)' : 'transparent', go: () => this.setState({ setCat: k }) }));
    let setItems = [];
    const hasPin = s.tPin && !!s.pin1; const hasDecoyCopy = !!(this.pget(s.profile).decoy);
    if (cat === 'lock') setItems = [act('Profile', 'Switch who is listening', s.profile || '', () => this.setState({ who: true, stage: 'pick', pin: '' }), { vColor: 'var(--ink)' }), act('Lock now', hasPin ? 'Ask for the PIN before anyone can listen' : 'Goes back to the profile picker. Turn on a PIN to lock it.', '', () => this.tvLock()), act('Edit my profile', 'Change your name or color, or remove this profile', 'Edit', () => this.suStart('edit')), act('Add a profile', 'For someone else who listens on this TV', 'Add', () => this.suStart('add'))]
      .concat(decoy ? [] : [hdr('Lock'), note('Every profile on this TV has its own lock and its own decoy mode. A PIN uses numbers only. A password can use letters, numbers and symbols.'),
        act('Lock with', 'Switching clears your old one and your decoy one', s.lockKind === 'Password' ? 'Password' : 'PIN', () => this.setKind(s.lockKind === 'Password' ? 'PIN' : 'Password')),
        tgl('tPin', 'App lock', hasPin ? 'On. Asked before anyone can use this profile.' : 'Off. Anyone can open this profile.'),
        act('Change ' + this.kw(s.lockKind), 'Has to be different from your decoy ' + this.kw(s.lockKind), '••••', () => this.setState({ who: true, stage: 'set', setKey: 'pin1', pin: '' })),
        tgl('tBio', 'Unlock with my phone', 'Approve with Face ID or a fingerprint on your phone instead of typing'),
        hdr('Decoy mode')].concat(hasPin ? [] : [note('Decoy mode needs an app lock. Turn on App lock above first.')]).concat([
        { ...tgl('tDecoy', 'Decoy mode', 'A second PIN or password opens a harmless library. Nothing else is shown or hinted at.'), op: hasPin ? '1' : '.45' },
        act('Decoy ' + this.kw(s.lockKind), s.decoyPin ? 'Set. It has to differ from your ' + this.kw(s.lockKind) + '.' : 'Not set yet', '••••', () => { if (!hasPin) { this.say('Turn on App lock first'); return; } this.setState({ who: true, stage: 'set', setKey: 'decoyPin', pin: '' }); }),
        act('Preview decoy mode', 'See exactly what someone sees with your decoy PIN. Nothing gets locked.', 'Preview', () => this.previewDecoy()),
        act('What decoy mode shows', nOn + ' of ' + ALBUMS.length + ' albums. Search and pick from your whole library.', 'Choose', () => this.setState({ dpOn: true, dq: '', dTab: 'All' })),
        tgl('tDecoyStart', 'Always open in decoy mode', 'The TV starts in decoy mode. Lock it and type your main PIN to see everything.'),
        act('Look and settings in decoy mode', (hasDecoyCopy ? 'Has its own theme and settings' : 'Uses the default look') + '. Copy your normal theme, visuals and playback settings into decoy mode. Its music stays separate.', 'Copy my setup', () => { const me = this.pget(s.profile); this.setState({ pstore: { ...this.state.pstore, [s.profile]: { ...me, decoy: this.snapK(FM_SET) } } }); this.say('Decoy mode now looks and plays like your normal mode'); })]));
    if (cat === 'look') { const colors = fmThemeColors(s.theme, s.themeCustom);
      setItems = [hdr('Theme'), { isThemes: true, list: THEMES.map((t) => ({ n: t.n, bg: t.c.bg, side: t.c.side, card: t.c.card, accent: t.c.accent, ink: t.c.ink, muted: t.c.muted, on: s.theme === t.id ? 'true' : 'false', ring: s.theme === t.id ? '3px solid #FFFFFF' : 'none', mark: s.theme === t.id ? 'In use' : t.id === 'fluid' ? 'Default' : '', pick: () => { this.setState({ theme: t.id, themeCustom: {} }); this.say(t.n + ' theme'); } })) },
        hdr('Colors'), note('Change any part, as precisely as on your phone or computer. Changes sync to your other devices.')].concat(THEME_PARTS.map(([k, label]) => ({ isRow: true, t: label, d: colors[k].toUpperCase() + (s.themeCustom[k] ? ' · changed' : ''), font: 'ui-monospace, Menlo, monospace', hasChip: true, chip: colors[k], hasV: true, v: 'Edit', vColor: 'var(--accent-ink)', go: () => this.setState({ ce: { k } }) })),
          Object.keys(s.themeCustom).length ? [act('Reset all colors', 'Go back to the ' + ((THEMES.find((t) => t.id === s.theme) || THEMES[0]).n) + ' theme', 'Reset', () => { this.setState({ themeCustom: {} }); this.say('Colors reset to the theme'); })] : [], [
        hdr('Visuals'), { isChips: true, list: VISUALS.map((v) => this.chip(v, s.visual === v, () => this.setState({ visual: v }))) }, { isVis: true },
        tgl('tVisBeat', 'Follow the beat', 'Visuals move with each song\'s tempo'), tgl('tCalm', 'Calm mode', 'Turn every visual and animation off'), tgl('tSaver', 'Screen saver', 'Album art slowly drifts when idle')]); }
    if (cat === 'audio') setItems = [cy('audioOut', 'Audio output', 'Passthrough for surround and hi-res when the receiver supports it', ['Auto', 'Passthrough', 'Stereo']), cy('quality', 'Streaming quality', 'Over this network', ['Original', 'High (320 kbps)', 'Data saver (128 kbps)']),
      cy('crossfade', 'Crossfade', 'Blend the end of one song into the next', ['Off', '3 seconds', '6 seconds', '10 seconds']), tgl('tGapless', 'Gapless playback', 'No silence between songs on live albums'), tgl('tNorm', 'Even out volume', 'Uses ReplayGain from your files')];
    if (cat === 'audio') setItems = setItems.concat([hdr('Discovery'), tgl('tDisc', 'Suggest new music', 'Mixes, New to you and discovery shuffle can include songs you don’t have yet, from the services you turned on'), cy('discLevel', 'How adventurous', 'Familiar sticks close to what you play. Adventurous reaches further.', ['Familiar', 'Balanced', 'Adventurous']), tgl('discFree', 'Only free and Creative Commons songs', 'Leaves out store previews, like Bandcamp'), note('Worked out on your server from what you play. Only genres and artist names go to those services, and every lookup shows in Privacy.')]);
    if (cat === 'privacy') setItems = [tgl('tPrivate', 'Private session', 'Nothing you play is saved to history, Rewind or your server'), tgl('tOffline', 'Offline mode', 'Nothing leaves this TV except to your own server on this network'),
      tgl('tRouteLookups', 'Look things up through my server', 'Song and cover lookups go through your server, so those sites never see this TV'),
      act('Delete play history', 'On this TV and on your servers', '', () => this.say('Play history deleted on this TV and on your servers')),
      hdr('Network log'), note('Every connection this TV made. Nothing goes anywhere without showing up here.')]
      .concat(s.netLog.slice(0, 8).map((l) => ({ isRow: true, t: l.to, d: l.what + ' · ' + l.at, hasV: true, v: 'via ' + l.via, vColor: 'var(--muted)', go: () => {} })));
    if (cat === 'net') { const v = VPN_PRESETS.find((x) => x.id === s.vpnSel); const f = s.vpnF;
      const fld = (k, label, mono) => ({ isRow: true, t: label, d: f[k] ? (/key|password/i.test(label) ? '•'.repeat(Math.min(24, f[k].length)) : f[k]) : 'Not set', font: mono ? 'ui-monospace, Menlo, monospace' : 'inherit', hasV: true, v: 'Edit', vColor: 'var(--accent-ink)', go: () => this.openType({ kind: 'vpn', key: k, label, val: f[k] || '', mono }) });
      setItems = [hdr('How FluidMusic connects'), { isChips: true, list: [['direct', 'Direct'], ['tor', 'Tor'], ['vpn', 'VPN'], ['proxy', 'SOCKS5 proxy']].map(([k, t]) => this.chip(t, s.conn === k, () => { this.setState({ conn: k }); this.say(k === 'tor' ? 'Connecting through Tor. Radio and lookups may be slower.' : k === 'direct' ? 'Connecting directly' : t + ' selected'); })) }];
      if (s.conn === 'tor') setItems = setItems.concat([tgl('tBridges', 'Use bridges', 'Helps where Tor is blocked'), note('Your server can also be reached at its .onion address, with no ports open at home.')]);
      if (s.conn === 'vpn') { setItems = setItems.concat([hdr('VPN')], VPN_PRESETS.map((x) => ({ isRow: true, t: x.n, d: x.k, hasV: true, v: s.vpnSel === x.id ? 'Selected' : '', vColor: '#30D158', go: () => this.setState({ vpnSel: x.id, vpnUp: 'off' }) })));
        setItems.push(hdr(v.n));
        if (v.manual === 'wg') setItems = setItems.concat([fld('wgKey', 'Private key', true), fld('wgAddr', 'Address', true), fld('wgDns', 'DNS', true), fld('wgPeer', 'Peer public key', true), fld('wgEnd', 'Endpoint', true), fld('wgAllowed', 'Allowed IPs', true)]);
        else if (v.manual === 'ovpn') setItems = setItems.concat([fld('ovServer', 'Server', true), fld('ovPort', 'Port', true), cy('ovProto', 'Protocol', 'UDP is faster. TCP gets through strict networks.', ['UDP', 'TCP'], (x) => x || 'UDP'), fld('ovUser', 'Username'), fld('ovPass', 'Password')]);
        else setItems.push(fld('acct', v.field, true));
        setItems.push({ isQr: true, t: 'Or set it up from your phone', d: 'Scan to paste a config or import a .conf or .ovpn file on your phone. It is sent to this TV encrypted.' });
        setItems.push(act(s.vpnUp === 'on' ? 'Disconnect' : 'Connect', s.vpnUp === 'on' ? 'Connected through ' + this.connLabel() : 'Not connected', s.vpnUp === 'on' ? 'Connected' : '', () => { const up = s.vpnUp === 'on'; this.setState({ vpnUp: up ? 'off' : 'on' }); if (!up) this.log(v.n === 'Your own WireGuard' ? (f.wgEnd || 'your WireGuard server') : v.n.toLowerCase().replace(/ /g, '') + '.net', 'Connected the VPN'); this.say(up ? 'VPN disconnected' : 'Connected through ' + v.n); }, { vColor: '#30D158' })); }
      if (s.conn === 'proxy') setItems = setItems.concat([fld('pxHost', 'Proxy address', true), fld('pxPort', 'Port', true), fld('pxUser', 'Username'), fld('pxPass', 'Password')]);
      setItems.push(hdr('Safety'), tgl('tKill', 'Block connections if the VPN or Tor drops', 'Nothing leaks out directly while it reconnects')); }
    const ss = s.servers; const nOk = ss.filter((x) => x.st === 'ok').length; const mainS = ss.find((x) => x.main) || ss[0];
    const srvCount = ss.length + ' servers · ' + nOk + ' online' + (ss.length - nOk ? ' · ' + (ss.length - nOk) + ' not reachable' : '');
    if (cat === 'sync') {
      setItems = [hdr('Servers'), act(mainS.n + ' · main', mainS.url.replace(/^https?:\/\//, '') + ' · ' + srvCount, 'See all', () => this.setState({ ov: 'servers', srvFilt: 'All' }), { font: 'inherit' }),
          act('Add a server', 'Another server that keeps a copy, for redundancy', 'Add', () => this.openType({ kind: 'srvUrl', label: 'Server address', val: 'https://', mono: true, hint: 'Like https://music.example.org or an .onion address' })),
          hdr('Sync'), cy('syncEvery', 'How often to sync', 'Likes, playlists, history and new music', ['Every 15 minutes', 'Every hour', 'Every 6 hours', 'Once a day', 'Only when I ask']),
          tgl('tSyncOpen', 'Only sync while the app is open', 'Off lets Android TV sync in the background'), tgl('tSyncWifi', 'Only on Wi-Fi or Ethernet', ''),
          cy('redund', 'Copies on servers', 'What the other servers keep', ['Keep a full copy on every server', 'Main server only, others as fallback']),
          act('Sync now', 'Last synced 2 minutes ago', '', () => { this.log(mainS.url.replace(/^https?:\/\//, ''), 'Synced likes and play history'); this.say('Synced with ' + ss.length + ' servers'); }),
          note('Likes, playlists and history are end-to-end encrypted with X25519 and ML-KEM-768, so your servers store them but can’t read them. Music travels over TLS 1.3.'),
          hdr('Linked devices')].concat(s.devs.map((d) => ({ isRow: true, t: d.n, d: d.k + ' · ' + d.s, hasV: !!d.me, v: d.me ? 'This TV' : '', vColor: 'var(--muted)', go: () => {},
            btns: d.me ? [] : [{ t: 'Revoke', label: 'Revoke ' + d.n, color: '#FF6961', go: () => { this.setState({ devs: this.state.devs.filter((y) => y.id !== d.id) }); this.log(mainS.url.replace(/^https?:\/\//, ''), 'Revoked a device and rotated sync keys'); this.say(d.n + ' can no longer sync. Your sync keys were rotated.'); } }] })))
          .concat([note('Revoking a device stops it from syncing and rotates your sync keys.')]); }
    const B0 = s.bk; const bkUpd = (id, o) => this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.map((y) => y.id === id ? { ...y, ...o } : y) } });
    const PRE = [{ mode: 'interval', every: 30, unit: 'minutes' }, { mode: 'interval', every: 6, unit: 'hours' }, { mode: 'interval', every: 1, unit: 'days' }, { mode: 'interval', every: 1, unit: 'weeks' }, { mode: 'interval', every: 1, unit: 'months' }, { mode: 'save' }];
    if (cat === 'backups') { const rs = s.bkRs;
      setItems = [];
      if (rs) setItems = setItems.concat([hdr('Restore ' + rs.h.dest + ' · ' + rs.h.at),
        act('1. Check the backup', rs.step === 'pick' ? 'Makes sure it is complete and was made with your key' : 'Checksums match · encrypted with your key · format version 1', rs.step === 'pick' ? 'Check' : 'Done', () => { if (rs.step === 'pick') this.setState({ bkRs: { ...rs, step: 'checked' } }); }, { vColor: rs.step === 'pick' ? 'var(--accent-ink)' : '#30D158' }),
        act('2. Dry run', ['dry', 'done'].includes(rs.step) ? 'Would restore 7 playlists, 1,204 likes, 3 profiles and your settings. Nothing would be deleted.' : 'Shows what would change, without changing anything', rs.step === 'checked' ? 'Try it' : ['dry', 'done'].includes(rs.step) ? 'Done' : '', () => { if (rs.step === 'checked') this.setState({ bkRs: { ...rs, step: 'dry' } }); }, { vColor: rs.step === 'checked' ? 'var(--accent-ink)' : '#30D158', op: rs.step === 'pick' ? '.45' : '1' }),
        act('3. Restore', rs.step === 'done' ? 'Done. What you had before was backed up first.' : 'Backs up what you have now, then restores', rs.step === 'dry' ? 'Restore' : rs.step === 'done' ? 'Done' : '', () => { if (rs.step === 'dry') { this.setState({ bkRs: { ...rs, step: 'done' } }); this.say('Restored. Your current data was backed up first.'); } }, { vColor: rs.step === 'dry' ? 'var(--accent-ink)' : '#30D158', op: ['dry', 'done'].includes(rs.step) ? '1' : '.45' }),
        act(rs.step === 'done' ? 'Close' : 'Cancel restore', '', '', () => this.setState({ bkRs: null }))]);
      setItems = setItems.concat([note(B0.dests.length ? 'Last backup ' + (B0.dests[0].last || 'never') + ' · next ' + (B0.dests[0].next || 'soon') : 'No backups yet.'), hdr('Where backups go')]);
      B0.dests.forEach((d) => { const T = BK_TYPES.find((t) => t.id === d.type) || BK_TYPES[0]; const open = s.bkEd === d.id;
        setItems.push(act(d.n, T.n + ' · ' + this.bkSum(d) + (d.last ? ' · last ' + d.last : ''), open ? 'Close' : 'Edit', () => this.setState({ bkEd: open ? null : d.id }), { btns: [{ t: 'Back up now', label: 'Back up to ' + d.n + ' now', color: 'var(--ink)', go: () => { bkUpd(d.id, { last: 'just now', ok: true }); this.setState({ bk: { ...this.state.bk, hist: [{ at: 'Just now', dest: d.n, size: '24 MB', ok: true, note: 'Encrypted · zstd' }].concat(this.state.bk.hist) } }); this.log(d.where.replace(/^[a-z]+:\/\//, '').split('/')[0] || 'USB drive', 'Saved an encrypted backup (24 MB)'); this.say('Backed up to ' + d.n); } }] }));
        if (open) { const pi = Math.max(0, PRE.findIndex((p) => p.mode === d.mode && (p.mode === 'save' || (p.every === d.every && p.unit === d.unit))));
          setItems.push({ ...act('When', d.mode === 'cron' ? 'Cron: ' + d.cron : this.bkSum({ ...d, keep: 'last' }).split(' · ')[0], 'Change', () => bkUpd(d.id, PRE[(pi + 1) % PRE.length])), ind: true });
          if (d.mode === 'interval' && ['days', 'weeks', 'months'].includes(d.unit)) setItems.push({ ...act('At', this.t12(d.at), 'Change', () => { const T4 = ['01:00', '03:00', '05:00', '23:00']; bkUpd(d.id, { at: T4[(T4.indexOf(d.at) + 1) % T4.length] }); }), ind: true });
          const K = [['last', 5], ['last', 10], ['last', 30], ['gfs', 0]]; const ki = Math.max(0, K.findIndex(([k, n]) => k === d.keep && (k === 'gfs' || n === d.keepN)));
          setItems.push({ ...act('Keep', d.keep === 'last' ? 'The last ' + d.keepN + ' backups' : d.gfs[0] + ' daily, ' + d.gfs[1] + ' weekly and ' + d.gfs[2] + ' monthly copies', 'Change', () => { const [k, n] = K[(ki + 1) % K.length]; bkUpd(d.id, k === 'last' ? { keep: 'last', keepN: n } : { keep: 'gfs' }); }), ind: true });
          setItems.push({ isRow: true, t: 'Skip if nothing changed', d: '', isTog: true, role: 'switch', aria: d.skip ? 'true' : 'false', tBg: d.skip ? '#30D158' : 'rgba(255,255,255,.22)', tLeft: d.skip ? '38px' : '4px', go: () => bkUpd(d.id, { skip: !d.skip }), ind: true });
          setItems.push({ ...act('Test connection', '', 'Test', () => this.say(d.n + ': connected, can write, ' + (d.type === 'local' ? '58 GB free' : 'folder found'))), ind: true }, { ...act('Remove this destination', 'Backups already there stay where they are', '', () => { this.setState({ bk: { ...this.state.bk, dests: this.state.bk.dests.filter((y) => y.id !== d.id) }, bkEd: null }); this.say(d.n + ' removed'); }, { tColor: '#FF6961' }), ind: true });
          setItems.push({ ...note('Cron expressions and exact days can be set from FluidMusic on your phone or computer. They sync here.'), ind: true }); } });
      setItems = setItems.concat([act('Add a USB drive or folder', 'Pick a drive plugged into this TV', 'Add', () => this.setState({ ov: 'storage:bk' })),
        { isQr: true, t: 'Add cloud or server storage from your phone', d: 'S3, Backblaze B2, Google Drive, Dropbox, WebDAV, SFTP, SMB and more. Scan to set it up on your phone, where typing keys is easier. It shows up here.' },
        hdr('What’s in a backup'), act('Your library data', 'Likes, playlists, history, tags, profiles and settings', 'Included', () => {}, { vColor: '#30D158' }),
        { isRow: true, t: 'Music files too', d: 'Kept as separate archives. Uses a lot more space.', isTog: true, role: 'switch', aria: B0.media ? 'true' : 'false', tBg: B0.media ? '#30D158' : 'rgba(255,255,255,.22)', tLeft: B0.media ? '38px' : '4px', go: () => this.setState({ bk: { ...B0, media: !B0.media } }) },
        { isRow: true, t: 'Encrypt backups', d: B0.enc ? 'On · XChaCha20-Poly1305 · key kept in this TV’s secure storage' : 'Off · anyone with the file can read it', isTog: true, role: 'switch', aria: B0.enc ? 'true' : 'false', tBg: B0.enc ? '#30D158' : 'rgba(255,255,255,.22)', tLeft: B0.enc ? '38px' : '4px', go: () => { this.setState({ bk: { ...B0, enc: !B0.enc } }); this.say(B0.enc ? 'Backups will not be encrypted' : 'Backups are encrypted again'); } },
        note('Compressed with zstd. Failed backups retry with growing gaps. Android TV runs them on time, even while FluidMusic is closed.'),
        hdr('Recent backups')]).concat(B0.hist.slice(0, 5).map((h) => ({ isRow: true, t: h.at + ' · ' + h.dest, d: (h.ok ? 'Done' : 'Failed') + ' · ' + h.size + ' · ' + h.note, hasV: false, go: () => {}, btns: [{ t: 'Restore', label: 'Restore the backup from ' + h.at, color: 'var(--ink)', go: () => this.setState({ bkRs: { h, step: 'pick' } }) }] }))); }
    if (cat === 'meta') { const ms = s.metaSrc; const mv = (i, d) => { const a = ms.slice(); const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; this.setState({ metaSrc: a }); };
      setItems = [note('Checked from top to bottom. Turn sources on or off, change the order, or add your own.')].concat(ms.map((m, i) => { const on = m.on; return { isRow: true, t: (i + 1) + '. ' + m.n, d: m.custom ? m.url : m.k, isTog: true, role: 'switch', aria: on ? 'true' : 'false', tBg: on ? '#30D158' : 'rgba(255,255,255,.22)', tLeft: on ? '38px' : '4px', go: () => this.setState({ metaSrc: ms.map((y) => y.id === m.id ? { ...y, on: !on } : y) }),
          btns: (i > 0 ? [{ t: 'Up', label: 'Move ' + m.n + ' up', color: 'var(--ink)', go: () => mv(i, -1) }] : []).concat(i < ms.length - 1 ? [{ t: 'Down', label: 'Move ' + m.n + ' down', color: 'var(--ink)', go: () => mv(i, 1) }] : []).concat(m.custom ? [{ t: 'Remove', label: 'Remove ' + m.n, color: '#FF6961', go: () => this.setState({ metaSrc: ms.filter((y) => y.id !== m.id) }) }] : []) }; }))
        .concat([act('Add your own source', 'A MusicBrainz mirror, a Beets server, or a folder of tags', 'Add', () => this.openType({ kind: 'msUrl', label: 'Source address', val: 'https://', mono: true })),
          cy('conflict', 'When sources disagree', '', ['Use the highest source in the list', 'Ask me every time', 'Keep what is in my files'])]); }
    if (cat === 'lib') { const smp = this.trk('salt-0'); const pd = this.db.T['pod:signal:0'];
      setItems = [act('FluidMusic folder', s.libRoot, 'Choose', () => this.setState({ ov: 'storage:root' }), { font: 'ui-monospace, Menlo, monospace' }),
        cy('layout', 'Folder layout', 'How songs are named and filed', LAYOUTS.map((l) => l[0]), (k) => (LAYOUTS.find((l) => l[0] === k) || LAYOUTS[0])[1]),
        hdr('Where files go'), note(fmLayoutPath(s.libRoot, s.layout, { ...smp, albumArtist: smp.artist })), note(fmLayoutPath(s.libRoot, s.layout, { ...pd, artist: pd.pod.t })),
        note('Music, Podcasts and Music Videos each get their own folder inside FluidMusic, the same layout Plex, Jellyfin and Navidrome read.')]; }
    if (cat === 'about') { const U = s.updSt;
      setItems = [act('FluidMusic for Android TV', 'Version ' + s.ver + ' · Apache-2.0 · installed from the signed APK on GitHub', '', () => {}),
        hdr('Updates'), act({ idle: 'Check for updates', checking: 'Checking', avail: 'FluidMusic 0.10.0 is ready', getting: 'Backing up, then downloading', ready: 'Ready to install', none: 'Up to date' }[U], 'Last checked ' + s.updLast, U === 'avail' ? 'Update now' : U === 'ready' ? 'Install' : U === 'idle' || U === 'none' ? 'Check' : '', () => {
          if (U === 'avail') { this.setState({ updSt: 'getting' }); this.log('github.com', 'Downloaded FluidMusic 0.10.0 and its signature'); this.to = setTimeout(() => this.setState({ updSt: 'ready' }), 1400); }
          else if (U === 'ready') { this.setState({ updSt: 'none', ver: '0.10.0' }); this.say('Updated to 0.10.0. Your data was backed up first.'); }
          else if (U === 'idle' || U === 'none') this.checkUpd2(); }, { vColor: U === 'avail' || U === 'ready' ? '#30D158' : 'var(--accent-ink)' })]
        .concat(U === 'avail' ? FM_NOTES.slice(1).map((n) => note('· ' + n)) : [])
        .concat([cy('updAuto', 'Check automatically', 'About once a day, at a random time', ['Every day', 'Every week', 'Only when I check']), cy('updMode', 'When an update is found', '', ['Tell me when one is ready', 'Download it, then ask before installing']), cy('updChan', 'Channel', 'Beta comes from GitHub pre-releases', ['Stable', 'Beta']),
          note('FluidMusic downloads the signed update, backs up your data, then Android asks you to confirm the install. If it fails, it rolls back.'),
          hdr('Verification'), act('Matches the official FluidMusic key', FM_FPR, 'Verified', () => { this.log('github.com', 'Checked the build signature'); this.say('This build matches the official FluidMusic key'); }, { vColor: '#30D158', font: 'ui-monospace, Menlo, monospace' }),
          hdr('Privacy'), act('Analytics and tracking', 'None. FluidMusic never sends usage data anywhere.', 'None', () => {}, { vColor: '#30D158' }),
          tgl('tCrash', 'Send crash reports', 'Off unless you turn it on. Reports leave out names, addresses, keys and your library.'),
          act('Language', 'More languages are coming', 'English', () => {}, { vColor: 'var(--ink)' }), act('Diagnostics', 'Version and settings details for a bug report, with private details left out', 'Copy', () => this.copyDiag()),
          note('Metadata from MusicBrainz and Cover Art Archive. Lyrics from LRCLIB. Stations from Radio Browser.')]); }
    if (cat === 'remote') setItems = [{ isQr: true, t: 'Control from your phone', d: 'Scan with the FluidMusic app to use your phone as a remote and keyboard. It pairs over your own network.' }];
    const qr = []; for (let i = 0; i < 81; i++) { const r = Math.floor(i / 9), c = i % 9; const f = (r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3); const edge = f && (r === 0 || r === 2 || c === 0 || c === 2 || r === 6 || r === 8 || c === 6 || c === 8 || (r === 1 && c === 1) || (r === 1 && c === 7) || (r === 7 && c === 1)); qr.push(f ? (edge ? 'var(--bg)' : '#FFFFFF') : (fmH('q' + i) % 2 ? 'var(--bg)' : '#FFFFFF')); }
    const SC = { lock: 'privacy', look: 'appearance', audio: 'playback', privacy: 'privacy', net: 'connection', sync: 'sync', backups: 'backups', meta: 'metadata', lib: 'library', about: 'about', remote: 'connection' }[cat];
    if (cat !== 'remote') setItems = [{ isScope: true, t: this.scopeVals({ ...s, stab: SC }).scopeText }].concat(setItems);
    setItems = setItems.map((x) => ({ hasChip: false, chip: 'transparent', isScope: false, op: '1', ind: false, tColor: 'var(--ink)', isHdr: false, isNote: false, isRow: false, isChips: false, isThemes: false, isSw: false, isQr: false, isVis: false, isTog: false, hasV: false, hasImg: false, role: 'button', aria: 'false', font: 'inherit', btns: [], list: [], d: '', v: '', ...x, indent: x.ind ? '48px' : '0' }));
    // PIN
    const pinKeys = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ']].map(([d, sub]) => ({ t: d, sub, label: d, fs: '36px', span: 'auto', bg: 'rgba(255,255,255,.14)', press: () => this.pinKey(d) }))
      .concat([{ t: 'Delete', sub: '', label: 'Delete', fs: '22px', span: 'auto', bg: 'rgba(255,255,255,.08)', press: () => this.pinSet(this.pinGet().slice(0, -1)) }, { t: '0', sub: '', label: '0', fs: '36px', span: 'auto', bg: 'rgba(255,255,255,.14)', press: () => this.pinKey('0') }, { t: 'OK', sub: '', label: 'OK', fs: '26px', span: 'auto', bg: 'var(--accent)', press: () => this.pinOk() }]);
    const pwKind = this.pinKind() === 'Password'; const pwShow = (s.who && (s.stage === 'pin' || s.stage === 'set')) || (s.setup && s.setup.step === 'pin');
    const pwRows = pwKind && pwShow ? qw(() => this.pinGet(), (v) => this.pinSet(v), { u: 74, g: 8, big: '26px', small: '19px', space: 3, max: 64, end: [{ t: 'OK', label: 'OK', w: '150px', fs: '22px', bg: 'var(--accent)', color: '#FFFFFF', press: () => this.pinOk() }] }) : [];
    const typedN = this.pinGet().length; const typedDots = Array.from({ length: typedN }, () => ({ fill: '#FFFFFF' }));
    const setting = s.stage === 'set';
    const vColors = fmThemeVars(s.theme, s.themeCustom);
    return {
      themeVars: vColors, bgImg: station ? station.img : ct.img, nav, decoyBadge: false, profileName: s.profile || '',
      rHome: s.route === 'home', rAlbum: s.route === 'album', rSearch: s.route === 'search', rLibrary: s.route === 'library', rRadio: s.route === 'radio', rSettings: s.route === 'settings', rPods: s.route === 'podcasts', rPod: s.route === 'podcast',
      hero, shelves, al, tracks, tracksEmpty: s.route === 'album' && !tracks.length, fChips, fCount,
      kb, q: s.q, qShow: s.q || 'Search', qColor: s.q ? 'var(--ink)' : 'var(--muted)', noQ: !q, results, noResults: !!q && !results.length,
      tries: ['Jazz', 'Mira', 'Night', 'Signal', 'KEXP'].map((t) => ({ t, go: () => this.setState({ q: t.toUpperCase() }) })),
      libTabs, libChips, libItems, libCount, latest, hasLatest: latest.length > 0, shows, pod, eps, pChips,
      stations, presets, hasPresets: presets.length > 0, rGenres, tunerScan: () => this.say('No tuner found on your server. Plug in an RTL-SDR USB stick, then try again.'),
      setCats, setItems, qr, visPrev: fmVisual(s.tCalm ? 'Off' : s.visual, 110, true, 40),
      miniOn: !s.np && (s.playing || s.t > 0 || !!s.radio), np, npv, npBtns, openNp: () => this.setState({ np: true }), npOn: s.np,
      showLyr: s.lyrics && lyr.length > 0 && !station, lyr, isPod: isPodNow, notPod: !isPodNow,
      back15: () => this.setState({ t: Math.max(0, s.t - 15) }), fwd30: () => this.setState({ t: Math.min(ct.dur - 1, s.t + 30) }),
      elapsed: station ? 'LIVE' : fmT(s.t), total: station ? '' : fmT(ct.dur), pct: station ? '100%' : (s.t / ct.dur * 100).toFixed(2) + '%', barColor: station ? '#FF6961' : '#FFFFFF',
      playLabel: s.playing ? 'Pause' : 'Play', playIcon: pIcon, togglePlay: () => this.setState({ playing: !s.playing }),
      next: () => { if (!s.radio) this.setState({ qi: (s.qi + 1) % s.queue.length, t: 0 }); }, prev: () => { if (!s.radio) this.setState({ qi: s.t > 3 ? s.qi : Math.max(0, s.qi - 1), t: 0 }); },
      edOn: !!s.ed, ed, edTabs, edFields: !!s.ed && s.ed.tab === 'fields', edLookup: !!s.ed && s.ed.tab === 'lookup', edCover: !!s.ed && s.ed.tab === 'cover', edVisual: !!s.ed && s.ed.tab === 'visual',
      edRows, cands, noCands: !cands.length, lookNote, coverOpts, edVis, visNote, edv, edDirty, edSave: () => this.saveEd(), edCancel: () => this.setState({ ed: null }),
      typeOn: !!s.ty, ty, tyKeys, tyRows, kbRows, dkbRows, suKb, suNameShow: suU.name || 'Your name', suNameColor: suU.name ? 'var(--ink)' : 'var(--muted)', suDots: [0, 1, 2, 3].map((i) => ({ fill: i < (suU.pin || '').length ? '#FFFFFF' : 'transparent', ring: i === (suU.pin || '').length ? 'var(--accent)' : 'rgba(255,255,255,.18)' })),
      ...this.extra2(s, { visIds }), toggleShuffle: () => this.cycShuffle(),
      ceOn: !!ceK, ceTitle: ceK ? (THEME_PARTS.find((p) => p[0] === ceK) || [0, ''])[1] : '', ceHex, ceColor: ceHex, ceInk: cL > 60 ? 'var(--bg)' : '#FFFFFF', cePv: ceCols, ceRows, ceSw, ceDone: () => this.setState({ ce: null }), ceType: () => this.openType({ kind: 'hex', key: ceK, label: 'Hex code for ' + ((THEME_PARTS.find((p) => p[0] === ceK) || [0, ''])[1]).toLowerCase(), val: ceHex.slice(1), mono: true, hint: 'Six characters, like 5E5CE6' }),
      ceReset: () => { const c = { ...this.state.themeCustom }; delete c[ceK]; this.setState({ themeCustom: c }); },
      dpOn: s.dpOn, dq: s.dq, dqShow: s.dq || 'Search your albums', dqColor: s.dq ? 'var(--ink)' : 'var(--muted)', dkb, dpItems, dpEmpty: !dpItems.length, dpChips, dpCount: nOn + ' of ' + ALBUMS.length + ' albums shown in decoy mode', dpDone: () => { this.setState({ dpOn: false }); this.say('Decoy mode shows ' + nOn + ' album' + (nOn === 1 ? '' : 's')); },
      ...(() => { const ov = s.ov; const isSrv = ov === 'servers'; const sf = s.srvFilt || 'All'; const tgt = ov && ov.startsWith('storage:') ? ov.split(':')[1] : null;
        let rows = []; if (isSrv) rows = ss.filter((x) => sf === 'All' || (sf === 'Main' ? x.main : sf === 'Online' ? x.st === 'ok' : x.st === 'bad')).map((x) => ({ t: x.n + (x.main ? ' · main' : ''), d: x.url.replace(/^https?:\/\//, '') + ' · ' + (x.loc || ''), font: 'inherit', dot: x.st === 'ok' ? '#30D158' : x.st === 'test' ? '#FF9F0A' : '#FF6961', v: x.st === 'ok' ? 'Online · ' + (x.seen || '').toLowerCase() : x.st === 'test' ? 'Checking' : 'Not reachable', vColor: x.st === 'bad' ? '#FF6961' : 'var(--muted)', go: () => {},
            btns: (x.main ? [] : [{ t: 'Make main', label: 'Make ' + x.n + ' the main server', color: 'var(--ink)', go: () => { this.setState({ servers: this.state.servers.map((y) => ({ ...y, main: y.id === x.id })) }); this.say(x.n + ' is now the main server'); } }])
              .concat([{ t: 'Test', label: 'Test ' + x.n, color: 'var(--ink)', go: () => { this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: 'test' } : y) }); this.log(x.url.replace(/^https?:\/\//, '').split(/[/:]/)[0], 'Tested the connection'); this.to = setTimeout(() => this.setState({ servers: this.state.servers.map((y) => y.id === x.id ? { ...y, st: y.id === 's5' ? 'bad' : 'ok', seen: 'Just now' } : y) }), 900); } }])
              .concat(x.main ? [] : [{ t: 'Remove', label: 'Remove ' + x.n, color: '#FF6961', go: () => { this.setState({ servers: this.state.servers.filter((y) => y.id !== x.id) }); this.say(x.n + ' removed'); } }]) }));
        if (tgt) rows = [['Internal storage', '/storage/emulated/0', '9.8 GB free'], ['USB drive · SANDISK', '/storage/1A2B-3C4D', '58 GB free'], ['SD card', '/storage/9F21-0C3E', '112 GB free']].map(([t, p, free]) => ({ t, d: p, font: 'ui-monospace, Menlo, monospace', dot: 'var(--accent)', v: free, vColor: 'var(--muted)', btns: [], go: () => {
            if (tgt === 'root') { this.setState({ libRoot: p + '/Music/FluidMusic', ov: null }); this.say('FluidMusic will keep everything in ' + p + '/Music/FluidMusic'); }
            else { this.setState({ ov: null, bk: { ...this.state.bk, dests: this.state.bk.dests.concat([{ id: 'b' + Date.now(), type: 'local', n: t, where: p + '/FluidMusic Backups', mode: 'interval', every: 1, unit: 'days', at: '03:00', day: 'Sunday', cron: '0 3 * * *', skip: true, wifi: false, chg: false, keep: 'gfs', keepN: 10, gfs: [7, 4, 6], last: '', ok: true, next: 'tonight 3:00 AM' }]) } }); this.say(t + ' added. First backup tonight at 3:00 AM.'); } } }));
        return { ovOn: !!ov, ovTitle: isSrv ? 'Servers' : 'Choose a folder', ovSub: isSrv ? srvCount : tgt === 'root' ? 'Where FluidMusic keeps your music on this TV' : 'Where to keep backups', ovHasChips: isSrv, ovChips: ['All', 'Main', 'Online', 'Not reachable'].map((t) => this.chip(t, sf === t, () => this.setState({ srvFilt: t }))),
          ovShown: isSrv ? (rows.length === ss.length ? 'Showing all ' + ss.length : 'Showing ' + rows.length + ' of ' + ss.length) : '', ovRows: rows, ovNone: isSrv && !rows.length, ovNoteOn: !!tgt, ovNote: 'This is Android’s own storage picker. FluidMusic only gets access to the folder you choose.',
          ovHasAdd: isSrv || tgt === 'root', ovAddText: isSrv ? 'Add a server' : 'Type a path', ovAdd: () => isSrv ? this.openType({ kind: 'srvUrl', label: 'Server address', val: 'https://', mono: true, hint: 'Like https://music.example.org or an .onion address' }) : (this.setState({ ov: null }), this.openType({ kind: 'root', label: 'Library folder', val: s.libRoot, mono: true })),
          ovDone: () => this.setState({ ov: null }), ovDoneText: isSrv ? 'Done' : 'Cancel' }; })(),
      whoOn: s.who, pickProfile: s.stage === 'pick', enterPin: s.stage === 'pin' || setting,
      whoTitle: s.stage === 'pick' ? 'Who is listening?' : setting ? (s.setKey === 'decoyPin' ? 'Type a new decoy ' + this.kw(s.lockKind) : 'Type a new main ' + this.kw(s.lockKind)) : 'Enter your ' + this.kw(this.pinKind()),
      pwRows, pinIsPw: pwKind, pinIsNum: !pwKind, typedDots, typedEmpty: !typedN, typedEmptyText: pwKind ? 'At least 8 characters' : 'PIN',
      profiles: this.people().map((p) => { const sec = this.pget(p.n).sec; return { n: p.n, bg: this.pbg(p.n), i: this.pi(p.n), sub: sec.tPin && sec.pin1 ? (sec.lockKind === 'Password' ? 'Password' : 'PIN') : 'No lock', pick: () => this.tvPick(p.n) }; }),
      pinAvBg: this.pbg(s.lockFor || s.profile), pinAvI: this.pi(s.lockFor || s.profile),
      pinKeys,
      pinMsg: s.pinErr ? (setting ? 'Try a different ' + this.kw(this.pinKind()) : 'Wrong ' + this.kw(this.pinKind())) : (setting || (s.setup && s.setup.step === 'pin')) ? (pwKind ? typedN + ' / 64 · at least 8 characters' : typedN + ' / 12') : pwKind ? 'Use the keyboard, then OK' : setting ? 'Press OK when you are done.' : 'Use the remote or its number buttons, then OK',
      pinRing: s.pinErr ? '#FF6961' : 'var(--accent)', pinMsgColor: s.pinErr ? '#FF6961' : 'var(--muted)', pinShake: s.pinErr ? 'tShake .4s ease' : 'none',
      phoneUnlock: !setting && this.pget(s.lockFor || s.profile).sec.tBio, unlockPhone: () => { this.say('Approved with Face ID on your phone'); this.bioTry(); },
      pinBack: () => setting ? this.setState({ who: false, stage: 'pick', setKey: null, pin: '' }) : this.setState({ stage: 'pick', lockFor: null, pin: '', pinErr: false }), pinBackText: setting ? 'Cancel' : 'Switch profile',
      toastOn: !!s.toast, toast: s.toast
    };
  }
  onFlip(key, on) { if (key === 'tPin' && on && !this.state.pin1) { this.setState({ tPin: false, who: true, stage: 'set', setKey: 'pin1', pin: '' }); return; } this.pinGuard(key, on); if (key === 'tDecoy' && on && this.state.tDecoy && !this.state.decoyPin) this.setState({ who: true, stage: 'set', setKey: 'decoyPin', pin: '' });  if (key === 'tOffline') this.say(on ? 'Offline mode: nothing leaves this TV' : 'Back online'); if (key === 'tPrivate') this.say(on ? 'Private session: nothing you play is saved' : 'Private session ended');
    if (key === 'tDecoyStart' && on) this.say('Next time, the TV opens in decoy mode. Lock it and type your main PIN to see everything.'); if (key === 'tCalm') this.say(on ? 'Calm mode: visuals off' : 'Visuals back on'); }
}
FM.define('TVApp', 'tpl-TVApp', TVApp);

class MobileRewind extends DCLogic {
  constructor(p) { super(p); this.state = { slide: -1, t: 0, paused: false }; }
  componentDidMount() {
    this.timer = setInterval(() => {
      const s = this.state;
      if (s.slide < 0 || s.paused) return;
      if (s.t >= 50) { if (s.slide < 5) this.setState({ slide: s.slide + 1, t: 0 }); }
      else this.setState({ t: s.t + 1 });
    }, 100);
  }
  componentWillUnmount() { clearInterval(this.timer); }
  renderVals() {
    const s = this.state; const go = (n) => this.setState({ slide: Math.max(0, Math.min(5, n)), t: 0 });
    const bgs = ['#1A1440','#3B1E8C','#C2385A','#0F5C63','#1F3557','#5E5CE6'];
    const hrs = [41,38,52,47,55,60,58,49,63,71,92,18];
    const mins = Math.round(Math.min(1, s.t / 22) * 41920);
    return {
      bg: s.slide < 0 ? '#1A1440' : bgs[s.slide],
      onCover: s.slide < 0, inStory: s.slide >= 0,
      s0: s.slide === 0, s1: s.slide === 1, s2: s.slide === 2, s3: s.slide === 3, s4: s.slide === 4, s5: s.slide === 5,
      bars: [0,1,2,3,4,5].map((i) => ({ w: i < s.slide ? '100%' : i === s.slide ? Math.min(100, s.t * 2) + '%' : '0%' })),
      minutes: mins.toLocaleString('en-US'),
      months: hrs.map((h, i) => ({ h: Math.round(h / 92 * 230) + 'px', c: i === 10 ? '#FFD27A' : 'rgba(255,255,255,.55)', d: (i * 0.07).toFixed(2) + 's' })),
      artists: [
        {n:1,name:'Harbor Lights',h:'61 hours',img:'images/salt.jpg'},
        {n:2,name:'Mira Okafor',h:'54 hours',img:'images/paper.jpg'},
        {n:3,name:'Northbound Static',h:'38 hours',img:'images/neon.jpg'},
        {n:4,name:'Ola Brandt Trio',h:'29 hours',img:'images/brandt.jpg'},
        {n:5,name:'Juniper Vale',h:'24 hours',img:'images/juniper.jpg'}
      ].map((a, i) => ({ ...a, d: (0.3 + i * 0.25).toFixed(2) + 's' })),
      start: () => go(0), replay: () => go(0), close: () => this.setState({ slide: -1, t: 0, paused: false }),
      next: () => go(s.slide + 1), prev: () => go(s.slide - 1),
      togglePause: () => this.setState({ paused: !s.paused }), pauseText: s.paused ? 'Play' : 'Pause', pauseLabel: s.paused ? 'Resume story' : 'Pause story'
    };
  }
}
FM.define('MobileRewind', 'tpl-MobileRewind', MobileRewind);


/* ---- onboard.js ---- */
/* Onboarding tour: a first-launch walkthrough, drawn entirely in code. Every name here is made up. */
window.FMOnboard = (() => {
  const G = ['linear-gradient(135deg,#FF9F0A,#FF375F)', 'linear-gradient(135deg,#64D2FF,#5E5CE6)', 'linear-gradient(135deg,#30D158,#0A84FF)', 'linear-gradient(135deg,#BF5AF2,#FF375F)', 'linear-gradient(135deg,#FFD60A,#FF9F0A)', 'linear-gradient(135deg,#5E5CE6,#1C1C3A)', 'linear-gradient(135deg,#FF6961,#7D3C98)', 'linear-gradient(135deg,#66D4CF,#2C6E91)'];
  const ic = (d, s = 22, w = 2) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
  const NOTE = 'M9 18V5l11-2v13M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z';
  const LOCK = 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4';
  const S = [
    { k: 'hero', hue: [250, 200, 320], html: () => `<div class="ob-copy"><div class="ob-logo">${ic(NOTE, 54, 2)}</div><div class="ob-h">Fluid<em>Music</em></div><p class="ob-p">All your music, on every screen you own. Private, fast, and yours, with or without a server.</p><div class="ob-eq">${Array.from({ length: 28 }, (_, i) => `<i style="animation-delay:${(i * 0.07) % 1.1}s;animation-duration:${0.8 + (i % 5) * 0.12}s"></i>`).join('')}</div><div class="ob-ctas"><button class="ob-cta" data-go="next">Take the tour ${ic('M5 12h14M13 6l6 6-6 6', 18, 2.4)}</button><button class="ob-cta ghost" data-go="end">Skip to setup</button></div></div>` },
    { kick: 'Every format', h: 'Play <em>anything</em> you own.', p: 'FLAC to MP3, hi-res to music videos. FluidMusic reads it all, gapless, at full quality.', tags: ['FLAC · ALAC · WAV', 'Hi-res up to 32-bit / 384 kHz', 'Music videos', 'CUE sheets'], hue: [200, 260, 180],
      vis: () => `<div class="vinyl"><b></b></div><div class="orbit">${['FLAC', 'ALAC', 'MP3', 'AAC', 'Opus', 'OGG', 'WAV', 'AIFF', 'DSD', 'MP4', 'WMA', 'APE'].map((f, i, a) => { const t = i / a.length * Math.PI * 2, r = 210; return `<span style="transform:translate(calc(-50% + ${Math.cos(t) * r}px),calc(-50% + ${Math.sin(t) * r * 0.62}px))"><i>${f}</i></span>`; }).join('')}</div><div class="ob-stat"><div><b data-count="12480">0</b>songs found</div><div><b>24 / 96</b>playing now</div></div>` },
    { kick: 'Your library, tidied', h: 'Messy files in. <em>Perfect</em> library out.', p: 'Covers, credits and synced lyrics are filled in for you. Fix tags in bulk, merge duplicates and edit anything.', tags: ['MusicBrainz matching', 'Synced lyrics', 'Bulk tag editing', 'Duplicate finder'], hue: [150, 200, 260],
      vis: () => `<div class="imp" data-tidy>${[['track03_final(1).mp3', 'Low Tide Letters', 'Harbor Lights · Salt & Static'], ['UNKNOWN - 07.flac', 'Paper Satellites', 'Mira Okafor · Orbit for Two'], ['grid lines MASTER.wav', 'Grid Lines', 'Northbound Static · Neon Cartography'], ['audio_1997.m4a', 'Juniper Road', 'Juniper Vale · Green Hours']].map(([a, b, c], i) => `<div class="it in"><span class="cv" style="background:#2A2A2F" data-cv="${G[i]}"></span><div><span data-from="${a}" data-to="${b}">${a}</span><small data-sub="${c}">No tags</small></div><span class="ok">${ic('M5 12l5 5 9-10', 18, 2.6)}</span></div>`).join('')}</div>` },
    { kick: 'Sound', h: 'Hear it the way it was <em>mixed</em>.', p: 'Gapless playback, crossfade, a 10-band equalizer, volume leveling and live visualizers that move with the music.', tags: ['Gapless', 'Crossfade', '10-band EQ', 'ReplayGain', 'Visualizers'], hue: [280, 220, 330],
      vis: () => `<div style="width:100%"><canvas class="wave" data-wave></canvas><div class="eqs">${Array.from({ length: 10 }, () => '<i style="height:40px"></i>').join('')}</div><div class="knobs"><div>Crossfade<b>6 s</b></div><div>Leveling<b>−7.2 dB</b></div><div>Output<b>Bit-perfect</b></div></div></div>` },
    { kick: 'Play on', h: 'Start on your phone. <em>Finish</em> on the TV.', p: 'Hand a song to any device mid-track, right where it was. Bluetooth, AirPlay and Cast work too.', tags: ['Phone · desktop · web', 'Tablet · Android TV', 'Bluetooth · AirPlay · Cast'], hue: [250, 190, 290],
      vis: () => { const D = [['Phone', 40, 150, 58, 104, 14], ['Laptop', 140, 40, 150, 96, 8], ['TV', 330, 30, 170, 104, 6], ['Speaker', 420, 200, 70, 110, 22], ['Tablet', 200, 210, 120, 86, 10]]; return `<div class="devs">${D.map(([n, x, y, w, h, r], i) => `<div class="dev" data-dev="${i}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${r}px">${n}</div>`).join('')}<svg class="beam" viewBox="0 0 520 360"><path data-beam d="" stroke="url(#obg)" stroke-width="3" fill="none" stroke-linecap="round" stroke-dasharray="6 8"/><defs><linearGradient id="obg"><stop offset="0" stop-color="#64D2FF"/><stop offset="1" stop-color="#8E8CFF"/></linearGradient></defs><circle data-dot r="7" fill="#FFFFFF"/></svg><div class="ob-now"><i></i><span data-now>Playing on Phone</span></div></div>`; } },
    { kick: 'No server needed', h: 'Works on its own. <em>Syncs</em> when you want.', p: 'Every app has its own library and works offline. Add your own server later to sync likes, playlists and history between devices.', tags: ['Offline downloads', 'Self-hosted server', 'Docker in one line', 'Works with Subsonic apps'], hue: [170, 230, 200],
      vis: () => `<div class="sync"><svg viewBox="0 0 460 340" style="position:absolute;inset:0;width:100%;height:100%"><g data-links stroke="#8E8CFF" stroke-width="2" fill="none" opacity="0">${[[70, 70], [390, 70], [70, 270], [390, 270]].map(([x, y]) => `<path d="M230 170 Q ${(x + 230) / 2} ${y < 170 ? y + 40 : y - 40} ${x} ${y}" stroke-dasharray="5 7"><animate attributeName="stroke-dashoffset" from="24" to="0" dur="1s" repeatCount="indefinite"/></path>`).join('')}</g></svg>${[['Phone', 70, 70], ['Laptop', 390, 70], ['TV', 70, 270], ['Web', 390, 270]].map(([n, x, y]) => `<div class="dev lit" style="left:${x - 46}px;top:${y - 30}px;width:92px;height:60px;border-radius:14px">${n}<span style="position:absolute;bottom:-22px;font-size:11px;color:#30D158;white-space:nowrap">Own library</span></div>`).join('')}<div class="dev" data-server style="left:184px;top:132px;width:92px;height:76px;border-radius:16px;opacity:.25">Your server</div></div>` },
    { kick: 'Private by design', h: 'Locked down. <em>Even from us.</em>', p: 'No account and no tracking. Sync is end-to-end encrypted with post-quantum keys, so even your own server only stores gibberish.', tags: ['End-to-end encrypted', 'Post-quantum keys', 'Tor and VPN support', 'No account, no tracking'], hue: [230, 260, 200],
      vis: () => `<div class="vault"><div style="font-weight:800;font-size:18px;margin-bottom:6px">Late night drives</div>${['Low Tide Letters', 'Neon Cartography', 'Paper Satellites', 'Orbit for Two', 'Grid Lines'].map((t, i) => `<div class="row"><span class="cv" style="background:${G[i]}"></span><span data-scr="${t}">${t}</span></div>`).join('')}<div class="lockb">${ic(LOCK, 30, 2.2)}</div></div>` },
    { kick: 'Profiles and decoy mode', h: 'One app. <em>Everyone</em> their own.', p: 'Each person gets their own likes, settings and PIN or password. A second PIN opens a decoy library, and nothing on screen gives it away.', tags: ['Profiles with photos', 'PIN or password', 'Fingerprint and Face ID', 'Decoy mode'], hue: [320, 260, 20],
      vis: () => `<div class="prof">${[['M', '#5E5CE6', 'Maya'], ['J', '#30B0C7', 'Jonah'], ['R', '#FF375F', 'Rosa'], ['+', '#2A2A2F', 'Add']].map(([a, c, n], i) => `<div style="transition-delay:${0.15 + i * 0.12}s"><i style="background:${c}">${a}</i>${n}</div>`).join('')}</div>` },
    { kick: 'Discovery', h: 'Mixes made from <em>your</em> taste.', p: 'Fresh mixes from what you actually play, plus new music from free and Creative Commons artists. Your listening never leaves your devices.', tags: ['Daily mixes', 'New to you', 'Discovery shuffle', 'Song radio'], hue: [20, 320, 260],
      vis: () => `<div class="fan">${[['Calm mix', 'Juniper Vale and more', 4], ['Late night mix', 'Northbound Static and more', 1], ['Deep cuts', 'Songs you rarely play', 6], ['New to you', '12 free finds', 0]].map(([t, s, g], i) => `<div class="card" data-fan="${i}" style="background:${G[g]};transform:rotate(0)">${t}<small>${s}</small></div>`).join('')}</div>` },
    { kick: 'Rewind', h: 'Your year, <em>beautifully</em> told.', p: 'Top songs, artists, hours and streaks, animated and shareable. Built from your own history, kept on your own devices.', tags: ['Yearly and monthly', 'Top artists', 'Listening streaks', 'Share as an image'], hue: [280, 330, 200],
      vis: () => `<div style="text-align:center"><div class="big-num" data-count="1284">0</div><div style="color:#98989F;font-weight:600;margin-top:-4px">hours listened this year</div><div style="display:flex;gap:10px;justify-content:center;margin-top:26px">${[['Top artist', 'Harbor Lights'], ['Top song', 'Low Tide Letters'], ['Longest streak', '41 days']].map(([a, b]) => `<div style="padding:12px 14px;border-radius:14px;background:rgba(22,22,28,.9);border:1px solid rgba(255,255,255,.1);font-size:12px;color:#98989F">${a}<b style="display:block;color:#FFF;font-size:15px;margin-top:2px">${b}</b></div>`).join('')}</div></div>` },
    { kick: 'Radio and podcasts', h: '40,000 stations. <em>Every</em> podcast.', p: 'Internet radio from around the world and any podcast feed, next to your own music, with downloads for offline.', tags: ['Radio Browser', 'Any RSS feed', 'Chapters and speed', 'Sleep timer'], hue: [190, 160, 250],
      vis: () => `<div class="dial"><div style="text-align:center"><div class="tune" data-tune>88.1</div><div style="color:#98989F;font-weight:600" data-st>Tuning…</div></div></div>` },
    { kick: 'Bring everything', h: 'Your playlists come <em>with you</em>.', p: 'Import playlists and likes from the services you use, matched to your music. Add plugins for Bandcamp purchases, free music and more.', tags: ['Spotify · YouTube Music', 'Apple Music · Tidal · Deezer', 'Plugins', 'M3U and XSPF'], hue: [140, 200, 260],
      vis: () => `<div class="imp" data-imp>${[['Road trip', 'From Spotify · 48 songs', 0, '46 matched'], ['Gym', 'From YouTube Music · 31 songs', 3, '31 matched'], ['Sunday', 'From Apple Music · 22 songs', 2, '20 matched'], ['Favorites', 'From Tidal · 140 songs', 1, '128 matched']].map(([t, s, g, m]) => `<div class="it"><span class="cv" style="background:${G[g]}"></span><div>${t}<small>${s}</small></div><span class="ok">${m}</span></div>`).join('')}</div>` },
    { k: 'hero', end: true, hue: [250, 290, 200], html: () => `<div class="ob-copy"><div class="ob-logo">${ic(NOTE, 54, 2)}</div><div class="ob-h">Let's make it <em>yours</em>.</div><p class="ob-p">Set up your profile, then pick where your music lives. It takes about a minute.</p><div class="ob-ctas"><button class="ob-cta" data-go="setup">Get started ${ic('M5 12h14M13 6l6 6-6 6', 18, 2.4)}</button><button class="ob-cta ghost" data-go="restart">Watch again</button></div></div>` }
  ];
  const DUR = 6500;
  function mount(root) {
    const narrow = () => root.closest('.onb').classList.contains('phone-size') || (!root.closest('.onb').classList.contains('tv-size') && root.clientWidth < 760);
    root.innerHTML = `<div class="ob" tabindex="-1"><canvas class="ob-bg"></canvas><div class="ob-grain"></div><div class="ob-slides">${S.map((s, i) => `<section class="ob-s ${s.k || ''}" data-i="${i}" aria-roledescription="slide" aria-label="${i + 1} of ${S.length}" aria-hidden="true">${s.html ? s.html() : `<div class="ob-copy"><div class="ob-kick">${s.kick}</div><div class="ob-h">${s.h}</div><p class="ob-p">${s.p}</p><div class="ob-tags">${s.tags.map((t, j) => `<span style="transition-delay:${0.35 + j * 0.08}s">${t}</span>`).join('')}</div></div><div class="ob-vis">${s.vis()}</div>`}</section>`).join('')}</div>
      <div class="ob-top"><div class="ob-bars">${S.map((_, i) => `<i data-bar="${i}" title="Go to ${i + 1}"><b></b></i>`).join('')}</div><div class="ob-row"><div class="ob-brand"><span class="mark">${ic(NOTE, 13, 2.4)}</span>FluidMusic</div><button class="ob-btn" data-go="end">Skip</button></div></div>
      <div class="ob-bot"><button class="ob-pill back" data-go="prev" data-prev>${ic('M15 5l-7 7 7 7', 20, 2.6)}<span>Back</span></button><div class="ob-count" aria-live="polite"></div><button class="ob-pill next" data-go="next" data-next><span data-nlabel>Next</span>${ic('M9 5l7 7-7 7', 20, 2.6)}</button></div></div>`;
    const ob = root.querySelector('.ob'), cv = ob.querySelector('canvas'), ctx = cv.getContext('2d');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) ob.classList.add('still');
    let cur = 0, t0 = performance.now(), paused = still, pauseAt = 0, timers = [], hue = S[0].hue.slice(), raf = 0, waveT = 0;
    const later = (f, ms) => timers.push(setTimeout(f, ms));
    const every = (f, ms) => timers.push(setInterval(f, ms));
    const clear = () => { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; };
    const count = (el, to, ms = 1600) => { const st = performance.now(); const f = () => { const k = Math.min(1, (performance.now() - st) / ms); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString('en-US'); if (k < 1 && el.isConnected) requestAnimationFrame(f); }; f(); };
    const GL = '█▓▒░#%&@$abcdef0123456789';
    const scramble = (el, from, to, ms = 900, cb) => { const st = performance.now(); const L = Math.max(from.length, to.length); const f = () => { const k = Math.min(1, (performance.now() - st) / ms); let o = ''; for (let i = 0; i < L; i++) { const c = i / L < k ? to[i] : GL[(Math.random() * GL.length) | 0]; o += c || ''; } el.textContent = o; if (k < 1) requestAnimationFrame(f); else { el.textContent = to; cb && cb(); } }; f(); };
    const enter = (sec) => {
      sec.querySelectorAll('[data-count]').forEach((e) => count(e, +e.dataset.count));
      sec.querySelectorAll('[data-tidy] .it').forEach((it, i) => { const sp = it.querySelector('[data-from]'), sub = it.querySelector('[data-sub]'), c = it.querySelector('.cv'), ok = it.querySelector('.ok'); sp.textContent = sp.dataset.from; sub.textContent = 'No tags'; c.style.background = '#2A2A2F'; ok.style.opacity = 0; later(() => scramble(sp, sp.dataset.from, sp.dataset.to, 800, () => { sub.textContent = sub.dataset.sub; c.style.background = c.dataset.cv; ok.style.opacity = 1; }), 500 + i * 450); });
      const eq = sec.querySelectorAll('.eqs i'); if (eq.length) { const f = () => eq.forEach((e) => { e.style.height = (24 + Math.random() * 96) + 'px'; }); f(); every(f, 700); }
      const devs = sec.querySelectorAll('[data-dev]'); if (devs.length) { const path = sec.querySelector('[data-beam]'), dot = sec.querySelector('[data-dot]'), now = sec.querySelector('[data-now]'); let a = 0; const ctr = (d) => [d.offsetLeft + d.offsetWidth / 2, d.offsetTop + d.offsetHeight / 2];
        const hop = () => { const b = (a + 1 + ((Math.random() * (devs.length - 1)) | 0)) % devs.length; devs.forEach((d) => d.classList.remove('lit')); const [x1, y1] = ctr(devs[a]), [x2, y2] = ctr(devs[b]); const mx = (x1 + x2) / 2, my = Math.min(y1, y2) - 70; path.setAttribute('d', `M${x1} ${y1} Q${mx} ${my} ${x2} ${y2}`); devs[a].classList.add('lit'); const st = performance.now(); const f = () => { const k = Math.min(1, (performance.now() - st) / 900); const L = path.getTotalLength(); const p = path.getPointAtLength(L * k); dot.setAttribute('cx', p.x); dot.setAttribute('cy', p.y); if (k < 1) requestAnimationFrame(f); else { devs[b].classList.add('lit'); now.textContent = 'Playing on ' + devs[b].textContent; a = b; } }; f(); };
        devs[0].classList.add('lit'); later(hop, 400); every(hop, 1900); }
      const srv = sec.querySelector('[data-server]'); if (srv) { srv.style.opacity = .25; sec.querySelector('[data-links]').style.opacity = 0; later(() => { srv.style.opacity = 1; srv.classList.add('lit'); sec.querySelector('[data-links]').style.opacity = 1; sec.querySelector('[data-links]').style.transition = 'opacity .6s'; }, 2200); }
      const scr = sec.querySelectorAll('[data-scr]'); if (scr.length) { const lk = sec.querySelector('.lockb'); lk.classList.remove('on'); scr.forEach((e) => { e.textContent = e.dataset.scr; }); later(() => scr.forEach((e, i) => later(() => scramble(e, e.dataset.scr, Array.from({ length: 24 }, () => '0123456789abcdef'[(Math.random() * 16) | 0]).join(''), 700), i * 120)), 900); later(() => lk.classList.add('on'), 1900); }
      const fan = sec.querySelectorAll('[data-fan]'); if (fan.length) { fan.forEach((c) => { c.style.transform = 'rotate(0) translate(0,0)'; }); later(() => fan.forEach((c, i) => { const r = (i - 1.5) * 14; c.style.transform = `rotate(${r}deg) translate(${(i - 1.5) * 38}px, ${Math.abs(i - 1.5) * 14}px)`; }), 300); }
      const tune = sec.querySelector('[data-tune]'); if (tune) { const st = sec.querySelector('[data-st]'); const STN = [['Harborwave FM', 'Ambient · Lisbon'], ['Night Owl Radio', 'Jazz · Montréal'], ['Kettle Hill', 'Folk · Dublin'], ['Neon Static', 'Synthwave · Osaka']]; let n = 0; const go = () => { const to = 88 + Math.random() * 19; const from = parseFloat(tune.textContent); const s0 = performance.now(); st.textContent = 'Tuning…'; const f = () => { const k = Math.min(1, (performance.now() - s0) / 700); tune.textContent = (from + (to - from) * k).toFixed(1); if (k < 1) requestAnimationFrame(f); else { st.textContent = STN[n % STN.length].join(' · '); n++; } }; f(); }; go(); every(go, 1800); }
      const imp = sec.querySelectorAll('[data-imp] .it'); imp.forEach((it, i) => { it.classList.remove('in'); later(() => it.classList.add('in'), 300 + i * 380); });
    };
    const go = (i) => { i = Math.max(0, Math.min(S.length - 1, i)); clear(); cur = i; t0 = performance.now(); pauseAt = 0;
      ob.querySelectorAll('.ob-s').forEach((s, k) => { s.classList.toggle('on', k === i); s.setAttribute('aria-hidden', k === i ? 'false' : 'true'); });
      ob.querySelectorAll('[data-bar]').forEach((b, k) => { b.classList.toggle('done', k < i); b.querySelector('b').style.transform = k < i ? 'scaleX(1)' : 'scaleX(0)'; });
      ob.querySelector('.ob-count').textContent = (i + 1) + ' / ' + S.length; ob.querySelector('[data-nlabel]').textContent = i === S.length - 1 ? 'Get started' : i === 0 ? 'Take the tour' : 'Next'; ob.querySelector('[data-prev]').style.visibility = i === 0 ? 'hidden' : 'visible'; enter(ob.querySelectorAll('.ob-s')[i]); };
    const setPause = (p) => { paused = p; const b = ob.querySelector('[data-pause]'); b.textContent = p ? 'Play' : 'Pause'; b.setAttribute('aria-label', p ? 'Play the tour' : 'Pause the tour'); if (p) pauseAt = performance.now() - t0; else t0 = performance.now() - pauseAt; };
    ob.addEventListener('click', (e) => { const b = e.target.closest('[data-go],[data-bar],[data-pause]'); if (!b) return;
      if (b.dataset.bar) return go(+b.dataset.bar); if (b.hasAttribute('data-pause')) return setPause(!paused);
      const g = b.dataset.go; if (g === 'next') { if (cur === S.length - 1) location.hash = root.closest('.onb').classList.contains('tv-size') ? 'tv' : root.closest('.onb').classList.contains('tab-size') ? 'tablet' : narrow() ? 'phone' : 'desktop'; else go(cur + 1); } else if (g === 'prev') go(cur - 1); else if (g === 'end') go(S.length - 1); else if (g === 'restart') go(0); else if (g === 'setup') location.hash = root.closest('.onb').classList.contains('tv-size') ? 'tv' : root.closest('.onb').classList.contains('tab-size') ? 'tablet' : narrow() ? 'phone' : 'desktop'; });
    root.closest('.onb').addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { if (cur < S.length - 1) go(cur + 1); e.preventDefault(); } if (e.key === 'ArrowLeft') { go(cur - 1); e.preventDefault(); }  });
    let sx = null; ob.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) return; sx = e.clientX; }); ob.addEventListener('pointerup', (e) => { if (sx === null) return; const dx = e.clientX - sx; sx = null; if (Math.abs(dx) > 50) { const n = cur + (dx < 0 ? 1 : -1); if (n >= 0 && n < S.length) go(n); } });
    const blobs = Array.from({ length: 5 }, (_, i) => ({ a: Math.random() * 6, b: Math.random() * 6, s: 0.00018 + i * 0.00005, r: 0.45 + Math.random() * 0.25 }));
    const draw = (t) => { raf = requestAnimationFrame(draw); if (!root.isConnected || !ob.offsetParent) return;
      const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1); if (cv.width !== (w * dpr | 0) || cv.height !== (h * dpr | 0)) { cv.width = w * dpr; cv.height = h * dpr; }
      ob.classList.toggle('narrow', narrow());
      const tgt = S[cur].hue; for (let k = 0; k < 3; k++) hue[k] += (tgt[k] - hue[k]) * 0.03;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = '#07070A'; ctx.fillRect(0, 0, w, h); ctx.globalCompositeOperation = 'lighter';
      const tt = still ? 0 : t; blobs.forEach((B, i) => { const x = w * (0.5 + 0.38 * Math.sin(B.a + tt * B.s * 1.3)), y = h * (0.5 + 0.34 * Math.cos(B.b + tt * B.s)); const R = Math.max(w, h) * B.r; const g = ctx.createRadialGradient(x, y, 0, x, y, R); g.addColorStop(0, `hsla(${hue[i % 3]},85%,58%,.32)`); g.addColorStop(1, 'hsla(0,0%,0%,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); });
      const wv = ob.querySelector('.ob-s.on [data-wave]'); if (wv) { const c2 = wv.getContext('2d'), W = wv.clientWidth, H = wv.clientHeight; if (wv.width !== W * dpr) { wv.width = W * dpr; wv.height = H * dpr; } c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.clearRect(0, 0, W, H); waveT += still ? 0 : 0.03; for (let L = 0; L < 3; L++) { c2.beginPath(); for (let x = 0; x <= W; x += 3) { const y = H / 2 + Math.sin(x * 0.02 + waveT * (1 + L * 0.4)) * (30 - L * 8) * Math.sin(x / W * Math.PI) + Math.sin(x * 0.051 + waveT * 2) * 12 * Math.sin(x / W * Math.PI); x ? c2.lineTo(x, y) : c2.moveTo(x, y); } c2.strokeStyle = ['#FFFFFF', '#8E8CFF', '#64D2FF'][L]; c2.globalAlpha = 1 - L * 0.3; c2.lineWidth = 3 - L * 0.7; c2.stroke(); } c2.globalAlpha = 1; }
      { const bar = ob.querySelector(`[data-bar="${cur}"] b`); if (bar) bar.style.transform = 'scaleX(1)'; } };
    if (still) setPause(true);
    go(0); raf = requestAnimationFrame(draw);
    return { go, restart: () => go(0) };
  }
  return { mount };
})();


/* ---- adaptive.js ---- */
/* Adaptive layout. The app picks its arrangement from the space it actually has, width and height,
   never from the kind of device. These sizes match design/layout.json, the one place every
   platform reads its breakpoints from (scripts/layout-breakpoints.py keeps the copies in step). */
const FM_LAYOUT = /*@LAYOUT@*/{"width":{"compact":0,"medium":600,"expanded":840,"large":1200,"xlarge":1600},"height":{"tiny":0,"short":360,"regular":480},"tallRatio":1.6,"readableWidth":1480}/*@/LAYOUT@*/;
window.fmShape = (w, h) => {
  const W = FM_LAYOUT.width, H = FM_LAYOUT.height;
  /* Narrow and tall: under 600 wide, or phone-shaped (about 9:16) up to the wide breakpoint. */
  const tall = w < W.expanded && h / Math.max(1, w) >= FM_LAYOUT.tallRatio;
  const shapeW = w < W.medium || tall ? 'compact' : w < W.expanded ? 'medium' : w < W.large ? 'expanded' : w < W.xlarge ? 'large' : 'xlarge';
  const shapeH = h < H.short ? 'tiny' : h < H.regular ? 'short' : 'regular';
  return { shapeW, shapeH };
};
window.fmShapeText = (w, h) => {
  const { shapeW, shapeH } = window.fmShape(w, h);
  const rail = shapeW !== 'compact' && shapeH !== 'regular';
  const wt = rail ? { medium: 'Side rail', expanded: 'Side rail, two panes', large: 'Side rail, two panes', xlarge: 'Side rail, more columns' }[shapeW] : { compact: 'Phone layout: bottom tabs, one pane', medium: 'Medium: side rail, panes side by side where they fit', expanded: 'Wide: full sidebar, two panes', large: 'Wide: full sidebar, three panes', xlarge: 'Very wide: more columns, readable width' }[shapeW];
  const ht = shapeH === 'tiny' ? ' · very short: extras hidden, everything scrolls' : shapeH === 'short' && shapeW !== 'compact' ? ' · short: slim header and player' : shapeH === 'short' ? ' · short: slim bars' : '';
  return Math.round(w) + ' × ' + Math.round(h) + ' · ' + wt + ht;
};
window.fmAdaptive = (() => {
  const TABS = ['home', 'search', 'library', 'radio', 'podcasts'];
  const LAYOUT_ONLY = ['tab', 'stack', 'route', 'arg', 'hist', 'fwdStack', 'panel', 'sheet', 'np', 'npFull', 'menu', 'avatar', 'act', 'lyrics', 'shapeW', 'shapeH', 'fill', 'outOpen', 'whoPick', 'palette'];
  let host = null, kind = '', size = { w: 0, h: 0 }, preset = 'fit', ro = null;
  const app = () => document.getElementById('win-app');
  const scroller = () => { const r = app(); return r && (r.querySelector('.fm-page') || r.querySelector('.fmp > .ns')); };
  /* Same app, different arrangement: carry everything over except what only one layout has,
     then put the open screen, the scroll position and anything being typed back where they were. */
  const carry = (from, toKind) => {
    const s = from.state; const out = {};
    for (const k in s) if (LAYOUT_ONLY.indexOf(k) < 0) out[k] = s[k];
    if (toKind === 'phone') {
      const R = s.route || 'home';
      if (TABS.indexOf(R) >= 0) { out.tab = R; out.stack = []; }
      else { out.tab = ['album', 'albums', 'songs', 'artist', 'playlist', 'downloads'].indexOf(R) >= 0 ? 'library' : R === 'podcast' ? 'podcasts' : 'home'; out.stack = ['albums', 'songs', 'downloads'].indexOf(R) >= 0 ? [] : [{ route: R, arg: s.arg }]; }
      out.np = !!s.npFull;
      if (s.panel === 'queue' || s.panel === 'info') out.sheet = null;
    } else {
      const top = s.stack && s.stack.length ? s.stack[s.stack.length - 1] : { route: s.tab || 'home', arg: null };
      out.route = top.route === 'set' ? 'settings' : top.route; out.arg = top.arg; out.hist = []; out.fwdStack = [];
      out.npFull = !!s.np;
    }
    return out;
  };
  const mount = (k, init) => {
    const el = app();
    const props = { __init: Object.assign({}, init || {}, size.shape, k === 'phone' ? { fill: true } : {}) };
    if (k === 'phone') props.dev = 'computer';
    el.classList.remove('swap'); void el.offsetWidth; if (host) el.classList.add('swap');
    el.innerHTML = '';
    host = FM.mount(k === 'phone' ? 'PhoneApp' : 'DesktopApp', el, props);
    kind = k;
  };
  const update = () => {
    const el = app(); if (!el) return;
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    const shape = window.fmShape(w, h); size = { w, h, shape };
    document.getElementById('win-now').textContent = window.fmShapeText(w, h);
    const want = shape.shapeW === 'compact' ? 'phone' : 'desk';
    if (!host) { mount(want); return; }
    if (want === kind) { if (host.inst.state.shapeW !== shape.shapeW || host.inst.state.shapeH !== shape.shapeH) host.inst.setState(shape); return; }
    const sc = scroller(); const top = sc ? sc.scrollTop : 0;
    const typing = document.activeElement && el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName) ? document.activeElement.getAttribute('aria-label') : null;
    const init = carry(host.inst, want);
    host.unmount(); mount(want, init);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const s2 = scroller(); if (s2) s2.scrollTop = top;
      if (typing) { const inp = el.querySelector('input[aria-label="' + typing + '"]') || el.querySelector('input[aria-label*="Search"]'); if (inp) inp.focus({ preventScroll: true }); }
    }));
  };
  /* The mockup's window: fit the browser, or a fixed size scaled to fit, resizable by its edges. */
  const fit = () => {
    const area = document.getElementById('win-area'), win = document.getElementById('win'); if (!area) return;
    const AW = area.clientWidth, AH = area.clientHeight;
    if (preset === 'fit') { win.classList.add('fit'); win.style.width = ''; win.style.height = ''; win.style.transform = ''; return; }
    win.classList.remove('fit');
    const [w, h] = preset.split('x').map(Number);
    const s = Math.min(1, (AW - 32) / w, (AH - 32) / h);
    win.style.width = w + 'px'; win.style.height = h + 'px';
    win.style.transform = 'translate(-50%, -50%) scale(' + s + ')'; win.dataset.scale = s;
  };
  const pick = (p) => {
    preset = p;
    document.querySelectorAll('.win-bar [data-s]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === p ? 'true' : 'false'));
    fit();
  };
  const grips = () => {
    document.querySelectorAll('.win-grip').forEach((g) => g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); g.setPointerCapture(e.pointerId);
      const win = document.getElementById('win'); const r = app();
      const sc = preset === 'fit' ? 1 : Number(win.dataset.scale || 1);
      let w = r.clientWidth, h = r.clientHeight; const x0 = e.clientX, y0 = e.clientY, w0 = w, h0 = h;
      const move = (ev) => {
        if (g.dataset.g !== 'b') w = Math.max(280, Math.round(w0 + (ev.clientX - x0) * 2 / sc));
        if (g.dataset.g !== 'r') h = Math.max(240, Math.round(h0 + (ev.clientY - y0) * 2 / sc));
        preset = w + 'x' + h; document.querySelectorAll('.win-bar [data-s]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === preset ? 'true' : 'false'));
        const win2 = document.getElementById('win'); win2.classList.remove('fit'); win2.style.width = w + 'px'; win2.style.height = h + 'px'; win2.style.transform = 'translate(-50%, -50%) scale(' + sc + ')'; win2.dataset.scale = sc;
      };
      const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); fit(); };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
    }));
  };
  const start = () => {
    document.querySelectorAll('.win-bar [data-s]').forEach((b) => b.addEventListener('click', () => pick(b.dataset.s)));
    grips(); pick('fit');
    ro = new ResizeObserver(() => update()); ro.observe(app());
    window.addEventListener('resize', fit);
    update();
    return { get inst() { return host && host.inst; } };
  };
  return { start, fit, shape: () => size };
})();

/* ---- main.js ---- */
{
  const views = { onboard: null, desktop: null, phone: null, tablet: null, tv: null };
  const appFor = { desktop: ['Adaptive'], phone: ['PhoneApp', 'phone-device'], tablet: ['DesktopApp', 'tablet-device', { dev: 'tablet' }], tv: ['TVApp', 'tv-screen'] };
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
    if (views.tablet && views.tablet.inst && window.fmShape) { const sh = window.fmShape(W <= 900 ? tw : 1180, W <= 900 ? th : 820); if (views.tablet.inst.state.shapeW !== sh.shapeW || views.tablet.inst.state.shapeH !== sh.shapeH) views.tablet.inst.setState(sh); }
    const tv = document.getElementById('tv-screen');
    const ts = Math.min(W / 1920, H / 1080);
    tv.style.transform = 'translate(' + (W - 1920 * ts) / 2 + 'px,' + (H - 1080 * ts) / 2 + 'px) scale(' + ts + ')';
    const of = document.getElementById('onb-frame'); const onb = document.getElementById('view-onboard');
    if (onb.classList.contains('tab-size')) { const s3 = Math.min(1, (W - 40) / 1204, (H - 70) / 844); of.style.transform = 'translate(-50%, -50%) scale(' + s3 + ')'; } else if (onb.classList.contains('tv-size')) { const s2 = Math.min((W - 40) / 1940, (H - 40) / 1100); of.style.transform = 'translate(-50%, -50%) scale(' + s2 + ')'; } else if (onb.classList.contains('phone-size')) { const os = small ? Math.min(W / 410, H / 864) : Math.min(1, (H - 40) / 864, (W - 40) / 410); of.style.transform = 'translate(-50%, -50%) scale(' + os + ')'; } else of.style.transform = '';
  };
  document.querySelectorAll('.onb-size button').forEach((b) => b.addEventListener('click', () => {
    const ph = b.dataset.sz === 'phone'; const v = document.getElementById('view-onboard'); v.classList.toggle('phone-size', ph); v.classList.toggle('tv-size', b.dataset.sz === 'tv'); v.classList.toggle('tab-size', b.dataset.sz === 'tablet');
    document.querySelectorAll('.onb-size button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); fit();
  }));

  const show = (name) => {
    if (!views.hasOwnProperty(name)) name = 'onboard';
    current = name;
    for (const k in views) document.getElementById('view-' + k).classList.toggle('on', k === name);
    document.querySelectorAll('.seg a').forEach((a) => a.setAttribute('aria-current', a.dataset.view === name ? 'page' : 'false'));
    if (name === 'onboard') { if (!views.onboard) views.onboard = FMOnboard.mount(document.getElementById('onb-frame')); else views.onboard.restart(); document.querySelector('#view-onboard .ob').focus({ preventScroll: true }); }
    else if (!views[name]) { const [cls, id, props] = appFor[name]; views[name] = cls === 'Adaptive' ? window.fmAdaptive.start() : FM.mount(cls, document.getElementById(id), props); }
    if (name === 'desktop') window.fmAdaptive.fit();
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

// Mockup only: keep the app below the review controls however many rows they wrap to.
{ const fit = () => { const c = document.querySelector('.mk-ctl'); const st = document.querySelectorAll('.stage'); if (c) st.forEach((x) => (x.style.top = Math.ceil(c.getBoundingClientRect().bottom + 1) + 'px')); }; window.addEventListener('resize', fit); setTimeout(fit, 0); setTimeout(fit, 500); }
/* Mockup only, for reviewing: try the app in different situations (library size,
   connected services, listening history). Not part of the app. */
{
  const SVC = { none: ['server'], free: ['server', 'jamendo', 'bandcamp'], radio: ['server', 'radio'], all: ['server', 'jamendo', 'bandcamp', 'radio', 'spotify'] };
  const cur = { libSize: 'many', svcMode: 'all', histMode: 'some', netMode: 'online', plugMode: 'catalog', svcScale: 'few' };
  const PLUGS = { catalog: {}, examples: { jam: { inst: true, on: true }, scf: { inst: true, on: true }, aud: { inst: true, on: true }, ccm: { inst: true, on: true } },
    broken: { jam: { inst: true, on: true }, scf: { inst: true, on: true }, aud: { inst: true, on: true, crash: 3 }, ccm: { inst: true, on: true }, ia: { crash: 3 } }, none: Object.fromEntries(PLUG_ALL.map((p) => [p.id, { inst: false, on: false }])) };
  window.__fmSetNet = (v) => { cur.netMode = v; apply(); };
  const apply = () => {
    window.__fmLibSize = cur.libSize;
    (window.__fmApps || []).forEach((a) => { try { a.setState({ libSize: cur.libSize, svcScale: cur.svcScale, svcMode: cur.svcMode, histMode: cur.histMode, netMode: cur.netMode, tOffline: cur.netMode === 'offline', svcAdded: SVC[cur.svcMode].slice(), lFilter: 'all', plugs: JSON.parse(JSON.stringify(PLUGS[cur.plugMode])), plugTimeout: cur.plugMode === 'broken' ? { scf: true } : {}, ...(a.state && a.state.servers ? { servers: a.state.servers.map((x) => { const st0 = x.st0 || x.st; return { ...x, st0, st: cur.netMode === 'server' || (cur.netMode === 'main' && x.main) ? 'bad' : st0 }; }) } : {}) }); } catch (e) {} });
    document.querySelectorAll('.mk-ctl [data-key]').forEach((g) => g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === cur[g.dataset.key] ? 'true' : 'false')));
  };
  document.querySelectorAll('.mk-ctl [data-key]').forEach((g) => g.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { if (g.dataset.key === 'updMock') { (window.__fmApps || []).forEach((a) => { try { if (a.state && 'updDlg' in a.state) a.setState({ updDlg: 'avail', updSt: 'avail', ver: '0.9.0' }); } catch (e) {} }); return; } cur[g.dataset.key] = b.dataset.v; apply(); })));
  apply();
}
