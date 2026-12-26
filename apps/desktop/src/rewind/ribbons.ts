// The picture behind every scene of Rewind: 24 ribbons of tape on one canvas.
// They are never swapped out. Each scene says where they should be (wound on
// two reels, bars of a chart, rings round a photo, a rainbow) and they fly
// there from wherever they were, moving with the music.
import type { Rewind } from '../lib/rewind';
import type { SceneId } from './story';

export const RIBBONS = 24;
const POINTS = 260;
/** Seconds until every ribbon has arrived in a new scene. */
const SETTLED = 0.8;
const TAU = Math.PI * 2;

export interface Look {
  bg: string;
  ink: string;
  colors: string[];
}

const INK = '#17120E';
const CREAM = '#FFF1D6';
const TOMATO = '#FF4B1F';
const BUTTER = '#FFCB2E';
const PINK = '#FF9BD2';
const LIME = '#C6F62E';
const COBALT = '#1F35FF';
const FOREST = '#0B5B3B';
const SKY = '#8FCBFF';

export const LOOKS: Record<SceneId | 'intro', Look> = {
  intro: { bg: INK, ink: CREAM, colors: [TOMATO, BUTTER, PINK, SKY, LIME, CREAM] },
  spool: { bg: INK, ink: CREAM, colors: [TOMATO, BUTTER, PINK, SKY, LIME, CREAM] },
  first: { bg: BUTTER, ink: INK, colors: [TOMATO, COBALT, PINK, FOREST, INK, CREAM] },
  minutes: { bg: TOMATO, ink: INK, colors: [INK, BUTTER, PINK, CREAM] },
  months: { bg: COBALT, ink: CREAM, colors: [PINK] },
  binge: { bg: LIME, ink: '#06351F', colors: [FOREST, TOMATO, PINK, COBALT] },
  clock: { bg: '#14123A', ink: CREAM, colors: [SKY] },
  era: { bg: SKY, ink: INK, colors: [TOMATO, BUTTER, CREAM, FOREST, COBALT, PINK] },
  race: { bg: FOREST, ink: CREAM, colors: [LIME, PINK, BUTTER, SKY, TOMATO] },
  artist: { bg: PINK, ink: '#33001B', colors: [TOMATO, BUTTER, CREAM, COBALT, LIME, FOREST] },
  album: { bg: '#FFB000', ink: INK, colors: [COBALT, CREAM, TOMATO, FOREST, PINK, INK] },
  guess: { bg: INK, ink: CREAM, colors: ['#2C251E', '#241E18'] },
  song: { bg: CREAM, ink: INK, colors: [TOMATO, BUTTER, COBALT, PINK, FOREST, SKY] },
  five: { bg: INK, ink: INK, colors: [TOMATO, BUTTER, PINK, SKY, LIME] },
  days: { bg: '#073B4C', ink: CREAM, colors: ['#0D4A5E'] },
  card: { bg: TOMATO, ink: INK, colors: [BUTTER, INK, PINK, CREAM, COBALT, LIME] },
};

/** The clock's page takes the colour of the sky at your time of day. */
export const SKIES: Record<Rewind['style'], Look> = {
  night: LOOKS.clock,
  morning: { bg: '#FFC4A3', ink: INK, colors: [TOMATO] },
  daytime: { bg: SKY, ink: INK, colors: [COBALT] },
  evening: { bg: '#FF7A3D', ink: INK, colors: ['#5A0F2E'] },
};

/** Where the scene's picture goes: beside the words in a wide window, under them in a tall one. */
export interface Frame {
  w: number;
  h: number;
  wide: boolean;
  /** Middle and radius of the picture. */
  x: number;
  y: number;
  r: number;
  /** One unit of type. */
  s: number;
}

export function frameFor(w: number, h: number): Frame {
  const wide = w > h * 1.05;
  return wide
    ? { w, h, wide, x: w * 0.73, y: h * 0.5, r: Math.min(w * 0.16, h * 0.29), s: Math.min(w * 0.0072, h * 0.0125) }
    : { w, h, wide, x: w * 0.5, y: h * 0.7, r: Math.min(w * 0.29, h * 0.12), s: Math.min(w * 0.0205, h * 0.0105) };
}

