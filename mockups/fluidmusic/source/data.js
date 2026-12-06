const B = {salt:'/_blob/c386e99833591755dc60b3e57d74ede4',paper:'/_blob/25400d31a005cb56b295c053699e6dbb',quiet:'/_blob/8d8cfd004ff05aa172d69c9280e91d4e',juniper:'/_blob/3ba0b11ac9cf94a0df02157143641846',brandt:'/_blob/dff1a00ba8caa163ead0ca0b6e070663',neon:'/_blob/d4e9843d338e48ae833f3a1f5d776f4c',glass:'/_blob/736fe5c4834650f9b04c3b06c2d76505',liked:'/_blob/20f5607d26b9fc310c56f3d70a397144',late:'/_blob/612324b8718c2cfcf5a038ed77b70c8d',focus:'/_blob/cfd810c1b5fe325add154b33a77df464',repeat:'/_blob/7dd33800be4f395cfffd6082b36f98f1',radio:'/_blob/9ef114123a84d0246c27cee9b33cb457',libradio:'/_blob/3ee19fcccd2084831ef1ef6f057ffad6',vUnder:'/_blob/2ed97cd24f32c62098744f6875d1c57c',
a_harbor:'/_blob/dbb6e6fa779bb021b5043dadf24a7205',a_mira:'/_blob/3019e3e0a3bae1ebc12776d7a67444e5',alt_neon:'/_blob/36acfdae1ed6dcce01926a6aa4388b1c',alt_salt1:'/_blob/acf6985de7b3e4dc1411a38b77ac1da7',alt_salt2:'/_blob/3342565f312d08ee647c2bff2fb1e5b0',r_classic:'/_blob/a7c784737c8315c4f12231572786ea02',r_harbor:'/_blob/4d615c19c2dfac4bfc0ea9d0b216f817',r_lofi:'/_blob/d752f6cf9a5f104e59d22cfe2f2ce673',r_talk:'/_blob/837fba06ed73c2c1f49574c64a3de1f1',r_world:'/_blob/b25c072771772985a970572c90f03a7b',x_drift:'/_blob/bb61d631d970714760c449e3a8d8e1dd',x_ferry:'/_blob/25cfbd15ad438d859fb70e5bd975171e',x_lantern:'/_blob/54ac5b52cd9659bcf0eabd659dc052a9',x_moss:'/_blob/010d04e187726f01a4a73ec157ea90b3',x_static:'/_blob/130b3ddcbd3bee6facafbf37ff0b98be',x_sundial:'/_blob/cc76eef3344d87bb4d722b9a4843cd85',x_tape:'/_blob/03fd6336edd140dc06ead33e1057d261',x_tidal:'/_blob/195d517c073a5a249e624fa0dbffe180',p_signal:'images/p_signal.jpg',p_liner:'images/p_liner.jpg',p_open:'images/p_open.jpg',p_slow:'images/p_slow.jpg',s_kexp:'images/s_kexp.jpg',s_paradise:'images/s_paradise.jpg',s_groove:'images/s_groove.jpg',s_fip:'images/s_fip.jpg'};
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
  {id:'fluid',n:'Fluid',c:{accent:'#5E5CE6',bg:'#141416',side:'#1B1B1F',card:'#1F1F23',bar:'#1C1C20',ink:'#F5F5F7',muted:'#98989F'}},
  {id:'midnight',n:'Midnight',c:{accent:'#0A84FF',bg:'#050507',side:'#0D0D11',card:'#15151B',bar:'#0F0F14',ink:'#F5F5F7',muted:'#9A9AA6'}},
  {id:'aurora',n:'Aurora',c:{accent:'#1FA88F',bg:'#0E1715',side:'#13201D',card:'#182824',bar:'#14211E',ink:'#F1F7F5',muted:'#93A8A2'}},
  {id:'ember',n:'Ember',c:{accent:'#E0582B',bg:'#17120F',side:'#1F1814',card:'#251D18',bar:'#1E1713',ink:'#F8F3EF',muted:'#A89A90'}},
  {id:'rose',n:'Rose',c:{accent:'#D6336C',bg:'#170F13',side:'#1F141A',card:'#26181F',bar:'#1E1419',ink:'#F8F1F4',muted:'#AB959F'}},
  {id:'graphite',n:'Graphite',c:{accent:'#6E6E78',bg:'#121212',side:'#181818',card:'#1E1E1E',bar:'#191919',ink:'#F2F2F2',muted:'#A0A0A0'}}
];
const THEME_PARTS = [['accent','Accent'],['bg','Background'],['side','Sidebar and menus'],['card','Cards'],['bar','Player bar'],['ink','Text'],['muted','Secondary text']];
const VISUALS = ['Off','Waves','Bars','Pulse','Orbit'];
function fmMix(hex, to, t){const a=parseInt(hex.slice(1),16),b=parseInt(to.slice(1),16);const r=Math.round(((a>>16)&255)*(1-t)+((b>>16)&255)*t),g=Math.round(((a>>8)&255)*(1-t)+((b>>8)&255)*t),bl=Math.round((a&255)*(1-t)+(b&255)*t);return '#'+((1<<24)+(r<<16)+(g<<8)+bl).toString(16).slice(1);}
function fmThemeVars(themeId, custom){const t=(THEMES.find((x)=>x.id===themeId)||THEMES[0]).c;const c=Object.assign({},t,custom||{});
  return '--accent:'+c.accent+';--accent-ink:'+fmMix(c.accent,'#FFFFFF',.45)+';--bg:'+c.bg+';--side:'+c.side+';--panel:'+fmMix(c.bg,c.side,.5)+';--card:'+c.card+';--ctl:'+fmMix(c.card,'#FFFFFF',.05)+';--bar:'+c.bar+';--line:'+fmMix(c.card,'#FFFFFF',.06)+';--line2:'+fmMix(c.card,'#FFFFFF',.13)+';--ink:'+c.ink+';--ink2:'+fmMix(c.ink,c.muted,.45)+';--muted:'+c.muted+';';}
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
