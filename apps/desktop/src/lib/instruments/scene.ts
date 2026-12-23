// Draws the instruments that are playing, each in its own way and moving with
// its own part of the sound:
//   drums    rings thrown out on every beat, sparks on snares and hi-hats
//   bass     a slow, heavy swell along the bottom
//   guitar   six strings that are plucked and ring out
//   keys     notes that light up and rise
//   synth    a neon grid with a skyline of the sound
//   strings  wide silky ribbons
//   winds    long streams of breath
//   bells    twinkling stars
//   voice    a glowing voice line across the middle
// Same as the Android app's ui/InstrumentScene.kt.
import { Envelope, shape } from '../reactivity';
import { FAMILIES, type Family, type Mix } from './families';

/** Parts the sound is split into, low (40 Hz) to high (16 kHz). */
export const BANDS = 40;

export type RGB = [number, number, number];

export const toRgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** What's heard at one moment, each 0..1; null when there's nothing to hear. */
export interface Sound {
  bands: ArrayLike<number>;
  level: number;
  bass: number;
}

const TAU = Math.PI * 2;
const STRINGS = 6;
const KEYS = 28;
const RING_LIFE = 1.5;
const NOTE_LIFE = 2.2;
const STAR_LIFE = 1.3;
const SPARK_LIFE = 0.7;
/** Which of the cover's colours each instrument takes, so neighbours differ. */
const COLOR: Record<Family, number> = { drums: 0, bass: 1, guitar: 2, keys: 0, synth: 1, strings: 3, winds: 2, bells: 3, voice: 0 };

export class Scene {
  /** How visible each instrument is now; moves towards what's playing. */
  readonly shown: Mix = Object.fromEntries(FAMILIES.map((f) => [f, 0])) as Mix;
  private bands = new Float32Array(BANDS);
  private envs = Array.from({ length: BANDS }, () => new Envelope(0.12));
  private levelEnv = new Envelope();
  private bassEnv = new Envelope();
  private bassAvg = 0;
  /** Each band's recent average, to notice a note starting in it. */
  private usual = new Float32Array(BANDS);
  private quietUntil = new Float32Array(BANDS);
  private level = 0;
  private bass = 0;
  private t = 0;
  private flow = 0;
  private lastBeat = -10;
  private nextBeat = 0;
  private plucked = new Float32Array(STRINGS).fill(-10);
  private pluckAt = new Float32Array(STRINGS).fill(0.3);
  private rings: number[] = [];
  private notes: { key: number; at: number }[] = [];
  private stars: { x: number; y: number; at: number; big: number }[] = [];
  private sparks: { a: number; v: number; at: number }[] = [];
  private seed = 7;
  private colors: RGB[] | null = null;

