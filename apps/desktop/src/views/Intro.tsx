// The first-run intro: six short animated scenes, story-style. Everything is
// drawn here (CSS, SVG and a canvas), with made-up songs and no real artwork.
// It plays once; "Skip" or the last scene's button goes on to setup.

import { useEffect, useRef, useState } from 'preact/hooks';
import { loadJson, saveJson } from '../lib/storage';

const SCENE_MS = 6000;

/** Colours of the flowing background, per scene. */
const PALETTES: [string, string, string][] = [
  ['#5e5ce6', '#ff2d55', '#0a84ff'], // hero
  ['#ff2d55', '#ff9f0a', '#bf5af2'], // now playing
  ['#bf5af2', '#5e5ce6', '#ff2d55'], // themes
  ['#ff9f0a', '#ff375f', '#ffd60a'], // radio
  ['#64d2ff', '#bf5af2', '#30d158'], // discover
  ['#0a84ff', '#64d2ff', '#30d158'], // everywhere
  ['#30d158', '#64d2ff', '#0a84ff'], // offline
  ['#30d158', '#5e5ce6', '#0a84ff'], // private
  ['#0a84ff', '#5e5ce6', '#64d2ff'], // backups
  ['#bf5af2', '#ff375f', '#ff9f0a'], // bring
  ['#ff9f0a', '#5e5ce6', '#30d158'], // server
  ['#5e5ce6', '#64d2ff', '#ff2d55'], // ready
];

export const introSeen = () => loadJson<boolean>('fm.introSeen', false);
export const markIntroSeen = (v = true) => saveJson('fm.introSeen', v);

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Intro({ onDone }: { onDone: () => void }) {
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const still = useRef(reduced()).current;
  const last = SCENES.length - 1;
  const finish = () => {
    markIntroSeen();
    onDone();
  };
  const go = (i: number) => setAt(Math.max(0, Math.min(last, i)));

  // Moves on by itself (not on the last scene, not while held, not with reduced motion).
  useEffect(() => {
    if (still || paused || at === last) return;
    const t = setTimeout(() => setAt((x) => Math.min(last, x + 1)), SCENE_MS);
    return () => clearTimeout(t);
  }, [at, paused]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(at + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(at - 1);
      else if (e.key === 'Escape') finish();
      else if (e.key === 'Enter' && at === last) finish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [at]);

  // Swipe and tap: right side goes on, left side goes back, holding pauses.
  const down = useRef<{ x: number; t: number } | null>(null);
  const onDown = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    down.current = { x: e.clientX, t: Date.now() };
    setPaused(true);
  };
  const onUp = (e: PointerEvent) => {
    setPaused(false);
    const d = down.current;
    down.current = null;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 50) go(at + (dx < 0 ? 1 : -1));
    else if (Date.now() - d.t < 300) go(at + (e.clientX > window.innerWidth * 0.35 ? 1 : -1));
  };

  const Scene = SCENES[at];
  return (
    <div
      class={`intro${still ? ' still' : ''}`}
      role="dialog"
      aria-label="Welcome to FluidMusic"
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={() => setPaused(false)}
    >
      <Liquid palette={PALETTES[at]} still={still} />
      <div class="intro-grain" aria-hidden="true" />
      <div class="intro-bars" aria-hidden="true">
        {SCENES.map((_, i) => (
          <span class={i < at ? 'done' : i === at ? 'now' : ''}>
            <i style={i === at && !still ? { animationDuration: `${SCENE_MS}ms`, animationPlayState: paused ? 'paused' : 'running' } : undefined} />
          </span>
        ))}
      </div>
      {at < last && (
        <button class="b intro-skip" onClick={finish}>
          Skip
        </button>
      )}
      <div class="intro-stage" key={at} aria-live="polite">
        <Scene onDone={finish} />
      </div>
      <div class="intro-nav">
        <button class="b intro-arrow" aria-label="Back" disabled={at === 0} onClick={() => go(at - 1)}>
          ‹
        </button>
        <span class="intro-count">
          {at + 1} / {SCENES.length}
        </span>
        <button class="b intro-arrow" aria-label="Next" disabled={at === last} onClick={() => go(at + 1)}>
          ›
        </button>
      </div>
    </div>
  );
}

// ---------- the flowing background ----------

