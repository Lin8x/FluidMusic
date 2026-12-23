// The Now playing visuals: Auto draws the instruments in the song (see
// InstrumentVisual); Waves, Bars, Pulse and Orbit are from the mockup.
// They follow the real audio through a Web Audio AnalyserNode when the
// browser allows it, and otherwise move to a steady beat (the mockup's
// animation). Calm motion and the system's reduce-motion setting turn them off.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { audioAnalyser } from '../lib/player';
import { Envelope, reactGain, shape } from '../lib/reactivity';
import { settings, type Settings } from '../lib/store';
import { InstrumentVisual } from './InstrumentVisual';

const reduceQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

function useReducedMotion(): boolean {
  const [r, setR] = useState(!!reduceQuery?.matches);
  useEffect(() => {
    if (!reduceQuery) return;
    const f = (e: MediaQueryListEvent) => setR(e.matches);
    reduceQuery.addEventListener('change', f);
    return () => reduceQuery.removeEventListener('change', f);
  }, []);
  return r;
}

/** Whether visuals may move at all. */
export function useMotionAllowed(): boolean {
  const reduce = useReducedMotion();
  return !reduce && !settings.value.calm;
}

/** A sine wave across 2400×200 for the Waves visual. */
function wave(period: number, amp: number, phase: number, mid = 100): string {
  const pts: string[] = [];
  for (let x = 0; x <= 2400; x += 20) pts.push(`${x},${(mid + amp * Math.sin((2 * Math.PI * x) / period + phase)).toFixed(1)}`);
  return 'M' + pts.join(' L');
}

const WAVES = [
  { d: wave(600, 60, 0), cls: 'w1', speed: 1 },
  { d: wave(600, 40, Math.PI / 2, 100), cls: 'w2', speed: 1.6 },
  { d: wave(300, 25, 0.5), cls: 'w3', speed: 0.7 },
];

const BARS = 40;
/** Deterministic resting heights and offsets for the beat bars (like the mockup). */
const barShape = Array.from({ length: BARS }, (_, i) => {
  const h = Math.abs(Math.imul(i + 7, 2654435761)) >>> 0;
  return { h: 30 + (h % 70), d: -((h % 1000) / 1000) * 1.2, o: 0.55 + (h % 45) / 100 };
});
const DOTS = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * Math.PI * 2;
  return { x: 50 + 38 * Math.cos(a), y: 50 + 38 * Math.sin(a), s: 6 + (i % 3) * 4 };
});

/** Log-spaced frequency bins for each bar (skipping the DC bin). */
function barBins(bins: number, n: number): [number, number][] {
  const top = Math.max(8, Math.floor(bins * 0.75));
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(Math.pow(top, i / n));
    const b = Math.max(a + 1, Math.floor(Math.pow(top, (i + 1) / n)));
    out.push([Math.max(1, a), Math.min(bins, b)]);
  }
  return out;
}

/** What Auto draws from: the song, and the colours to draw it in (four, from its cover or the theme). */
export interface VisualSong {
  id: string;
  genre?: string | null;
  colors: string[];
  light: boolean;
}