  /** Whether it has settled after a pause. */
  get still(): boolean {
    return this.level < 0.01 && this.bass < 0.01 && !this.rings.length && !this.notes.length && !this.stars.length && !this.sparks.length;
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  /** Moves on by `dt` seconds. `gain` is how strongly to follow the sound (see reactivity.ts); 0 keeps a steady beat. */
  step(dt: number, playing: boolean, sound: Sound | null, mix: Mix, gain: number, bpm: number): void {
    this.t += dt;
    const t = this.t;
    for (const f of FAMILIES) this.shown[f] += (mix[f] - this.shown[f]) * Math.min(1, dt * 1.2);
    // Fast up, slower down, like a level meter.
    const follow = (cur: number, to: number) => cur + (to - cur) * Math.min(1, dt * (to > cur ? 30 : 7));
    const starts: number[] = [];
    if (playing && sound && gain > 0) {
      for (let i = 0; i < BANDS; i++) {
        const v = sound.bands[i] ?? 0;
        const n = 0.4 * v + 0.6 * this.envs[i].next(v, dt);
        // A note starts when a band jumps above its recent average.
        if (n > this.usual[i] + 0.22 && t > this.quietUntil[i]) {
          starts.push(i);
          this.quietUntil[i] = t + 0.18;
        }
        this.usual[i] += (n - this.usual[i]) * Math.min(1, dt * 5);
        this.bands[i] = follow(this.bands[i], shape(n, gain));
      }
      const bass = this.bassEnv.next(sound.bass, dt);
      if (bass > this.bassAvg + 0.25 && t - this.lastBeat > 0.26) this.beat();
      this.bassAvg += (bass - this.bassAvg) * Math.min(1, dt * 6);
      this.level = follow(this.level, shape(this.levelEnv.next(sound.level, dt), gain));
      this.bass = follow(this.bass, shape(bass, gain));
    } else if (playing) {
      // Nothing to hear: a steady beat, with a few notes on each.
      const len = 60 / Math.min(200, Math.max(50, bpm)) / 2;
      if (t >= this.nextBeat) {
        const half = Math.round(t / len) % 2 === 1;
        if (!half) this.beat();
        for (let i = 0; i < 3; i++) starts.push(Math.floor((half ? 0.45 : 0.15) * BANDS + this.random() * BANDS * 0.5));
        this.nextBeat = t + len;
      }
      for (let i = 0; i < BANDS; i++) this.bands[i] = follow(this.bands[i], 0.3 + 0.3 * Math.abs(Math.sin(t * 1.7 + i * 1.9)) * (0.5 + 0.5 * this.kick()));
      this.level = follow(this.level, 0.4 + 0.12 * Math.sin(t * 1.3));
      this.bass = follow(this.bass, 0.3 + 0.35 * this.kick());
    } else {
      for (let i = 0; i < BANDS; i++) this.bands[i] = follow(this.bands[i], 0);
      this.level = follow(this.level, 0);
      this.bass = follow(this.bass, 0);
    }
    this.flow += dt * (0.12 + 0.9 * this.level);
    for (const b of starts) this.note(b);
    this.rings = this.rings.filter((at) => t - at < RING_LIFE);
    this.notes = this.notes.filter((n) => t - n.at < NOTE_LIFE);
    this.stars = this.stars.filter((s) => t - s.at < STAR_LIFE);
    this.sparks = this.sparks.filter((s) => t - s.at < SPARK_LIFE);
  }

  private beat(): void {
    this.lastBeat = this.t;
    if (this.shown.drums > 0.05 && this.rings.length < 6) this.rings.push(this.t);
  }

  /** A note starts in a band: whichever instruments play there show it. */
  private note(band: number): void {
    const t = this.t;
    const s = this.shown;
    // Guitars live from about 80 Hz to 1.2 kHz: bands 5 to 22.
    if (s.guitar > 0.05 && band >= 5 && band <= 22) {
      const i = Math.min(STRINGS - 1, Math.floor(((band - 5) / 18) * STRINGS));
      this.plucked[i] = t;
      this.pluckAt[i] = 0.15 + 0.7 * this.random();
    }
    if (s.keys > 0.05 && band >= 4 && band <= 31 && this.notes.length < 40) this.notes.push({ key: band - 4, at: t });
    if (s.bells > 0.05 && band >= 18 && this.stars.length < 26) {
      this.stars.push({ x: 0.04 + 0.92 * this.random(), y: 0.06 + 0.6 * this.random(), at: t, big: 0.5 + this.random() });
    }
    if (s.drums > 0.05 && band >= 28 && this.sparks.length < 70) {
      const a = this.random() * TAU;
      for (let i = 0; i < 3; i++) this.sparks.push({ a: a + (this.random() - 0.5) * 0.5, v: 0.6 + 0.8 * this.random(), at: t });
    }
  }

  /** 1 on a beat, fading over about a quarter of a second. */
  private kick(): number {
    return Math.exp(-(this.t - this.lastBeat) * 7);
  }

  /** Average of the bands between two fractions of the range. */
  private avg(a: number, b: number): number {
    const x = Math.min(BANDS - 1, Math.floor(a * BANDS));
    const y = Math.max(x + 1, Math.floor(b * BANDS));
    let s = 0;
    for (let i = x; i < y; i++) s += this.bands[i];
    return s / (y - x);
  }

  /** Draws the moment. `colors` are four; a change of song blends from the last ones. */
  draw(g: CanvasRenderingContext2D, w: number, h: number, colors: RGB[], light: boolean, dt: number): void {
    const k = Math.min(1, dt * 2.5);
    this.colors = this.colors ? this.colors.map((c, i) => c.map((v, j) => v + (colors[i][j] - v) * k) as RGB) : colors.map((c) => [...c] as RGB);
    g.clearRect(0, 0, w, h);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // Light adds up on a dark page, like stage lights; on a light page it would vanish.
    g.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const u = Math.min(w, h);
    const of = (f: Family) => this.shown[f];
    if (of('synth') > 0.02) this.synth(g, w, h, u, of('synth'));
    if (of('strings') > 0.02) this.ribbons(g, w, h, of('strings'));
    if (of('bass') > 0.02) this.swell(g, w, h, of('bass'));
    if (of('winds') > 0.02) this.breath(g, w, h, u, of('winds'));
    if (of('drums') > 0.02) this.drums(g, w, h, u, of('drums'));
    if (of('keys') > 0.02) this.keys(g, w, h, of('keys'));
    if (of('guitar') > 0.02) this.guitar(g, w, h, u, of('guitar'));
    if (of('voice') > 0.02) this.voice(g, w, h, of('voice'));
    if (of('bells') > 0.02) this.bells(g, w, h, u, of('bells'));
    g.globalCompositeOperation = 'source-over';
  }

  private paint(f: Family, alpha: number, shift = 0): string {
    const [r, g, b] = this.colors![(COLOR[f] + shift) % 4];
    return `rgba(${r | 0},${g | 0},${b | 0},${Math.min(1, Math.max(0, alpha)).toFixed(3)})`;
  }

  /** A line with a soft glow around it. */
  private glow(g: CanvasRenderingContext2D, f: Family, width: number, alpha: number, shift = 0): void {
    g.strokeStyle = this.paint(f, alpha * 0.16, shift);
    g.lineWidth = width * 5;
    g.stroke();
    g.strokeStyle = this.paint(f, alpha, shift);
    g.lineWidth = width;
    g.stroke();
  }

  private ribbons(g: CanvasRenderingContext2D, w: number, h: number, on: number): void {
    for (let r = 0; r < 3; r++) {
      const e = this.avg(0.25 + r * 0.17, 0.42 + r * 0.17);
      const mid = h * (0.2 + r * 0.15);
      const amp = h * (0.05 + 0.11 * e);
      const thick = h * (0.05 + 0.1 * e);
      const p = this.flow * (1.1 + r * 0.35) * (r === 1 ? -1 : 1) + r * 2;
      const y = (x: number, off: number) => mid + amp * Math.sin(x * 4.2 + p + off) + amp * 0.5 * Math.sin(x * 9 - p * 0.7 + off * 2);
      const fill = g.createLinearGradient(0, 0, w, 0);
      fill.addColorStop(0, this.paint('strings', 0, r));
      fill.addColorStop(0.3, this.paint('strings', on * (0.16 + 0.3 * e), r));
      fill.addColorStop(0.7, this.paint('strings', on * (0.16 + 0.3 * e), r + 1));
      fill.addColorStop(1, this.paint('strings', 0, r + 1));
      g.fillStyle = fill;
      g.beginPath();
      for (let i = 0; i <= 48; i++) g.lineTo((w * i) / 48, y(i / 48, 0) - thick / 2);
      for (let i = 48; i >= 0; i--) g.lineTo((w * i) / 48, y(i / 48, 0.7) + thick * (0.5 + 0.5 * Math.sin(i / 9 + p)));
      g.fill();
      g.beginPath();
      for (let i = 0; i <= 48; i++) g.lineTo((w * i) / 48, y(i / 48, 0) - thick / 2);
      g.strokeStyle = fill;
      g.lineWidth = 2;
      g.stroke();
    }
  }

  private synth(g: CanvasRenderingContext2D, w: number, h: number, u: number, on: number): void {
    const horizon = h * 0.66;
    const deep = h - horizon;
    // The floor: lines that run towards you, faster when it's loud.
    g.lineWidth = 1.5;
    const run = (this.flow * 1.6) % 1;
    for (let i = 0; i < 9; i++) {
      const z = (i + run) / 9;
      g.strokeStyle = this.paint('synth', on * z * (0.5 + 0.4 * this.kick()));
      g.beginPath();
      g.moveTo(0, horizon + deep * z * z);
      g.lineTo(w, horizon + deep * z * z);
      g.stroke();
    }
    const fade = g.createLinearGradient(0, horizon, 0, h);
    fade.addColorStop(0, this.paint('synth', 0));
    fade.addColorStop(1, this.paint('synth', on * 0.55));
    g.strokeStyle = fade;
    g.beginPath();
    for (let i = -10; i <= 10; i++) {
      g.moveTo(w / 2 + i * w * 0.035, horizon);
      g.lineTo(w / 2 + i * w * 0.16, h);
    }
    g.stroke();
    // The skyline: the sound itself, low in the middle and high at the sides.
    const top = (i: number) => horizon - u * 0.34 * this.bands[Math.min(BANDS - 1, Math.abs(i))] ** 1.6 * (1 - Math.abs(i) / (BANDS * 1.15));
    g.beginPath();
    for (let i = -BANDS; i <= BANDS; i++) {
      const x = w / 2 + (i / BANDS) * w * 0.55;
      g.lineTo(x, top(i));
      g.lineTo(x + (w * 0.55) / BANDS, top(i));
    }
    this.glow(g, 'synth', 2, on * 0.85, 1);
    g.lineTo(w * 1.1, horizon);
    g.lineTo(-w * 0.1, horizon);
    const haze = g.createLinearGradient(0, horizon - u * 0.34, 0, horizon);
    haze.addColorStop(0, this.paint('synth', on * 0.3, 1));
    haze.addColorStop(1, this.paint('synth', 0, 1));
    g.fillStyle = haze;
    g.fill();
  }

  private swell(g: CanvasRenderingContext2D, w: number, h: number, on: number): void {
    for (let r = 0; r < 2; r++) {
      const rise = h * (0.07 + 0.2 * this.bass * (1 - r * 0.3)) * (0.5 + 0.5 * on);
      const p = this.flow * (r ? -1.7 : 1.3) + r;
      const y = (x: number) => h - rise * (0.75 + 0.25 * Math.sin(x * 5 + p) + 0.15 * Math.sin(x * 11 - p * 1.4));
      const fill = g.createLinearGradient(0, h - rise * 1.2, 0, h);
      fill.addColorStop(0, this.paint('bass', on * (0.42 - r * 0.12), r));
      fill.addColorStop(1, this.paint('bass', on * 0.1, r));
      g.fillStyle = fill;
      g.beginPath();
      g.moveTo(0, h);
      for (let i = 0; i <= 40; i++) g.lineTo((w * i) / 40, y(i / 40));
      g.lineTo(w, h);
      g.fill();
      g.beginPath();
      for (let i = 0; i <= 40; i++) g.lineTo((w * i) / 40, y(i / 40));
      g.strokeStyle = this.paint('bass', on * (0.7 - r * 0.3), r);
      g.lineWidth = 2 + 3 * this.bass;
      g.stroke();
    }
  }

  private breath(g: CanvasRenderingContext2D, w: number, h: number, u: number, on: number): void {
    const e = this.avg(0.35, 0.75);
    for (let r = 0; r < 7; r++) {
      const start = h * (0.72 - r * 0.02);
      const end = h * (0.08 + r * 0.115);
      g.beginPath();
      for (let i = 0; i <= 36; i++) {
        const x = i / 36;
        const open = x * x * (3 - 2 * x);
        g.lineTo(w * x, start + (end - start) * open + h * (0.012 + 0.04 * e) * Math.sin(x * 7 - this.flow * 4 + r) * x);
      }
      // Each stream is a long packet of air travelling along its path.
      g.setLineDash([u * (0.25 + 0.35 * e), u * (0.3 + 0.05 * r)]);
      g.lineDashOffset = -this.flow * u * (0.55 + 0.07 * r) - r * u * 0.21;
      this.glow(g, 'winds', 1.5 + 2.5 * e, on * (0.3 + 0.55 * e), r % 2);
    }
    g.setLineDash([]);
  }

  private drums(g: CanvasRenderingContext2D, w: number, h: number, u: number, on: number): void {
    const [x, y] = [w / 2, h / 2];
    const far = Math.hypot(w, h) * 0.5;
    for (const at of this.rings) {
      const p = (this.t - at) / RING_LIFE;
      const out = 1 - (1 - p) ** 2.2;
      const r = u * 0.12 + (far - u * 0.12) * out;
      const fade = (1 - p) ** 1.5 * on;
      const hit = g.createRadialGradient(x, y, r * 0.72, x, y, r);
      hit.addColorStop(0, this.paint('drums', 0));
      hit.addColorStop(1, this.paint('drums', fade * 0.3));
      g.fillStyle = hit;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
      g.strokeStyle = this.paint('drums', fade * 0.8);
      g.lineWidth = 2 + 7 * (1 - p);
      g.stroke();
    }
    for (const s of this.sparks) {
      const p = (this.t - s.at) / SPARK_LIFE;
      const r = u * (0.3 + 0.55 * s.v * (1 - (1 - p) ** 2));
      const len = u * 0.05 * (1 - p);
      g.strokeStyle = this.paint('drums', on * (1 - p), 1);
      g.lineWidth = 3 * (1 - p) + 0.5;
      g.beginPath();
      g.moveTo(x + r * Math.cos(s.a), y + r * Math.sin(s.a));
      g.lineTo(x + (r + len) * Math.cos(s.a), y + (r + len) * Math.sin(s.a));
      g.stroke();
    }
  }

  private keys(g: CanvasRenderingContext2D, w: number, h: number, on: number): void {
    const kw = w / KEYS;
    const base = h * 0.965;
    const lit = new Float32Array(KEYS);
    for (const n of this.notes) {
      const age = this.t - n.at;
      const p = age / NOTE_LIFE;
      lit[n.key] = Math.max(lit[n.key], 1 - age * 2.5);
      const y = base - h * 0.75 * p;
      const len = h * (0.05 + 0.05 * (1 - n.key / KEYS));
      const fill = g.createLinearGradient(0, y - len, 0, y + len * 0.6);
      fill.addColorStop(0, this.paint('keys', on * 0.85 * (1 - p), n.key % 3));
      fill.addColorStop(1, this.paint('keys', 0, n.key % 3));
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(n.key * kw + kw * 0.18, y - len, kw * 0.64, len * 1.6, kw * 0.2);
      g.fill();
    }
    for (let i = 0; i < KEYS; i++) {
      g.fillStyle = this.paint('keys', on * (0.14 + 0.8 * Math.max(0, lit[i])));
      g.beginPath();
      g.roundRect(i * kw + kw * 0.08, base, kw * 0.84, h * 0.05, 4);
      g.fill();
    }
  }

  private guitar(g: CanvasRenderingContext2D, w: number, h: number, u: number, on: number): void {
    for (let s = 0; s < STRINGS; s++) {
      const age = this.t - this.plucked[s];
      const ring = Math.exp(-age * 2.4);
      const amp = u * (0.004 + 0.045 * ring) * (this.level > 0.02 ? 1 : ring);
      const y0 = h * (0.26 + s * 0.085);
      const y1 = y0 - h * 0.07;
      const at = this.pluckAt[s];
      g.beginPath();
      for (let i = 0; i <= 60; i++) {
        const x = i / 60;
        // Bent most where it was plucked, spreading into a hum along the string.
        const near = Math.exp(-(((x - at) / (0.08 + age * 0.5)) ** 2));
        const hum = Math.sin(Math.PI * x) * Math.sin(Math.PI * x * (3 + s) + 0.6);
        const wob = Math.sin(this.t * (34 + s * 7)) * (near * Math.max(0, 1 - age * 1.5) + 0.55 * hum);
        g.lineTo(w * x, y0 + (y1 - y0) * x + amp * wob);
      }
      this.glow(g, 'guitar', 1.2 + (STRINGS - s) * 0.45, on * (0.28 + 0.72 * ring), s % 2);
    }
  }

  private voice(g: CanvasRenderingContext2D, w: number, h: number, on: number): void {
    const y = h * 0.5;
    // Voices sit from about 200 Hz to 4 kHz.
    const e = this.avg(0.28, 0.76);
    for (let r = 2; r >= 0; r--) {
      const side = (sign: number, i: number) => {
        const x = i / 80;
        const from = Math.abs(x - 0.5) * 2;
        const band = this.bands[Math.min(BANDS - 1, 11 + Math.floor(from * 19))];
        const hill = Math.cos((from * Math.PI) / 2) ** 1.5;
        const ripple = 0.6 + 0.4 * Math.sin(x * (16 + r * 5) + this.flow * (6 + r * 2) * (r === 1 ? -1 : 1));
        return y + sign * h * (0.012 + (0.1 + 0.06 * r) * (0.35 * e + 0.65 * band) * ripple) * hill;
      };
      const fill = g.createLinearGradient(0, 0, w, 0);
      fill.addColorStop(0, this.paint('voice', 0, r));
      fill.addColorStop(0.5, this.paint('voice', on * (0.36 - r * 0.1) * (0.45 + 0.75 * e), r));
      fill.addColorStop(1, this.paint('voice', 0, r));
      g.fillStyle = fill;
      g.beginPath();
      for (let i = 0; i <= 80; i++) g.lineTo((w * i) / 80, side(-1, i));
      for (let i = 80; i >= 0; i--) g.lineTo((w * i) / 80, side(1, i));
      g.fill();
    }
  }

  private bells(g: CanvasRenderingContext2D, w: number, h: number, u: number, on: number): void {
    for (const s of this.stars) {
      const p = (this.t - s.at) / STAR_LIFE;
      const glow = Math.min(1, p * 12) * (1 - p) ** 1.6 * on;
      const r = u * 0.045 * s.big * (0.6 + 0.6 * p);
      const [x, y] = [s.x * w, s.y * h];
      const halo = g.createRadialGradient(x, y, 0, x, y, r * 1.5);
      halo.addColorStop(0, this.paint('bells', glow * 0.6));
      halo.addColorStop(1, this.paint('bells', 0));
      g.fillStyle = halo;
      g.fillRect(x - r * 1.5, y - r * 1.5, r * 3, r * 3);
      g.fillStyle = this.paint('bells', glow, 1);
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + 0.2 * p;
        const d = i % 2 ? r * 0.16 : r;
        g.lineTo(x + d * Math.cos(a), y + d * Math.sin(a));
      }
      g.fill();
    }
  }
}