/** Rows for the top five: number one on top. */
export function fiveRow(f: Frame, n: number, i: number): { y: number; h: number } {
  const top = f.wide ? f.h * 0.23 : f.h * 0.2;
  const h = (f.h * (f.wide ? 0.86 : 0.87) - top) / n;
  return { y: top + h * (i + 0.5), h };
}

export interface Ears {
  beat: number;
  level: number;
  bands: ArrayLike<number>;
}

interface Now {
  f: Frame;
  r: Rewind;
  /** Seconds into the scene, and since the show began. */
  t: number;
  clock: number;
  ears: Ears;
  /** Rows of the top five that have landed. */
  landed: number;
  /** Smoothed place of each artist in the race. */
  places: number[];
}

interface Shape {
  /** Puts point `u` (0 to 1) of ribbon `i` in `p`. */
  at(p: [number, number], i: number, u: number, n: Now): void;
  width(i: number, n: Now): number;
  /** How many different places there are; the ribbons after that lie on the first ones. */
  apart?(r: Rewind): number;
  color?(i: number, n: Now): number;
  cap?: CanvasLineCap;
  /** Drawn over the ribbons. */
  over?(g: CanvasRenderingContext2D, n: Now, look: Look, font: string): void;
}

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const out = (x: number) => 1 - (1 - clamp(x)) ** 3;
const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
/** Overshoots a little, then settles. */
const spring = (x: number) => {
  const c = clamp(x);
  return c === 1 ? 1 : 1 - Math.cos(c * 7.2) * Math.exp(-5.2 * c);
};

/** Two reels' size: the whole cassette fits its half of the window. */
function reels(f: Frame) {
  const s = f.wide ? Math.min(f.r * 1.05, (f.w * 0.52) / 3.7) : Math.min((f.w * 0.94) / 3.7, f.h * 0.15);
  return { s, d: s * 0.95, y: f.wide ? f.y : f.h * 0.77 };
}

function squircle(p: [number, number], u: number, x: number, y: number, w: number, h: number, turn: number): void {
  const a = u * TAU;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const px = Math.sign(c) * Math.abs(c) ** 0.28 * w;
  const py = Math.sign(s) * Math.abs(s) ** 0.28 * h;
  p[0] = x + px * Math.cos(turn) - py * Math.sin(turn);
  p[1] = y + px * Math.sin(turn) + py * Math.cos(turn);
}

/** Bars that never quite stand still, so you can see the show is on. */
const sway = (n: Now, i: number) => 0.97 + 0.03 * Math.sin(n.clock * 3.2 - i * 0.7) + n.ears.beat * 0.04;

const barsArea = (f: Frame) => (f.wide ? { x0: f.w * 0.46, x1: f.w * 0.95, y0: f.h * 0.24, y1: f.h * 0.8 } : { x0: f.w * 0.07, x1: f.w * 0.93, y0: f.h * 0.5, y1: f.h * 0.82 });

const raceArea = (f: Frame) => (f.wide ? { x0: f.w * 0.46, x1: f.w * 0.95, y0: f.h * 0.2, y1: f.h * 0.82 } : { x0: f.w * 0.07, x1: f.w * 0.93, y0: f.h * 0.4, y1: f.h * 0.84 });

/** How far into the year the race is, in months (0 to 11). */
export const raceMonth = (t: number) => clamp((t - 0.8) / 5.2) * 11;
function raceValue(r: Rewind, i: number, month: number): number {
  const l = r.race[i] ?? [];
  const a = Math.floor(month);
  const from = l[a] ?? 0;
  return lerp(from, l[a + 1] ?? from, month - a);
}