export function Visualiser({ style, playing, song, bpm = 100 }: { style: Settings['visual']; playing: boolean; song: VisualSong; bpm?: number }) {
  const motion = useMotionAllowed();
  const root = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const on = style !== 'Off' && motion;
  const auto = style === 'Auto';
  const gain = reactGain(settings.value.visualReact);

  useEffect(() => {
    if (!on || auto || !playing || gain === 0) {
      setLive(false);
      return;
    }
    let an: AnalyserNode | null = null;
    let data = new Uint8Array(0);
    let ranges: [number, number][] = [];
    const lvEnv = new Envelope();
    const bassEnv = new Envelope();
    const barEnv = Array.from({ length: BARS }, () => new Envelope(0.12));
    let raf = 0;
    let silent = 0;
    let isLive = false;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      // The browser only lets audio be measured after a click; keep asking until it does.
      if (!an) {
        an = audioAnalyser();
        if (!an) return;
        data = new Uint8Array(an.frequencyBinCount);
        ranges = barBins(data.length, BARS);
      }
      an.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 1; i < data.length; i++) sum += data[i];
      // No signal for a few seconds (silence, or the browser won't share levels): beat instead.
      if (sum === 0) {
        if (++silent > 180 && isLive) {
          isLive = false;
          setLive(false);
        }
        return;
      }
      silent = 0;
      if (!isLive) {
        isLive = true;
        setLive(true);
      }
      const el = root.current;
      if (!el) return;
      let bass = 0;
      for (let i = 1; i <= 6; i++) bass += data[i];
      bass /= 6 * 255;
      const level = sum / ((data.length - 1) * 255);
      el.style.setProperty('--lv', shape(lvEnv.next(level, dt), gain).toFixed(3));
      el.style.setProperty('--bass', shape(bassEnv.next(bass, dt), gain).toFixed(3));
      if (style === 'Bars') {
        const bars = el.querySelectorAll<HTMLElement>('.vis-bar');
        bars.forEach((b, i) => {
          const [x, y] = ranges[i];
          let v = 0;
          for (let k = x; k < y; k++) v += data[k];
          // Low bins are always loud: tilt so the bars use the whole width.
          v = (v / ((y - x) * 255)) * (0.7 + (0.6 * i) / BARS);
          // Half how loud this part is, half how it moves against its own recent range.
          const n = 0.5 * Math.min(1, v) + 0.5 * barEnv[i].next(v, dt);
          b.style.transform = `scaleY(${(0.06 + 0.94 * shape(n, gain)).toFixed(3)})`;
        });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      root.current?.querySelectorAll<HTMLElement>('.vis-bar').forEach((b) => (b.style.transform = ''));
    };
  }, [on, playing, style, gain]);

  const beat = 60 / Math.max(50, Math.min(200, bpm));
  const vars = useMemo(
    () => ({ '--dur': `${beat.toFixed(3)}s`, '--wdur': `${(beat * 8).toFixed(2)}s`, '--odur': `${(beat * 16).toFixed(2)}s` }),
    [beat],
  );
  if (!on) return null;
  if (auto) {
    return (
      <div class="vis" aria-hidden="true" data-style="Auto">
        <InstrumentVisual song={song.id} genre={song.genre} playing={playing} colors={song.colors} light={song.light} gain={gain} bpm={bpm} />
      </div>
    );
  }
  const mode = live && playing ? 'live' : 'beat';
  return (
    <div ref={root} class={`vis ${mode}${playing ? '' : ' paused'}`} style={vars} aria-hidden="true" data-style={style}>
      {style === 'Bars' && (
        <div class="vis-bars">
          {barShape.map((b) => (
            <span class="vis-bar" style={{ height: `${b.h}%`, opacity: b.o, animationDelay: `${b.d.toFixed(2)}s` }} />
          ))}
        </div>
      )}
      {style === 'Waves' && (
        <div class="vis-waves">
          {WAVES.map((w) => (
            <svg viewBox="0 0 2400 200" preserveAspectRatio="none" class={w.cls} style={{ animationDuration: `calc(var(--wdur) * ${w.speed})` }}>
              <path d={w.d} fill="none" vector-effect="non-scaling-stroke" />
            </svg>
          ))}
        </div>
      )}
      {style === 'Pulse' && (
        <>
          {[0, 1, 2, 3].map((i) => (
            <span class="vis-ring" style={{ animationDelay: `${(-i * beat).toFixed(2)}s` }} />
          ))}
          <span class="vis-core" />
        </>
      )}
      {style === 'Orbit' && (
        <div class="vis-orbit">
          <div class="vis-spin">
            {DOTS.map((d) => (
              <span class="vis-dot" style={{ left: `${d.x.toFixed(1)}%`, top: `${d.y.toFixed(1)}%`, width: `${d.s}px`, height: `${d.s}px` }} />
            ))}
          </div>
          <span class="vis-loop" />
        </div>
      )}
    </div>
  );
}