function Liquid({ palette, still }: { palette: [string, string, string]; still: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const colours = useRef(palette);
  colours.current = palette;
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    let raf = 0;
    let mx = 0.5;
    let my = 0.5;
    const shown = palette.map((c) => hex(c));
    const blobs = Array.from({ length: 6 }, (_, i) => ({ k: i % 3, s: 0.6 + i * 0.13, p: i * 1.7, r: 0.32 + (i % 3) * 0.08 }));
    const size = () => {
      cv.width = Math.round(cv.clientWidth / 3);
      cv.height = Math.round(cv.clientHeight / 3);
    };
    const move = (e: PointerEvent) => {
      mx = e.clientX / window.innerWidth;
      my = e.clientY / window.innerHeight;
    };
    size();
    window.addEventListener('resize', size);
    window.addEventListener('pointermove', move);
    const draw = (now: number) => {
      const t = now / 1000;
      const w = cv.width;
      const h = cv.height;
      // Ease the colours towards this scene's palette.
      colours.current.forEach((c, i) => {
        const to = hex(c);
        shown[i] = shown[i].map((v, j) => v + (to[j] - v) * 0.04) as [number, number, number];
      });
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#07070c';
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (const b of blobs) {
        const x = (0.5 + 0.34 * Math.sin(t * 0.21 * b.s + b.p) + (mx - 0.5) * 0.12) * w;
        const y = (0.5 + 0.3 * Math.cos(t * 0.17 * b.s + b.p * 1.3) + (my - 0.5) * 0.12) * h;
        const r = (b.r + 0.05 * Math.sin(t * 0.5 + b.p)) * Math.max(w, h);
        const [cr, cg, cb] = shown[b.k];
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, `rgba(${cr | 0},${cg | 0},${cb | 0},0.42)`);
        g.addColorStop(1, `rgba(${cr | 0},${cg | 0},${cb | 0},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', size);
      window.removeEventListener('pointermove', move);
    };
  }, []);
  return <canvas ref={ref} class="intro-liquid" aria-hidden="true" />;
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------- scenes ----------

type SceneProps = { onDone: () => void };

function Copy({ kicker, title, sub }: { kicker: string; title: string; sub: string }) {
  return (
    <div class="intro-copy">
      <div class="intro-kicker">{kicker}</div>
      <h1 class="intro-title">{title}</h1>
      <p class="intro-sub">{sub}</p>
    </div>
  );
}

/** A pseudo-random but steady number for animation timing. */
const rnd = (i: number) => {
  const x = Math.sin(i * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

function Hero(_: SceneProps) {
  const word = 'FluidMusic';
  return (
    <div class="sc sc-hero">
      <div class="iring" aria-hidden="true">
        {Array.from({ length: 72 }, (_, i) => (
          <span style={{ transform: `rotate(${i * 5}deg)`, animationDelay: `${-rnd(i) * 1.6}s`, animationDuration: `${0.9 + rnd(i + 99) * 0.9}s` }} />
        ))}
        <div class="iring-core" />
      </div>
      <h1 class="hero-word" aria-label={word}>
        {[...word].map((ch, i) => (
          <span style={{ animationDelay: `${0.25 + i * 0.06}s` }}>{ch}</span>
        ))}
      </h1>
      <p class="intro-sub hero-tag">Every song you own, alive on every screen.</p>
      <div class="hero-chips">
        {['No account', 'No ads', 'No tracking', 'Free and open source'].map((c, i) => (
          <span style={{ animationDelay: `${1.3 + i * 0.12}s` }}>{c}</span>
        ))}
      </div>
    </div>
  );
}

const LYRICS = ['The city hums in silver light', 'We drift along the midnight tide', 'Every echo finds its way back home', 'Turn it up, and let it glow'];

function NowPlaying(_: SceneProps) {
  const [line, setLine] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setLine((l) => (l + 1) % LYRICS.length), 1400);
    return () => clearInterval(t);
  }, []);
  return (
    <div class="sc sc-split">
      <div class="inp-card">
        <div class="inp-disc">
          <div class="inp-art" />
          <div class="inp-hole" />
        </div>
        <div class="inp-meta">
          <b>Midnight Tide</b>
          <span>The Paper Lanterns</span>
        </div>
        <div class="inp-progress">
          <i />
        </div>
        <div class="inp-viz" aria-hidden="true">
          {Array.from({ length: 28 }, (_, i) => (
            <span style={{ animationDelay: `${-rnd(i + 7) * 1.2}s`, animationDuration: `${0.6 + rnd(i + 3) * 0.7}s` }} />
          ))}
        </div>
        <div class="inp-lyrics">
          {LYRICS.map((l, i) => (
            <p class={i === line ? 'on' : i < line ? 'past' : ''}>{l}</p>
          ))}
        </div>
      </div>
      <Copy
        kicker="Beautiful playback"
        title="Music that moves."
        sub="Gapless and crossfade, live lyrics, visualisers, lossless FLAC and volume levelling. Your library, the way it should sound."
      />
    </div>
  );
}

function Everywhere(_: SceneProps) {
  return (
    <div class="sc sc-split rev">
      <svg class="idev" viewBox="0 0 520 300" aria-hidden="true">
        <defs>
          <linearGradient id="fm-int-g" x1="0" x2="1">
            <stop offset="0" stop-color="#64d2ff" />
            <stop offset="1" stop-color="#30d158" />
          </linearGradient>
        </defs>
        {/* phone, laptop, TV */}
        <rect class="draw" x="20" y="120" width="70" height="130" rx="12" />
        <rect class="draw d2" x="160" y="150" width="170" height="105" rx="8" />
        <path class="draw d2" d="M140 262 h210 l-14 12 h-182 z" />
        <rect class="draw d3" x="370" y="40" width="135" height="85" rx="6" />
        <path class="draw d3" d="M425 125 v20 M405 148 h40" />
        <path id="fm-int-path" class="flow" d="M55 185 C 120 60, 200 60, 245 200 S 400 40, 437 82" />
        <circle class="orb" r="9">
          <animateMotion dur="3.2s" repeatCount="indefinite" rotate="auto">
            <mpath href="#fm-int-path" />
          </animateMotion>
        </circle>
        <text x="55" y="285" class="idev-l">Phone</text>
        <text x="245" y="296" class="idev-l">Computer</text>
        <text x="437" y="20" class="idev-l">TV</text>
      </svg>
      <Copy
        kicker="Everywhere"
        title="Start here. Finish anywhere."
        sub="Windows, Mac, Linux, Android, Android TV, iPhone and the web. Hand a song from one screen to another with Play on. No server needed: your music can live right on your device."
      />
    </div>
  );
}

const PLAIN = ['Late night drive', 'Sunday coffee', 'Gym mix 2026', 'Songs for rain'];
const GLYPHS = 'ABCDEF0123456789abcdef+/=';

function Private(_: SceneProps) {
  const [locked, setLocked] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const a = setInterval(() => setTick((t) => t + 1), 60);
    let b: ReturnType<typeof setInterval> | undefined;
    const c = setTimeout(() => {
      setLocked(1);
      b = setInterval(() => setLocked((n) => Math.min(PLAIN.length, n + 1)), 650);
    }, 900);
    return () => {
      clearInterval(a);
      clearInterval(b);
      clearTimeout(c);
    };
  }, []);
  const scramble = (s: string, i: number) =>
    [...s].map((c, j) => (c === ' ' ? ' ' : GLYPHS[Math.floor(rnd(i * 31 + j + tick) * GLYPHS.length)])).join('');
  return (
    <div class="sc sc-split">
      <div class="ivault">
        <div class={`ivault-lock${locked >= PLAIN.length ? ' shut' : ''}`} aria-hidden="true">
          <svg viewBox="0 0 64 64">
            <path class="shackle" d="M20 30 V20 a12 12 0 0 1 24 0 V30" />
            <rect x="12" y="28" width="40" height="30" rx="7" />
            <circle cx="32" cy="42" r="4" />
          </svg>
          <span class="ripple" />
          <span class="ripple r2" />
        </div>
        {PLAIN.map((p, i) => (
          <div class={`ivault-row${i < locked ? ' sealed' : ''}`} style={{ animationDelay: `${i * 0.1}s` }}>
            <span class="ivault-dot" />
            <code>{i < locked ? scramble(p, i) : p}</code>
          </div>
        ))}
      </div>
      <Copy
        kicker="Private by design"
        title="Yours. Only yours."
        sub="Profiles are encrypted on your device, and sync is end-to-end encrypted with X25519 and ML-KEM-768. Your server stores it but can't read it. Lock a profile with a PIN, or keep a decoy."
      />
    </div>
  );
}

const IMPORTS: [string, string][] = [
  ['Spotify', 'Sunset Boulevard Mix'],
  ['YouTube Music', 'Focus Flow'],
  ['Apple Music', 'Roadtrip ’26'],
  ['Tidal', 'Hi-fi Evenings'],
  ['Deezer', 'Throwbacks'],
];

function Bring(_: SceneProps) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const start = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start - 600) / 3200);
      setN(Math.max(0, Math.round(1248 * (1 - Math.pow(1 - Math.max(0, k), 3)))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div class="sc sc-split rev">
      <div class="iimp">
        {IMPORTS.map(([svc, name], i) => (
          <div class="iimp-row" style={{ animationDelay: `${0.2 + i * 0.35}s` }}>
            <span class="iimp-svc">{svc}</span>
            <span class="iimp-arrow">→</span>
            <span class="iimp-name">{name}</span>
            <span class="iimp-ok" style={{ animationDelay: `${0.75 + i * 0.35}s` }}>
              ✓
            </span>
          </div>
        ))}
        <div class="iimp-count">
          <b>{n.toLocaleString()}</b> songs matched to your library
        </div>
      </div>
      <Copy
        kicker="Bring everything"
        title="Your playlists come with you."
        sub="Import playlists and likes from Spotify, YouTube Music, Apple Music, Tidal, Deezer or any playlist file. FluidMusic matches every song to your own music."
      />
    </div>
  );
}


const THEMES = ['#5e5ce6', '#ff2d55', '#30d158', '#ff9f0a', '#0a84ff', '#bf5af2'];
const VISUALS = ['Bars', 'Waves', 'Orbit'];

function Themes(_: SceneProps) {
  const [k, setK] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setK((x) => x + 1), 1500);
    return () => clearInterval(t);
  }, []);
  const accent = THEMES[k % THEMES.length];
  const mode = VISUALS[k % VISUALS.length];
  return (
    <div class="sc sc-split">
      <div class="th-card" style={{ '--acc': accent } as Record<string, string>}>
        <div class="th-top">
          {THEMES.map((c, i) => (
            <span class={i === k % THEMES.length ? 'on' : ''} style={{ background: c }} />
          ))}
        </div>
        <div class={`th-viz th-${mode.toLowerCase()}`} aria-hidden="true">
          {Array.from({ length: 24 }, (_, i) => (
            <span style={{ '--i': i, animationDelay: `${-rnd(i + 40) * 1.2}s`, animationDuration: `${0.6 + rnd(i + 41) * 0.7}s` } as Record<string, string | number>} />
          ))}
        </div>
        <div class="th-modes">
          {VISUALS.map((v) => (
            <span class={v === mode ? 'on' : ''}>{v}</span>
          ))}
        </div>
        <div class="th-rows">
          {['Light', 'Dark', 'Calm mode'].map((r, i) => (
            <div>
              <span>{r}</span>
              <i class={i === k % 3 ? 'on' : ''} />
            </div>
          ))}
        </div>
      </div>
      <Copy
        kicker="Make it yours"
        title="Your colours. Your vibe."
        sub="Themes in any colour, light and dark, calm mode, and visualisers that dance to every song. Each profile keeps its own look."
      />
    </div>
  );
}

const STATIONS = ['Lo-fi Lighthouse', 'Jazz After Dark', 'Morning Coastline', 'Synthwave Avenue', 'Classical Hour'];

function Radio(_: SceneProps) {
  const [k, setK] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setK((x) => x + 1), 1200);
    return () => clearInterval(t);
  }, []);
  return (
    <div class="sc sc-split rev">
      <div class="rd">
        <div class="rd-dial">
          <div class="rd-scale">
            {Array.from({ length: 41 }, (_, i) => (
              <i class={i % 5 === 0 ? 'big' : ''} />
            ))}
          </div>
          <div class="rd-needle" style={{ left: `${10 + ((k * 37) % 80)}%` }} />
        </div>
        <div class="rd-now">
          <span class="rd-live">LIVE</span>
          <b key={k}>{STATIONS[k % STATIONS.length]}</b>
        </div>
        <div class="rd-pods">
          {['Tiny Science', 'The Night Kitchen', 'Long Walks', 'Signal & Noise'].map((p, i) => (
            <div class="rd-pod" style={{ animationDelay: `${0.3 + i * 0.15}s`, '--h': `${(i * 70 + 200) % 360}` } as Record<string, string>}>
              <span>{p}</span>
            </div>
          ))}
        </div>
      </div>
      <Copy
        kicker="Radio and podcasts"
        title="Thousands of stations. Every podcast."
        sub="Tune in to free radio from around the world, follow podcasts, pick up episodes where you left off, and play them faster. All through your own server."
      />
    </div>
  );
}

const FINDS = ['Field Recordings, 1962', 'Late Night Organ Jams', 'Coastal Folk Sessions', 'Lost Tapes Vol. 3', 'Midnight Piano Études'];

function Discover(_: SceneProps) {
  return (
    <div class="sc sc-split">
      <div class="dc">
        {FINDS.map((f, i) => (
          <div class="dc-card" style={{ '--r': `${(i - 2) * 9}deg`, '--x': `${(i - 2) * 46}px`, animationDelay: `${0.2 + i * 0.12}s`, '--h': `${(i * 57 + 180) % 360}` } as Record<string, string>}>
            <div class="dc-art" />
            <span>{f}</span>
          </div>
        ))}
        <div class="dc-spark" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <i style={{ left: `${rnd(i + 70) * 100}%`, top: `${rnd(i + 90) * 100}%`, animationDelay: `${rnd(i + 5) * 2}s` }} />
          ))}
        </div>
      </div>
      <Copy
        kicker="Discover"
        title="Find your next favourite."
        sub="Suggestions woven into your queue from free, legal music on the Internet Archive, tuned to what you love. Turn it up, down, or off."
      />
    </div>
  );
}

function Offline(_: SceneProps) {
  return (
    <div class="sc sc-split rev">
      <div class="of">
        <div class="of-badge">
          <span>✈</span> Offline
        </div>
        {['Midnight Tide', 'Paper Planes', 'Northern Lights', 'Golden Hour'].map((t, i) => (
          <div class="of-row" style={{ animationDelay: `${0.15 + i * 0.12}s` }}>
            <svg viewBox="0 0 36 36" class="of-ring">
              <circle cx="18" cy="18" r="15" />
              <circle cx="18" cy="18" r="15" class="fill" style={{ animationDelay: `${0.5 + i * 0.45}s` }} />
            </svg>
            <span>{t}</span>
            <em style={{ animationDelay: `${1.6 + i * 0.45}s` }}>Downloaded</em>
          </div>
        ))}
      </div>
      <Copy
        kicker="Offline"
        title="No signal? No problem."
        sub="Download albums and playlists in full quality and they play anywhere: on a plane, underground, or off the grid. Your library opens offline too."
      />
    </div>
  );
}

function Backups(_: SceneProps) {
  return (
    <div class="sc sc-split">
      <div class="bk">
        <div class="bk-line" />
        {['Today, 03:00', 'Yesterday', 'Last week', 'Last month'].map((d, i) => (
          <div class="bk-snap" style={{ animationDelay: `${0.2 + i * 0.2}s` }}>
            <span class="bk-dot" />
            <b>{d}</b>
            <span class="bk-tag">Encrypted</span>
          </div>
        ))}
        <div class="bk-targets">
          {['Folder', 'S3', 'WebDAV', 'SFTP', 'File'].map((t, i) => (
            <span style={{ animationDelay: `${1.1 + i * 0.1}s` }}>{t}</span>
          ))}
        </div>
      </div>
      <Copy
        kicker="Backups"
        title="Never lose a playlist."
        sub="Automatic, encrypted backups on a schedule, kept daily, weekly and monthly. Save them to a folder, S3, WebDAV, SFTP or a file, and restore in one tap."
      />
    </div>
  );
}

function Server(_: SceneProps) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((x) => x + 1), 900);
    return () => clearInterval(t);
  }, []);
  return (
    <div class="sc sc-split rev">
      <div class="sv">
        <div class="sv-term">
          <div class="sv-dots">
            <i />
            <i />
            <i />
          </div>
          <code class="sv-l" style={{ animationDelay: '0.2s' }}>$ docker compose up -d</code>
          <code class="sv-l ok" style={{ animationDelay: '0.9s' }}>✓ fluidmusic is running</code>
          <code class="sv-l" style={{ animationDelay: '1.4s' }}>✓ 12,480 songs · 3 people · 5 devices</code>
        </div>
        <div class="sv-stats">
          {[
            ['Listening now', String(2 + (n % 3))],
            ['Updates', 'Automatic'],
            ['Your data', 'Yours'],
          ].map(([k, v], i) => (
            <div style={{ animationDelay: `${1.8 + i * 0.15}s` }}>
              <span>{k}</span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
      <Copy
        kicker="Your own server, if you want one"
        title="Share it with everyone at home."
        sub="Run the FluidMusic server on a NAS, a Raspberry Pi or any computer. Separate people and profiles, tag editing, artwork, live updates and backups. Optional, never required."
      />
    </div>
  );
}

function Ready({ onDone }: SceneProps) {
  return (
    <div class="sc sc-ready">
      <div class="ready-orbit" aria-hidden="true">
        {['Lyrics', 'Radio', 'Podcasts', 'Videos', 'Offline', 'Backups', 'Play on', 'Visualisers'].map((f, i) => (
          <span style={{ '--a': `${i * 45}deg`, animationDelay: `${i * 0.08}s` } as Record<string, string>}>{f}</span>
        ))}
      </div>
      <h1 class="intro-title big">Let’s make it yours.</h1>
      <p class="intro-sub">Set up a profile in under a minute.</p>
      <button class="b ready-go" onClick={onDone} autoFocus>
        Get started
      </button>
    </div>
  );
}

const SCENES = [Hero, NowPlaying, Themes, Radio, Discover, Everywhere, Offline, Private, Backups, Bring, Server, Ready];