const SHAPES: Record<SceneId | 'intro', Shape> = {
  // Tape wound round two reels.
  intro: {
    apart: () => 6,
    at(p, i, u, { f, ears }) {
      const { s, d, y } = reels(f);
      const g = i % 6;
      const R = s * (0.36 + g * 0.1 + ears.beat * 0.02 * g);
      if (u < 0.2) [p[0], p[1]] = [f.x - d + (u / 0.2) * 2 * d, y - R];
      else if (u < 0.5) {
        const a = -Math.PI / 2 + ((u - 0.2) / 0.3) * Math.PI;
        [p[0], p[1]] = [f.x + d + Math.cos(a) * R, y + Math.sin(a) * R];
      } else if (u < 0.7) [p[0], p[1]] = [f.x + d - ((u - 0.5) / 0.2) * 2 * d, y + R];
      else {
        const a = Math.PI / 2 + ((u - 0.7) / 0.3) * Math.PI;
        [p[0], p[1]] = [f.x - d + Math.cos(a) * R, y + Math.sin(a) * R];
      }
    },
    width: (_, { f }) => reels(f).s * 0.101,
    over(g, { f, clock }, look) {
      const { s, d, y } = reels(f);
      for (const side of [-1, 1]) {
        g.save();
        g.translate(f.x + side * d, y);
        g.rotate(-clock * 1.3);
        g.fillStyle = look.ink;
        g.beginPath();
        g.arc(0, 0, s * 0.27, 0, TAU);
        g.fill();
        g.fillStyle = look.bg;
        for (let k = 0; k < 6; k++) {
          g.rotate(TAU / 6);
          g.fillRect(-s * 0.03, -s * 0.28, s * 0.06, s * 0.13);
        }
        g.beginPath();
        g.arc(0, 0, s * 0.09, 0, TAU);
        g.fill();
        g.restore();
      }
    },
  },
  // The tape racing past, parting round the date.
  spool: {
    at(p, i, u, { f, clock, t }) {
      const row = i - (RIBBONS - 1) / 2;
      const speed = 1 + t * 1.6;
      const half = f.h * 0.5;
      const gap = f.h * (f.wide ? 0.17 : 0.12) * Math.exp(-(((u - 0.5) * 2.2) ** 2));
      const y = (row / 12) * half;
      p[0] = f.w * (u * 1.2 - 0.1);
      p[1] = half + y * (1 - gap / half) + Math.sign(row) * gap + Math.sin(u * 9 + clock * 7 * speed + i * 0.7) * f.h * 0.006 * Math.min(4, speed);
    },
    width: (i, { f, clock }) => (f.h / 24) * (0.5 + 0.35 * Math.sin(i * 2.4 + clock * 9)),
    cap: 'butt',
  },
  // A bundle comes in from the side, turns round the cover and leaves.
  first: {
    apart: () => 6,
    at(p, i, u, { f, clock }) {
      const R = f.r * (1.2 + (i % 6) * 0.125 + Math.sin(clock * 2.4 - (i % 6) * 0.8) * 0.025);
      if (u < 0.25) [p[0], p[1]] = [lerp(f.w * 1.08, f.x, u / 0.25), f.y - R];
      else if (u < 0.75) {
        const a = -Math.PI / 2 - ((u - 0.25) / 0.5) * Math.PI;
        [p[0], p[1]] = [f.x + Math.cos(a) * R, f.y + Math.sin(a) * R];
      } else [p[0], p[1]] = [lerp(f.x, f.w * 1.08, (u - 0.75) / 0.25), f.y + R];
    },
    width: (i, { f, ears }) => f.r * 0.127 * (1 + ears.beat * 0.1 * (i % 2)),
  },
  // Sound waves right across, one ribbon for each part of the sound.
  minutes: {
    at(p, i, u, { f, clock, ears }) {
      const top = f.wide ? 0.68 : 0.64;
      const row = i / (RIBBONS - 1);
      const band = ears.bands[i % 16] ?? 0;
      const swell = Math.sin(u * Math.PI) * f.h * (0.02 + band * (f.wide ? 0.1 : 0.07) + ears.beat * 0.02);
      p[0] = f.w * (u * 1.1 - 0.05);
      p[1] = f.h * (top + row * (1 - top)) + Math.sin(u * (7 + row * 5) + clock * (1.4 + row) + i * 0.5) * swell;
    },
    width: (i, { f, ears }) => (f.h / 48) * (0.75 + (ears.bands[i % 16] ?? 0) * 0.9),
  },
  // Bars, one a month.
  months: {
    apart: () => 12,
    at(p, i, u, n) {
      const { f, r, t } = n;
      const a = barsArea(f);
      const m = i % 12;
      const max = Math.max(1, ...r.months);
      const grow = spring((t - 0.3 - m * 0.05) / 0.9);
      const tall = Math.max(0.012, (r.months[m] / max) * grow * sway(n, m));
      p[0] = lerp(a.x0, a.x1, (m + 0.5) / 12);
      p[1] = lerp(a.y1, a.y0, u * tall);
    },
    width: (_, { f }) => ((barsArea(f).x1 - barsArea(f).x0) / 12) * 0.78,
    cap: 'butt',
    over(g, n, look, font) {
      const { f, r, t } = n;
      const a = barsArea(f);
      const max = Math.max(1, ...r.months);
      const col = (a.x1 - a.x0) / 12;
      g.fillStyle = look.ink;
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.globalAlpha = clamp((t - 0.4) * 3);
      g.font = `800 ${Math.max(13, Math.min(col * 0.5, f.s * 2.4))}px ${font}`;
      for (let m = 0; m < 12; m++) g.fillText(monthLetter(m), a.x0 + col * (m + 0.5), a.y1 + f.s * 1.2);
      const on = out((t - 1.1) * 2.5);
      if (r.peakMonth >= 0 && on > 0) {
        g.globalAlpha = on;
        g.fillStyle = LIME;
        const x = a.x0 + col * (r.peakMonth + 0.5);
        const tall = (r.months[r.peakMonth] / max) * on * sway(n, r.peakMonth) * (a.y1 - a.y0);
        g.fillRect(x - col * 0.39, a.y1 - tall, col * 0.78, tall);
      }
      g.globalAlpha = 1;
    },
  },
  // Round and round: a striped cord with a loop for each play (up to eleven).
  binge: {
    apart: () => 4,
    at(p, i, u, { f, r, clock, t, ears }) {
      const loops = Math.min(11, r.binge?.plays ?? 6);
      const g = (i % 4) - 1.5;
      const span = (f.wide ? f.w * 0.36 : f.w * 0.66) * out((t - 0.1) / 1.5);
      const R = f.r * (0.72 + ears.beat * 0.05);
      const a = u * loops * TAU + Math.PI / 2;
      const w = f.r * 0.055;
      p[0] = f.x + (u - 0.5) * span + Math.cos(a) * R * 0.5 + g * w * 0.8;
      p[1] = f.y + Math.sin(a) * R + g * w * 0.8 + Math.sin(u * 5 + clock * 2) * f.r * 0.12;
    },
    width: (_, { f }) => f.r * 0.058,
  },
  // The hours as spokes, midnight on top.
  clock: {
    at(p, i, u, n) {
      const { f, r, t } = n;
      const max = Math.max(1, ...r.hours);
      const a = (i / 24) * TAU - Math.PI / 2;
      const grow = spring((t - 0.2 - i * 0.025) / 0.9);
      const r0 = f.r * 0.5;
      const len = f.r * (0.05 + (r.hours[i] / max) * 0.72 * sway(n, i)) * grow;
      const d = r0 + u * Math.max(0.5, len);
      p[0] = f.x + Math.cos(a) * d;
      p[1] = f.y + Math.sin(a) * d;
    },
    width: (_, { f }) => f.r * 0.105,
    over(g, { f, r, t }, look, font) {
      g.globalAlpha = clamp((t - 0.5) * 3);
      g.fillStyle = look.ink;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `800 ${Math.max(14, f.r * 0.1)}px ${font}`;
      for (const h of [0, 6, 12, 18]) {
        const a = (h / 24) * TAU - Math.PI / 2;
        g.fillText(hourLabel(h), f.x + Math.cos(a) * f.r * 1.45, f.y + Math.sin(a) * f.r * 1.42);
      }
      if (r.peakHour >= 0) {
        // The hand swings round to your hour.
        const turn = spring((t - 0.7) / 1.3);
        const a = (r.peakHour / 24) * TAU * turn - Math.PI / 2;
        g.strokeStyle = BUTTER;
        g.lineWidth = f.r * 0.05;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(f.x, f.y);
        g.lineTo(f.x + Math.cos(a) * f.r * 0.4, f.y + Math.sin(a) * f.r * 0.4);
        g.stroke();
        g.fillStyle = BUTTER;
        g.beginPath();
        g.arc(f.x, f.y, f.r * 0.055, 0, TAU);
        g.fill();
      }
      g.globalAlpha = 1;
    },
  },
  // A rainbow over the decade.
  era: {
    apart: () => 6,
    at(p, i, u, { f, ears, clock }) {
      const g = i % 6;
      const reach = f.wide ? Math.min(f.w * 0.27, f.h * 0.72) : Math.min(f.w * 0.62, f.h * 0.44);
      const R = reach * (1 - g * 0.13) * (1 + (ears.bands[g * 2] ?? 0) * 0.05 + Math.sin(clock * 2.6 - g * 0.7) * 0.012);
      const a = Math.PI * (1 + u);
      p[0] = f.x + Math.cos(a) * R;
      p[1] = f.h * 1.01 + Math.sin(a) * R;
    },
    width: (_, { f }) => (f.wide ? Math.min(f.w * 0.27, f.h * 0.72) : Math.min(f.w * 0.62, f.h * 0.44)) * 0.133,
    cap: 'butt',
  },
  // The artists racing through the year.
  race: {
    apart: (r) => Math.max(1, r.topArtists.length),
    at(p, i, u, n) {
      const { f, r, t, places } = n;
      const a = raceArea(f);
      const count = Math.max(1, r.topArtists.length);
      const k = i % count;
      const month = raceMonth(t);
      const lead = Math.max(1, ...r.topArtists.map((_, j) => raceValue(r, j, month)));
      const row = (a.y1 - a.y0) / count;
      const len = (raceValue(r, k, month) / lead) * out((t - 0.35) * 1.5);
      p[0] = lerp(a.x0, a.x1, u * Math.max(0.015, len * 0.84));
      p[1] = a.y0 + row * ((places[k] ?? k) + 0.5) + row * 0.16;
    },
    width: (_, { f, r }) => ((raceArea(f).y1 - raceArea(f).y0) / Math.max(1, r.topArtists.length)) * 0.42,
    color: (i, { r }) => i % Math.max(1, r.topArtists.length),
    cap: 'butt',
    over(g, { f, r, t, places }, look, font) {
      const a = raceArea(f);
      const count = r.topArtists.length;
      const row = (a.y1 - a.y0) / count;
      const month = raceMonth(t);
      const lead = Math.max(1, ...r.topArtists.map((_, j) => raceValue(r, j, month)));
      const size = Math.min(row * 0.24, f.s * 2.7);
      g.globalAlpha = clamp((t - 0.5) * 3);
      g.textBaseline = 'alphabetic';
      // From the bottom up, each on its own strip: one that's passing covers the one it passes.
      const order = r.topArtists.map((_, k) => k).sort((p, q) => (places[q] ?? q) - (places[p] ?? p));
      for (const k of order) {
        const x = r.topArtists[k];
        const y = a.y0 + row * (places[k] ?? k);
        const v = raceValue(r, k, month);
        const w = (a.x1 - a.x0) * Math.max(0.015, (v / lead) * 0.84);
        if (t > SETTLED) {
          g.fillStyle = look.bg;
          g.fillRect(a.x0 - 1, y + row * 0.06, a.x1 - a.x0 + 2, row * 0.84);
          g.fillStyle = look.colors[k % look.colors.length];
          g.fillRect(a.x0, y + row * 0.45, w, row * 0.42);
        }
        g.fillStyle = look.ink;
        g.textAlign = 'left';
        g.font = `800 ${size}px ${font}`;
        g.fillText(cut(g, x.name, (a.x1 - a.x0) * 0.95), a.x0, y + row * 0.36);
        g.font = `900 ${row * 0.3}px ${font}`;
        g.fillText(Math.round(v).toLocaleString(), a.x0 + w + f.s, y + row * 0.77);
      }
      g.globalAlpha = 1;
    },
  },
  // Rings round your number one, one for each part of the sound.
  artist: {
    apart: () => 6,
    at(p, i, u, { f, clock, ears }) {
      const g = i % 6;
      const a = u * TAU;
      const petals = 5 + g;
      const push = (ears.bands[g * 2] ?? 0) * 0.16 + 0.02;
      const R = f.r * (1.02 + g * 0.135 + ears.beat * 0.05 + Math.sin(a * petals + clock * (g % 2 ? 1.1 : -1.1)) * push * 0.55);
      p[0] = f.x + Math.cos(a) * R;
      p[1] = f.y + Math.sin(a) * R;
    },
    width: (_, { f }) => f.r * 0.14,
  },
  // Sleeves turning behind the album.
  album: {
    apart: () => 6,
    at(p, i, u, { f, clock, ears, t }) {
      const g = i % 6;
      const size = f.r * (0.98 + g * 0.11 * out(t / 1.2) + ears.beat * 0.02 * g);
      squircle(p, u, f.x, f.y, size, size, (g * 0.11 + Math.sin(clock * 0.5) * 0.05 * g) * out(t / 1.6));
    },
    width: (_, { f }) => f.r * 0.12,
  },
  // Curtains, waiting.
  guess: {
    at(p, i, u, { f, clock }) {
      p[0] = f.w * ((i + 0.5) / RIBBONS) + Math.sin(u * 4 + clock * 0.9 + i * 0.4) * f.w * 0.012;
      p[1] = f.h * (u * 1.1 - 0.05);
    },
    width: (_, { f }) => f.w / RIBBONS + 1,
    cap: 'butt',
  },
  // Rings bursting out of the record.
  song: {
    at(p, i, u, { f, clock }) {
      const far = (i / RIBBONS + clock * 0.09) % 1;
      const a = u * TAU;
      const R = f.r * (0.9 + far * 1.15);
      p[0] = f.x + Math.cos(a) * R;
      p[1] = f.y + Math.sin(a) * R;
    },
    width: (i, { f, clock, ears }) => {
      const far = (i / RIBBONS + clock * 0.09) % 1;
      return f.r * 0.05 * Math.sin(far * Math.PI) ** 0.7 * (0.55 + ears.beat * 1.1 + ears.level * 0.5);
    },
  },
  // The top five: each ribbon turns into a row as its song lands.
  five: {
    apart: (r) => r.topSongs.length,
    at(p, i, u, { f, r, landed, ears, clock }) {
      const n = r.topSongs.length;
      const k = i % n;
      const row = fiveRow(f, n, k);
      const is = n - landed;
      p[0] = k >= is ? f.w * (u * 1.1 - 0.05) : -f.w * 0.1 - u * f.w * 0.05;
      p[1] = row.y + (k === is ? Math.sin(u * 9 - clock * 5) * (0.012 + ears.beat * 0.02) * row.h : 0);
    },
    width: (i, { f, r }) => fiveRow(f, r.topSongs.length, i % r.topSongs.length).h + 1,
    color: (i, { r }) => i % r.topSongs.length,
    cap: 'butt',
  },
  // Every day of the year as a dot, on a track for each month.
  days: {
    apart: () => 12,
    at(p, i, u, { f }) {
      const a = barsArea(f);
      const y = f.wide ? [f.h * 0.14, f.h * 0.86] : [f.h * 0.5, f.h * 0.895];
      p[0] = lerp(a.x0, a.x1, u);
      p[1] = lerp(y[0], y[1], ((i % 12) + 0.5) / 12);
    },
    width: (_, { f }) => (f.wide ? f.h * 0.72 : f.h * 0.395) / 12 - 3,
    over(g, { f, r, t, ears, clock }) {
      const a = barsArea(f);
      const y = f.wide ? [f.h * 0.14, f.h * 0.86] : [f.h * 0.5, f.h * 0.895];
      const cell = (a.x1 - a.x0) / 31;
      const max = Math.max(1, ...r.days);
      const shown = clamp((t - 0.5) / 2) * r.days.length;
      const day = new Date(r.year, 0, 1);
      for (let d = 0; d < r.days.length && d < shown; d++) {
        const cx = a.x0 + cell * (day.getDate() - 0.5);
        const cy = lerp(y[0], y[1], (day.getMonth() + 0.5) / 12);
        const v = r.days[d];
        const pop = spring((shown - d) / 26);
        const size = Math.min(cell * 0.46, ((y[1] - y[0]) / 12) * 0.4);
        g.fillStyle = v > 0 ? (v > max * 0.55 ? TOMATO : v > max * 0.2 ? BUTTER : CREAM) : '#2B6478';
        g.beginPath();
        g.arc(cx, cy, Math.max(0.5, size * (v > 0 ? (0.62 + 0.38 * Math.sqrt(v / max)) * pop * (0.9 + ears.beat * 0.12 + 0.22 * Math.max(0, Math.sin(clock * 3 - d * 0.045))) : 0.22)), 0, TAU);
        g.fill();
        day.setDate(day.getDate() + 1);
      }
    },
  },
  // Frames round the card.
  card: {
    apart: () => 6,
    at(p, i, u, { f, clock, ears }) {
      const g = i % 6;
      const { w, h } = cardBox(f);
      const step = f.s * (f.wide ? 2.7 : 1.7);
      const grow = step * (g + 0.5) + Math.sin(clock * 1.2 - g * 0.6) * step * 0.18 + ears.beat * g * step * 0.1;
      squircle(p, u, f.wide ? f.x : f.w / 2, cardBox(f).y, w / 2 + grow, h / 2 + grow, 0);
    },
    width: (_, { f }) => f.s * (f.wide ? 2.8 : 1.8),
  },
};

/** Where a tall window's picture starts, as a part of its height: the words above it end there. */
export const PICTURE_TOP: Partial<Record<SceneId | 'intro', number>> = {
  intro: 0.61,
  first: 0.465,
  minutes: 0.55,
  months: 0.49,
  binge: 0.57,
  clock: 0.5,
  era: 0.52,
  race: 0.395,
  artist: 0.46,
  album: 0.45,
  song: 0.445,
  days: 0.495,
};

/** Where the picture you can save goes on the last page (4 wide, 5 tall). */
export function cardBox(f: Frame): { w: number; h: number; y: number } {
  const h = f.wide ? Math.min(f.h * 0.72, f.w * 0.42) : Math.min(f.h * 0.47, f.h - 380, f.w * 0.92);
  return { w: h * 0.8, h, y: f.wide ? f.h * 0.52 : (f.h - 150) / 2 };
}

const monthLetter = (m: number) => new Date(2026, m, 1).toLocaleString(undefined, { month: 'narrow' });
const hourLabel = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' });

function cut(g: CanvasRenderingContext2D, s: string, max: number): string {
  if (g.measureText(s).width <= max) return s;
  let x = s;
  while (x.length > 1 && g.measureText(x + '…').width > max) x = x.slice(0, -1);
  return x + '…';
}

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  turn: number;
  spin: number;
  size: number;
  color: string;
}

/** Draws the ribbons. `draw` once a frame; `go` when the scene changes. */
export class Ribbons {
  frame: Frame = frameFor(1, 1);
  private g: CanvasRenderingContext2D | null;
  private xy = new Float32Array(RIBBONS * POINTS * 2);
  private from = new Float32Array(RIBBONS * POINTS * 2);
  private widths = new Float32Array(RIBBONS);
  private fromW = new Float32Array(RIBBONS);
  private rgb: Rgb[] = Array.from({ length: RIBBONS }, () => [0, 0, 0]);
  private fromRgb: Rgb[] = Array.from({ length: RIBBONS }, () => [0, 0, 0]);
  private id: SceneId | 'intro' = 'intro';
  private look: Look = LOOKS.intro;
  private oldBg = LOOKS.intro.bg;
  private since = 99;
  private drawn = false;
  private places: number[] = [];
  private bits: Bit[] = [];
  private dpr = 1;
  private r: Rewind | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    /** No movement: everything is where it ends up. */
    private still: boolean,
    private font: string,
  ) {
    this.g = canvas.getContext('2d', { alpha: false });
  }

  resize(w: number, h: number, dpr: number): Frame {
    this.dpr = Math.min(dpr || 1, w * h > 1_500_000 ? 1.25 : 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.frame = frameFor(w, h);
    return this.frame;
  }

  go(id: SceneId | 'intro', look: Look): void {
    if (id === this.id && look === this.look) return;
    // Ribbons that lay on others weren't drawn: they split off from there.
    if (this.r && this.since > SETTLED) {
      const apart = Math.min(RIBBONS, SHAPES[this.id].apart?.(this.r) ?? RIBBONS);
      const len = POINTS * 2;
      for (let i = apart; i < RIBBONS; i++) this.xy.copyWithin(i * len, (i % apart) * len, ((i % apart) + 1) * len);
    }
    this.from.set(this.xy);
    this.fromW.set(this.widths);
    this.fromRgb = this.rgb.map((c) => [...c]);
    this.oldBg = this.look.bg;
    this.id = id;
    this.look = look;
    this.places = [];
    this.since = this.still || !this.drawn ? 99 : 0;
  }

  confetti(x: number, y: number): void {
    if (this.still) return;
    const colors = LOOKS.intro.colors;
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * TAU;
      const v = this.frame.h * (0.35 + Math.random() * 0.9);
      this.bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - this.frame.h * 0.35, turn: a, spin: (Math.random() - 0.5) * 14, size: this.frame.s * (1 + Math.random() * 1.6), color: colors[i % colors.length] });
    }
  }

  draw(r: Rewind, t: number, clock: number, dt: number, ears: Ears, landed = 0): void {
    const { g, frame: f } = this;
    if (!g || f.w < 2) return;
    this.since += dt;
    const shape = SHAPES[this.id];
    this.r = r;
    const many = this.since > SETTLED ? Math.min(RIBBONS, shape.apart?.(r) ?? RIBBONS) : RIBBONS;
    if (this.id === 'race') this.race(r, t, dt);
    const n: Now = { f, r, t: this.still ? 99 : t, clock: this.still ? 1 : clock, ears, landed, places: this.places };
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // The new page's colour spreads out from the picture.
    const wipe = out(this.since / 0.45);
    g.fillStyle = wipe < 1 ? this.oldBg : this.look.bg;
    g.fillRect(0, 0, f.w, f.h);
    if (wipe < 1) {
      g.fillStyle = this.look.bg;
      g.beginPath();
      g.arc(f.x, f.y, Math.hypot(Math.max(f.x, f.w - f.x), Math.max(f.y, f.h - f.y)) * wipe, 0, TAU);
      g.fill();
    }
    g.lineJoin = 'round';
    g.lineCap = shape.cap ?? 'round';
    const p: [number, number] = [0, 0];
    for (let i = 0; i < many; i++) {
      const e = this.since > SETTLED ? 1 : ease((this.since - i * 0.006) / 0.6);
      // The new colours come first, so words never wait on the old ones.
      const tint = clamp(this.since / 0.3);
      const c = rgb(this.look.colors[(shape.color?.(i, n) ?? i) % this.look.colors.length]);
      for (let k = 0; k < 3; k++) this.rgb[i][k] = lerp(this.fromRgb[i][k], c[k], tint);
      const w = shape.width(i, n);
      this.widths[i] = e < 1 ? lerp(this.fromW[i], w, e) : w;
      const at = i * POINTS * 2;
      g.beginPath();
      for (let k = 0; k < POINTS; k++) {
        shape.at(p, i, k / (POINTS - 1), n);
        const j = at + k * 2;
        this.xy[j] = e < 1 ? lerp(this.from[j], p[0], e) : p[0];
        this.xy[j + 1] = e < 1 ? lerp(this.from[j + 1], p[1], e) : p[1];
        if (k) g.lineTo(this.xy[j], this.xy[j + 1]);
        else g.moveTo(this.xy[j], this.xy[j + 1]);
      }
      if (this.widths[i] < 0.3) continue;
      g.lineWidth = this.widths[i];
      g.strokeStyle = `rgb(${this.rgb[i].map(Math.round).join(',')})`;
      g.stroke();
    }
    if (this.since > 0.55 || this.id !== 'intro') shape.over?.(g, n, this.look, this.font);
    this.fall(g, dt);
    this.drawn = true;
  }

  /** Slides each artist towards their place. */
  private race(r: Rewind, t: number, dt: number): void {
    const month = raceMonth(this.still ? 99 : t);
    const order = r.topArtists.map((_, i) => i).sort((a, b) => raceValue(r, b, month) - raceValue(r, a, month) || a - b);
    order.forEach((k, place) => {
      const was = this.places[k];
      this.places[k] = was === undefined || this.still ? place : was + (place - was) * Math.min(1, dt * 7);
    });
  }

  private fall(g: CanvasRenderingContext2D, dt: number): void {
    const f = this.frame;
    for (const b of this.bits) {
      b.vy += f.h * 1.5 * dt;
      b.vx *= Math.exp(-dt * 1.4);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.turn += b.spin * dt;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.turn);
      g.fillStyle = b.color;
      g.fillRect(-b.size, -b.size * 0.4 * Math.abs(Math.cos(b.turn * 1.7)), b.size * 2, b.size * 0.8 * Math.abs(Math.cos(b.turn * 1.7)) + 0.5);
      g.restore();
    }
    this.bits = this.bits.filter((b) => b.y < f.h * 1.1);
  }
}

/** Slow, fast, slow. */
function ease(x: number): number {
  const c = clamp(x);
  return c < 0.5 ? 8 * c ** 4 : 1 - (-2 * c + 2) ** 4 / 2;
}
